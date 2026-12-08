// Section 0 Rule 8 & Section 11: Blob Web Worker Bridge with setTimeout-sliced main-thread fallback

import { AgentSearchProgress, AgentSimEvaluation, runAgentPoolSearch } from './agentSimulator';
import { AppConfig } from './config';
import { ProcessedDemand } from './csvCalendar';
import { computeMinFloorSeatsLowerBound } from './roster';
import {
  buildInfeasibleDiagnostic,
  CaseEvaluation,
  evaluateSeatCount,
  runStationaryValidation,
  SizingSearchResult,
  StationaryValidationResult,
} from './simulator';
import { WORKER_BUNDLE_CODE } from './workerBundle';

export interface SearchProgress {
  phase: string;
  seats: number;
  repDone: number;
  repTotal: number;
  viaWorker: boolean;
}

export interface RunningJob {
  cancel: () => void;
}

export function startSizingSearchJob(
  demand: ProcessedDemand,
  cfg: AppConfig,
  onProgress: (p: SearchProgress) => void,
  onDone: (res: SizingSearchResult) => void,
  onError: (err: string) => void
): RunningJob {
  let cancelled = false;
  let worker: Worker | null = null;
  let blobUrl: string | null = null;

  const cleanup = () => {
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
      worker = null;
    }
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
      blobUrl = null;
    }
  };

  // Try Blob Web Worker first
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const blob = new Blob([WORKER_BUNDLE_CODE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);

      worker.onmessage = (e: MessageEvent) => {
        if (cancelled) return;
        const msg = e.data;
        if (!msg) return;
        if (msg.type === 'progress') {
          onProgress({ ...msg.info, viaWorker: true });
        } else if (msg.type === 'search_done') {
          cleanup();
          onDone(msg.result);
        } else if (msg.type === 'worker_error') {
          cleanup();
          onError(msg.message || 'Worker simulation error.');
        }
      };

      worker.onerror = () => {
        cleanup();
        if (!cancelled) {
          // Fallback to setTimeout-sliced main thread
          runChunkedMainThreadSearch(demand, cfg, () => cancelled, onProgress, onDone, onError);
        }
      };

      worker.postMessage({ type: 'run_search', demand, cfg });

      return {
        cancel: () => {
          cancelled = true;
          if (worker) {
            try {
              worker.postMessage({ type: 'cancel' });
            } catch {
              // ignore
            }
          }
          cleanup();
          onDone({
            status: 'CANCELLED',
            message: 'Cancelled by user.',
            n0: 0,
            totalWorkloadHours: demand.totalWorkloadHours,
            openDays: demand.openDays,
            effectiveDPerDay: cfg.seats.productiveHoursPerDay,
            acceptedSeats: null,
            requiredProductiveHours: 0,
            headroomHours: 0,
            searchCases: [],
            finalCase: null,
            log: ['Simulation cancelled by user.'],
          });
        },
      };
    } catch {
      cleanup();
    }
  }

  // Fallback: main-thread setTimeout slicing
  runChunkedMainThreadSearch(demand, cfg, () => cancelled, onProgress, onDone, onError);
  return {
    cancel: () => {
      cancelled = true;
    },
  };
}

