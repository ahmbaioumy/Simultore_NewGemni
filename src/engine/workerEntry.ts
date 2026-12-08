// Web Worker entry point (bundled to an inline string for Blob Web Worker execution)
import { runAgentPoolSearch } from './agentSimulator';
import { AppConfig } from './config';
import { ProcessedDemand } from './csvCalendar';
import {
  CaseEvaluation,
  evaluateSeatCount,
  runMinimumSeatSearch,
  runStationaryValidation,
  SizingSearchResult,
} from './simulator';

let cancelled = false;

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  if (msg.type === 'cancel') {
    cancelled = true;
    return;
  }

  try {
    if (msg.type === 'run_search') {
      cancelled = false;
      const { demand, cfg } = msg as { demand: ProcessedDemand; cfg: AppConfig };
      let lastProgress = 0;
      const result: SizingSearchResult = runMinimumSeatSearch(
        demand,
        cfg,
        (info) => {
          const now = Date.now();
          if (now - lastProgress >= (cfg.sim.progressIntervalMs || 150) || info.repDone === info.repTotal) {
            lastProgress = now;
            (self as any).postMessage({ type: 'progress', info });
          }
        },
        () => cancelled
      );
      (self as any).postMessage({ type: 'search_done', result });
    } else if (msg.type === 'run_compare') {
      cancelled = false;
      const { demand, cfg } = msg as { demand: ProcessedDemand; cfg: AppConfig };
      let lastProgress = 0;
      const mkProgress = (label: string) => (info: { phase: string; seats: number; repDone: number; repTotal: number }) => {
        const now = Date.now();
        if (now - lastProgress >= (cfg.sim.progressIntervalMs || 150) || info.repDone === info.repTotal) {
          lastProgress = now;
          (self as any).postMessage({
            type: 'progress',
            info: { ...info, phase: `${label}:${info.phase}` },
          });
        }
      };
      const cfgPoisson: AppConfig = { ...cfg, randomness: { ...cfg.randomness, arrivalPattern: 'poisson' } };
      const poisson = runMinimumSeatSearch(demand, cfgPoisson, mkProgress('POISSON'), () => cancelled);
      if (cancelled) {
        (self as any).postMessage({ type: 'compare_done', poisson, random: poisson });
        return;
      }
      const cfgRandom: AppConfig = { ...cfg, randomness: { ...cfg.randomness, arrivalPattern: 'random' } };
      const random = runMinimumSeatSearch(demand, cfgRandom, mkProgress('RANDOM'), () => cancelled);
      (self as any).postMessage({ type: 'compare_done', poisson, random });
    } else if (msg.type === 'run_agent_sim') {
      cancelled = false;
      const { demand, cfg, overrideCoverageByWindow, uploadedRosteredHeadcount } = msg as {
        demand: ProcessedDemand;
        cfg: AppConfig;
        overrideCoverageByWindow?: number[][];
        uploadedRosteredHeadcount?: Array<Array<number | null>>;
      };
      let lastProgress = 0;
      const result = runAgentPoolSearch(demand, cfg, {
        overrideCoverageByWindow,
        uploadedRosteredHeadcount,
        includeWhatIf: true,
        stageLabel: 'Baseline',
        onProgress: (info) => {
          const now = Date.now();
          if (now - lastProgress >= (cfg.sim.progressIntervalMs || 150) || info.repDone === info.repTotal) {
            lastProgress = now;
            (self as any).postMessage({ type: 'agent_progress', info });
          }
        },
        shouldCancel: () => cancelled,
      });
      (self as any).postMessage({ type: 'agent_done', result });
    } else if (msg.type === 'run_validation') {
      cancelled = false;
      const { params } = msg;
      const resPoisson = runStationaryValidation({ ...params, arrivalPattern: 'poisson' });
      (self as any).postMessage({ type: 'progress', info: { phase: 'validation', seats: params.seats, repDone: 1, repTotal: 2 } });
      const resRandom = runStationaryValidation({ ...params, arrivalPattern: 'random' });
      (self as any).postMessage({ type: 'validation_done', resPoisson, resRandom });
    } else if (msg.type === 'eval_single') {
      cancelled = false;
      const { demand, seats, cfg, replications, seedBase, phase } = msg;
      const res: CaseEvaluation = evaluateSeatCount(demand, seats, cfg, replications, seedBase, phase);
      (self as any).postMessage({ type: 'eval_done', res });
    }
  } catch (err: any) {
    (self as any).postMessage({
      type: 'worker_error',
      jobType: msg?.type,
      message: err?.message || String(err) || 'Worker execution failed.',
    });
  }
};
