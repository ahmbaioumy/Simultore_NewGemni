// Sections 4, 6, 8, 9, 9A, 10: Event-Driven Discrete-Event Queue Simulator,
// Typed-Array Call Store, Binary Min-Heap, Replication Aggregator, and Minimum-Seat Finder.

import { AppConfig } from './config';
import { ProcessedDemand, WindowInstance, formatMinHHMM, formatTimeSecHMS } from './csvCalendar';
import { erlangA, erlangASAAll, erlangAgentsExact, erlangC, erlangSL, studentTQuantile } from './erlang';
import { makeRng, sampleExponential, sampleHandleTime, samplePoisson } from './prng';
import {
  EdgeEffectHandlingSummary,
  RosterResult,
  SeatShiftBlock,
  buildGreedyRoster,
  compute247EdgeTrim,
  computeContiguous247Flags,
  computeMinFloorSeatsLowerBound,
  getEligibleStartModMinSet,
} from './roster';

export const OUTCOME_PENDING = 0;
export const OUTCOME_ANSWERED_IN_SLA = 1;
export const OUTCOME_ANSWERED_LATE = 2;
export const OUTCOME_ABANDONED_PATIENCE = 3;
export const OUTCOME_ABANDONED_SHORT = 4;
export const OUTCOME_ABANDONED_AT_CLOSE = 5;

const EV_SERVICE_END = 0;
const EV_SHIFT_END = 1;
const EV_WINDOW_CLOSE = 2;
const EV_SHIFT_START = 3;
const EV_ARRIVAL = 4;
const EV_ABANDON = 5;

export interface CallArrays {
  count: number;
  arrival: Float64Array;
  handle: Float64Array;
  patience: Float64Array;
  slaDeadTime: Float64Array;
  abandonTime: Float64Array;
  answerTime: Float64Array;
  waitTime: Float64Array;
  outcome: Uint8Array;
  seatIndex: Int32Array;
  windowIdx: Int32Array;
  slotIdx: Int32Array;
}

export interface KpiStat {
  mean: number;
  sd: number;
  ciLow: number;
  ciHigh: number;
  min: number;
  max: number;
}

export interface CallTraceRow {
  replication: number;
  date: string;
  interval: string;
  callNumber: number;
  arrivalSec: number;
  arrivalStr: string;
  slaDeadTimeSec: number;
  slaDeadTimeStr: string;
  abandonTimeSec: number;
  abandonTimeStr: string;
  answerTimeSec: number;
  answerTimeStr: string;
  waitSec: number;
  handleSec: number;
  seat: number; // 1-based or 0 if unanswered
  outcome: string;
  inSla: boolean;
}

export interface RepSummary {
  rep: number;
  seed: number;
  offered: number;
  answered: number;
  abandoned: number;
  abandonedPatience: number;
  abandonedShort: number;
  abandonedAtClose: number;
  answeredInSla: number;
  answeredLate: number;
  slaPct: number;
  asaSec: number;
  avgWaitAllSec: number;
  avgAbandonWaitSec: number;
  longestWaitSec: number;
  p90WaitSec: number;
  ansPct: number;
  abandonRatePct: number;
  shortAbandonPct: number;
  staffedSec: number;
  handledSec: number;
  availableSec: number;
  unavailableSec: number;
  occupancyPct: number;
  utilizationPct: number;
  workloadRatioPct: number;
  avgQueue: number;
  maxQueue: number;
  peakSeatsOnShift: number;
  passesAllTargets: boolean;
}

export interface DayAggregated {
  windowIndex: number;
  dateStr: string;
  displayDate: string;
  weekdayLabel: string;
  seats: number;
  offered: KpiStat;
  answered: KpiStat;
  abandoned: KpiStat;
  abandonedPatience: KpiStat;
  abandonedAtClose: KpiStat;
  slaPct: KpiStat;
  asaSec: KpiStat;
  ansPct: KpiStat;
  abandonRatePct: KpiStat;
  occupancyPct: KpiStat;
  utilizationPct: KpiStat;
  longestWaitSec: KpiStat;
  avgQueue: KpiStat;
  maxQueue: KpiStat;
  passesDailyFloor: boolean;
}

export interface IntervalAggregated {
  windowIndex: number;
  slotIndex: number;
  dateStr: string;
  displayDate: string;
  intervalLabel: string;
  coverage: number;
  plannedVol: number;
  plannedAht: number;
  offered: KpiStat;
  answered: KpiStat;
  abandoned: KpiStat;
  slaPct: KpiStat;
  asaSec: KpiStat;
  ansPct: KpiStat;
  abandonRatePct: KpiStat;
  occupancyPct: KpiStat;
  utilizationPct: KpiStat;
  longestWaitSec: KpiStat;
  avgQueue: KpiStat;
  maxQueue: KpiStat;
  pooledOffered: number;
  pooledAnswered: number;
  pooledInSla: number;
  pooledSlaPct: number;
  pooledAnsPct: number;
  pooledAsaSec: number;
  qualifiesForFloor: boolean;
  passesIntervalFloor: boolean;
  edgeExcluded?: boolean;
}

export interface InfeasibleSlotDetail {
  date: string;
  interval: string;
  pooledSlaPct: number;
  floorSlaPct: number;
  pooledAnsPct: number;
  floorAnsPct: number;
  pooledAsaSec: number;
  offeredMean: number;
  pooledOffered: number;
  pooledAnswered: number;
  pooledInSla: number;
  coverage: number;
  qualifiesForFloor: boolean;
  reason: string;
}

export interface SeatDayAggregated {
  seatIndex: number; // 0-based
  seatLabel: string;
  windowIndex: number;
  dateStr: string;
  displayDate: string;
  weekdayLabel: string;
  startTimeStr: string;
  endTimeStr: string;
  scheduledHours: number;
  callsHandled: KpiStat;
  handleHours: KpiStat;
  availableHours: KpiStat;
  unavailableHours: KpiStat;
  occupancyPct: KpiStat;
  utilizationPct: KpiStat;
  auditOk: boolean;
}

export interface SeatSummaryAggregated {
  seatIndex: number;
  seatLabel: string;
  daysWorked: number;
  scheduledHours: number;
  callsHandled: KpiStat;
  handleHours: KpiStat;
  availableHours: KpiStat;
  unavailableHours: KpiStat;
  occupancyPct: KpiStat;
  utilizationPct: KpiStat;
}

export interface TargetCheckDetail {
  level: 'Overall' | 'Daily Floor' | 'Interval Floor';
  metric: 'SLA %' | 'ASA (s)' | 'Ans %' | 'Min Floor Seats';
  targetDesc: string;
  achievedMean: number;
  ciLow: number;
  ciHigh: number;
  slack: number;       // Positive = passing margin, negative = shortfall
  normSlack: number;   // Normalized slack for binding target comparison
  passed: boolean;
  isBinding: boolean;
  note?: string;
}

export interface CaseEvaluation {
  seats: number;
  phase: 'seed' | 'ascend' | 'descend' | 'verify' | 'final';
  replications: number;
  seedBase: number;
  runtimeMs: number;
  roster: RosterResult;
  passed: boolean;
  auditPassed: boolean;
  targetChecks: TargetCheckDetail[];
  bindingTargetLabel: string;
  overall: {
    offered: KpiStat;
    answered: KpiStat;
    abandoned: KpiStat;
    abandonedPatience: KpiStat;
    abandonedShort: KpiStat;
    abandonedAtClose: KpiStat;
    slaPct: KpiStat;
    asaSec: KpiStat;
    avgWaitAllSec: KpiStat;
    avgAbandonWaitSec: KpiStat;
    longestWaitSec: KpiStat;
    p90WaitSec: KpiStat;
    ansPct: KpiStat;
    abandonRatePct: KpiStat;
    shortAbandonPct: KpiStat;
    staffedSec: KpiStat;
    handledSec: KpiStat;
    availableSec: KpiStat;
    unavailableSec: KpiStat;
    occupancyPct: KpiStat;
    utilizationPct: KpiStat;
    workloadRatioPct: KpiStat;
    avgQueue: KpiStat;
    maxQueue: KpiStat;
    peakSeatsOnShift: KpiStat;
  };
  repSummaries: RepSummary[];
  byDay: DayAggregated[];
  byInterval: IntervalAggregated[];
  seatRoster: SeatDayAggregated[];
  seatSummary: SeatSummaryAggregated[];
  callTraceRep: number;
  callTrace: CallTraceRow[];
  intervalFloorQualifyingCount: number;
  intervalFloorPassingCount: number;
  intervalFloorPassSharePct: number;
  edgeEffectHandling?: EdgeEffectHandlingSummary;
}

export interface SizingSearchResult {
  status: 'COMPLETED' | 'INFEASIBLE' | 'INVALID_AUDIT' | 'CANCELLED';
  message: string;
  n0: number;
  totalWorkloadHours: number;
  openDays: number;
  effectiveDPerDay: number;
  acceptedSeats: number | null;
  requiredProductiveHours: number;
  headroomHours: number;
  searchCases: CaseEvaluation[];
  finalCase: CaseEvaluation | null;
  log: string[];
  infeasibleWorstSlots?: InfeasibleSlotDetail[];
}

export interface ErlangPerfectShapeSummary {
  perSlotIntDailySeats: number;
  perSlotFracDailySeats: number;
  totalErlangIntSeatHours: number;
  totalErlangFracSeatHours: number;
}

export function computeErlangPerfectRosterSeats(
  demand: ProcessedDemand,
  cfg: AppConfig
): ErlangPerfectShapeSummary {
  const slotHrs = cfg.slotMinutes / 60;
  const D = Math.max(0.5, cfg.seats.productiveHoursPerDay);
  const openDays = Math.max(1, demand.openDays);
  const targetSl = cfg.targets.sla.enabled ? cfg.targets.sla.pct / 100 : 0.8;
  const T = Math.max(1, cfg.targets.sla.thresholdSec);
  const minFloor = cfg.calendar.minCoverageEnabled ? Math.max(0, Math.round(cfg.calendar.minCoverageSeats)) : 0;

  let sumIntHrs = 0;
  let sumFracHrs = 0;
  for (const w of demand.windows) {
    for (let s = 0; s < w.slotCount; s++) {
      const vol = w.slotVol[s];
      const aht = w.slotAht[s] || 1;
      const A = (vol * aht) / Math.max(1, demand.slotSeconds);
      const ea = A > 0 ? erlangAgentsExact(A, aht, T, targetSl) : { agents: 0, fracAgents: 0 };
      sumIntHrs += Math.max(minFloor, ea.agents) * slotHrs;
      sumFracHrs += Math.max(minFloor, ea.fracAgents) * slotHrs;
    }
  }
  return {
    perSlotIntDailySeats: sumIntHrs / (openDays * D),
    perSlotFracDailySeats: sumFracHrs / (openDays * D),
    totalErlangIntSeatHours: sumIntHrs,
    totalErlangFracSeatHours: sumFracHrs,
  };
}

function isoToDayNum(iso: string): number {
  return Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000);
}