// Main-thread chunked setTimeout fallback yielding between seat evaluations
async function runChunkedMainThreadSearch(
  demand: ProcessedDemand,
  cfg: AppConfig,
  isCancelled: () => boolean,
  onProgress: (p: SearchProgress) => void,
  onDone: (res: SizingSearchResult) => void,
  onError: (err: string) => void
) {
  const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  try {
    if (!demand.valid || demand.windows.length === 0) {
      onDone({
        status: 'INFEASIBLE',
        message: demand.fatalError || 'Invalid or empty demand data.',
        n0: 0,
        totalWorkloadHours: 0,
        openDays: 0,
        effectiveDPerDay: cfg.seats.productiveHoursPerDay,
        acceptedSeats: null,
        requiredProductiveHours: 0,
        headroomHours: 0,
        searchCases: [],
        finalCase: null,
        log: [],
      });
      return;
    }

    const D = cfg.seats.productiveHoursPerDay;
    const totalSeatHoursAvail = demand.windows.reduce(
      (sum, w) => sum + Math.min(D, (w.slotCount * cfg.slotMinutes) / 60),
      0
    );
    const effectiveDPerDay = demand.openDays > 0 ? totalSeatHoursAvail / demand.openDays : D;
    const workloadN0 = Math.max(1, Math.ceil(demand.totalWorkloadSeconds / Math.max(1, totalSeatHoursAvail * 3600)));
    const floorLb = computeMinFloorSeatsLowerBound(demand.windows, cfg);
    const n0 = Math.max(workloadN0, floorLb);

    const searchSeed = cfg.randomness.seed + cfg.sim.searchSeedBase;
    const finalSeed = cfg.randomness.seed + cfg.sim.finalSeedBase;
    const memo = new Map<number, CaseEvaluation>();
    const searchCases: CaseEvaluation[] = [];
    const log: string[] = [`[Fallback] N0 = ${n0}`];

    const evalStep = async (seats: number, phase: CaseEvaluation['phase'], reps: number, seedBase: number) => {
      await yieldFrame();
      if (phase !== 'final' && memo.has(seats)) {
        const prev = memo.get(seats)!;
        const clone = { ...prev, phase };
        searchCases.push(clone);
        return clone;
      }
      const res = evaluateSeatCount(demand, seats, cfg, reps, seedBase, phase, (repDone, repTotal) => {
        onProgress({ phase, seats, repDone, repTotal, viaWorker: false });
      });
      if (phase !== 'final') memo.set(seats, res);
      searchCases.push(res);
      log.push(`[${phase}] ${seats} seats -> ${res.passed ? 'PASS' : 'FAIL'}`);
      return res;
    };

    const resN0 = await evalStep(n0, 'seed', cfg.sim.rSearch, searchSeed);
    if (isCancelled()) {
      onDone({ status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log });
      return;
    }

    let passingP: number | null = resN0.passed ? n0 : null;
    let lastTestedEval: CaseEvaluation = resN0;
    if (passingP === null) {
      let cur = n0 + cfg.sim.ascentFirstOffset;
      if (cur > cfg.seats.maxSeatsCap && n0 < cfg.seats.maxSeatsCap) {
        cur = cfg.seats.maxSeatsCap;
      }
      while (cur <= cfg.seats.maxSeatsCap) {
        if (isCancelled()) {
          onDone({ status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log });
          return;
        }
        const r = await evalStep(cur, 'ascend', cfg.sim.rSearch, searchSeed);
        lastTestedEval = r;
        if (r.passed) {
          passingP = cur;
          break;
        }
        const nextCur = cur + cfg.sim.ascentIncrement;
        if (nextCur > cfg.seats.maxSeatsCap && cur < cfg.seats.maxSeatsCap) {
          cur = cfg.seats.maxSeatsCap;
        } else {
          cur = nextCur;
        }
      }
    }

    if (passingP === null) {
      const diag = buildInfeasibleDiagnostic(lastTestedEval, cfg);
      log.push(diag.message);
      onDone({ status: 'INFEASIBLE', message: diag.message, n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log, infeasibleWorstSlots: diag.worstSlots });
      return;
    }

    let bestN = passingP;
    for (let c = passingP - 1; c >= 1; c--) {
      if (isCancelled()) {
        onDone({ status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log });
        return;
      }
      const r = await evalStep(c, 'descend', cfg.sim.rSearch, searchSeed);
      if (r.passed) bestN = c;
      else break;
    }

    let finalCase: CaseEvaluation | null = null;
    while (bestN <= cfg.seats.maxSeatsCap) {
      for (let k = 1; k <= cfg.sim.verifyLowerSteps; k++) {
        const low = bestN - k;
        if (low >= 1 && !memo.has(low)) {
          const vr = await evalStep(low, 'verify', cfg.sim.rSearch, searchSeed);
          if (vr.passed) bestN = low;
        }
      }
      const fin = await evalStep(bestN, 'final', cfg.sim.rFinal, finalSeed);
      if (fin.passed) {
        finalCase = fin;
        break;
      }
      lastTestedEval = fin;
      bestN++;
    }

    if (!finalCase) {
      const diag = buildInfeasibleDiagnostic(lastTestedEval, cfg);
      log.push(diag.message);
      onDone({ status: 'INFEASIBLE', message: diag.message, n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log, infeasibleWorstSlots: diag.worstSlots });
      return;
    }

    const requiredProductiveHours = finalCase.roster.totalScheduledHours;
    onDone({
      status: 'COMPLETED',
      message: `Minimum seats verified: ${bestN} seats (${requiredProductiveHours.toFixed(1)} productive hours).`,
      n0,
      totalWorkloadHours: demand.totalWorkloadHours,
      openDays: demand.openDays,
      effectiveDPerDay,
      acceptedSeats: bestN,
      requiredProductiveHours,
      headroomHours: requiredProductiveHours - demand.totalWorkloadHours,
      searchCases,
      finalCase,
      log,
    });
  } catch (err: any) {
    onError(err?.message || 'Simulation failed.');
  }
}

export interface CompareSizingResult {
  poisson: SizingSearchResult;
  random: SizingSearchResult;
}

export function startCompareSizingJob(
  demand: ProcessedDemand,
  cfg: AppConfig,
  onProgress: (p: SearchProgress) => void,
  onDone: (res: CompareSizingResult) => void,
  onError: (err: string) => void
): RunningJob {
  let cancelled = false;
  let worker: Worker | null = null;
  let blobUrl: string | null = null;

  const cleanup = () => {
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
      worker = null;
    }
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
      blobUrl = null;
    }
  };

  const runFallback = () => {
    const cfgPoisson: AppConfig = { ...cfg, randomness: { ...cfg.randomness, arrivalPattern: 'poisson' } };
    runChunkedMainThreadSearch(
      demand,
      cfgPoisson,
      () => cancelled,
      (p) => onProgress({ ...p, phase: `POISSON:${p.phase}` }),
      (poissonRes) => {
        if (cancelled) return;
        const cfgRandom: AppConfig = { ...cfg, randomness: { ...cfg.randomness, arrivalPattern: 'random' } };
        runChunkedMainThreadSearch(
          demand,
          cfgRandom,
          () => cancelled,
          (p) => onProgress({ ...p, phase: `RANDOM:${p.phase}` }),
          (randomRes) => {
            if (!cancelled) onDone({ poisson: poissonRes, random: randomRes });
          },
          onError
        );
      },
      onError
    );
  };

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const blob = new Blob([WORKER_BUNDLE_CODE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);

      worker.onmessage = (e: MessageEvent) => {
        if (cancelled) return;
        const msg = e.data;
        if (!msg) return;
        if (msg.type === 'progress') {
          onProgress({ ...msg.info, viaWorker: true });
        } else if (msg.type === 'compare_done') {
          cleanup();
          onDone({ poisson: msg.poisson, random: msg.random });
        } else if (msg.type === 'worker_error') {
          cleanup();
          onError(msg.message || 'Compare worker failed.');
        }
      };

      worker.onerror = () => {
        cleanup();
        if (!cancelled) runFallback();
      };

      worker.postMessage({ type: 'run_compare', demand, cfg });

      return {
        cancel: () => {
          cancelled = true;
          if (worker) {
            try {
              worker.postMessage({ type: 'cancel' });
            } catch {
              // ignore
            }
          }
          cleanup();
        },
      };
    } catch {
      cleanup();
    }
  }

  runFallback();
  return {
    cancel: () => {
      cancelled = true;
    },
  };
}