// Section 4: Generate typed arrays for one replication using Common Random Numbers
export function generateReplicationCalls(
  demand: ProcessedDemand,
  cfg: AppConfig,
  rep: number,
  baseSeed: number,
  epochDayNum: number
): CallArrays {
  const slotSec = demand.slotSeconds;
  const slotMin = cfg.slotMinutes;
  const T = cfg.targets.sla.thresholdSec;
  const patienceMode = cfg.targets.patience.mode;
  const P = cfg.targets.patience.meanOrCutoffSec;
  const arrivalPattern = cfg.randomness.arrivalPattern;
  const ahtDist = cfg.randomness.ahtDist;
  const ahtCV = cfg.randomness.ahtCV;
  const roundingMode = cfg.randomness.volumeRounding;

  // First pass: determine call counts per slot
  const slotCounts: number[][] = [];
  let totalCalls = 0;

  for (let wi = 0; wi < demand.windows.length; wi++) {
    const w = demand.windows[wi];
    const counts = new Array<number>(w.slotCount).fill(0);
    for (let s = 0; s < w.slotCount; s++) {
      const v = w.slotVol[s];
      if (v <= 0) continue;
      let n = 0;
      if (arrivalPattern === 'poisson') {
        const rng = makeRng(baseSeed, rep, wi, s, 0, 0);
        n = samplePoisson(rng, v);
      } else {
        if (roundingMode === 'floor') {
          n = Math.floor(v);
        } else if (roundingMode === 'round') {
          n = Math.round(v);
        } else {
          const fl = Math.floor(v);
          const frac = v - fl;
          if (frac === 0) {
            n = fl;
          } else {
            const rng = makeRng(baseSeed, rep, wi, s, 0, 0);
            n = fl + (rng() < frac ? 1 : 0);
          }
        }
      }
      counts[s] = n;
      totalCalls += n;
    }
    slotCounts.push(counts);
  }

  const arrival = new Float64Array(totalCalls);
  const handle = new Float64Array(totalCalls);
  const patience = new Float64Array(totalCalls);
  const slaDeadTime = new Float64Array(totalCalls);
  const abandonTime = new Float64Array(totalCalls);
  const answerTime = new Float64Array(totalCalls);
  const waitTime = new Float64Array(totalCalls);
  const outcome = new Uint8Array(totalCalls);
  const seatIndex = new Int32Array(totalCalls).fill(-1);
  const windowIdx = new Int32Array(totalCalls);
  const slotIdx = new Int32Array(totalCalls);

  let ptr = 0;
  for (let wi = 0; wi < demand.windows.length; wi++) {
    const w = demand.windows[wi];
    const openDayNum = isoToDayNum(w.dateStr);
    const dayBaseSec = (openDayNum - epochDayNum) * 86400;

    for (let s = 0; s < w.slotCount; s++) {
      const n = slotCounts[wi][s];
      if (n <= 0) continue;

      const slotStartSec = dayBaseSec + (w.openMin + s * slotMin) * 60;
      const ahtMean = w.slotAht[s];

      // Section 4.2 & 4.3: offsets
      const offsets = new Float64Array(n);
      if (arrivalPattern === 'evenly_spaced') {
        for (let i = 0; i < n; i++) {
          offsets[i] = ((i + 0.5) * slotSec) / n;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const rngArr = makeRng(baseSeed, rep, wi, s, i, 1);
          offsets[i] = rngArr() * slotSec;
        }
        offsets.sort();
      }

      for (let i = 0; i < n; i++) {
        const arr = slotStartSec + offsets[i];
        const rngH = makeRng(baseSeed, rep, wi, s, i, 2);
        const h = sampleHandleTime(rngH, ahtMean, ahtDist, ahtCV);

        let pat = Infinity;
        if (patienceMode === 'hard') {
          pat = P;
        } else if (patienceMode === 'exponential') {
          const rngP = makeRng(baseSeed, rep, wi, s, i, 3);
          pat = sampleExponential(rngP, P);
        }

        arrival[ptr] = arr;
        handle[ptr] = h;
        patience[ptr] = pat;
        slaDeadTime[ptr] = arr + T;
        abandonTime[ptr] = isFinite(pat) ? arr + pat : Infinity;
        answerTime[ptr] = -1;
        waitTime[ptr] = 0;
        outcome[ptr] = OUTCOME_PENDING;
        windowIdx[ptr] = wi;
        slotIdx[ptr] = s;
        ptr++;
      }
    }
  }

  return {
    count: totalCalls,
    arrival,
    handle,
    patience,
    slaDeadTime,
    abandonTime,
    answerTime,
    waitTime,
    outcome,
    seatIndex,
    windowIdx,
    slotIdx,
  };
}

// Binary Min-Heap with typed arrays for zero-GC event scheduling
class EventHeap {
  private size = 0;
  private cap: number;
  private time: Float64Array;
  private type: Uint8Array;
  private target: Int32Array;
  private seq: Int32Array;
  private nextSeq = 0;

  constructor(initialCap = 4096) {
    this.cap = Math.max(64, initialCap);
    this.time = new Float64Array(this.cap);
    this.type = new Uint8Array(this.cap);
    this.target = new Int32Array(this.cap);
    this.seq = new Int32Array(this.cap);
  }

  private grow() {
    const newCap = this.cap * 2;
    const t = new Float64Array(newCap);
    t.set(this.time);
    const ty = new Uint8Array(newCap);
    ty.set(this.type);
    const tg = new Int32Array(newCap);
    tg.set(this.target);
    const sq = new Int32Array(newCap);
    sq.set(this.seq);
    this.time = t;
    this.type = ty;
    this.target = tg;
    this.seq = sq;
    this.cap = newCap;
  }

  private less(i: number, j: number): boolean {
    const ti = this.time[i];
    const tj = this.time[j];
    if (ti !== tj) return ti < tj;
    const tyi = this.type[i];
    const tyj = this.type[j];
    if (tyi !== tyj) return tyi < tyj;
    return this.seq[i] < this.seq[j];
  }

  private swap(i: number, j: number) {
    const tt = this.time[i];
    this.time[i] = this.time[j];
    this.time[j] = tt;
    const tty = this.type[i];
    this.type[i] = this.type[j];
    this.type[j] = tty;
    const ttg = this.target[i];
    this.target[i] = this.target[j];
    this.target[j] = ttg;
    const tsq = this.seq[i];
    this.seq[i] = this.seq[j];
    this.seq[j] = tsq;
  }

  push(time: number, type: number, target: number) {
    if (this.size >= this.cap) this.grow();
    let idx = this.size++;
    this.time[idx] = time;
    this.type[idx] = type;
    this.target[idx] = target;
    this.seq[idx] = this.nextSeq++;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.less(idx, parent)) {
        this.swap(idx, parent);
        idx = parent;
      } else {
        break;
      }
    }
  }

  pop(): { time: number; type: number; target: number } | null {
    if (this.size === 0) return null;
    const out = { time: this.time[0], type: this.type[0], target: this.target[0] };
    this.size--;
    if (this.size > 0) {
      this.time[0] = this.time[this.size];
      this.type[0] = this.type[this.size];
      this.target[0] = this.target[this.size];
      this.seq[0] = this.seq[this.size];
      let idx = 0;
      const half = this.size >> 1;
      while (idx < half) {
        let best = (idx << 1) + 1;
        const right = best + 1;
        if (right < this.size && this.less(right, best)) best = right;
        if (this.less(best, idx)) {
          this.swap(idx, best);
          idx = best;
        } else {
          break;
        }
      }
    }
    return out;
  }

  isEmpty(): boolean {
    return this.size === 0;
  }
}

interface SimSingleRepOutput {
  repSummary: RepSummary;
  dayOffered: Int32Array;
  dayAnswered: Int32Array;
  dayAbandoned: Int32Array;
  dayAbandonedPatience: Int32Array;
  dayAbandonedAtClose: Int32Array;
  dayInSla: Int32Array;
  daySlaDenom: Int32Array;
  dayAsaSum: Float64Array;
  dayAsaCount: Int32Array;
  dayLongestWait: Float64Array;
  dayStaffedSec: Float64Array;
  dayHandledSec: Float64Array;
  dayAvailableSec: Float64Array;
  dayUnavailableSec: Float64Array;
  dayQueueArea: Float64Array;
  dayMaxQueue: Int32Array;

  slotOffered: Float64Array;
  slotAnswered: Float64Array;
  slotAbandoned: Float64Array;
  slotInSla: Float64Array;
  slotSlaDenom: Float64Array;
  slotAsaSum: Float64Array;
  slotAsaCount: Float64Array;
  slotLongestWait: Float64Array;
  slotHandledSec: Float64Array;
  slotAvailableSec: Float64Array;
  slotUnavailableSec: Float64Array;
  slotStaffedSec: Float64Array;
  slotQueueArea: Float64Array;
  slotMaxQueue: Int32Array;

  seatDayCalls: Int32Array;
  seatDayHandled: Float64Array;
  seatDayAvailable: Float64Array;
  seatDayUnavailable: Float64Array;
  calls?: CallArrays;
}

// Section 6: Exact single-replication Discrete Event Simulator
export function simulateSingleReplication(
  demand: ProcessedDemand,
  roster: RosterResult,
  cfg: AppConfig,
  rep: number,
  baseSeed: number,
  retainCalls: boolean
): SimSingleRepOutput {
  const N = roster.seats;
  const W = demand.windows.length;
  const slotSec = demand.slotSeconds;
  const slotMin = cfg.slotMinutes;
  const T = cfg.targets.sla.thresholdSec;
  const shortAbandonSec = cfg.sim.shortAbandonSeconds;
  const includeAbandInAsa = cfg.targets.asa.includeAbandonedWaits;
  const slaDenomMode = cfg.sim.slaDenominator;
  const pickRule = cfg.sim.idleSeatPickRule;
  const deprioritisePast = cfg.sim.deprioritisePastDeadTime;

  const contToNext = computeContiguous247Flags(demand.windows);

  // Map window start/end seconds and global slot offsets
  const winStartSec = new Float64Array(W);
  const winEndSec = new Float64Array(W);
  const winSlotOffset = new Int32Array(W);
  let totalSlots = 0;
  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    const openDayNum = isoToDayNum(w.dateStr);
    const dayBase = (openDayNum - roster.epochDayNum) * 86400;
    winStartSec[wi] = dayBase + w.openMin * 60;
    winEndSec[wi] = dayBase + w.closeMin * 60;
    winSlotOffset[wi] = totalSlots;
    totalSlots += w.slotCount;
  }

  const calls = generateReplicationCalls(demand, cfg, rep, baseSeed, roster.epochDayNum);
  const numCalls = calls.count;

  // Per-day, per-slot, and per-seat-day accumulators
  const dayOffered = new Int32Array(W);
  const dayAnswered = new Int32Array(W);
  const dayAbandoned = new Int32Array(W);
  const dayAbandonedPatience = new Int32Array(W);
  const dayAbandonedAtClose = new Int32Array(W);
  const dayInSla = new Int32Array(W);
  const daySlaDenom = new Int32Array(W);
  const dayAsaSum = new Float64Array(W);
  const dayAsaCount = new Int32Array(W);
  const dayLongestWait = new Float64Array(W);
  const dayStaffedSec = new Float64Array(W);
  const dayHandledSec = new Float64Array(W);
  const dayAvailableSec = new Float64Array(W);
  const dayUnavailableSec = new Float64Array(W);
  const dayQueueArea = new Float64Array(W);
  const dayMaxQueue = new Int32Array(W);

  const slotOffered = new Float64Array(totalSlots);
  const slotAnswered = new Float64Array(totalSlots);
  const slotAbandoned = new Float64Array(totalSlots);
  const slotInSla = new Float64Array(totalSlots);
  const slotSlaDenom = new Float64Array(totalSlots);
  const slotAsaSum = new Float64Array(totalSlots);
  const slotAsaCount = new Float64Array(totalSlots);
  const slotLongestWait = new Float64Array(totalSlots);
  const slotHandledSec = new Float64Array(totalSlots);
  const slotAvailableSec = new Float64Array(totalSlots);
  const slotUnavailableSec = new Float64Array(totalSlots);
  const slotStaffedSec = new Float64Array(totalSlots);
  const slotQueueArea = new Float64Array(totalSlots);
  const slotMaxQueue = new Int32Array(totalSlots);

  const seatDayCalls = new Int32Array(N * W);
  const seatDayHandled = new Float64Array(N * W);
  const seatDayAvailable = new Float64Array(N * W);
  const seatDayUnavailable = new Float64Array(N * W);

  // Precompute slotStaffedSec & dayStaffedSec from roster
  for (let wi = 0; wi < W; wi++) {
    const cov = roster.coverageByWindow[wi];
    const off = winSlotOffset[wi];
    let dStaff = 0;
    for (let s = 0; s < cov.length; s++) {
      const ss = cov[s] * slotSec;
      slotStaffedSec[off + s] = ss;
      dStaff += ss;
    }
    dayStaffedSec[wi] = dStaff;
  }

  // Helper: split [t1, t2] across window wi (and any subsequent contiguous windows)
  const addTimeInterval = (
    blockWi: number,
    seatIdx: number,
    t1: number,
    t2: number,
    kind: 'H' | 'V' | 'U'
  ) => {
    if (t2 <= t1 + 1e-12) return;
    const dur = t2 - t1;
    const sdIdx = seatIdx * W + blockWi;
    if (kind === 'H') {
      seatDayHandled[sdIdx] += dur;
    } else if (kind === 'V') {
      seatDayAvailable[sdIdx] += dur;
    } else {
      seatDayUnavailable[sdIdx] += dur;
    }

    let wIdx = blockWi;
    let cur = t1;
    while (cur < t2 - 1e-12 && wIdx < W) {
      const ws = winStartSec[wIdx];
      const we = winEndSec[wIdx];
      if (cur >= we - 1e-12) {
        wIdx++;
        continue;
      }
      const winEndT = t2 < we ? t2 : we;
      const winDur = winEndT - cur;
      if (winDur > 0) {
        if (kind === 'H') dayHandledSec[wIdx] += winDur;
        else if (kind === 'V') dayAvailableSec[wIdx] += winDur;
        else dayUnavailableSec[wIdx] += winDur;

        const wSlotCount = demand.windows[wIdx].slotCount;
        const off = winSlotOffset[wIdx];
        let sIdx = Math.floor((cur - ws) / slotSec);
        if (sIdx < 0) sIdx = 0;
        let sCur = cur;
        while (sCur < winEndT - 1e-12 && sIdx < wSlotCount) {
          const slotEnd = ws + (sIdx + 1) * slotSec;
          const segEnd = winEndT < slotEnd ? winEndT : slotEnd;
          const segDur = segEnd - sCur;
          if (segDur > 0) {
            if (kind === 'H') slotHandledSec[off + sIdx] += segDur;
            else if (kind === 'V') slotAvailableSec[off + sIdx] += segDur;
            else slotUnavailableSec[off + sIdx] += segDur;
          }
          sCur = segEnd;
          sIdx++;
        }
      }
      cur = winEndT;
      wIdx++;
    }
  };

  // Doubly-linked list FIFO queue over typed arrays
  const qPrev = new Int32Array(numCalls).fill(-1);
  const qNext = new Int32Array(numCalls).fill(-1);
  const qInQueue = new Uint8Array(numCalls);
  let qHead = -1;
  let qTail = -1;
  let qLen = 0;

  const enqueue = (c: number) => {
    qInQueue[c] = 1;
    qPrev[c] = qTail;
    qNext[c] = -1;
    if (qTail >= 0) qNext[qTail] = c;
    else qHead = c;
    qTail = c;
    qLen++;
  };

  const removeFromQueue = (c: number) => {
    if (!qInQueue[c]) return;
    qInQueue[c] = 0;
    const p = qPrev[c];
    const n = qNext[c];
    if (p >= 0) qNext[p] = n;
    else qHead = n;
    if (n >= 0) qPrev[n] = p;
    else qTail = p;
    qPrev[c] = -1;
    qNext[c] = -1;
    qLen--;
  };

  const pickHeadCall = (now: number): number => {
    if (!deprioritisePast || qHead < 0) return qHead;
    // Optional non-Erlang behavior: prefer calls still within SLA dead time
    let cur = qHead;
    while (cur >= 0) {
      if (now <= calls.slaDeadTime[cur]) return cur;
      cur = qNext[cur];
    }
    return qHead;
  };

  // Precompute continuous shift chains across 24/7 midnight boundaries
  const B = roster.blocks.length;
  const nextContBlockIdx = new Int32Array(B).fill(-1);
  const isContContinuation = new Uint8Array(B);
  const blockChainEndSec = new Float64Array(B);
  const blockChainEndIsContMidnight = new Uint8Array(B);
  const blockPosInSeatIdx = new Int32Array(B);

  const blocksBySeatIdx: number[][] = Array.from({ length: N }, () => []);
  for (let bi = 0; bi < B; bi++) {
    blocksBySeatIdx[roster.blocks[bi].seatIndex].push(bi);
  }
  const isAtContMidnightEnd = (endSec: number, startWi: number): boolean => {
    for (let wi = startWi; wi < W; wi++) {
      if (contToNext[wi] === 1 && Math.abs(endSec - winEndSec[wi]) < 1e-6) return true;
      if (winEndSec[wi] > endSec + 1e-6) break;
    }
    return false;
  };
  for (let s = 0; s < N; s++) {
    const list = blocksBySeatIdx[s];
    list.sort((a, b) => roster.blocks[a].startSec - roster.blocks[b].startSec);
    for (let i = 0; i < list.length; i++) {
      blockPosInSeatIdx[list[i]] = i;
    }
    for (let i = 0; i < list.length - 1; i++) {
      const bi = list[i];
      const biNext = list[i + 1];
      const b = roster.blocks[bi];
      const bNext = roster.blocks[biNext];
      if (Math.abs(bNext.startSec - b.endSec) < 1e-6 && isAtContMidnightEnd(b.endSec, b.windowIndex)) {
        nextContBlockIdx[bi] = biNext;
        isContContinuation[biNext] = 1;
      }
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const bi = list[i];
      const nxt = nextContBlockIdx[bi];
      if (nxt >= 0) {
        blockChainEndSec[bi] = blockChainEndSec[nxt];
        blockChainEndIsContMidnight[bi] = blockChainEndIsContMidnight[nxt];
      } else {
        const b = roster.blocks[bi];
        blockChainEndSec[bi] = b.endSec;
        blockChainEndIsContMidnight[bi] = isAtContMidnightEnd(b.endSec, b.windowIndex) ? 1 : 0;
      }
    }
  }

  // Seat state
  const seatOnShift = new Uint8Array(N);
  const seatBusy = new Uint8Array(N);
  const seatIdleSince = new Float64Array(N);
  const seatBlockedSince = new Float64Array(N).fill(-1);
  const seatShiftEnd = new Float64Array(N);
  const seatWinIdx = new Int32Array(N).fill(-1);
  const seatBlockIdx = new Int32Array(N).fill(-1);
  const seatEndIsContMidnight = new Uint8Array(N);
  let currentSeatsOnShift = 0;
  let peakSeatsOnShift = 0;

  // Build EventHeap
  const heap = new EventHeap(numCalls + B * 2 + W + 64);

  // Schedule shift blocks (store block index in target; skip EV_SHIFT_END when continuing across 24:00)
  for (let bi = 0; bi < B; bi++) {
    const b = roster.blocks[bi];
    heap.push(b.startSec, EV_SHIFT_START, bi);
    if (nextContBlockIdx[bi] < 0) {
      heap.push(b.endSec, EV_SHIFT_END, bi);
    }
  }

  // Schedule window closes only where next day is NOT continuously open 00:00-24:00
  for (let wi = 0; wi < W; wi++) {
    if (!contToNext[wi]) {
      heap.push(winEndSec[wi], EV_WINDOW_CLOSE, wi);
    }
  }

  // Schedule all arrivals (already sorted per slot, push all)
  for (let c = 0; c < numCalls; c++) {
    heap.push(calls.arrival[c], EV_ARRIVAL, c);
  }

  // Queue integral state per active window
  let activeWinIdx = 0;
  let lastQTime = W > 0 ? winStartSec[0] : 0;
  let totalQueueArea = 0;
  let maxQueueOverall = 0;

  const updateQueueIntegral = (now: number) => {
    if (W === 0) return;
    if (now <= lastQTime) return;
    // Advance activeWinIdx if needed
    while (activeWinIdx < W && now > winEndSec[activeWinIdx]) {
      if (lastQTime < winEndSec[activeWinIdx]) {
        const segStart = Math.max(lastQTime, winStartSec[activeWinIdx]);
        const segEnd = winEndSec[activeWinIdx];
        if (segEnd > segStart && qLen > 0) {
          addQueueArea(activeWinIdx, segStart, segEnd, qLen);
        }
        lastQTime = segEnd;
      }
      activeWinIdx++;
      if (activeWinIdx < W && lastQTime < winStartSec[activeWinIdx]) {
        lastQTime = winStartSec[activeWinIdx];
      }
    }
    if (activeWinIdx < W && now > lastQTime) {
      const segStart = Math.max(lastQTime, winStartSec[activeWinIdx]);
      if (now > segStart && qLen > 0) {
        addQueueArea(activeWinIdx, segStart, now, qLen);
      }
      lastQTime = now;
    }
  };

  const addQueueArea = (wi: number, t1: number, t2: number, len: number) => {
    const dur = t2 - t1;
    if (dur <= 0) return;
    totalQueueArea += len * dur;
    dayQueueArea[wi] += len * dur;
    if (len > maxQueueOverall) maxQueueOverall = len;
    if (len > dayMaxQueue[wi]) dayMaxQueue[wi] = len;

    const ws = winStartSec[wi];
    const wSlotCount = demand.windows[wi].slotCount;
    const off = winSlotOffset[wi];
    let sIdx = Math.floor((t1 - ws) / slotSec);
    if (sIdx < 0) sIdx = 0;
    let cur = t1;
    while (cur < t2 - 1e-12 && sIdx < wSlotCount) {
      const slotEnd = ws + (sIdx + 1) * slotSec;
      const segEnd = t2 < slotEnd ? t2 : slotEnd;
      const segDur = segEnd - cur;
      if (segDur > 0) {
        slotQueueArea[off + sIdx] += len * segDur;
        if (len > slotMaxQueue[off + sIdx]) slotMaxQueue[off + sIdx] = len;
      }
      cur = segEnd;
      sIdx++;
    }
  };

  const assignCallToSeat = (c: number, s: number, now: number) => {
    const curBi = seatBlockIdx[s];
    const wi = seatWinIdx[s];
    const idleStart = seatIdleSince[s];
    const blkStart = seatBlockedSince[s];
    if (blkStart >= 0) {
      addTimeInterval(wi, s, idleStart, blkStart, 'V');
      addTimeInterval(wi, s, blkStart, now, 'U');
    } else {
      addTimeInterval(wi, s, idleStart, now, 'V');
    }
    seatBlockedSince[s] = -1;
    seatBusy[s] = 1;

    const h = calls.handle[c];
    const callEnd = now + h;
    const seatList = blocksBySeatIdx[s];
    const startPos = curBi >= 0 ? blockPosInSeatIdx[curBi] : 0;
    for (let p = startPos; p < seatList.length; p++) {
      const bObj = roster.blocks[seatList[p]];
      if (bObj.startSec >= callEnd - 1e-12) break;
      const segS = now > bObj.startSec ? now : bObj.startSec;
      const segE = callEnd < bObj.endSec ? callEnd : bObj.endSec;
      if (segE > segS + 1e-12) {
        addTimeInterval(bObj.windowIndex, s, segS, segE, 'H');
      }
    }
    seatDayCalls[s * W + wi] += 1;

    const wait = now - calls.arrival[c];
    const inSla = wait <= T;
    calls.answerTime[c] = now;
    calls.waitTime[c] = wait;
    calls.seatIndex[c] = s;
    calls.outcome[c] = inSla ? OUTCOME_ANSWERED_IN_SLA : OUTCOME_ANSWERED_LATE;

    heap.push(callEnd, EV_SERVICE_END, s);
  };

  // Section 6: Exact Dispatch Procedure (run after EVERY event: arrival, service end, shift start, abandon)
  const dispatch = (now: number) => {
    while (qLen > 0) {
      const headCall = pickHeadCall(now);
      if (headCall < 0) break;
      const headHandle = calls.handle[headCall];

      let bestSeat = -1;
      let bestIdleSince = Infinity;

      for (let s = 0; s < N; s++) {
        if (!seatOnShift[s] || seatBusy[s]) continue;
        if (now + headHandle <= seatShiftEnd[s] || seatEndIsContMidnight[s]) {
          if (pickRule === 'lowest_index') {
            if (bestSeat < 0) {
              bestSeat = s;
            }
          } else {
            // longest_idle: smallest idleSince, tie lowest index
            if (seatIdleSince[s] < bestIdleSince) {
              bestIdleSince = seatIdleSince[s];
              bestSeat = s;
            }
          }
        } else {
          // Refused by strict-fit rule -> mark blocked from now if not already blocked
          if (seatBlockedSince[s] < 0) {
            seatBlockedSince[s] = now;
          }
        }
      }

      if (bestSeat < 0) break;

      removeFromQueue(headCall);
      assignCallToSeat(headCall, bestSeat, now);
    }
  };

  while (!heap.isEmpty()) {
    const ev = heap.pop()!;
    const now = ev.time;
    updateQueueIntegral(now);

    if (ev.type === EV_SERVICE_END) {
      const s = ev.target;
      seatBusy[s] = 0;
      if (seatOnShift[s]) {
        seatIdleSince[s] = now;
        seatBlockedSince[s] = -1;
      }
      dispatch(now);
    } else if (ev.type === EV_SHIFT_START) {
      const bi = ev.target;
      const b: SeatShiftBlock = roster.blocks[bi];
      const s = b.seatIndex;
      if (isContContinuation[bi]) {
        // Atomic handoff at 24:00 across contiguous 24/7 boundary
        const prevWi = seatWinIdx[s];
        if (!seatBusy[s] && prevWi >= 0) {
          const idleStart = seatIdleSince[s];
          const blkStart = seatBlockedSince[s];
          if (blkStart >= 0) {
            addTimeInterval(prevWi, s, idleStart, blkStart, 'V');
            addTimeInterval(prevWi, s, blkStart, now, 'U');
          } else {
            addTimeInterval(prevWi, s, idleStart, now, 'V');
          }
          seatIdleSince[s] = now;
        }
        seatBlockedSince[s] = -1;
        seatBlockIdx[s] = bi;
        seatWinIdx[s] = b.windowIndex;
        seatShiftEnd[s] = blockChainEndSec[bi];
        seatEndIsContMidnight[s] = blockChainEndIsContMidnight[bi];
        dispatch(now);
      } else {
        seatOnShift[s] = 1;
        if (!seatBusy[s]) {
          seatIdleSince[s] = now;
        }
        seatBlockedSince[s] = -1;
        seatBlockIdx[s] = bi;
        seatShiftEnd[s] = blockChainEndSec[bi];
        seatEndIsContMidnight[s] = blockChainEndIsContMidnight[bi];
        seatWinIdx[s] = b.windowIndex;
        currentSeatsOnShift++;
        if (currentSeatsOnShift > peakSeatsOnShift) peakSeatsOnShift = currentSeatsOnShift;
        dispatch(now);
      }
    } else if (ev.type === EV_ARRIVAL) {
      const c = ev.target;
      const wi = calls.windowIdx[c];
      const sl = calls.slotIdx[c];
      dayOffered[wi]++;
      slotOffered[winSlotOffset[wi] + sl]++;

      // Enqueue or answer immediately via dispatch
      enqueue(c);
      if (qLen > maxQueueOverall) maxQueueOverall = qLen;
      if (qLen > dayMaxQueue[wi]) dayMaxQueue[wi] = qLen;
      const gSlot = winSlotOffset[wi] + sl;
      if (qLen > slotMaxQueue[gSlot]) slotMaxQueue[gSlot] = qLen;

      dispatch(now);

      // If still waiting in queue, schedule ABANDON if finite patience
      if (qInQueue[c] && isFinite(calls.abandonTime[c])) {
        heap.push(calls.abandonTime[c], EV_ABANDON, c);
      }
    } else if (ev.type === EV_ABANDON) {
      const c = ev.target;
      if (qInQueue[c] && calls.outcome[c] === OUTCOME_PENDING) {
        removeFromQueue(c);
        const wait = calls.patience[c];
        calls.waitTime[c] = wait;
        calls.outcome[c] = wait < shortAbandonSec ? OUTCOME_ABANDONED_SHORT : OUTCOME_ABANDONED_PATIENCE;
        // Abandoning head call changes the head, so dispatch MUST run!
        dispatch(now);
      }
    } else if (ev.type === EV_SHIFT_END) {
      const b: SeatShiftBlock = roster.blocks[ev.target];
      const s = b.seatIndex;
      const wi = b.windowIndex;
      if (!seatBusy[s]) {
        const idleStart = seatIdleSince[s];
        const blkStart = seatBlockedSince[s];
        if (blkStart >= 0) {
          addTimeInterval(wi, s, idleStart, blkStart, 'V');
          addTimeInterval(wi, s, blkStart, now, 'U');
        } else {
          addTimeInterval(wi, s, idleStart, now, 'V');
        }
      }
      seatOnShift[s] = 0;
      seatBlockIdx[s] = -1;
      seatBlockedSince[s] = -1;
      seatEndIsContMidnight[s] = 0;
      currentSeatsOnShift--;
    } else if (ev.type === EV_WINDOW_CLOSE) {
      const wi = ev.target;
      const closeTime = winEndSec[wi];
      // Purge all waiting calls in queue as abandonedAtClose
      while (qHead >= 0) {
        const c = qHead;
        removeFromQueue(c);
        calls.waitTime[c] = closeTime - calls.arrival[c];
        calls.outcome[c] = OUTCOME_ABANDONED_AT_CLOSE;
      }
    }
  }

  // Bucket call-based KPIs by arrival window and arrival slot (Section 9A)
  const edgeTrim = compute247EdgeTrim(demand.windows, cfg.slotMinutes);
  const useEdgeTrim = edgeTrim.info.applied;
  const edgeMask = edgeTrim.mask;

  let offered = 0;
  let answered = 0;
  let abandonedPatience = 0;
  let abandonedShort = 0;
  let abandonedAtClose = 0;
  let answeredInSla = 0;
  let answeredLate = 0;
  let abandonedAfterT = 0;
  let sumWaitAnswered = 0;
  let sumWaitAll = 0;
  let sumWaitAband = 0;
  let longestWaitSec = 0;
  const headlineWaits: number[] = [];

  for (let c = 0; c < numCalls; c++) {
    const wi = calls.windowIdx[c];
    const gSlot = winSlotOffset[wi] + calls.slotIdx[c];
    const w = calls.waitTime[c];
    const oc = calls.outcome[c];
    const inHeadline = !useEdgeTrim || !edgeMask[gSlot];
    if (inHeadline) {
      headlineWaits.push(w);
      offered++;
      sumWaitAll += w;
      if (w > longestWaitSec) longestWaitSec = w;
    }
    if (w > dayLongestWait[wi]) dayLongestWait[wi] = w;
    if (w > slotLongestWait[gSlot]) slotLongestWait[gSlot] = w;

    if (oc === OUTCOME_ANSWERED_IN_SLA || oc === OUTCOME_ANSWERED_LATE) {
      dayAnswered[wi]++;
      slotAnswered[gSlot]++;
      dayAsaSum[wi] += w;
      dayAsaCount[wi]++;
      slotAsaSum[gSlot] += w;
      slotAsaCount[gSlot]++;
      daySlaDenom[wi]++;
      slotSlaDenom[gSlot]++;
      if (oc === OUTCOME_ANSWERED_IN_SLA) {
        dayInSla[wi]++;
        slotInSla[gSlot]++;
      }
      if (inHeadline) {
        answered++;
        sumWaitAnswered += w;
        if (oc === OUTCOME_ANSWERED_IN_SLA) answeredInSla++;
        else answeredLate++;
      }
    } else {
      if (includeAbandInAsa) {
        dayAsaSum[wi] += w;
        dayAsaCount[wi]++;
        slotAsaSum[gSlot] += w;
        slotAsaCount[gSlot]++;
      }
      dayAbandoned[wi]++;
      slotAbandoned[gSlot]++;
      if (oc === OUTCOME_ABANDONED_AT_CLOSE) {
        dayAbandonedAtClose[wi]++;
      } else {
        dayAbandonedPatience[wi]++;
      }
      if (slaDenomMode === 'answered_plus_abandoned_after_T') {
        if (oc !== OUTCOME_ABANDONED_SHORT && w > T) {
          daySlaDenom[wi]++;
          slotSlaDenom[gSlot]++;
        }
      } else {
        daySlaDenom[wi]++;
        slotSlaDenom[gSlot]++;
      }
      if (inHeadline) {
        sumWaitAband += w;
        if (oc === OUTCOME_ABANDONED_AT_CLOSE) {
          abandonedAtClose++;
        } else {
          abandonedPatience++;
          if (oc === OUTCOME_ABANDONED_SHORT) {
            abandonedShort++;
          }
        }
        if (slaDenomMode === 'answered_plus_abandoned_after_T') {
          if (oc !== OUTCOME_ABANDONED_SHORT && w > T) {
            abandonedAfterT++;
          }
        }
      }
    }
  }

  headlineWaits.sort((a, b) => a - b);
  const hwCount = headlineWaits.length;
  const p90WaitSec = hwCount > 0 ? headlineWaits[Math.min(hwCount - 1, Math.floor(0.9 * (hwCount - 1)))] : 0;

  const abandoned = abandonedPatience + abandonedAtClose;
  const slaDenom = slaDenomMode === 'answered_plus_abandoned_after_T' ? answered + abandonedAfterT : offered;
  const slaPct = slaDenom > 0 ? (answeredInSla / slaDenom) * 100 : 100;
  const asaSec = includeAbandInAsa
    ? offered > 0 ? sumWaitAll / offered : 0
    : answered > 0 ? sumWaitAnswered / answered : 0;
  const avgWaitAllSec = offered > 0 ? sumWaitAll / offered : 0;
  const avgAbandonWaitSec = abandoned > 0 ? sumWaitAband / abandoned : 0;
  const ansPct = offered > 0 ? (answered / offered) * 100 : 100;
  const abandonRatePct = offered > 0 ? (abandoned / offered) * 100 : 0;
  const shortAbandonPct = offered > 0 ? (abandonedShort / offered) * 100 : 0;

  let staffedSec = 0;
  let handledSec = 0;
  let availableSec = 0;
  let unavailableSec = 0;
  let totalWinSec = 0;
  let headlineQueueArea = 0;
  let headlineMaxQueue = 0;
  let headlinePlannedWorkloadSec = 0;

  if (useEdgeTrim) {
    for (let wi = 0; wi < W; wi++) {
      const w = demand.windows[wi];
      const off = winSlotOffset[wi];
      for (let s = 0; s < w.slotCount; s++) {
        const gSlot = off + s;
        if (edgeMask[gSlot]) continue;
        staffedSec += slotStaffedSec[gSlot];
        handledSec += slotHandledSec[gSlot];
        availableSec += slotAvailableSec[gSlot];
        unavailableSec += slotUnavailableSec[gSlot];
        headlineQueueArea += slotQueueArea[gSlot];
        if (slotMaxQueue[gSlot] > headlineMaxQueue) headlineMaxQueue = slotMaxQueue[gSlot];
        totalWinSec += slotSec;
        headlinePlannedWorkloadSec += w.slotVol[s] * w.slotAht[s];
      }
    }
  } else {
    for (let wi = 0; wi < W; wi++) {
      staffedSec += dayStaffedSec[wi];
      handledSec += dayHandledSec[wi];
      availableSec += dayAvailableSec[wi];
      unavailableSec += dayUnavailableSec[wi];
      totalWinSec += demand.windows[wi].slotCount * slotSec;
    }
    headlineQueueArea = totalQueueArea;
    headlineMaxQueue = maxQueueOverall;
    headlinePlannedWorkloadSec = demand.totalWorkloadSeconds;
  }

  const occupancyPct = handledSec + availableSec > 0 ? (handledSec / (handledSec + availableSec)) * 100 : 0;
  const utilizationPct = staffedSec > 0 ? ((handledSec + availableSec) / staffedSec) * 100 : 0;
  const workloadRatioPct = staffedSec > 0 ? (headlinePlannedWorkloadSec / staffedSec) * 100 : 0;
  const avgQueue = totalWinSec > 0 ? headlineQueueArea / totalWinSec : 0;

  // Per-replication pass check (for decisionBasis === 'share')
  let passesAll = true;
  if (cfg.targets.sla.enabled && slaPct < cfg.targets.sla.pct) passesAll = false;
  if (cfg.targets.asa.enabled && asaSec > cfg.targets.asa.maxSec) passesAll = false;
  if (cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none' && ansPct < cfg.targets.ans.minPct) passesAll = false;

  return {
    repSummary: {
      rep,
      seed: baseSeed,
      offered,
      answered,
      abandoned,
      abandonedPatience,
      abandonedShort,
      abandonedAtClose,
      answeredInSla,
      answeredLate,
      slaPct,
      asaSec,
      avgWaitAllSec,
      avgAbandonWaitSec,
      longestWaitSec,
      p90WaitSec,
      ansPct,
      abandonRatePct,
      shortAbandonPct,
      staffedSec,
      handledSec,
      availableSec,
      unavailableSec,
      occupancyPct,
      utilizationPct,
      workloadRatioPct,
      avgQueue,
      maxQueue: useEdgeTrim ? headlineMaxQueue : maxQueueOverall,
      peakSeatsOnShift,
      passesAllTargets: passesAll,
    },
    dayOffered,
    dayAnswered,
    dayAbandoned,
    dayAbandonedPatience,
    dayAbandonedAtClose,
    dayInSla,
    daySlaDenom,
    dayAsaSum,
    dayAsaCount,
    dayLongestWait,
    dayStaffedSec,
    dayHandledSec,
    dayAvailableSec,
    dayUnavailableSec,
    dayQueueArea,
    dayMaxQueue,
    slotOffered,
    slotAnswered,
    slotAbandoned,
    slotInSla,
    slotSlaDenom,
    slotAsaSum,
    slotAsaCount,
    slotLongestWait,
    slotHandledSec,
    slotAvailableSec,
    slotUnavailableSec,
    slotStaffedSec,
    slotQueueArea,
    slotMaxQueue,
    seatDayCalls,
    seatDayHandled,
    seatDayAvailable,
    seatDayUnavailable,
    calls: retainCalls ? calls : undefined,
  };
}