export function startValidationJob(
  params: {
    callsPer30: number;
    ahtSec: number;
    seats: number;
    T: number;
    patienceMode: 'none' | 'hard' | 'exponential';
    patienceSec: number;
    horizonHours: number;
    warmupHours: number;
    replications: number;
    seed: number;
    slotMinutes: number;
    confidenceLevel: number;
  },
  onDone: (resPoisson: StationaryValidationResult, resRandom: StationaryValidationResult) => void,
  onError: (err: string) => void
): RunningJob {
  let cancelled = false;
  let worker: Worker | null = null;
  let blobUrl: string | null = null;

  const cleanup = () => {
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
      worker = null;
    }
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
      blobUrl = null;
    }
  };

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const blob = new Blob([WORKER_BUNDLE_CODE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      worker.onmessage = (e: MessageEvent) => {
        if (cancelled) return;
        const msg = e.data;
        if (msg?.type === 'validation_done') {
          cleanup();
          onDone(msg.resPoisson, msg.resRandom);
        }
      };
      worker.onerror = () => {
        cleanup();
        if (!cancelled) {
          setTimeout(() => {
            try {
              const p = runStationaryValidation({ ...params, arrivalPattern: 'poisson' });
              const r = runStationaryValidation({ ...params, arrivalPattern: 'random' });
              onDone(p, r);
            } catch (err: any) {
              onError(err?.message || 'Validation failed.');
            }
          }, 0);
        }
      };
      worker.postMessage({ type: 'run_validation', params });
      return {
        cancel: () => {
          cancelled = true;
          cleanup();
        },
      };
    } catch {
      cleanup();
    }
  }

  setTimeout(() => {
    if (cancelled) return;
    try {
      const p = runStationaryValidation({ ...params, arrivalPattern: 'poisson' });
      const r = runStationaryValidation({ ...params, arrivalPattern: 'random' });
      onDone(p, r);
    } catch (err: any) {
      onError(err?.message || 'Validation failed.');
    }
  }, 0);

  return {
    cancel: () => {
      cancelled = true;
    },
  };
}

export function startAgentSimJob(
  demand: ProcessedDemand,
  cfg: AppConfig,
  options: {
    overrideCoverageByWindow?: number[][];
    uploadedRosteredHeadcount?: Array<Array<number | null>>;
    onProgress?: (p: AgentSearchProgress) => void;
  },
  onDone: (res: AgentSimEvaluation) => void,
  onError: (err: string) => void
): RunningJob {
  let cancelled = false;
  let worker: Worker | null = null;
  let blobUrl: string | null = null;

  const cleanup = () => {
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
      worker = null;
    }
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
      blobUrl = null;
    }
  };

  const runMainFallback = () => {
    setTimeout(() => {
      if (cancelled) return;
      try {
        let lastProg = 0;
        const res = runAgentPoolSearch(demand, cfg, {
          overrideCoverageByWindow: options.overrideCoverageByWindow,
          uploadedRosteredHeadcount: options.uploadedRosteredHeadcount,
          includeWhatIf: true,
          stageLabel: 'Baseline',
          onProgress: (info) => {
            const now = Date.now();
            if (now - lastProg >= (cfg.sim.progressIntervalMs || 150) || info.repDone === info.repTotal) {
              lastProg = now;
              options.onProgress?.({ ...info, viaWorker: false });
            }
          },
          shouldCancel: () => cancelled,
        });
        if (!cancelled) onDone(res);
      } catch (err: any) {
        if (!cancelled) onError(err?.message || 'Agent simulation failed.');
      }
    }, 0);
  };

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const blob = new Blob([WORKER_BUNDLE_CODE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      worker.onmessage = (e: MessageEvent) => {
        if (cancelled) return;
        const msg = e.data;
        if (!msg) return;
        if (msg.type === 'agent_progress') {
          options.onProgress?.({ ...msg.info, viaWorker: true });
        } else if (msg.type === 'agent_done') {
          cleanup();
          onDone(msg.result);
        } else if (msg.type === 'worker_error') {
          cleanup();
          onError(msg.message || 'Agent simulation failed.');
        }
      };
      worker.onerror = (ev: ErrorEvent) => {
        cleanup();
        if (!cancelled) {
          // If bundle error, still allow fallback attempt, which will report exact error via onError if it throws
          void ev;
          runMainFallback();
        }
      };
      worker.postMessage({
        type: 'run_agent_sim',
        demand,
        cfg,
        overrideCoverageByWindow: options.overrideCoverageByWindow,
        uploadedRosteredHeadcount: options.uploadedRosteredHeadcount,
      });
      return {
        cancel: () => {
          cancelled = true;
          if (worker) {
            try {
              worker.postMessage({ type: 'cancel' });
            } catch {
              // ignore
            }
          }
          cleanup();
        },
      };
    } catch {
      cleanup();
    }
  }

  runMainFallback();

  return {
    cancel: () => {
      cancelled = true;
    },
  };
}