function computeStat(values: number[], tCrit: number): KpiStat {
  const n = values.length;
  if (n === 0) return { mean: 0, sd: 0, ciLow: 0, ciHigh: 0, min: 0, max: 0 };
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sq += d * d;
  }
  const sd = n > 1 ? Math.sqrt(sq / (n - 1)) : 0;
  const se = sd / Math.sqrt(n);
  return {
    mean,
    sd,
    ciLow: mean - tCrit * se,
    ciHigh: mean + tCrit * se,
    min,
    max,
  };
}

function outcomeLabel(oc: number): string {
  switch (oc) {
    case OUTCOME_ANSWERED_IN_SLA: return 'Answered (In SLA)';
    case OUTCOME_ANSWERED_LATE: return 'Answered (Late)';
    case OUTCOME_ABANDONED_PATIENCE: return 'Abandoned';
    case OUTCOME_ABANDONED_SHORT: return 'Abandoned (Short)';
    case OUTCOME_ABANDONED_AT_CLOSE: return 'Abandoned at Close';
    default: return 'Pending';
  }
}

export function evaluateSeatCount(
  demand: ProcessedDemand,
  seatCount: number,
  cfg: AppConfig,
  replications: number,
  seedBase: number,
  phase: CaseEvaluation['phase'],
  onProgress?: (done: number, total: number) => void
): CaseEvaluation {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const roster = buildGreedyRoster(seatCount, demand.windows, cfg);
  const W = demand.windows.length;
  const N = seatCount;
  const slotSec = demand.slotSeconds;
  const totalSlots = demand.windows.reduce((a, w) => a + w.slotCount, 0);

  const repOutputs: SimSingleRepOutput[] = [];
  for (let r = 0; r < replications; r++) {
    // Store calls only on last phase if needed; for final phase we'll extract call trace cleanly from chosen rep
    repOutputs.push(simulateSingleReplication(demand, roster, cfg, r, seedBase, false));
    if (onProgress && (r + 1) % Math.max(1, cfg.sim.workerChunkSize) === 0) {
      onProgress(r + 1, replications);
    }
  }
  if (onProgress) onProgress(replications, replications);

  const df = Math.max(1, replications - 1);
  const tCrit = replications > 1 ? studentTQuantile(cfg.sim.confidenceLevel, df) : 0;

  const repSummaries = repOutputs.map((o) => o.repSummary);
  const statOf = (fn: (s: RepSummary) => number) => computeStat(repSummaries.map(fn), tCrit);

  const overall = {
    offered: statOf((s) => s.offered),
    answered: statOf((s) => s.answered),
    abandoned: statOf((s) => s.abandoned),
    abandonedPatience: statOf((s) => s.abandonedPatience),
    abandonedShort: statOf((s) => s.abandonedShort),
    abandonedAtClose: statOf((s) => s.abandonedAtClose),
    slaPct: statOf((s) => s.slaPct),
    asaSec: statOf((s) => s.asaSec),
    avgWaitAllSec: statOf((s) => s.avgWaitAllSec),
    avgAbandonWaitSec: statOf((s) => s.avgAbandonWaitSec),
    longestWaitSec: statOf((s) => s.longestWaitSec),
    p90WaitSec: statOf((s) => s.p90WaitSec),
    ansPct: statOf((s) => s.ansPct),
    abandonRatePct: statOf((s) => s.abandonRatePct),
    shortAbandonPct: statOf((s) => s.shortAbandonPct),
    staffedSec: statOf((s) => s.staffedSec),
    handledSec: statOf((s) => s.handledSec),
    availableSec: statOf((s) => s.availableSec),
    unavailableSec: statOf((s) => s.unavailableSec),
    occupancyPct: statOf((s) => s.occupancyPct),
    utilizationPct: statOf((s) => s.utilizationPct),
    workloadRatioPct: statOf((s) => s.workloadRatioPct),
    avgQueue: statOf((s) => s.avgQueue),
    maxQueue: statOf((s) => s.maxQueue),
    peakSeatsOnShift: statOf((s) => s.peakSeatsOnShift),
  };

  // By Day aggregation
  const byDay: DayAggregated[] = [];
  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    const winSecs = w.slotCount * slotSec;
    const dStat = (fn: (o: SimSingleRepOutput) => number) => computeStat(repOutputs.map(fn), tCrit);

    const slaStat = dStat((o) => (o.daySlaDenom[wi] > 0 ? (o.dayInSla[wi] / o.daySlaDenom[wi]) * 100 : 100));
    const asaStat = dStat((o) => (o.dayAsaCount[wi] > 0 ? o.dayAsaSum[wi] / o.dayAsaCount[wi] : 0));
    const ansStat = dStat((o) => (o.dayOffered[wi] > 0 ? (o.dayAnswered[wi] / o.dayOffered[wi]) * 100 : 100));

    let dayPass = true;
    if (cfg.levels.dailyFloor.enabled) {
      if (cfg.targets.sla.enabled && slaStat.mean < cfg.levels.dailyFloor.slaPct) dayPass = false;
      if (cfg.targets.asa.enabled && asaStat.mean > cfg.targets.asa.maxSec) dayPass = false;
      if (cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none' && ansStat.mean < cfg.levels.dailyFloor.ansMinPct) dayPass = false;
    }

    byDay.push({
      windowIndex: wi,
      dateStr: w.dateStr,
      displayDate: w.displayDate,
      weekdayLabel: w.weekdayLabel,
      seats: N,
      offered: dStat((o) => o.dayOffered[wi]),
      answered: dStat((o) => o.dayAnswered[wi]),
      abandoned: dStat((o) => o.dayAbandoned[wi]),
      abandonedPatience: dStat((o) => o.dayAbandonedPatience[wi]),
      abandonedAtClose: dStat((o) => o.dayAbandonedAtClose[wi]),
      slaPct: slaStat,
      asaSec: asaStat,
      ansPct: ansStat,
      abandonRatePct: dStat((o) => (o.dayOffered[wi] > 0 ? (o.dayAbandoned[wi] / o.dayOffered[wi]) * 100 : 0)),
      occupancyPct: dStat((o) => {
        const hv = o.dayHandledSec[wi] + o.dayAvailableSec[wi];
        return hv > 0 ? (o.dayHandledSec[wi] / hv) * 100 : 0;
      }),
      utilizationPct: dStat((o) => (o.dayStaffedSec[wi] > 0 ? ((o.dayHandledSec[wi] + o.dayAvailableSec[wi]) / o.dayStaffedSec[wi]) * 100 : 0)),
      longestWaitSec: dStat((o) => o.dayLongestWait[wi]),
      avgQueue: dStat((o) => (winSecs > 0 ? o.dayQueueArea[wi] / winSecs : 0)),
      maxQueue: dStat((o) => o.dayMaxQueue[wi]),
      passesDailyFloor: dayPass,
    });
  }

  // By Interval aggregation
  const edgeTrim = compute247EdgeTrim(demand.windows, cfg.slotMinutes);
  const byInterval: IntervalAggregated[] = [];
  let intervalFloorQualifyingCount = 0;
  let intervalFloorPassingCount = 0;
  let gSlot = 0;
  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    for (let s = 0; s < w.slotCount; s++) {
      const idx = gSlot++;
      const isEdgeExcluded = edgeTrim.info.applied && edgeTrim.mask[idx] === 1;
      const sStat = (fn: (o: SimSingleRepOutput) => number) => computeStat(repOutputs.map(fn), tCrit);
      const offeredStat = sStat((o) => o.slotOffered[idx]);
      const slaStat = sStat((o) => (o.slotSlaDenom[idx] > 0 ? (o.slotInSla[idx] / o.slotSlaDenom[idx]) * 100 : 100));
      const asaStat = sStat((o) => (o.slotAsaCount[idx] > 0 ? o.slotAsaSum[idx] / o.slotAsaCount[idx] : 0));
      const ansStat = sStat((o) => (o.slotOffered[idx] > 0 ? (o.slotAnswered[idx] / o.slotOffered[idx]) * 100 : 100));

      let poolInSla = 0;
      let poolAnswered = 0;
      let poolOffered = 0;
      let poolAsaSum = 0;
      let poolAsaCount = 0;
      for (let r = 0; r < repOutputs.length; r++) {
        const o = repOutputs[r];
        poolInSla += o.slotInSla[idx];
        poolAnswered += o.slotAnswered[idx];
        poolOffered += o.slotOffered[idx];
        poolAsaSum += o.slotAsaSum[idx];
        poolAsaCount += o.slotAsaCount[idx];
      }
      const pooledSlaPct = poolAnswered > 0 ? (poolInSla / poolAnswered) * 100 : 100;
      const pooledAnsPct = poolOffered > 0 ? (poolAnswered / poolOffered) * 100 : 100;
      const pooledAsaSec = poolAsaCount > 0 ? poolAsaSum / poolAsaCount : 0;

      const qualifies = !isEdgeExcluded && offeredStat.mean >= cfg.levels.intervalFloor.minVolumeToQualify;
      let intPass = true;
      if (qualifies && cfg.levels.intervalFloor.enabled) {
        if (cfg.targets.sla.enabled && pooledSlaPct < cfg.levels.intervalFloor.slaPct) intPass = false;
        if (cfg.targets.asa.enabled && pooledAsaSec > cfg.targets.asa.maxSec) intPass = false;
        if (cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none' && pooledAnsPct < cfg.levels.intervalFloor.ansMinPct) intPass = false;
        intervalFloorQualifyingCount++;
        if (intPass) intervalFloorPassingCount++;
      }

      const startMin = w.openMin + s * cfg.slotMinutes;
      byInterval.push({
        windowIndex: wi,
        slotIndex: s,
        dateStr: w.dateStr,
        displayDate: w.displayDate,
        intervalLabel: formatMinHHMM(startMin),
        coverage: roster.coverageByWindow[wi]?.[s] ?? 0,
        plannedVol: w.slotVol[s],
        plannedAht: w.slotAht[s],
        offered: offeredStat,
        answered: sStat((o) => o.slotAnswered[idx]),
        abandoned: sStat((o) => o.slotAbandoned[idx]),
        slaPct: slaStat,
        asaSec: asaStat,
        ansPct: ansStat,
        abandonRatePct: sStat((o) => (o.slotOffered[idx] > 0 ? (o.slotAbandoned[idx] / o.slotOffered[idx]) * 100 : 0)),
        occupancyPct: sStat((o) => {
          const hv = o.slotHandledSec[idx] + o.slotAvailableSec[idx];
          return hv > 0 ? (o.slotHandledSec[idx] / hv) * 100 : 0;
        }),
        utilizationPct: sStat((o) => (o.slotStaffedSec[idx] > 0 ? ((o.slotHandledSec[idx] + o.slotAvailableSec[idx]) / o.slotStaffedSec[idx]) * 100 : 0)),
        longestWaitSec: sStat((o) => o.slotLongestWait[idx]),
        avgQueue: sStat((o) => o.slotQueueArea[idx] / slotSec),
        maxQueue: sStat((o) => o.slotMaxQueue[idx]),
        pooledOffered: poolOffered,
        pooledAnswered: poolAnswered,
        pooledInSla: poolInSla,
        pooledSlaPct,
        pooledAnsPct,
        pooledAsaSec,
        qualifiesForFloor: qualifies,
        passesIntervalFloor: intPass,
        edgeExcluded: isEdgeExcluded,
      });
    }
  }
  void totalSlots;

  const intervalFloorPassSharePct =
    intervalFloorQualifyingCount > 0 ? (intervalFloorPassingCount / intervalFloorQualifyingCount) * 100 : 100;

  // Seat Roster & Seat Summary
  const seatRoster: SeatDayAggregated[] = [];
  const seatSummaryMap = new Map<number, { days: number; schedH: number; calls: number[]; h: number[]; v: number[]; u: number[] }>();
  for (let s = 0; s < N; s++) {
    seatSummaryMap.set(s, {
      days: 0,
      schedH: 0,
      calls: new Array(replications).fill(0),
      h: new Array(replications).fill(0),
      v: new Array(replications).fill(0),
      u: new Array(replications).fill(0),
    });
  }

  for (const b of roster.blocks) {
    const sdIdx = b.seatIndex * W + b.windowIndex;
    const sStat = (fn: (o: SimSingleRepOutput) => number) => computeStat(repOutputs.map(fn), tCrit);
    const callsStat = sStat((o) => o.seatDayCalls[sdIdx]);
    const hStat = sStat((o) => o.seatDayHandled[sdIdx] / 3600);
    const vStat = sStat((o) => o.seatDayAvailable[sdIdx] / 3600);
    const uStat = sStat((o) => o.seatDayUnavailable[sdIdx] / 3600);
    const occStat = sStat((o) => {
      const hv = o.seatDayHandled[sdIdx] + o.seatDayAvailable[sdIdx];
      return hv > 0 ? (o.seatDayHandled[sdIdx] / hv) * 100 : 0;
    });
    const utilStat = sStat((o) =>
      b.scheduledSeconds > 0 ? ((o.seatDayHandled[sdIdx] + o.seatDayAvailable[sdIdx]) / b.scheduledSeconds) * 100 : 0
    );

    // Audit identity H + V + U === S and <= D
    let auditOk = b.scheduledHours <= cfg.seats.productiveHoursPerDay + 1e-9;
    for (let r = 0; r < repOutputs.length; r++) {
      const o = repOutputs[r];
      const tot = o.seatDayHandled[sdIdx] + o.seatDayAvailable[sdIdx] + o.seatDayUnavailable[sdIdx];
      if (Math.abs(tot - b.scheduledSeconds) > 1e-4) auditOk = false;
      const sumRec = seatSummaryMap.get(b.seatIndex)!;
      sumRec.calls[r] += o.seatDayCalls[sdIdx];
      sumRec.h[r] += o.seatDayHandled[sdIdx] / 3600;
      sumRec.v[r] += o.seatDayAvailable[sdIdx] / 3600;
      sumRec.u[r] += o.seatDayUnavailable[sdIdx] / 3600;
    }
    const sumRec = seatSummaryMap.get(b.seatIndex)!;
    sumRec.days += 1;
    sumRec.schedH += b.scheduledHours;

    seatRoster.push({
      seatIndex: b.seatIndex,
      seatLabel: `Seat ${b.seatIndex + 1}`,
      windowIndex: b.windowIndex,
      dateStr: b.dateStr,
      displayDate: b.displayDate,
      weekdayLabel: b.weekdayLabel,
      startTimeStr: b.startTimeStr,
      endTimeStr: b.endTimeStr,
      scheduledHours: b.scheduledHours,
      callsHandled: callsStat,
      handleHours: hStat,
      availableHours: vStat,
      unavailableHours: uStat,
      occupancyPct: occStat,
      utilizationPct: utilStat,
      auditOk,
    });
  }

  const seatSummary: SeatSummaryAggregated[] = [];
  for (let s = 0; s < N; s++) {
    const rec = seatSummaryMap.get(s)!;
    const occVals = rec.h.map((hv, r) => (hv + rec.v[r] > 0 ? (hv / (hv + rec.v[r])) * 100 : 0));
    const utilVals = rec.h.map((hv, r) => (rec.schedH > 0 ? ((hv + rec.v[r]) / rec.schedH) * 100 : 0));
    seatSummary.push({
      seatIndex: s,
      seatLabel: `Seat ${s + 1}`,
      daysWorked: rec.days,
      scheduledHours: rec.schedH,
      callsHandled: computeStat(rec.calls, tCrit),
      handleHours: computeStat(rec.h, tCrit),
      availableHours: computeStat(rec.v, tCrit),
      unavailableHours: computeStat(rec.u, tCrit),
      occupancyPct: computeStat(occVals, tCrit),
      utilizationPct: computeStat(utilVals, tCrit),
    });
  }

  // Target checks & decision basis evaluation
  const targetChecks: TargetCheckDetail[] = [];
  const basis = cfg.sim.decisionBasis;

  if (cfg.targets.sla.enabled) {
    const tVal = cfg.targets.sla.pct;
    const ach = basis === 'conservative' ? overall.slaPct.ciLow : overall.slaPct.mean;
    const slack = ach - tVal;
    const pass =
      basis === 'share'
        ? (repSummaries.filter((r) => r.slaPct >= tVal).length / replications) * 100 >= cfg.sim.passShareThresholdPct
        : ach >= tVal;
    targetChecks.push({
      level: 'Overall',
      metric: 'SLA %',
      targetDesc: `>= ${tVal}% within ${cfg.targets.sla.thresholdSec}s`,
      achievedMean: overall.slaPct.mean,
      ciLow: overall.slaPct.ciLow,
      ciHigh: overall.slaPct.ciHigh,
      slack,
      normSlack: slack / Math.max(1, tVal),
      passed: pass,
      isBinding: false,
    });
  }

  if (cfg.targets.asa.enabled) {
    const tVal = cfg.targets.asa.maxSec;
    const ach = basis === 'conservative' ? overall.asaSec.ciHigh : overall.asaSec.mean;
    const slack = tVal - ach;
    const pass =
      basis === 'share'
        ? (repSummaries.filter((r) => r.asaSec <= tVal).length / replications) * 100 >= cfg.sim.passShareThresholdPct
        : ach <= tVal;
    targetChecks.push({
      level: 'Overall',
      metric: 'ASA (s)',
      targetDesc: `<= ${tVal}s`,
      achievedMean: overall.asaSec.mean,
      ciLow: overall.asaSec.ciLow,
      ciHigh: overall.asaSec.ciHigh,
      slack,
      normSlack: slack / Math.max(1, tVal),
      passed: pass,
      isBinding: false,
    });
  }

  if (cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none') {
    const tVal = cfg.targets.ans.minPct;
    const ach = basis === 'conservative' ? overall.ansPct.ciLow : overall.ansPct.mean;
    const slack = ach - tVal;
    const pass =
      basis === 'share'
        ? (repSummaries.filter((r) => r.ansPct >= tVal).length / replications) * 100 >= cfg.sim.passShareThresholdPct
        : ach >= tVal;
    targetChecks.push({
      level: 'Overall',
      metric: 'Ans %',
      targetDesc: `>= ${tVal}%`,
      achievedMean: overall.ansPct.mean,
      ciLow: overall.ansPct.ciLow,
      ciHigh: overall.ansPct.ciHigh,
      slack,
      normSlack: slack / Math.max(1, tVal),
      passed: pass,
      isBinding: false,
    });
  }

  // Daily Floor checks
  if (cfg.levels.dailyFloor.enabled && byDay.length > 0) {
    if (cfg.targets.sla.enabled) {
      const worst = byDay.reduce((a, b) => (b.slaPct.mean < a.slaPct.mean ? b : a));
      const slack = worst.slaPct.mean - cfg.levels.dailyFloor.slaPct;
      targetChecks.push({
        level: 'Daily Floor',
        metric: 'SLA %',
        targetDesc: `All days >= ${cfg.levels.dailyFloor.slaPct}% (worst: ${worst.displayDate})`,
        achievedMean: worst.slaPct.mean,
        ciLow: worst.slaPct.ciLow,
        ciHigh: worst.slaPct.ciHigh,
        slack,
        normSlack: slack / Math.max(1, cfg.levels.dailyFloor.slaPct),
        passed: slack >= 0,
        isBinding: false,
      });
    }
    if (cfg.targets.asa.enabled) {
      const worst = byDay.reduce((a, b) => (b.asaSec.mean > a.asaSec.mean ? b : a));
      const slack = cfg.targets.asa.maxSec - worst.asaSec.mean;
      targetChecks.push({
        level: 'Daily Floor',
        metric: 'ASA (s)',
        targetDesc: `All days <= ${cfg.targets.asa.maxSec}s (worst: ${worst.displayDate})`,
        achievedMean: worst.asaSec.mean,
        ciLow: worst.asaSec.ciLow,
        ciHigh: worst.asaSec.ciHigh,
        slack,
        normSlack: slack / Math.max(1, cfg.targets.asa.maxSec),
        passed: slack >= 0,
        isBinding: false,
      });
    }
    if (cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none') {
      const worst = byDay.reduce((a, b) => (b.ansPct.mean < a.ansPct.mean ? b : a));
      const slack = worst.ansPct.mean - cfg.levels.dailyFloor.ansMinPct;
      targetChecks.push({
        level: 'Daily Floor',
        metric: 'Ans %',
        targetDesc: `All days >= ${cfg.levels.dailyFloor.ansMinPct}% (worst: ${worst.displayDate})`,
        achievedMean: worst.ansPct.mean,
        ciLow: worst.ansPct.ciLow,
        ciHigh: worst.ansPct.ciHigh,
        slack,
        normSlack: slack / Math.max(1, cfg.levels.dailyFloor.ansMinPct),
        passed: slack >= 0,
        isBinding: false,
      });
    }
  }

  // Interval Floor checks
  if (cfg.levels.intervalFloor.enabled) {
    const reqShare = cfg.levels.intervalFloor.minPassSharePct;
    const slack = intervalFloorPassSharePct - reqShare;
    targetChecks.push({
      level: 'Interval Floor',
      metric: 'SLA %',
      targetDesc: `>= ${reqShare}% of qualifying slots pass (${intervalFloorPassingCount}/${intervalFloorQualifyingCount})`,
      achievedMean: intervalFloorPassSharePct,
      ciLow: intervalFloorPassSharePct,
      ciHigh: intervalFloorPassSharePct,
      slack,
      normSlack: slack / Math.max(1, reqShare),
      passed: slack >= 0,
      isBinding: false,
    });
  }

  // Global Minimum Business-Window Coverage Floor check
  if (cfg.calendar.minCoverageEnabled && cfg.calendar.minCoverageSeats > 0) {
    const reqX = Math.max(1, Math.round(cfg.calendar.minCoverageSeats));
    const minObs = roster.minCoverageObserved;
    const slack = minObs - reqX;
    targetChecks.push({
      level: 'Overall',
      metric: 'Min Floor Seats',
      targetDesc: `>= ${reqX} seats in every open slot`,
      achievedMean: minObs,
      ciLow: minObs,
      ciHigh: minObs,
      slack,
      normSlack: slack / Math.max(1, reqX),
      passed: roster.floorAuditPassed,
      isBinding: false,
    });
  }

  // Binding target (least normalized slack)
  let bindingTargetLabel = '—';
  if (targetChecks.length > 0) {
    let bindIdx = 0;
    for (let i = 1; i < targetChecks.length; i++) {
      if (targetChecks[i].normSlack < targetChecks[bindIdx].normSlack) {
        bindIdx = i;
      }
    }
    targetChecks[bindIdx].isBinding = true;
    bindingTargetLabel = `${targetChecks[bindIdx].level}: ${targetChecks[bindIdx].metric}`;
  }

  const allAuditOk = roster.auditPassed && seatRoster.every((sr) => sr.auditOk);
  const allTargetsPassed = targetChecks.length > 0 && targetChecks.every((tc) => tc.passed);
  const passed = allAuditOk && allTargetsPassed;

  // Build Call Trace for final phase (replication whose SLA is closest to mean)
  let callTraceRep = 0;
  let callTrace: CallTraceRow[] = [];
  if (phase === 'final' && repSummaries.length > 0) {
    let bestDiff = Infinity;
    for (let r = 0; r < repSummaries.length; r++) {
      const diff = Math.abs(repSummaries[r].slaPct - overall.slaPct.mean);
      if (diff < bestDiff) {
        bestDiff = diff;
        callTraceRep = r;
      }
    }
    const traceOut = simulateSingleReplication(demand, roster, cfg, callTraceRep, seedBase, true);
    if (traceOut.calls) {
      const ca = traceOut.calls;
      const limit = Math.min(ca.count, cfg.sim.callTraceMaxRows);
      callTrace = new Array<CallTraceRow>(limit);
      for (let i = 0; i < limit; i++) {
        const w = demand.windows[ca.windowIdx[i]];
        const arrRel = ca.arrival[i] - (isoToDayNum(w.dateStr) - roster.epochDayNum) * 86400;
        const slaRel = ca.slaDeadTime[i] - (isoToDayNum(w.dateStr) - roster.epochDayNum) * 86400;
        const abRel = isFinite(ca.abandonTime[i])
          ? ca.abandonTime[i] - (isoToDayNum(w.dateStr) - roster.epochDayNum) * 86400
          : Infinity;
        const ansRel =
          ca.answerTime[i] >= 0 ? ca.answerTime[i] - (isoToDayNum(w.dateStr) - roster.epochDayNum) * 86400 : -1;

        callTrace[i] = {
          replication: callTraceRep + 1,
          date: w.displayDate,
          interval: formatMinHHMM(w.openMin + ca.slotIdx[i] * cfg.slotMinutes),
          callNumber: i + 1,
          arrivalSec: arrRel,
          arrivalStr: formatTimeSecHMS(arrRel),
          slaDeadTimeSec: slaRel,
          slaDeadTimeStr: formatTimeSecHMS(slaRel),
          abandonTimeSec: abRel,
          abandonTimeStr: isFinite(abRel) ? formatTimeSecHMS(abRel) : 'Infinite',
          answerTimeSec: ansRel,
          answerTimeStr: ansRel >= 0 ? formatTimeSecHMS(ansRel) : '—',
          waitSec: ca.waitTime[i],
          handleSec: ca.handle[i],
          seat: ca.seatIndex[i] >= 0 ? ca.seatIndex[i] + 1 : 0,
          outcome: outcomeLabel(ca.outcome[i]),
          inSla: ca.outcome[i] === OUTCOME_ANSWERED_IN_SLA,
        };
      }
    }
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    seats: N,
    phase,
    replications,
    seedBase,
    runtimeMs: t1 - t0,
    roster,
    passed,
    auditPassed: allAuditOk,
    targetChecks,
    bindingTargetLabel,
    overall,
    repSummaries,
    byDay,
    byInterval,
    seatRoster,
    seatSummary,
    callTraceRep: callTraceRep + 1,
    callTrace,
    intervalFloorQualifyingCount,
    intervalFloorPassingCount,
    intervalFloorPassSharePct,
    edgeEffectHandling: edgeTrim.info,
  };
}

export function buildInfeasibleDiagnostic(
  evalCase: CaseEvaluation | null,
  cfg: AppConfig
): { message: string; worstSlots: InfeasibleSlotDetail[] } {
  const cap = cfg.seats.maxSeatsCap;
  if (!evalCase) {
    return {
      message: `Infeasible within max seats cap (${cap}).`,
      worstSlots: [],
    };
  }

  const failedChecks = evalCase.targetChecks
    .filter((tc) => !tc.passed)
    .map((tc) => `${tc.level} ${tc.metric} (${tc.targetDesc}, achieved ${tc.achievedMean.toFixed(1)})`);

  const slaFloor = cfg.levels.intervalFloor.slaPct;
  const ansFloor = cfg.levels.intervalFloor.ansMinPct;
  const asaLimit = cfg.targets.asa.maxSec;
  const hasPatience = cfg.targets.patience.mode !== 'none';

  const qual = evalCase.byInterval.filter((r) => r.qualifiesForFloor);
  const pool = qual.length > 0 ? qual : evalCase.byInterval.filter((r) => r.offered.mean > 0);

  const scored = pool.map((r) => {
    const slaDef = cfg.targets.sla.enabled ? Math.max(0, slaFloor - r.pooledSlaPct) : 0;
    const ansDef = cfg.targets.ans.enabled && hasPatience ? Math.max(0, ansFloor - r.pooledAnsPct) : 0;
    const asaDef = cfg.targets.asa.enabled ? Math.max(0, r.pooledAsaSec - asaLimit) : 0;
    const severity = slaDef + ansDef + asaDef;

    const causes: string[] = [];
    if (cfg.targets.sla.enabled && r.pooledSlaPct < slaFloor) {
      causes.push(`SL ${r.pooledSlaPct.toFixed(1)}% < ${slaFloor}% (${r.pooledInSla}/${r.pooledAnswered} in SLA)`);
    }
    if (cfg.targets.ans.enabled && hasPatience && r.pooledAnsPct < ansFloor) {
      causes.push(`Ans ${r.pooledAnsPct.toFixed(1)}% < ${ansFloor}%`);
    }
    if (cfg.targets.asa.enabled && r.pooledAsaSec > asaLimit) {
      causes.push(`ASA ${r.pooledAsaSec.toFixed(1)}s > ${asaLimit}s`);
    }
    if (causes.length === 0) {
      causes.push(`Pooled SL ${r.pooledSlaPct.toFixed(1)}% (${r.pooledInSla}/${r.pooledAnswered} in SLA)`);
    }
    if (r.coverage === 0 && r.offered.mean > 0) {
      causes.push(`0 seats scheduled vs avg ${r.offered.mean.toFixed(1)} calls/rep`);
    } else {
      causes.push(`${r.coverage} seat(s) vs avg ${r.offered.mean.toFixed(1)} calls/rep (AHT ${r.plannedAht.toFixed(0)}s)`);
    }

    return {
      severity,
      detail: {
        date: r.displayDate,
        interval: r.intervalLabel,
        pooledSlaPct: r.pooledSlaPct,
        floorSlaPct: slaFloor,
        pooledAnsPct: r.pooledAnsPct,
        floorAnsPct: ansFloor,
        pooledAsaSec: r.pooledAsaSec,
        offeredMean: r.offered.mean,
        pooledOffered: r.pooledOffered,
        pooledAnswered: r.pooledAnswered,
        pooledInSla: r.pooledInSla,
        coverage: r.coverage,
        qualifiesForFloor: r.qualifiesForFloor,
        reason: causes.join('; '),
      } as InfeasibleSlotDetail,
    };
  });

  scored.sort((a, b) => {
    if (Math.abs(b.severity - a.severity) > 1e-6) return b.severity - a.severity;
    return a.detail.pooledSlaPct - b.detail.pooledSlaPct;
  });

  const worstSlots = scored.slice(0, 3).map((x) => x.detail);
  const worstSummary =
    worstSlots.length > 0
      ? ` Worst slots at ${evalCase.seats} seats: ${worstSlots
          .map((w) => `${w.date} ${w.interval} [${w.reason}]`)
          .join(' | ')}`
      : '';

  return {
    message: `Infeasible within max seats cap (${cap}) at ${evalCase.seats} seats${
      failedChecks.length > 0 ? ` — failing: ${failedChecks.join(', ')}` : ''
    }.${worstSummary}`,
    worstSlots,
  };
}

// Section 8: Minimum-Seat Search (exact)
export function runMinimumSeatSearch(
  demand: ProcessedDemand,
  cfg: AppConfig,
  onProgress?: (info: { phase: string; seats: number; repDone: number; repTotal: number }) => void,
  shouldCancel?: () => boolean
): SizingSearchResult {
  const log: string[] = [];
  const searchCases: CaseEvaluation[] = [];

  if (!demand.valid || demand.windows.length === 0) {
    return {
      status: 'INFEASIBLE',
      message: demand.fatalError || 'Invalid or empty demand data.',
      n0: 0,
      totalWorkloadHours: 0,
      openDays: 0,
      effectiveDPerDay: cfg.seats.productiveHoursPerDay,
      acceptedSeats: null,
      requiredProductiveHours: 0,
      headroomHours: 0,
      searchCases,
      finalCase: null,
      log,
    };
  }

  const D = cfg.seats.productiveHoursPerDay;
  const totalSeatHoursAvail = demand.windows.reduce(
    (sum, w) => sum + Math.min(D, (w.slotCount * cfg.slotMinutes) / 60),
    0
  );
  const effectiveDPerDay = demand.openDays > 0 ? totalSeatHoursAvail / demand.openDays : D;
  const workloadN0 = Math.max(1, Math.ceil(demand.totalWorkloadSeconds / Math.max(1, totalSeatHoursAvail * 3600)));
  const floorLowerBound = computeMinFloorSeatsLowerBound(demand.windows, cfg);
  const n0 = Math.max(workloadN0, floorLowerBound);

  if (floorLowerBound > workloadN0) {
    log.push(
      `Minimum coverage floor active (${cfg.calendar.minCoverageSeats} seats/slot) -> raised start N0 from ${workloadN0} to ${n0}`
    );
  } else {
    log.push(`Workload start number N0 = ${n0} (workload ${demand.totalWorkloadHours.toFixed(2)}h, openDays ${demand.openDays}, Deff ${effectiveDPerDay.toFixed(2)}h)`);
  }

  // Fast reachability check if eligible starts are constrained in Simple Mode
  if (cfg.agentSim.applyEligibleStartsToSimpleMode && cfg.agentSim.eligibleStartsEnabled) {
    const allowedSet = getEligibleStartModMinSet(cfg.agentSim.eligibleStartIntervals, cfg.slotMinutes);
    const targetL = Math.round((D * 3600) / (cfg.slotMinutes * 60));
    const gran = Math.max(1, cfg.sim.shiftGranularitySlots);
    const allowCross = cfg.sim.allowCrossMidnight;
    let totalUncoveredFloorSlots = 0;
    let uncoveredVol = 0;
    for (const w of demand.windows) {
      const L = Math.min(targetL, w.slotCount);
      const reachable = new Uint8Array(w.slotCount);
      for (let s = 0; s <= w.slotCount - L; s += gran) {
        const startRelMin = w.openMin + s * cfg.slotMinutes;
        const endRelMin = startRelMin + L * cfg.slotMinutes;
        if (!allowCross && Math.floor(startRelMin / 1440) !== Math.floor((endRelMin - 1) / 1440)) continue;
        const modMin = ((startRelMin % 1440) + 1440) % 1440;
        if (!allowedSet.has(modMin)) continue;
        for (let k = s; k < s + L; k++) reachable[k] = 1;
      }
      for (let s = 0; s < w.slotCount; s++) {
        if (!reachable[s]) {
          totalUncoveredFloorSlots++;
          uncoveredVol += w.slotVol[s];
        }
      }
    }
    if (cfg.calendar.minCoverageEnabled && cfg.calendar.minCoverageSeats > 0 && totalUncoveredFloorSlots > 0) {
      const msg = `Infeasible: ${totalUncoveredFloorSlots} open slot(s) have no eligible shift start, so minimum floor (${cfg.calendar.minCoverageSeats} seats) cannot be met.`;
      log.push(msg);
      return {
        status: 'INFEASIBLE',
        message: msg,
        n0,
        totalWorkloadHours: demand.totalWorkloadHours,
        openDays: demand.openDays,
        effectiveDPerDay,
        acceptedSeats: null,
        requiredProductiveHours: 0,
        headroomHours: 0,
        searchCases,
        finalCase: null,
        log,
      };
    }
    if (
      demand.usedVolume > 0 &&
      cfg.targets.ans.enabled &&
      cfg.targets.patience.mode !== 'none' &&
      ((demand.usedVolume - uncoveredVol) / demand.usedVolume) * 100 < cfg.targets.ans.minPct - 1e-6
    ) {
      const maxAns = ((demand.usedVolume - uncoveredVol) / demand.usedVolume) * 100;
      const msg = `Infeasible: eligible start intervals leave ${uncoveredVol.toFixed(0)} call(s) uncovered (max achievable Ans% ${maxAns.toFixed(1)}% < ${cfg.targets.ans.minPct}%).`;
      log.push(msg);
      return {
        status: 'INFEASIBLE',
        message: msg,
        n0,
        totalWorkloadHours: demand.totalWorkloadHours,
        openDays: demand.openDays,
        effectiveDPerDay,
        acceptedSeats: null,
        requiredProductiveHours: 0,
        headroomHours: 0,
        searchCases,
        finalCase: null,
        log,
      };
    }
  }

  const searchSeed = cfg.randomness.seed + cfg.sim.searchSeedBase;
  const finalSeed = cfg.randomness.seed + cfg.sim.finalSeedBase;
  const memo = new Map<number, CaseEvaluation>();

  const evalMemo = (seats: number, phase: CaseEvaluation['phase']): CaseEvaluation => {
    if (memo.has(seats)) {
      const prev = memo.get(seats)!;
      // Record a search-case reference with phase tag
      const clone: CaseEvaluation = { ...prev, phase };
      searchCases.push(clone);
      log.push(`[${phase}] ${seats} seats (memoised) -> ${clone.passed ? 'PASS' : 'FAIL'} (SLA ${clone.overall.slaPct.mean.toFixed(2)}%)`);
      return clone;
    }
    const res = evaluateSeatCount(demand, seats, cfg, cfg.sim.rSearch, searchSeed, phase, (d, t) => {
      onProgress?.({ phase, seats, repDone: d, repTotal: t });
    });
    memo.set(seats, res);
    searchCases.push(res);
    log.push(
      `[${phase}] ${seats} seats -> ${res.passed ? 'PASS' : 'FAIL'} (SLA ${res.overall.slaPct.mean.toFixed(2)}%, ASA ${res.overall.asaSec.mean.toFixed(2)}s, Ans ${res.overall.ansPct.mean.toFixed(2)}%, Audit ${res.auditPassed ? 'OK' : 'INVALID'})`
    );
    return res;
  };

  // 1. Evaluate N0
  const resN0 = evalMemo(n0, 'seed');
  if (!resN0.auditPassed) {
    const srFailed = resN0.seatRoster.filter((sr) => !sr.auditOk).length;
    const detail = resN0.roster.auditErrors.length > 0
      ? resN0.roster.auditErrors.join('; ')
      : `${srFailed} seat-day block(s) failed H+V+U=S conservation audit.`;
    return {
      status: 'INVALID_AUDIT',
      message: `Roster audit failed at N0=${n0}: ${detail}`,
      n0,
      totalWorkloadHours: demand.totalWorkloadHours,
      openDays: demand.openDays,
      effectiveDPerDay,
      acceptedSeats: null,
      requiredProductiveHours: 0,
      headroomHours: 0,
      searchCases,
      finalCase: null,
      log,
    };
  }
  if (shouldCancel?.()) {
    return { status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log };
  }

  let passingP: number | null = null;
  let lastTestedEval: CaseEvaluation = resN0;
  if (resN0.passed) {
    passingP = n0;
  } else {
    // 2. Ascend: N0 + offset, then + increment (and ensure maxSeatsCap itself is checked)
    let cur = n0 + cfg.sim.ascentFirstOffset;
    if (cur > cfg.seats.maxSeatsCap && n0 < cfg.seats.maxSeatsCap) {
      cur = cfg.seats.maxSeatsCap;
    }
    while (cur <= cfg.seats.maxSeatsCap) {
      if (shouldCancel?.()) {
        return { status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log };
      }
      const r = evalMemo(cur, 'ascend');
      lastTestedEval = r;
      if (!r.auditPassed) {
        return { status: 'INVALID_AUDIT', message: `Roster audit failed at ${cur} seats.`, n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log };
      }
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
    return {
      status: 'INFEASIBLE',
      message: diag.message,
      n0,
      totalWorkloadHours: demand.totalWorkloadHours,
      openDays: demand.openDays,
      effectiveDPerDay,
      acceptedSeats: null,
      requiredProductiveHours: 0,
      headroomHours: 0,
      searchCases,
      finalCase: null,
      log,
      infeasibleWorstSlots: diag.worstSlots,
    };
  }

  // 3. Descend one by one from passingP
  let bestN = passingP;
  for (let candidate = passingP - 1; candidate >= 1; candidate--) {
    if (shouldCancel?.()) {
      return { status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log };
    }
    const r = evalMemo(candidate, 'descend');
    if (r.passed) {
      bestN = candidate;
    } else {
      break;
    }
  }

  // 4. Verification: confirm bestN - 1 .. bestN - verifyLowerSteps fail, and run R_final with finalSeed
  let finalCase: CaseEvaluation | null = null;
  while (bestN <= cfg.seats.maxSeatsCap) {
    if (shouldCancel?.()) {
      return { status: 'CANCELLED', message: 'Cancelled by user.', n0, totalWorkloadHours: demand.totalWorkloadHours, openDays: demand.openDays, effectiveDPerDay, acceptedSeats: null, requiredProductiveHours: 0, headroomHours: 0, searchCases, finalCase: null, log };
    }
    for (let k = 1; k <= cfg.sim.verifyLowerSteps; k++) {
      const low = bestN - k;
      if (low < 1) break;
      if (!memo.has(low)) {
        const vr = evalMemo(low, 'verify');
        if (vr.passed) {
          log.push(`Verification found lower passing count ${low}; adjusting bestN.`);
          bestN = low;
        }
      }
    }

    const fin = evaluateSeatCount(demand, bestN, cfg, cfg.sim.rFinal, finalSeed, 'final', (d, t) => {
      onProgress?.({ phase: 'final', seats: bestN, repDone: d, repTotal: t });
    });
    searchCases.push(fin);
    log.push(
      `[final] ${bestN} seats (${cfg.sim.rFinal} reps, final seed) -> ${fin.passed ? 'PASS' : 'FAIL'} (SLA ${fin.overall.slaPct.mean.toFixed(2)}%, ASA ${fin.overall.asaSec.mean.toFixed(2)}s, Ans ${fin.overall.ansPct.mean.toFixed(2)}%, Audit ${fin.auditPassed ? 'OK' : 'INVALID'})`
    );

    if (!fin.auditPassed) {
      return {
        status: 'INVALID_AUDIT',
        message: `Roster audit failed at final ${bestN} seats: ${fin.roster.auditErrors.join('; ')}`,
        n0,
        totalWorkloadHours: demand.totalWorkloadHours,
        openDays: demand.openDays,
        effectiveDPerDay,
        acceptedSeats: null,
        requiredProductiveHours: 0,
        headroomHours: 0,
        searchCases,
        finalCase: fin,
        log,
      };
    }

    if (fin.passed) {
      finalCase = fin;
      break;
    }

    log.push(`Final run failed at ${bestN} seats; increasing to ${bestN + 1} and repeating verification.`);
    lastTestedEval = fin;
    bestN++;
  }

  if (!finalCase) {
    const diag = buildInfeasibleDiagnostic(lastTestedEval, cfg);
    log.push(diag.message);
    return {
      status: 'INFEASIBLE',
      message: diag.message,
      n0,
      totalWorkloadHours: demand.totalWorkloadHours,
      openDays: demand.openDays,
      effectiveDPerDay,
      acceptedSeats: null,
      requiredProductiveHours: 0,
      headroomHours: 0,
      searchCases,
      finalCase: null,
      log,
      infeasibleWorstSlots: diag.worstSlots,
    };
  }

  const requiredProductiveHours = finalCase.roster.totalScheduledHours;
  const headroomHours = requiredProductiveHours - demand.totalWorkloadHours;

  return {
    status: 'COMPLETED',
    message: `Minimum seats verified: ${bestN} seats (${requiredProductiveHours.toFixed(1)} productive hours).`,
    n0,
    totalWorkloadHours: demand.totalWorkloadHours,
    openDays: demand.openDays,
    effectiveDPerDay,
    acceptedSeats: bestN,
    requiredProductiveHours,
    headroomHours,
    searchCases,
    finalCase,
    log,
  };
}

// Section 10 & 12A (G2, G3): Stationary Steady-State Simulator + Analytic Erlang Comparison
export interface StationaryValidationResult {
  arrivalPattern: 'poisson' | 'random';
  callsPer30: number;
  ahtSec: number;
  seats: number;
  T: number;
  patienceMode: 'none' | 'hard' | 'exponential';
  patienceSec: number;
  horizonHours: number;
  warmupHours: number;
  replications: number;
  simSL: KpiStat;
  simPw: KpiStat;
  simASA: KpiStat;
  simAbandon: KpiStat;
  erlangSLPct: number;
  erlangPwPct: number;
  erlangASASec: number;
  erlangAbandonPct: number;
}

export function runStationaryValidation(params: {
  arrivalPattern: 'poisson' | 'random';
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
  slotMinutes?: number;
  confidenceLevel?: number;
}): StationaryValidationResult {
  const slotMin = params.slotMinutes ?? 30;
  const slotSec = slotMin * 60;
  const warmupSlots = Math.round((params.warmupHours * 60) / slotMin);
  const measureSlots = Math.round((params.horizonHours * 60) / slotMin);
  const totalSlots = warmupSlots + measureSlots;
  const warmupEndSec = warmupSlots * slotSec;
  const totalEndSec = totalSlots * slotSec;
  const N = params.seats;
  const T = params.T;
  const reps = params.replications;

  const slVals = new Array<number>(reps);
  const pwVals = new Array<number>(reps);
  const asaVals = new Array<number>(reps);
  const abVals = new Array<number>(reps);

  for (let r = 0; r < reps; r++) {
    // Generate calls across all warmup + measure slots
    const slotCounts = new Int32Array(totalSlots);
    let totalCalls = 0;
    for (let s = 0; s < totalSlots; s++) {
      let n = 0;
      if (params.arrivalPattern === 'poisson') {
        const rng = makeRng(params.seed, r, 0, s, 0, 0);
        n = samplePoisson(rng, params.callsPer30);
      } else {
        n = Math.round(params.callsPer30);
      }
      slotCounts[s] = n;
      totalCalls += n;
    }

    const arrival = new Float64Array(totalCalls);
    const handle = new Float64Array(totalCalls);
    const abandonTime = new Float64Array(totalCalls);
    const patience = new Float64Array(totalCalls);
    const outcome = new Uint8Array(totalCalls);

    let ptr = 0;
    for (let s = 0; s < totalSlots; s++) {
      const n = slotCounts[s];
      if (n <= 0) continue;
      const slotStart = s * slotSec;
      const offsets = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        offsets[i] = makeRng(params.seed, r, 0, s, i, 1)() * slotSec;
      }
      offsets.sort();

      for (let i = 0; i < n; i++) {
        const arr = slotStart + offsets[i];
        const h = sampleExponential(makeRng(params.seed, r, 0, s, i, 2), params.ahtSec);
        let pat = Infinity;
        if (params.patienceMode === 'hard') pat = params.patienceSec;
        else if (params.patienceMode === 'exponential') pat = sampleExponential(makeRng(params.seed, r, 0, s, i, 3), params.patienceSec);

        arrival[ptr] = arr;
        handle[ptr] = h;
        patience[ptr] = pat;
        abandonTime[ptr] = isFinite(pat) ? arr + pat : Infinity;
        outcome[ptr] = OUTCOME_PENDING;
        ptr++;
      }
    }

    // Doubly-linked queue
    const qPrev = new Int32Array(totalCalls).fill(-1);
    const qNext = new Int32Array(totalCalls).fill(-1);
    const qInQueue = new Uint8Array(totalCalls);
    let qHead = -1;
    let qTail = -1;
    let qLen = 0;

    const enqueue = (c: number) => {
      qInQueue[c] = 1;
      qPrev[c] = qTail;
      qNext[c] = -1;
      if (qTail >= 0) qNext[qTail] = c;
      else qHead = c;
      qTail = c;
      qLen++;
    };
    const removeFromQueue = (c: number) => {
      if (!qInQueue[c]) return;
      qInQueue[c] = 0;
      const p = qPrev[c];
      const n = qNext[c];
      if (p >= 0) qNext[p] = n;
      else qHead = n;
      if (n >= 0) qPrev[n] = p;
      else qTail = p;
      qLen--;
    };

    const seatBusy = new Uint8Array(N);
    const seatIdleSince = new Float64Array(N);
    const heap = new EventHeap(totalCalls + 64);
    for (let c = 0; c < totalCalls; c++) {
      heap.push(arrival[c], EV_ARRIVAL, c);
    }

    let measOffered = 0;
    let measWaited = 0;
    let measAnswered = 0;
    let measInSla = 0;
    let measAbandoned = 0;
    let measSumWaitAll = 0;
    let measSumWaitAnswered = 0;

    const dispatchStat = (now: number) => {
      while (qLen > 0) {
        const c = qHead;
        let bestSeat = -1;
        let bestIdle = Infinity;
        for (let s = 0; s < N; s++) {
          if (!seatBusy[s] && seatIdleSince[s] < bestIdle) {
            bestIdle = seatIdleSince[s];
            bestSeat = s;
          }
        }
        if (bestSeat < 0) break;
        removeFromQueue(c);
        seatBusy[bestSeat] = 1;
        const wait = now - arrival[c];
        const inMeas = arrival[c] >= warmupEndSec && arrival[c] < totalEndSec;
        if (inMeas) {
          measAnswered++;
          if (wait > 0) measWaited++;
          if (wait <= T) measInSla++;
          measSumWaitAll += wait;
          measSumWaitAnswered += wait;
        }
        outcome[c] = wait <= T ? OUTCOME_ANSWERED_IN_SLA : OUTCOME_ANSWERED_LATE;
        heap.push(now + handle[c], EV_SERVICE_END, bestSeat);
      }
    };

    while (!heap.isEmpty()) {
      const ev = heap.pop()!;
      const now = ev.time;
      if (ev.type === EV_SERVICE_END) {
        seatBusy[ev.target] = 0;
        seatIdleSince[ev.target] = now;
        dispatchStat(now);
      } else if (ev.type === EV_ARRIVAL) {
        const c = ev.target;
        if (arrival[c] >= warmupEndSec && arrival[c] < totalEndSec) measOffered++;
        enqueue(c);
        dispatchStat(now);
        if (qInQueue[c] && isFinite(abandonTime[c])) {
          heap.push(abandonTime[c], EV_ABANDON, c);
        }
      } else if (ev.type === EV_ABANDON) {
        const c = ev.target;
        if (qInQueue[c] && outcome[c] === OUTCOME_PENDING) {
          removeFromQueue(c);
          outcome[c] = OUTCOME_ABANDONED_PATIENCE;
          if (arrival[c] >= warmupEndSec && arrival[c] < totalEndSec) {
            measAbandoned++;
            measWaited++;
            measSumWaitAll += patience[c];
          }
          dispatchStat(now);
        }
      }
    }

    slVals[r] = measOffered > 0 ? (measInSla / measOffered) * 100 : 100;
    pwVals[r] = measOffered > 0 ? (measWaited / measOffered) * 100 : 0;
    asaVals[r] = params.patienceMode === 'none'
      ? (measOffered > 0 ? measSumWaitAll / measOffered : 0)
      : (measAnswered > 0 ? measSumWaitAnswered / measAnswered : 0);
    abVals[r] = measOffered > 0 ? (measAbandoned / measOffered) * 100 : 0;
  }

  const tCrit = reps > 1 ? studentTQuantile(params.confidenceLevel ?? 0.95, reps - 1) : 0;
  const A = (params.callsPer30 * params.ahtSec) / slotSec;
  const erlangSLPct = erlangSL(N, A, params.ahtSec, T) * 100;
  const erlangPwPct = erlangC(N, A) * 100;
  const erlangASASec = erlangASAAll(N, A, params.ahtSec);
  const erlangAbandonPct =
    params.patienceMode === 'exponential'
      ? erlangA(N, params.callsPer30, slotSec, params.ahtSec, params.patienceSec).abandon * 100
      : 0;

  return {
    arrivalPattern: params.arrivalPattern,
    callsPer30: params.callsPer30,
    ahtSec: params.ahtSec,
    seats: N,
    T,
    patienceMode: params.patienceMode,
    patienceSec: params.patienceSec,
    horizonHours: params.horizonHours,
    warmupHours: params.warmupHours,
    replications: reps,
    simSL: computeStat(slVals, tCrit),
    simPw: computeStat(pwVals, tCrit),
    simASA: computeStat(asaVals, tCrit),
    simAbandon: computeStat(abVals, tCrit),
    erlangSLPct,
    erlangPwPct,
    erlangASASec,
    erlangAbandonPct,
  };
}
