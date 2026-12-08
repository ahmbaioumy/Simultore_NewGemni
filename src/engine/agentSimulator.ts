// Phase C: Agent & Shift Simulator Engine
// Supports per-interval coverage curves, shift templates, break/lunch placement & peak protection,
// multi-state accounting (available, on_call, acw, break, lunch, meeting, training, offline),
// Mon-Sun off-day patterns (UAE/custom weekends), proficiency multipliers, occupancy cap,
// flat vs real-offday shrinkage, rostered headcount gap, and What-If sensitivity table.

import {
  AgentState,
  AppConfig,
  ShiftTemplateConfig,
  ShrinkageBreakdownConfig,
  cloneConfig,
} from './config';
import {
  ProcessedDemand,
  formatMinHHMM,
  parseDateString,
  parseIntervalStartMinutes,
  parseRawCsv,
} from './csvCalendar';
import { studentTQuantile } from './erlang';
import {
  EdgeEffectHandlingSummary,
  buildGreedyRoster,
  compute247EdgeTrim,
  computeContiguous247Flags,
  computeMinFloorSeatsLowerBound,
  getEligibleStartModMinSet,
  parseEligibleIntervalsCsv,
  generateEligibleIntervalsCsv,
} from './roster';

export { parseEligibleIntervalsCsv, generateEligibleIntervalsCsv };
import {
  KpiStat,
  OUTCOME_ABANDONED_AT_CLOSE,
  OUTCOME_ABANDONED_PATIENCE,
  OUTCOME_ABANDONED_SHORT,
  OUTCOME_ANSWERED_IN_SLA,
  OUTCOME_ANSWERED_LATE,
  OUTCOME_PENDING,
  generateReplicationCalls,
  runMinimumSeatSearch,
} from './simulator';

const EV_SERVICE_END = 0;
const EV_ACW_END = 1;
const EV_SHIFT_END = 2;
const EV_WINDOW_CLOSE = 3;
const EV_SHIFT_START = 4;
const EV_ARRIVAL = 5;
const EV_ABANDON = 6;

export interface ShrinkageSummary {
  totalPct: number;
  fraction: number;
  breakdown: ShrinkageBreakdownConfig;
}

export function computeShrinkageSummary(s: ShrinkageBreakdownConfig): ShrinkageSummary {
  const raw =
    Math.max(0, s.annualLeavePct) +
    Math.max(0, s.sickPct) +
    Math.max(0, s.trainingPct) +
    Math.max(0, s.coachingPct) +
    Math.max(0, s.meetingsPct) +
    Math.max(0, s.attritionPct);
  const clamped = Math.min(95, raw);
  return {
    totalPct: clamped,
    fraction: clamped / 100,
    breakdown: { ...s },
  };
}

export function computeEffectiveShrinkageSummary(cfg: AppConfig): ShrinkageSummary {
  const ac = cfg.agentSim;
  const activeTemplates =
    ac.staffingInputType === 'auto_eligible'
      ? [ac.autoShiftTemplate || ac.shiftTemplates[0]].filter(Boolean)
      : ac.shiftTemplates;
  const simMeetingAux = activeTemplates.some((t) => t.scheduledAuxMin > 0 && t.auxType === 'meeting');
  const effectiveBreakdown: ShrinkageBreakdownConfig = {
    ...ac.shrinkage,
    meetingsPct: simMeetingAux ? 0 : ac.shrinkage.meetingsPct,
  };
  return computeShrinkageSummary(effectiveBreakdown);
}

// Exact formula: required headcount = basisSeats / (1 - shrinkageFraction)
export function computeRequiredHeadcountFlat(floorSeats: number, shrinkageFraction: number): number {
  if (floorSeats <= 0) return 0;
  const denom = Math.max(0.05, 1 - shrinkageFraction);
  return floorSeats / denom;
}

export function is247Demand(demand: ProcessedDemand, cfg?: AppConfig): boolean {
  if (!demand || demand.windows.length === 0) return false;
  const allFullDay = demand.windows.every((w) => w.openMin === 0 && w.closeMin === 1440);
  if (!allFullDay) return false;
  if (cfg) {
    const calAll247 =
      cfg.calendar.weekdays.length === 7 &&
      cfg.calendar.weekdays.every(
        (w) => w.open && parseTimeHHMM(w.openTime) === 0 && parseTimeHHMM(w.closeTime) === 1440
      );
    if (calAll247) return true;
  }
  const cont = computeContiguous247Flags(demand.windows);
  if (cont.some((c) => c === 1)) return true;
  const weekdaysSeen = new Set(demand.windows.map((w) => w.weekday));
  return weekdaysSeen.size >= 7;
}

export function apply247AgentDefaults(demand: ProcessedDemand, cfg: AppConfig): AppConfig {
  if (!is247Demand(demand, cfg)) return cfg;
  const next = cloneConfig(cfg);
  next.agentSim.staffingInputType = 'auto_eligible';
  next.agentSim.eligibleStartsEnabled = true;
  return next;
}

export interface ScheduledAuxBlock {
  state: 'break' | 'lunch' | 'meeting' | 'training';
  startMin: number; // relative to opening day midnight
  endMin: number;
  startSec: number; // global simulation seconds
  endSec: number;
  durationSec: number;
}

export interface AgentFloorSegment {
  agentIndex: number;
  windowIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  ahtMultiplier: number;
  acwSecPerCall: number;
}

export interface AgentDayAssignment {
  agentIndex: number;
  agentLabel: string;
  tierLabel: string;
  ahtMultiplier: number;
  windowIndex: number;
  dateStr: string;
  displayDate: string;
  weekday: number;
  weekdayLabel: string;
  isOffDay: boolean;
  isWeekend: boolean;
  templateName: string;
  shiftStartMin: number;
  shiftEndMin: number;
  startTimeStr: string;
  endTimeStr: string;
  grossShiftSec: number;
  staffedFloorSec: number;
  breakSec: number;
  lunchSec: number;
  meetingSec: number;
  trainingSec: number;
  breakAuxSec: number;
  auxBlocks: ScheduledAuxBlock[];
  floorSegments: AgentFloorSegment[];
}

export interface AgentRosterAudit {
  passed: boolean;
  noOverlappingBreaks: boolean;
  noShiftBeyondCap: boolean;
  noWorkOnOffDay: boolean;
  allInsideBusinessWindow: boolean;
  noBreaksInPeakProtection: boolean;
  minFloorMet: boolean;
  eligibleStartsOnly: boolean;
  errors: string[];
}

export interface AgentRosterResult {
  agentCount: number;
  epochDayNum: number;
  assignments: AgentDayAssignment[];
  floorSegments: AgentFloorSegment[];
  floorCoverageByWindow: number[][]; // [wi][slotIdx] effective on-floor seats (averaged fraction in slot)
  rosteredAgentsByWindow: number[];
  floorAuditPassed: boolean;
  floorAuditErrors: string[];
  minFloorObserved: number;
  audit: AgentRosterAudit;
  agentTiers: Array<{ agentIndex: number; tierLabel: string; ahtMultiplier: number; offWeekdays: number[] }>;
}

export interface AgentDayKpi {
  agentIndex: number;
  agentLabel: string;
  tierLabel: string;
  ahtMultiplier: number;
  windowIndex: number;
  displayDate: string;
  weekdayLabel: string;
  isOffDay: boolean;
  startTimeStr: string;
  endTimeStr: string;
  grossHours: number;
  floorStaffedHours: number;
  handledHours: number;
  acwHours: number;
  availableHours: number;
  unavailableHours: number;
  breakAuxHours: number;
  breakHours: number;
  lunchHours: number;
  meetingHours: number;
  trainingHours: number;
  callsHandled: number;
  occupancyPct: number;
  utilizationPct: number;
  conservationOk: boolean;
}

export interface AgentIntervalGapRow {
  windowIndex: number;
  slotIndex: number;
  dateStr: string;
  displayDate: string;
  intervalLabel: string;
  plannedVol: number;
  workloadSeats: number;
  floorSeatsScheduled: number;
  requiredFloorSeats: number;
  requiredHeadcountFlat: number;
  rosteredHeadcountUploaded: number | null;
  headcountGap: number | null; // uploaded - required
  slaPct: number;
  asaSec: number;
  ansPct: number;
  occupancyPct: number;
  breakAuxSeats: number;
  edgeExcluded?: boolean;
}

export interface WhatIfRow {
  scenario: string;
  volumeFactor: number;
  ahtFactor: number;
  shrinkagePct: number;
  requiredFloorSeats: number;
  rosteredAgentsPerDay: number;
  requiredHeadcountExact: number;
  requiredHeadcountCeil: number;
  deltaHeadcount: number;
  slaPct: number;
  asaSec: number;
  ansPct: number;
  occupancyPct: number;
  passedTargets: boolean;
  replicationsVerified?: number;
  seedBaseUsed?: number;
  monotonicityFlagged?: boolean;
  monotonicityNote?: string;
}

export interface HeadcountAssumptions {
  is247: boolean;
  shrinkageMode: 'flat_pct' | 'real_offdays';
  requiredFloorSeats: number;
  rosteredAgentsPerDay: number;
  openDaysPerWeek: number;
  workDaysPerAgent: number;
  daysOffPerAgent: number;
  daysOffFactor: number;
  hcBeforeShrinkage: number;
  nonSimulatedShrinkagePct: number;
  formulaText: string;
  edgeEffectHandling: EdgeEffectHandlingSummary;
}

export interface SimpleModeComparison {
  simpleModeMinSeats: number;
  simpleModePeakFloorSeats: number;
  simpleModeOccupancyPct: number;
  agentRosteredPerDay: number;
  agentPeakFloorSeats: number;
  deltaDailyShifts: number;
  deltaFloorSeats: number;
  eligibleStartsCount: number | null;
}

export interface OccupancyBreakdown {
  agentFloorOccupancyPct: number;
  agentTalkOnlyOccupancyPct: number;
  agentGrossTalkPct: number;
  agentGrossWorkPct: number;
  simpleModeOccupancyPct: number | null;
  deltaFloorOccVsSimplePts: number | null;
  deltaTalkOccVsSimplePts: number | null;
  deltaGrossOccVsSimplePts: number | null;
  acwFloorOccPts: number;
  grossHoursMean: number;
  floorStaffedHoursMean: number;
  handledHoursMean: number;
  acwHoursMean: number;
  availableHoursMean: number;
  unavailableHoursMean: number;
  breakHoursMean: number;
  lunchHoursMean: number;
  meetingHoursMean: number;
  trainingHoursMean: number;
  breakPctOfGross: number;
  lunchPctOfGross: number;
  auxPctOfGross: number;
  acwPctOfGross: number;
  talkPctOfGross: number;
  idlePctOfGross: number;
  unavailPctOfGross: number;
  summaryText: string;
}

export interface StartRestrictionCost {
  isSameAs2hRoster: boolean;
  activeModeLabel: string;
  twoHourFloorSeats: number;
  twoHourAgentsPerDay: number;
  twoHourHeadcountExact: number;
  twoHourHeadcountCeil: number;
  twoHourOccupancyPct: number;
  extraFloorSeatsVs2h: number;
  extraAgentsPerDayVs2h: number;
  extraHeadcountExactVs2h: number;
  extraHeadcountCeilVs2h: number;
  summaryText: string;
}

export interface MinimalityVerification {
  confirmedMinimum: boolean;
  verifiedAtReps: number;
  initialBestPool: number;
  acceptedPool: number;
  reducedBy: number;
  poolMinus1Tested: number | null;
  poolMinus1Passed: boolean | null;
  poolMinus2Tested: number | null;
  poolMinus2Passed: boolean | null;
}

export interface TemplateComparisonRecommendation {
  isTemplateBetter: boolean;
  templateFloorSeats: number;
  templateRosteredAgentsPerDay: number;
  templateHeadcountExact: number;
  templateHeadcountCeil: number;
  autoFloorSeats: number;
  autoHeadcountCeil: number;
  message: string;
}

export interface AgentSimEvaluation {
  seatsOrPoolSize: number;
  requiredFloorSeats: number;
  rosteredAgentsPerDay: number;
  requiredHeadcountExact: number;
  requiredHeadcountCeil: number;
  shrinkage: ShrinkageSummary;
  headcountAssumptions: HeadcountAssumptions;
  occupancyBreakdown?: OccupancyBreakdown;
  simpleModeComparison?: SimpleModeComparison;
  startRestrictionCost?: StartRestrictionCost;
  minimalityVerification?: MinimalityVerification;
  templateRecommendation?: TemplateComparisonRecommendation;
  roster: AgentRosterResult;
  passed: boolean;
  occupancyCapPassed: boolean;
  overall: {
    offered: KpiStat;
    answered: KpiStat;
    abandoned: KpiStat;
    slaPct: KpiStat;
    asaSec: KpiStat;
    ansPct: KpiStat;
    abandonRatePct: KpiStat;
    occupancyPct: KpiStat;
    utilizationPct: KpiStat;
    grossShiftSec: KpiStat;
    floorStaffedSec: KpiStat;
    handledSec: KpiStat;
    acwSec: KpiStat;
    availableSec: KpiStat;
    unavailableSec: KpiStat;
    breakAuxSec: KpiStat;
    breakSec: KpiStat;
    lunchSec: KpiStat;
    meetingSec: KpiStat;
    trainingSec: KpiStat;
    conservationErrorMaxSec: number;
  };
  agentDays: AgentDayKpi[];
  byInterval: AgentIntervalGapRow[];
  uploadedRosterSummary: {
    hasUploadedCurve: boolean;
    avgUploadedHeadcount: number;
    avgRequiredHeadcount: number;
    avgGapHeadcount: number;
    deficitIntervalsCount: number;
  };
  whatIfRows: WhatIfRow[];
  infeasibleReason?: string;
  cancelled?: boolean;
  runtimeMs: number;
}

export interface AgentSearchProgress {
  stage: string;
  seats: number;
  repDone: number;
  repTotal: number;
  viaWorker?: boolean;
}

export interface ParsedStaffingCurve {
  valid: boolean;
  warnings: string[];
  errors: string[];
  floorSeatsByWindow: number[][];
  rosteredHeadcountByWindow: Array<Array<number | null>>;
  matchedSlots: number;
  totalSlots: number;
}

function isoToDayNum(iso: string): number {
  return Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000);
}

function parseTimeHHMM(str: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((str || '').trim());
  if (!m) return 0;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh * 60 + mm;
}

// Parse CSV containing Date (optional), Interval, Seats (floor seats), and optional Rostered (headcount)
export function parseStaffingCurveCsv(
  text: string,
  demand: ProcessedDemand,
  cfg: AppConfig
): ParsedStaffingCurve {
  const warnings: string[] = [];
  const errors: string[] = [];
  const floorSeatsByWindow = demand.windows.map((w) => new Array<number>(w.slotCount).fill(0));
  const rosteredHeadcountByWindow = demand.windows.map((w) => new Array<number | null>(w.slotCount).fill(null));
  const totalSlots = demand.windows.reduce((s, w) => s + w.slotCount, 0);

  if (!text.trim() || demand.windows.length === 0) {
    return {
      valid: false,
      warnings,
      errors: ['Empty staffing curve CSV or missing demand windows.'],
      floorSeatsByWindow,
      rosteredHeadcountByWindow,
      matchedSlots: 0,
      totalSlots,
    };
  }

  const raw = parseRawCsv(text, cfg);
  const headersLower = raw.headers.map((h) => h.trim().toLowerCase());
  const dateIdx = headersLower.findIndex((h) => ['date', 'day', 'call_date', 'dt'].includes(h));
  const intIdx = headersLower.findIndex((h) => ['interval', 'int', 'time', 'slot', 'start_time', 'period'].includes(h));
  const seatsIdx = headersLower.findIndex((h) =>
    ['seats', 'floor_seats', 'staffed', 'coverage', 'floor', 'req_seats', 'agents'].includes(h)
  );
  const rosteredIdx = headersLower.findIndex((h) =>
    ['rostered', 'headcount', 'rostered_headcount', 'hc', 'rostered_hc'].includes(h)
  );

  if (intIdx < 0 || (seatsIdx < 0 && rosteredIdx < 0)) {
    return {
      valid: false,
      warnings,
      errors: ['CSV must contain an Interval column and a Seats (or Rostered) column.'],
      floorSeatsByWindow,
      rosteredHeadcountByWindow,
      matchedSlots: 0,
      totalSlots,
    };
  }

  const winByIso = new Map<string, number>();
  demand.windows.forEach((w, idx) => winByIso.set(w.dateStr, idx));

  let matchedSlots = 0;
  for (let r = 0; r < raw.rows.length; r++) {
    const row = raw.rows[r];
    const startMin = parseIntervalStartMinutes(row[intIdx] || '', cfg.slotMinutes);
    if (startMin === null) {
      warnings.push(`Row ${r + 2}: Invalid interval "${row[intIdx] || ''}".`);
      continue;
    }

    const seatsVal = seatsIdx >= 0 ? Math.max(0, Math.round(Number(row[seatsIdx]))) : null;
    const rostVal =
      rosteredIdx >= 0 && row[rosteredIdx] !== undefined && row[rosteredIdx].trim() !== ''
        ? Math.max(0, Number(row[rosteredIdx]))
        : null;

    const targetWinIndices: number[] = [];
    if (dateIdx >= 0 && (row[dateIdx] || '').trim() !== '') {
      const dt = parseDateString(row[dateIdx], cfg.input.dateFormat, cfg.input.allowExcelSerialDate);
      if (!dt) {
        warnings.push(`Row ${r + 2}: Invalid date "${row[dateIdx]}".`);
        continue;
      }
      const wi = winByIso.get(dt.iso);
      if (wi !== undefined) targetWinIndices.push(wi);
    } else {
      for (let wi = 0; wi < demand.windows.length; wi++) targetWinIndices.push(wi);
    }

    for (const wi of targetWinIndices) {
      const w = demand.windows[wi];
      let relMin = startMin;
      if (w.closeMin > 1440 && startMin < w.openMin) relMin += 1440;
      const slotIdx = Math.floor((relMin - w.openMin) / cfg.slotMinutes);
      if (slotIdx >= 0 && slotIdx < w.slotCount) {
        if (seatsVal !== null && Number.isFinite(seatsVal)) {
          floorSeatsByWindow[wi][slotIdx] = seatsVal;
        }
        if (rostVal !== null && Number.isFinite(rostVal)) {
          rosteredHeadcountByWindow[wi][slotIdx] = rostVal;
          if (seatsVal === null) {
            const shr = computeShrinkageSummary(cfg.agentSim.shrinkage).fraction;
            floorSeatsByWindow[wi][slotIdx] = Math.max(0, Math.round(rostVal * (1 - shr)));
          }
        }
        matchedSlots++;
      }
    }
  }

  return {
    valid: matchedSlots > 0,
    warnings,
    errors,
    floorSeatsByWindow,
    rosteredHeadcountByWindow,
    matchedSlots,
    totalSlots,
  };
}

export function generateSampleStaffingCsv(
  demand: ProcessedDemand,
  baselineSeats: number,
  cfg: AppConfig
): string {
  const greedy = buildGreedyRoster(baselineSeats, demand.windows, cfg);
  const shr = computeShrinkageSummary(cfg.agentSim.shrinkage).fraction;
  const lines = ['Date,Interval,Seats,Rostered'];
  for (let wi = 0; wi < demand.windows.length; wi++) {
    const w = demand.windows[wi];
    const cov = greedy.coverageByWindow[wi] || [];
    for (let s = 0; s < w.slotCount; s++) {
      const seats = cov[s] ?? 0;
      const rostered = Math.ceil(computeRequiredHeadcountFlat(seats, shr));
      lines.push(`${w.displayDate},${formatMinHHMM(w.openMin + s * cfg.slotMinutes)},${seats},${rostered}`);
    }
  }
  return lines.join('\n');
}

// Fast binary min-heap for agent DES
class AgentEventHeap {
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
    if (this.time[i] !== this.time[j]) return this.time[i] < this.time[j];
    if (this.type[i] !== this.type[j]) return this.type[i] < this.type[j];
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
      } else break;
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
        } else break;
      }
    }
    return out;
  }

  isEmpty(): boolean {
    return this.size === 0;
  }
}

function assignAgentProficiency(
  agentCount: number,
  cfg: AppConfig
): Array<{ tierLabel: string; ahtMultiplier: number }> {
  const tiers = cfg.agentSim.proficiencyTiers;
  if (!tiers || tiers.length === 0) {
    return Array.from({ length: agentCount }, () => ({ tierLabel: 'Standard (1.0x)', ahtMultiplier: 1.0 }));
  }
  const totalShare = tiers.reduce((s, t) => s + Math.max(0, t.sharePct), 0);
  if (totalShare <= 0) {
    return Array.from({ length: agentCount }, () => ({ tierLabel: tiers[0].label, ahtMultiplier: tiers[0].ahtMultiplier }));
  }
  const out: Array<{ tierLabel: string; ahtMultiplier: number }> = [];
  for (let a = 0; a < agentCount; a++) {
    const frac = ((a + 0.5) / agentCount) * totalShare;
    let cum = 0;
    let picked = tiers[tiers.length - 1];
    for (const t of tiers) {
      cum += Math.max(0, t.sharePct);
      if (frac <= cum) {
        picked = t;
        break;
      }
    }
    out.push({ tierLabel: picked.label, ahtMultiplier: Math.max(0.1, picked.ahtMultiplier) });
  }
  return out;
}

function assignOffDaysForAgent(agentIndex: number, cfg: AppConfig): number[] {
  const wp = cfg.agentSim.weeklyPattern;
  const offCount = Math.max(0, Math.min(6, Math.round(wp.daysOffPerAgent)));
  if (offCount === 0) return [];
  if (!wp.staggerOffDays && wp.weekendWeekdays.length > 0) {
    const out: number[] = [];
    for (const wd of wp.weekendWeekdays) {
      if (out.length < offCount && !out.includes(wd)) out.push(wd);
    }
    for (let wd = 0; wd < 7 && out.length < offCount; wd++) {
      if (!out.includes(wd)) out.push(wd);
    }
    return out;
  }
  // Consecutive or staggered pairs rotating across 7-day cycle, anchored by weekendWeekdays first
  const anchor = wp.weekendWeekdays.length > 0 ? wp.weekendWeekdays[0] : 5;
  const startDay = (anchor + agentIndex) % 7;
  const out: number[] = [];
  for (let k = 0; k < offCount; k++) {
    out.push((startDay + k) % 7);
  }
  return out;
}

// Schedule paid breaks, lunch, and aux cleanly avoiding overlaps and peak-protection window
function scheduleAuxInsideShift(
  shiftStartMin: number,
  shiftEndMin: number,
  agentIdx: number,
  tpl: ShiftTemplateConfig,
  cfg: AppConfig,
  dayBaseSec: number
): { aux: ScheduledAuxBlock[]; auditNotes: string[] } {
  const rules = cfg.agentSim.breakRules;
  const auditNotes: string[] = [];
  const placed: ScheduledAuxBlock[] = [];

  const peakStart = rules.peakProtectionEnabled ? parseTimeHHMM(rules.peakProtectionStartTime) : -1;
  const peakEnd = rules.peakProtectionEnabled ? parseTimeHHMM(rules.peakProtectionEndTime) : -1;

  const overlapsPeak = (s: number, e: number): boolean => {
    if (!rules.peakProtectionEnabled || peakEnd <= peakStart) return false;
    return (
      (s < peakEnd && e > peakStart) ||
      (s < peakEnd + 1440 && e > peakStart + 1440)
    );
  };

  const overlapsExisting = (s: number, e: number, minGap: number): boolean => {
    for (const b of placed) {
      if (s < b.endMin + minGap && e + minGap > b.startMin) return true;
    }
    return false;
  };

  const pushAux = (state: ScheduledAuxBlock['state'], sMin: number, eMin: number) => {
    placed.push({
      state,
      startMin: sMin,
      endMin: eMin,
      startSec: dayBaseSec + sMin * 60,
      endSec: dayBaseSec + eMin * 60,
      durationSec: (eMin - sMin) * 60,
    });
  };

  const findSlot = (
    durMin: number,
    winStartMin: number,
    winEndMin: number,
    preferMin: number,
    minGap: number
  ): [number, number] | null => {
    const lo = Math.max(shiftStartMin + 15, winStartMin);
    const hi = Math.min(shiftEndMin - 15 - durMin, winEndMin - durMin);
    if (hi < lo) return null;

    const candidates: number[] = [];
    for (let m = lo; m <= hi; m += 15) candidates.push(m);
    if (!candidates.includes(lo)) candidates.unshift(lo);

    // Sort by closeness to preferred minute + stagger bias
    candidates.sort((a, b) => Math.abs(a - preferMin) - Math.abs(b - preferMin));

    // Pass 1: respect both peak protection and minGap
    for (const s of candidates) {
      const e = s + durMin;
      if (!overlapsPeak(s, e) && !overlapsExisting(s, e, minGap)) return [s, e];
    }
    // Pass 2: respect peak protection with zero gap
    for (const s of candidates) {
      const e = s + durMin;
      if (!overlapsPeak(s, e) && !overlapsExisting(s, e, 0)) return [s, e];
    }
    // Pass 3: respect non-overlap anywhere in shift (even if peak overlaps)
    for (let s = shiftStartMin + 15; s <= shiftEndMin - 15 - durMin; s += 15) {
      const e = s + durMin;
      if (!overlapsPeak(s, e) && !overlapsExisting(s, e, 0)) return [s, e];
    }
    for (let s = shiftStartMin; s <= shiftEndMin - durMin; s += 15) {
      const e = s + durMin;
      if (!overlapsExisting(s, e, 0)) return [s, e];
    }
    return null;
  };

  const stagger = (agentIdx % 4) * Math.max(0, rules.staggerOffsetMin);

  // 1. Place lunch first inside configurable lunch window
  if (tpl.lunchMin > 0) {
    const lWinS = shiftStartMin + tpl.lunchWindowStartOffsetMin;
    const lWinE = shiftStartMin + tpl.lunchWindowEndOffsetMin;
    const pref = Math.min(lWinE - tpl.lunchMin, lWinS + stagger);
    const slot = findSlot(tpl.lunchMin, lWinS, lWinE, pref, rules.minGapBetweenBreaksMin);
    if (slot) {
      pushAux('lunch', slot[0], slot[1]);
    } else {
      auditNotes.push(`Agent ${agentIdx + 1}: unable to place lunch (${tpl.lunchMin}m) without overlap.`);
    }
  }

  // 2. Place paid breaks evenly before / after midpoint
  const durMin = shiftEndMin - shiftStartMin;
  for (let b = 0; b < tpl.paidBreaksCount; b++) {
    if (tpl.paidBreakMin <= 0) continue;
    const frac = (b + 1) / (tpl.paidBreaksCount + 1);
    const pref = shiftStartMin + Math.round((durMin * frac) / 15) * 15 + (b % 2 === 0 ? stagger % 60 : -(stagger % 60));
    const slot = findSlot(
      tpl.paidBreakMin,
      shiftStartMin + 30,
      shiftEndMin - 30,
      pref,
      rules.minGapBetweenBreaksMin
    );
    if (slot) {
      pushAux('break', slot[0], slot[1]);
    } else {
      auditNotes.push(`Agent ${agentIdx + 1}: unable to place paid break #${b + 1}.`);
    }
  }

  // 3. Place optional scheduled aux (meeting / training)
  if (tpl.scheduledAuxMin > 0) {
    const pref = shiftEndMin - tpl.scheduledAuxMin - 30;
    const slot = findSlot(
      tpl.scheduledAuxMin,
      shiftStartMin + 30,
      shiftEndMin - 15,
      pref,
      15
    );
    if (slot) {
      pushAux(tpl.auxType, slot[0], slot[1]);
    } else {
      auditNotes.push(`Agent ${agentIdx + 1}: unable to place scheduled ${tpl.auxType}.`);
    }
  }

  placed.sort((a, b) => a.startMin - b.startMin);
  return { aux: placed, auditNotes };
}

function decomposeCoverageCurveToSegments(
  coverageByWindow: number[][],
  demand: ProcessedDemand,
  cfg: AppConfig
): { segments: AgentFloorSegment[]; maxConcurrentSeats: number } {
  const slotMin = cfg.slotMinutes;
  const slotSec = slotMin * 60;
  const W = demand.windows.length;
  const epochDayNum = W > 0 ? isoToDayNum(demand.windows[0].dateStr) : 0;
  const segments: AgentFloorSegment[] = [];
  let maxConcurrentSeats = 0;

  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    const cov = coverageByWindow[wi] || [];
    const openDayNum = isoToDayNum(w.dateStr);
    const dayBase = (openDayNum - epochDayNum) * 86400;

    // Maintain active agent slots by seat index so continuous coverage stays as continuous shifts
    let activeSeats: Array<{ seatIndex: number; startSlot: number }> = [];
    let curMax = 0;
    for (let s = 0; s <= w.slotCount; s++) {
      const desired = s < w.slotCount ? Math.max(0, Math.round(cov[s] ?? 0)) : 0;
      if (desired > curMax) curMax = desired;
      while (activeSeats.length > desired) {
        const popped = activeSeats.pop()!;
        const startSec = dayBase + (w.openMin + popped.startSlot * slotMin) * 60;
        const endSec = dayBase + (w.openMin + s * slotMin) * 60;
        if (endSec > startSec) {
          segments.push({
            agentIndex: popped.seatIndex,
            windowIndex: wi,
            startSec,
            endSec,
            durationSec: endSec - startSec,
            ahtMultiplier: 1.0,
            acwSecPerCall: 0,
          });
        }
      }
      while (activeSeats.length < desired) {
        const used = new Set(activeSeats.map((a) => a.seatIndex));
        let idx = 0;
        while (used.has(idx)) idx++;
        activeSeats.push({ seatIndex: idx, startSlot: s });
      }
    }
    if (curMax > maxConcurrentSeats) maxConcurrentSeats = curMax;
  }

  return { segments, maxConcurrentSeats };
}

export function buildAgentRoster(
  agentCount: number,
  demand: ProcessedDemand,
  cfg: AppConfig,
  options?: {
    overrideCoverageByWindow?: number[][];
    zeroBreakParityMode?: boolean;
  }
): AgentRosterResult {
  const W = demand.windows.length;
  const epochDayNum = W > 0 ? isoToDayNum(demand.windows[0].dateStr) : 0;
  const slotMin = cfg.slotMinutes;
  const slotSec = slotMin * 60;
  const D = cfg.seats.productiveHoursPerDay;
  const auditErrors: string[] = [];

  // Option A: Per-interval coverage curve passed directly
  if (options?.overrideCoverageByWindow) {
    const covCurve = options.overrideCoverageByWindow;
    const { segments, maxConcurrentSeats } = decomposeCoverageCurveToSegments(covCurve, demand, cfg);
    const poolSize = Math.max(1, maxConcurrentSeats);
    const profs = assignAgentProficiency(poolSize, cfg);
    const assignments: AgentDayAssignment[] = [];

    for (const seg of segments) {
      const p = profs[seg.agentIndex] ?? { tierLabel: 'Standard (1.0x)', ahtMultiplier: 1.0 };
      seg.ahtMultiplier = p.ahtMultiplier;
    }

    for (let wi = 0; wi < W; wi++) {
      const w = demand.windows[wi];
      const daySegs = segments.filter((s) => s.windowIndex === wi);
      const dayBase = (isoToDayNum(w.dateStr) - epochDayNum) * 86400;
      const byAgent = new Map<number, AgentFloorSegment[]>();
      for (const seg of daySegs) {
        if (!byAgent.has(seg.agentIndex)) byAgent.set(seg.agentIndex, []);
        byAgent.get(seg.agentIndex)!.push(seg);
      }
      for (let a = 0; a < poolSize; a++) {
        const list = byAgent.get(a) || [];
        const p = profs[a];
        const totalFloor = list.reduce((acc, x) => acc + x.durationSec, 0);
        const minS = list.length > 0 ? Math.min(...list.map((x) => Math.round((x.startSec - dayBase) / 60))) : w.openMin;
        const maxE = list.length > 0 ? Math.max(...list.map((x) => Math.round((x.endSec - dayBase) / 60))) : w.openMin;
        assignments.push({
          agentIndex: a,
          agentLabel: `Seat ${a + 1}`,
          tierLabel: p.tierLabel,
          ahtMultiplier: p.ahtMultiplier,
          windowIndex: wi,
          dateStr: w.dateStr,
          displayDate: w.displayDate,
          weekday: w.weekday,
          weekdayLabel: w.weekdayLabel,
          isOffDay: list.length === 0,
          isWeekend: cfg.agentSim.weeklyPattern.weekendWeekdays.includes(w.weekday),
          templateName: list.length > 0 ? 'Per-Interval Curve' : 'UNSCHEDULED',
          shiftStartMin: minS,
          shiftEndMin: maxE,
          startTimeStr: list.length > 0 ? formatMinHHMM(minS) : '—',
          endTimeStr: list.length > 0 ? formatMinHHMM(maxE) : '—',
          grossShiftSec: totalFloor,
          staffedFloorSec: totalFloor,
          breakSec: 0,
          lunchSec: 0,
          meetingSec: 0,
          trainingSec: 0,
          breakAuxSec: 0,
          auxBlocks: [],
          floorSegments: list,
        });
      }
    }

    const floorX = cfg.calendar.minCoverageEnabled ? Math.max(0, Math.round(cfg.calendar.minCoverageSeats)) : 0;
    const floorAuditErrors: string[] = [];
    let minFloorObserved = Infinity;
    for (let wi = 0; wi < W; wi++) {
      const cov = covCurve[wi] || [];
      for (let s = 0; s < cov.length; s++) {
        if (cov[s] < minFloorObserved) minFloorObserved = cov[s];
        if (floorX > 0 && cov[s] < floorX - 1e-6) {
          floorAuditErrors.push(`${demand.windows[wi].displayDate} slot ${s + 1}: ${cov[s].toFixed(2)} < min floor ${floorX}`);
        }
      }
    }
    if (!isFinite(minFloorObserved)) minFloorObserved = 0;
    const minFloorMet = floorAuditErrors.length === 0;

    return {
      agentCount: poolSize,
      epochDayNum,
      assignments,
      floorSegments: segments,
      floorCoverageByWindow: covCurve,
      rosteredAgentsByWindow: demand.windows.map((_, wi) =>
        new Set(segments.filter((s) => s.windowIndex === wi).map((s) => s.agentIndex)).size
      ),
      floorAuditPassed: minFloorMet,
      floorAuditErrors,
      minFloorObserved,
      audit: {
        passed: auditErrors.length === 0,
        noOverlappingBreaks: true,
        noShiftBeyondCap: true,
        noWorkOnOffDay: true,
        allInsideBusinessWindow: true,
        noBreaksInPeakProtection: true,
        minFloorMet,
        eligibleStartsOnly: true,
        errors: auditErrors,
      },
      agentTiers: profs.map((p, i) => ({
        agentIndex: i,
        tierLabel: p.tierLabel,
        ahtMultiplier: p.ahtMultiplier,
        offWeekdays: [],
      })),
    };
  }

  // Option B: Parity Zero-Break Mode (exact match with Simple Mode greedy blocks)
  if (options?.zeroBreakParityMode) {
    const greedy = buildGreedyRoster(agentCount, demand.windows, cfg);
    const profs = Array.from({ length: agentCount }, () => ({ tierLabel: 'Standard (1.0x)', ahtMultiplier: 1.0 }));
    const segments: AgentFloorSegment[] = greedy.blocks.map((b) => ({
      agentIndex: b.seatIndex,
      windowIndex: b.windowIndex,
      startSec: b.startSec,
      endSec: b.endSec,
      durationSec: b.scheduledSeconds,
      ahtMultiplier: 1.0,
      acwSecPerCall: 0,
    }));

    const assignments: AgentDayAssignment[] = greedy.blocks.map((b) => {
      const w = demand.windows[b.windowIndex];
      return {
        agentIndex: b.seatIndex,
        agentLabel: `Agent ${b.seatIndex + 1}`,
        tierLabel: 'Standard (1.0x)',
        ahtMultiplier: 1.0,
        windowIndex: b.windowIndex,
        dateStr: b.dateStr,
        displayDate: b.displayDate,
        weekday: w.weekday,
        weekdayLabel: b.weekdayLabel,
        isOffDay: false,
        isWeekend: cfg.agentSim.weeklyPattern.weekendWeekdays.includes(w.weekday),
        templateName: 'Simple Greedy Parity',
        shiftStartMin: w.openMin + b.startSlot * slotMin,
        shiftEndMin: w.openMin + (b.startSlot + b.lengthSlots) * slotMin,
        startTimeStr: b.startTimeStr,
        endTimeStr: b.endTimeStr,
        grossShiftSec: b.scheduledSeconds,
        staffedFloorSec: b.scheduledSeconds,
        breakSec: 0,
        lunchSec: 0,
        meetingSec: 0,
        trainingSec: 0,
        breakAuxSec: 0,
        auxBlocks: [],
        floorSegments: segments.filter((s) => s.agentIndex === b.seatIndex && s.windowIndex === b.windowIndex),
      };
    });

    return {
      agentCount,
      epochDayNum: greedy.epochDayNum,
      assignments,
      floorSegments: segments,
      floorCoverageByWindow: greedy.coverageByWindow,
      rosteredAgentsByWindow: demand.windows.map(() => agentCount),
      floorAuditPassed: greedy.floorAuditPassed,
      floorAuditErrors: [...greedy.floorAuditErrors],
      minFloorObserved: greedy.minCoverageObserved,
      audit: {
        passed: greedy.auditPassed,
        noOverlappingBreaks: true,
        noShiftBeyondCap: greedy.auditPassed,
        noWorkOnOffDay: true,
        allInsideBusinessWindow: greedy.auditPassed,
        noBreaksInPeakProtection: true,
        minFloorMet: greedy.floorAuditPassed,
        eligibleStartsOnly: true,
        errors: [...greedy.auditErrors],
      },
      agentTiers: profs.map((p, i) => ({
        agentIndex: i,
        tierLabel: p.tierLabel,
        ahtMultiplier: p.ahtMultiplier,
        offWeekdays: [],
      })),
    };
  }

  // Option C: Full Agent Roster (Auto-Shift Eligible Intervals OR Shift Templates)
  // with Off-Days, Breaks, Lunch, Peak Protection, Min Floor & Proficiency
  const useOffDays = cfg.agentSim.shrinkageMode === 'real_offdays';
  const isAutoEligible = cfg.agentSim.staffingInputType === 'auto_eligible';
  const floorX = cfg.calendar.minCoverageEnabled ? Math.max(0, Math.round(cfg.calendar.minCoverageSeats)) : 0;
  const eligibleModSet =
    isAutoEligible && cfg.agentSim.eligibleStartsEnabled
      ? getEligibleStartModMinSet(cfg.agentSim.eligibleStartIntervals, slotMin)
      : null;

  const profs = assignAgentProficiency(agentCount, cfg);
  const agentTiers = profs.map((p, i) => ({
    agentIndex: i,
    tierLabel: p.tierLabel,
    ahtMultiplier: p.ahtMultiplier,
    offWeekdays: useOffDays ? assignOffDaysForAgent(i, cfg) : [],
  }));

  const templates =
    cfg.agentSim.shiftTemplates.length > 0
      ? cfg.agentSim.shiftTemplates
      : [
          {
            id: 'default',
            name: 'Default Shift',
            startTime: '08:00',
            lengthHours: D,
            paidBreaksCount: 0,
            paidBreakMin: 0,
            lunchMin: 0,
            lunchWindowStartOffsetMin: 180,
            lunchWindowEndOffsetMin: 300,
            acwSecPerCall: 0,
            scheduledAuxMin: 0,
            auxType: 'meeting' as const,
          },
        ];

  const autoTpl = cfg.agentSim.autoShiftTemplate || templates[0];

  const contToNext = computeContiguous247Flags(demand.windows);
  const demandErlangsByWindow = demand.windows.map((w) =>
    w.slotVol.map((v, s) => (v * w.slotAht[s]) / slotSec)
  );
  const floorCoverageByWindow: number[][] = demand.windows.map((w) => new Array<number>(w.slotCount).fill(0));
  const winDayBaseSec = demand.windows.map((w) => (isoToDayNum(w.dateStr) - epochDayNum) * 86400);

  const resolveCovSlot = (startWi: number, offsetSlot: number): { wi: number; slot: number } | null => {
    let curWi = startWi;
    let rem = offsetSlot;
    while (curWi < W) {
      const sc = demand.windows[curWi].slotCount;
      if (rem < sc) return { wi: curWi, slot: rem };
      if (!contToNext[curWi]) return null;
      rem -= sc;
      curWi++;
    }
    return null;
  };

  const assignments: AgentDayAssignment[] = [];
  const floorSegments: AgentFloorSegment[] = [];
  const rosteredAgentsByWindow: number[] = new Array<number>(W).fill(0);
  const floorAuditErrors: string[] = [];

  let noOverlappingBreaks = true;
  let noShiftBeyondCap = true;
  let noWorkOnOffDay = true;
  let allInsideBusinessWindow = true;
  let noBreaksInPeakProtection = true;
  let eligibleStartsOnly = true;
  let minFloorObserved = Infinity;

  const peakStartMin = cfg.agentSim.breakRules.peakProtectionEnabled
    ? parseTimeHHMM(cfg.agentSim.breakRules.peakProtectionStartTime)
    : -1;
  const peakEndMin = cfg.agentSim.breakRules.peakProtectionEnabled
    ? parseTimeHHMM(cfg.agentSim.breakRules.peakProtectionEndTime)
    : -1;

  const maxAllowedGrossHours = isAutoEligible
    ? Math.max(D, autoTpl.lengthHours)
    : Math.max(D, ...templates.map((t) => t.lengthHours));
  const maxAllowedGrossMin = maxAllowedGrossHours * 60;

  const agentPrevEndGlobalMin = new Float64Array(agentCount).fill(-1e12);
  const agentClockDayMin: Array<Map<number, number>> = Array.from({ length: agentCount }, () => new Map());

  interface ShiftCandidate {
    tpl: ShiftTemplateConfig;
    sMin: number;
    eMin: number;
    label: string;
  }

  const winMeta = demand.windows.map((w, wi) => {
    const openDayNum = isoToDayNum(w.dateStr);
    const dayBaseSec = winDayBaseSec[wi];
    const canCrossNext = contToNext[wi] === 1;
    let spanCloseMin = w.closeMin;
    let spanEndWi = wi;
    while (contToNext[spanEndWi]) {
      spanEndWi++;
      spanCloseMin += demand.windows[spanEndWi].slotCount * slotMin;
    }
    const winCandidates: ShiftCandidate[] = [];
    if (isAutoEligible) {
      const lenMin = Math.min(Math.round(autoTpl.lengthHours * 60), w.slotCount * slotMin);
      const stepSlots = Math.max(1, cfg.sim.shiftGranularitySlots);
      const stepMin = stepSlots * slotMin;
      const latestFeasibleStart = canCrossNext
        ? Math.max(w.openMin, w.closeMin - slotMin)
        : Math.max(w.openMin, w.closeMin - lenMin);

      const candidateStarts = new Set<number>();
      // ALWAYS include open time
      candidateStarts.add(w.openMin);

      // ALWAYS include latest feasible start (close - shift length)
      if (canCrossNext || w.closeMin - w.openMin >= lenMin) {
        candidateStarts.add(latestFeasibleStart);
      }

      // Step every stepSlots from open time up to latestFeasibleStart
      for (let sMin = w.openMin; sMin <= latestFeasibleStart; sMin += stepMin) {
        if (!eligibleModSet || eligibleModSet.has(((sMin % 1440) + 1440) % 1440)) {
          candidateStarts.add(sMin);
        }
      }

      const sortedStarts = Array.from(candidateStarts).sort((a, b) => a - b);
      for (const sMin of sortedStarts) {
        const eMin = sMin + lenMin;
        // Only allow starts whose whole shift (and breaks) fits inside open window, unless 24/7 continuous
        if (!canCrossNext && eMin > w.closeMin) continue;
        if (eMin > spanCloseMin) continue;
        winCandidates.push({
          tpl: autoTpl,
          sMin,
          eMin,
          label: `Auto ${formatMinHHMM(sMin)}`,
        });
      }
      if (winCandidates.length === 0) {
        eligibleStartsOnly = false;
        auditErrors.push(
          `No eligible shift start fits a ${autoTpl.lengthHours}h shift inside ${w.displayDate} window.`
        );
      }
    } else {
      for (const tpl of templates) {
        const lenMin = Math.min(Math.round(tpl.lengthHours * 60), w.slotCount * slotMin);
        let sMin = parseTimeHHMM(tpl.startTime);
        if (w.closeMin > 1440 && sMin < w.openMin) sMin += 1440;
        if (sMin < w.openMin) sMin = w.openMin;
        if (!canCrossNext && sMin + lenMin > w.closeMin) {
          sMin = Math.max(w.openMin, w.closeMin - lenMin);
        } else if (sMin + lenMin > spanCloseMin) {
          sMin = Math.max(w.openMin, spanCloseMin - lenMin);
        }
        const eMin = Math.min(spanCloseMin, sMin + lenMin);
        winCandidates.push({ tpl, sMin, eMin, label: tpl.name });
      }
    }
    return { w, openDayNum, dayBaseSec, canCrossNext, spanCloseMin, spanEndWi, winCandidates };
  });

  const assignAgentWindow = (wi: number, a: number) => {
    const { w, openDayNum, dayBaseSec, spanCloseMin, spanEndWi, winCandidates } = winMeta[wi];
    const floorCov = floorCoverageByWindow[wi];
    const tier = agentTiers[a];
    const isOffDay = useOffDays && tier.offWeekdays.includes(w.weekday);
    const isWeekend = cfg.agentSim.weeklyPattern.weekendWeekdays.includes(w.weekday);

    const agentCands = (isOffDay || winCandidates.length === 0)
      ? []
      : winCandidates.filter((c) => {
          const gStart = (openDayNum - epochDayNum) * 1440 + c.sMin;
          if (gStart < agentPrevEndGlobalMin[a] - 1e-6) return false;
          const addedByDay = new Map<number, number>();
          let cur = c.sMin;
          while (cur < c.eMin - 1e-6) {
            const clockDay = openDayNum + Math.floor(cur / 1440);
            const nextMidnight = (Math.floor(cur / 1440) + 1) * 1440;
            const segEnd = Math.min(c.eMin, nextMidnight);
            addedByDay.set(clockDay, (addedByDay.get(clockDay) ?? 0) + (segEnd - cur));
            cur = segEnd;
          }
          for (const [cd, addM] of addedByDay.entries()) {
            if ((agentClockDayMin[a].get(cd) ?? 0) + addM > maxAllowedGrossMin + 1e-6) {
              return false;
            }
          }
          return true;
        });

    if (isOffDay || agentCands.length === 0) {
      assignments.push({
        agentIndex: a,
        agentLabel: `Agent ${a + 1}`,
        tierLabel: tier.tierLabel,
        ahtMultiplier: tier.ahtMultiplier,
        windowIndex: wi,
        dateStr: w.dateStr,
        displayDate: w.displayDate,
        weekday: w.weekday,
        weekdayLabel: w.weekdayLabel,
        isOffDay: true,
        isWeekend,
        templateName: isOffDay ? 'OFF DAY' : (winCandidates.length === 0 ? 'NO ELIGIBLE SHIFT' : 'REST / OVERNIGHT CARRYOVER'),
        shiftStartMin: w.openMin,
        shiftEndMin: w.openMin,
        startTimeStr: 'OFF',
        endTimeStr: 'OFF',
        grossShiftSec: 0,
        staffedFloorSec: 0,
        breakSec: 0,
        lunchSec: 0,
        meetingSec: 0,
        trainingSec: 0,
        breakAuxSec: 0,
        auxBlocks: [],
        floorSegments: [],
      });
      return;
    }

    let pickedCand = agentCands[0];
    let pickedFound = false;

    if (floorX > 0) {
      let minCov = Infinity;
      let k0 = -1;
      for (let s = 0; s < w.slotCount; s++) {
        if (floorCov[s] < minCov - 1e-9) {
          minCov = floorCov[s];
          k0 = s;
        }
      }
      if (minCov < floorX - 1e-6 && k0 >= 0) {
        const k0StartMin = w.openMin + k0 * slotMin;
        const k0EndMin = k0StartMin + slotMin;
        const covering = agentCands.filter((c) => c.sMin < k0EndMin && c.eMin > k0StartMin);
        if (covering.length > 0) {
          let bestReach = -1;
          let bestScore = -Infinity;
          for (const c of covering) {
            const reach = Math.min(w.closeMin, c.eMin);
            const sSlotStart = Math.floor((c.sMin - w.openMin) / slotMin);
            const sSlotEnd = Math.ceil((c.eMin - w.openMin) / slotMin);
            let score = 0;
            for (let s = sSlotStart; s < sSlotEnd; s++) {
              const pos = resolveCovSlot(wi, s);
              if (pos) score += demandErlangsByWindow[pos.wi][pos.slot] - floorCoverageByWindow[pos.wi][pos.slot];
            }
            if (reach > bestReach || (reach === bestReach && score > bestScore + 1e-12)) {
              bestReach = reach;
              bestScore = score;
              pickedCand = c;
              pickedFound = true;
            }
          }
        } else {
          let bestFloorGain = -Infinity;
          let bestScore = -Infinity;
          for (const c of agentCands) {
            const sSlotStart = Math.floor((c.sMin - w.openMin) / slotMin);
            const sSlotEnd = Math.ceil((c.eMin - w.openMin) / slotMin);
            let gain = 0;
            let score = 0;
            for (let s = sSlotStart; s < sSlotEnd; s++) {
              const pos = resolveCovSlot(wi, s);
              if (pos) {
                if (floorCoverageByWindow[pos.wi][pos.slot] < floorX) gain += floorX - floorCoverageByWindow[pos.wi][pos.slot];
                score += demandErlangsByWindow[pos.wi][pos.slot] - floorCoverageByWindow[pos.wi][pos.slot];
              }
            }
            if (gain > bestFloorGain + 1e-9 || (Math.abs(gain - bestFloorGain) <= 1e-9 && score > bestScore + 1e-12)) {
              bestFloorGain = gain;
              bestScore = score;
              pickedCand = c;
              pickedFound = true;
            }
          }
        }
      }
    }

    if (!pickedFound) {
      let bestScore = -Infinity;
      for (const c of agentCands) {
        const sSlotStart = Math.floor((c.sMin - w.openMin) / slotMin);
        const sSlotEnd = Math.ceil((c.eMin - w.openMin) / slotMin);
        let score = 0;
        for (let s = sSlotStart; s < sSlotEnd; s++) {
          const pos = resolveCovSlot(wi, s);
          if (pos) score += demandErlangsByWindow[pos.wi][pos.slot] - floorCoverageByWindow[pos.wi][pos.slot];
        }
        if (score > bestScore + 1e-12) {
          bestScore = score;
          pickedCand = c;
        }
      }
    }

    const bestTpl = pickedCand.tpl;
    const bestStartMin = pickedCand.sMin;
    const bestEndMin = pickedCand.eMin;
    const pickedLabel = pickedCand.label;

    agentPrevEndGlobalMin[a] = (openDayNum - epochDayNum) * 1440 + bestEndMin;
    {
      let cur = bestStartMin;
      while (cur < bestEndMin - 1e-6) {
        const clockDay = openDayNum + Math.floor(cur / 1440);
        const nextMidnight = (Math.floor(cur / 1440) + 1) * 1440;
        const segEnd = Math.min(bestEndMin, nextMidnight);
        agentClockDayMin[a].set(clockDay, (agentClockDayMin[a].get(clockDay) ?? 0) + (segEnd - cur));
        cur = segEnd;
      }
    }

    if (eligibleModSet) {
      const modMin = ((bestStartMin % 1440) + 1440) % 1440;
      if (!eligibleModSet.has(modMin)) {
        eligibleStartsOnly = false;
        auditErrors.push(`Agent ${a + 1} on ${w.displayDate}: shift start ${formatMinHHMM(bestStartMin)} not in eligible list.`);
      }
    }

    rosteredAgentsByWindow[wi]++;
    const { aux, auditNotes } = scheduleAuxInsideShift(
      bestStartMin,
      bestEndMin,
      a,
      bestTpl,
      cfg,
      dayBaseSec
    );
    if (auditNotes.length > 0) auditErrors.push(...auditNotes);

    const segs: AgentFloorSegment[] = [];
    let curMin = bestStartMin;
    let breakSec = 0;
    let lunchSec = 0;
    let meetingSec = 0;
    let trainingSec = 0;

    for (let i = 0; i < aux.length; i++) {
      const b = aux[i];
      if (b.startMin > curMin) {
        segs.push({
          agentIndex: a,
          windowIndex: wi,
          startSec: dayBaseSec + curMin * 60,
          endSec: dayBaseSec + b.startMin * 60,
          durationSec: (b.startMin - curMin) * 60,
          ahtMultiplier: tier.ahtMultiplier,
          acwSecPerCall: bestTpl.acwSecPerCall,
        });
      }
      if (b.state === 'break') breakSec += b.durationSec;
      else if (b.state === 'lunch') lunchSec += b.durationSec;
      else if (b.state === 'meeting') meetingSec += b.durationSec;
      else if (b.state === 'training') trainingSec += b.durationSec;

      if (i > 0 && b.startMin < aux[i - 1].endMin - 1e-6) {
        noOverlappingBreaks = false;
        auditErrors.push(`Agent ${a + 1} on ${w.displayDate}: overlapping break/lunch blocks.`);
      }
      if (
        cfg.agentSim.breakRules.peakProtectionEnabled &&
        peakEndMin > peakStartMin &&
        (b.state === 'break' || b.state === 'lunch') &&
        ((b.startMin < peakEndMin && b.endMin > peakStartMin) ||
          (b.startMin < peakEndMin + 1440 && b.endMin > peakStartMin + 1440))
      ) {
        noBreaksInPeakProtection = false;
        auditErrors.push(
          `Agent ${a + 1} on ${w.displayDate}: ${b.state} (${formatMinHHMM(b.startMin)}-${formatMinHHMM(b.endMin)}) enters peak-protection window.`
        );
      }
      if (b.startMin < w.openMin || b.endMin > spanCloseMin) {
        allInsideBusinessWindow = false;
        auditErrors.push(`Agent ${a + 1} on ${w.displayDate}: aux block outside business window.`);
      }

      curMin = Math.max(curMin, b.endMin);
    }

    if (curMin < bestEndMin) {
      segs.push({
        agentIndex: a,
        windowIndex: wi,
        startSec: dayBaseSec + curMin * 60,
        endSec: dayBaseSec + bestEndMin * 60,
        durationSec: (bestEndMin - curMin) * 60,
        ahtMultiplier: tier.ahtMultiplier,
        acwSecPerCall: bestTpl.acwSecPerCall,
      });
    }

    if (bestStartMin < w.openMin || bestEndMin > spanCloseMin) {
      allInsideBusinessWindow = false;
      auditErrors.push(`Agent ${a + 1} on ${w.displayDate}: shift exceeds business window.`);
    }
    if ((bestEndMin - bestStartMin) / 60 > maxAllowedGrossHours + 1e-6) {
      noShiftBeyondCap = false;
      auditErrors.push(`Agent ${a + 1} on ${w.displayDate}: shift exceeds cap.`);
    }

    for (const seg of segs) {
      floorSegments.push(seg);
      for (let tWi = wi; tWi <= spanEndWi; tWi++) {
        const tw = demand.windows[tWi];
        const twBaseSec = winDayBaseSec[tWi];
        const twCov = floorCoverageByWindow[tWi];
        for (let s = 0; s < tw.slotCount; s++) {
          const sStart = twBaseSec + (tw.openMin + s * slotMin) * 60;
          const sEnd = sStart + slotSec;
          const ov = Math.min(seg.endSec, sEnd) - Math.max(seg.startSec, sStart);
          if (ov > 0) twCov[s] += ov / slotSec;
        }
      }
    }

    const staffedFloorSec = segs.reduce((acc, x) => acc + x.durationSec, 0);
    const breakAuxSec = breakSec + lunchSec + meetingSec + trainingSec;
    const grossShiftSec = (bestEndMin - bestStartMin) * 60;

    if (Math.abs(staffedFloorSec + breakAuxSec - grossShiftSec) > 1e-4) {
      auditErrors.push(
        `Agent ${a + 1} on ${w.displayDate}: segment + break duration mismatch (${staffedFloorSec + breakAuxSec} != ${grossShiftSec}).`
      );
    }

    assignments.push({
      agentIndex: a,
      agentLabel: `Agent ${a + 1}`,
      tierLabel: tier.tierLabel,
      ahtMultiplier: tier.ahtMultiplier,
      windowIndex: wi,
      dateStr: w.dateStr,
      displayDate: w.displayDate,
      weekday: w.weekday,
      weekdayLabel: w.weekdayLabel,
      isOffDay: false,
      isWeekend,
      templateName: pickedLabel,
      shiftStartMin: bestStartMin,
      shiftEndMin: bestEndMin,
      startTimeStr: formatMinHHMM(bestStartMin),
      endTimeStr: bestEndMin === 1440 && bestEndMin > bestStartMin ? '24:00' : formatMinHHMM(bestEndMin),
      grossShiftSec,
      staffedFloorSec,
      breakSec,
      lunchSec,
      meetingSec,
      trainingSec,
      breakAuxSec,
      auxBlocks: aux,
      floorSegments: segs,
    });
  };

  const hasAnyContSpan = contToNext.some((v) => v === 1);
  if (hasAnyContSpan) {
    for (let a = 0; a < agentCount; a++) {
      for (let wi = 0; wi < W; wi++) {
        assignAgentWindow(wi, a);
      }
    }
    assignments.sort((x, y) => x.windowIndex - y.windowIndex || x.agentIndex - y.agentIndex);
  } else {
    for (let wi = 0; wi < W; wi++) {
      for (let a = 0; a < agentCount; a++) {
        assignAgentWindow(wi, a);
      }
    }
  }

  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    const floorCov = floorCoverageByWindow[wi];
    for (let s = 0; s < w.slotCount; s++) {
      if (floorCov[s] < minFloorObserved) minFloorObserved = floorCov[s];
      if (floorX > 0 && floorCov[s] < floorX - 1e-6) {
        floorAuditErrors.push(
          `${w.displayDate} ${formatMinHHMM(w.openMin + s * slotMin)}: floor ${floorCov[s].toFixed(2)} < min ${floorX}`
        );
      }
    }
  }

  if (!isFinite(minFloorObserved)) minFloorObserved = 0;
  const minFloorMet = floorAuditErrors.length === 0;

  // Final check: verify zero work segments exist on assigned off-days
  for (const ad of assignments) {
    if (ad.isOffDay && (ad.floorSegments.length > 0 || ad.grossShiftSec > 0)) {
      noWorkOnOffDay = false;
      auditErrors.push(`${ad.agentLabel} worked on an assigned off day (${ad.displayDate}).`);
    }
  }

  return {
    agentCount,
    epochDayNum,
    assignments,
    floorSegments,
    floorCoverageByWindow,
    rosteredAgentsByWindow,
    floorAuditPassed: minFloorMet,
    floorAuditErrors,
    minFloorObserved,
    audit: {
      passed:
        auditErrors.length === 0 &&
        noOverlappingBreaks &&
        noShiftBeyondCap &&
        noWorkOnOffDay &&
        allInsideBusinessWindow &&
        noBreaksInPeakProtection &&
        eligibleStartsOnly,
      noOverlappingBreaks,
      noShiftBeyondCap,
      noWorkOnOffDay,
      allInsideBusinessWindow,
      noBreaksInPeakProtection,
      minFloorMet,
      eligibleStartsOnly,
      errors: auditErrors,
    },
    agentTiers,
  };
}

interface AgentSingleRepOut {
  offered: number;
  answered: number;
  abandoned: number;
  inSla: number;
  slaDenom: number;
  asaSum: number;
  asaCount: number;
  slaPct: number;
  asaSec: number;
  ansPct: number;
  abandonRatePct: number;
  handledSec: number;
  acwSec: number;
  availableSec: number;
  unavailableSec: number;
  floorStaffedSec: number;
  breakAuxSec: number;
  breakSec: number;
  lunchSec: number;
  meetingSec: number;
  trainingSec: number;
  grossShiftSec: number;
  occupancyPct: number;
  utilizationPct: number;
  agentDayHandled: Float64Array;
  agentDayAcw: Float64Array;
  agentDayAvail: Float64Array;
  agentDayUnavail: Float64Array;
  agentDayCalls: Int32Array;
  slotOffered: Float64Array;
  slotAnswered: Float64Array;
  slotInSla: Float64Array;
  slotSlaDenom: Float64Array;
  slotAsaSum: Float64Array;
  slotAsaCount: Float64Array;
  slotHandledSec: Float64Array;
  slotAcwSec: Float64Array;
  slotAvailableSec: Float64Array;
  conservationErrMax: number;
}

function simulateAgentReplication(
  demand: ProcessedDemand,
  roster: AgentRosterResult,
  cfg: AppConfig,
  rep: number,
  baseSeed: number
): AgentSingleRepOut {
  const N = roster.agentCount;
  const W = demand.windows.length;
  const slotSec = demand.slotSeconds;
  const T = cfg.targets.sla.thresholdSec;
  const shortAbandonSec = cfg.sim.shortAbandonSeconds;
  const includeAbandInAsa = cfg.targets.asa.includeAbandonedWaits;
  const slaDenomMode = cfg.sim.slaDenominator;
  const pickRule = cfg.sim.idleSeatPickRule;

  const contToNext = computeContiguous247Flags(demand.windows);

  const winStartSec = new Float64Array(W);
  const winEndSec = new Float64Array(W);
  const winSlotOffset = new Int32Array(W);
  let totalSlots = 0;
  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    const dayBase = (isoToDayNum(w.dateStr) - roster.epochDayNum) * 86400;
    winStartSec[wi] = dayBase + w.openMin * 60;
    winEndSec[wi] = dayBase + w.closeMin * 60;
    winSlotOffset[wi] = totalSlots;
    totalSlots += w.slotCount;
  }

  const calls = generateReplicationCalls(demand, cfg, rep, baseSeed, roster.epochDayNum);
  const numCalls = calls.count;

  const agentDayCalls = new Int32Array(N * W);
  const agentDayHandled = new Float64Array(N * W);
  const agentDayAcw = new Float64Array(N * W);
  const agentDayAvail = new Float64Array(N * W);
  const agentDayUnavail = new Float64Array(N * W);
  const agentDayFloorStaffed = new Float64Array(N * W);

  for (const seg of roster.floorSegments) {
    agentDayFloorStaffed[seg.agentIndex * W + seg.windowIndex] += seg.durationSec;
  }

  const slotOffered = new Float64Array(totalSlots);
  const slotAnswered = new Float64Array(totalSlots);
  const slotInSla = new Float64Array(totalSlots);
  const slotSlaDenom = new Float64Array(totalSlots);
  const slotAsaSum = new Float64Array(totalSlots);
  const slotAsaCount = new Float64Array(totalSlots);
  const slotHandledSec = new Float64Array(totalSlots);
  const slotAcwSec = new Float64Array(totalSlots);
  const slotAvailableSec = new Float64Array(totalSlots);
  const slotUnavailableSec = new Float64Array(totalSlots);

  const addSegTime = (blockWi: number, aIdx: number, t1: number, t2: number, kind: 'H' | 'ACW' | 'V' | 'U') => {
    if (t2 <= t1 + 1e-12) return;
    const dur = t2 - t1;
    const idx = aIdx * W + blockWi;
    if (kind === 'H') agentDayHandled[idx] += dur;
    else if (kind === 'ACW') agentDayAcw[idx] += dur;
    else if (kind === 'V') agentDayAvail[idx] += dur;
    else agentDayUnavail[idx] += dur;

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
          else if (kind === 'ACW') slotAcwSec[off + sIdx] += segDur;
          else if (kind === 'V') slotAvailableSec[off + sIdx] += segDur;
          else slotUnavailableSec[off + sIdx] += segDur;
        }
        sCur = segEnd;
        sIdx++;
      }
      cur = winEndT;
      wIdx++;
    }
  };

  // Precompute continuous segment chains across contiguous 24/7 midnight boundaries
  const S = roster.floorSegments.length;
  const nextContSegIdx = new Int32Array(S).fill(-1);
  const isContSeg = new Uint8Array(S);
  const segChainEndSec = new Float64Array(S);
  const segChainEndIsContMidnight = new Uint8Array(S);
  const segPosInAgentIdx = new Int32Array(S);
  const segsByAgent: number[][] = Array.from({ length: N }, () => []);
  for (let si = 0; si < S; si++) {
    segsByAgent[roster.floorSegments[si].agentIndex].push(si);
  }
  const isAtContMidnightEndSeg = (endSec: number, startWi: number): boolean => {
    for (let wi = startWi; wi < W; wi++) {
      if (contToNext[wi] === 1 && Math.abs(endSec - winEndSec[wi]) < 1e-6) return true;
      if (winEndSec[wi] > endSec + 1e-6) break;
    }
    return false;
  };
  for (let a = 0; a < N; a++) {
    const list = segsByAgent[a];
    list.sort((i, j) => roster.floorSegments[i].startSec - roster.floorSegments[j].startSec);
    for (let i = 0; i < list.length; i++) {
      segPosInAgentIdx[list[i]] = i;
    }
    for (let i = 0; i < list.length - 1; i++) {
      const si = list[i];
      const siNext = list[i + 1];
      const s0 = roster.floorSegments[si];
      const s1 = roster.floorSegments[siNext];
      if (Math.abs(s1.startSec - s0.endSec) < 1e-6 && isAtContMidnightEndSeg(s0.endSec, s0.windowIndex)) {
        nextContSegIdx[si] = siNext;
        isContSeg[siNext] = 1;
      }
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const si = list[i];
      const nxt = nextContSegIdx[si];
      if (nxt >= 0) {
        segChainEndSec[si] = segChainEndSec[nxt];
        segChainEndIsContMidnight[si] = segChainEndIsContMidnight[nxt];
      } else {
        const seg = roster.floorSegments[si];
        segChainEndSec[si] = seg.endSec;
        segChainEndIsContMidnight[si] = isAtContMidnightEndSeg(seg.endSec, seg.windowIndex) ? 1 : 0;
      }
    }
  }

  // FIFO queue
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
    qLen--;
  };

  const agentOnFloor = new Uint8Array(N);
  const agentBusy = new Uint8Array(N); // 0=available, 1=on_call, 2=acw
  const agentIdleSince = new Float64Array(N);
  const agentBlockedSince = new Float64Array(N).fill(-1);
  const agentSegEnd = new Float64Array(N);
  const agentWinIdx = new Int32Array(N).fill(-1);
  const agentSegIdx = new Int32Array(N).fill(-1);
  const agentEndIsContMidnight = new Uint8Array(N);
  const agentAhtMult = new Float64Array(N).fill(1);
  const agentAcwSec = new Float64Array(N).fill(0);

  const heap = new AgentEventHeap(numCalls + S * 2 + W + 64);
  for (let si = 0; si < S; si++) {
    const seg = roster.floorSegments[si];
    heap.push(seg.startSec, EV_SHIFT_START, si);
    if (nextContSegIdx[si] < 0) {
      heap.push(seg.endSec, EV_SHIFT_END, si);
    }
  }
  for (let wi = 0; wi < W; wi++) {
    if (!contToNext[wi]) {
      heap.push(winEndSec[wi], EV_WINDOW_CLOSE, wi);
    }
  }
  for (let c = 0; c < numCalls; c++) {
    heap.push(calls.arrival[c], EV_ARRIVAL, c);
  }

  const creditChainInterval = (startSegIdx: number, aIdx: number, tStart: number, tEnd: number, kind: 'H' | 'ACW') => {
    const segList = segsByAgent[aIdx];
    const startPos = startSegIdx >= 0 ? segPosInAgentIdx[startSegIdx] : 0;
    for (let p = startPos; p < segList.length; p++) {
      const segObj = roster.floorSegments[segList[p]];
      if (segObj.startSec >= tEnd - 1e-12) break;
      const partStart = tStart > segObj.startSec ? tStart : segObj.startSec;
      const partEnd = tEnd < segObj.endSec ? tEnd : segObj.endSec;
      if (partEnd > partStart + 1e-12) {
        addSegTime(segObj.windowIndex, aIdx, partStart, partEnd, kind);
      }
    }
  };

  const dispatch = (now: number) => {
    while (qLen > 0) {
      const c = qHead;
      if (c < 0) break;
      const baseH = calls.handle[c];

      let bestA = -1;
      let bestIdleSince = Infinity;

      for (let a = 0; a < N; a++) {
        if (!agentOnFloor[a] || agentBusy[a]) continue;
        const hEff = baseH * agentAhtMult[a];
        const acw = agentAcwSec[a];
        if (now + hEff + acw <= agentSegEnd[a] || agentEndIsContMidnight[a]) {
          if (pickRule === 'lowest_index') {
            if (bestA < 0) bestA = a;
          } else {
            if (agentIdleSince[a] < bestIdleSince) {
              bestIdleSince = agentIdleSince[a];
              bestA = a;
            }
          }
        } else {
          if (agentBlockedSince[a] < 0) agentBlockedSince[a] = now;
        }
      }

      if (bestA < 0) break;
      removeFromQueue(c);

      const wi = agentWinIdx[bestA];
      const idleStart = agentIdleSince[bestA];
      const blkStart = agentBlockedSince[bestA];
      if (blkStart >= 0) {
        addSegTime(wi, bestA, idleStart, blkStart, 'V');
        addSegTime(wi, bestA, blkStart, now, 'U');
      } else {
        addSegTime(wi, bestA, idleStart, now, 'V');
      }
      agentBlockedSince[bestA] = -1;
      agentBusy[bestA] = 1;

      const hEff = baseH * agentAhtMult[bestA];
      creditChainInterval(agentSegIdx[bestA], bestA, now, now + hEff, 'H');
      agentDayCalls[bestA * W + wi] += 1;

      const wait = now - calls.arrival[c];
      calls.answerTime[c] = now;
      calls.waitTime[c] = wait;
      calls.seatIndex[c] = bestA;
      calls.outcome[c] = wait <= T ? OUTCOME_ANSWERED_IN_SLA : OUTCOME_ANSWERED_LATE;

      heap.push(now + hEff, EV_SERVICE_END, bestA);
    }
  };

  while (!heap.isEmpty()) {
    const ev = heap.pop()!;
    const now = ev.time;

    if (ev.type === EV_SERVICE_END) {
      const a = ev.target;
      const acw = agentAcwSec[a];
      if (acw > 0 && agentOnFloor[a]) {
        agentBusy[a] = 2; // post-call ACW state
        creditChainInterval(agentSegIdx[a], a, now, now + acw, 'ACW');
        heap.push(now + acw, EV_ACW_END, a);
      } else {
        agentBusy[a] = 0;
        if (agentOnFloor[a]) {
          agentIdleSince[a] = now;
          agentBlockedSince[a] = -1;
        }
        dispatch(now);
      }
    } else if (ev.type === EV_ACW_END) {
      const a = ev.target;
      agentBusy[a] = 0;
      if (agentOnFloor[a]) {
        agentIdleSince[a] = now;
        agentBlockedSince[a] = -1;
      }
      dispatch(now);
    } else if (ev.type === EV_SHIFT_START) {
      const si = ev.target;
      const seg = roster.floorSegments[si];
      const a = seg.agentIndex;
      if (isContSeg[si]) {
        const prevWi = agentWinIdx[a];
        if (!agentBusy[a] && prevWi >= 0) {
          const idleStart = agentIdleSince[a];
          const blkStart = agentBlockedSince[a];
          if (blkStart >= 0) {
            addSegTime(prevWi, a, idleStart, blkStart, 'V');
            addSegTime(prevWi, a, blkStart, now, 'U');
          } else {
            addSegTime(prevWi, a, idleStart, now, 'V');
          }
          agentIdleSince[a] = now;
        }
        agentBlockedSince[a] = -1;
        agentSegIdx[a] = si;
        agentWinIdx[a] = seg.windowIndex;
        agentSegEnd[a] = segChainEndSec[si];
        agentEndIsContMidnight[a] = segChainEndIsContMidnight[si];
        agentAhtMult[a] = seg.ahtMultiplier;
        agentAcwSec[a] = seg.acwSecPerCall;
        dispatch(now);
      } else {
        agentOnFloor[a] = 1;
        if (!agentBusy[a]) {
          agentIdleSince[a] = now;
        }
        agentBlockedSince[a] = -1;
        agentSegIdx[a] = si;
        agentSegEnd[a] = segChainEndSec[si];
        agentEndIsContMidnight[a] = segChainEndIsContMidnight[si];
        agentWinIdx[a] = seg.windowIndex;
        agentAhtMult[a] = seg.ahtMultiplier;
        agentAcwSec[a] = seg.acwSecPerCall;
        dispatch(now);
      }
    } else if (ev.type === EV_ARRIVAL) {
      const c = ev.target;
      const gSlot = winSlotOffset[calls.windowIdx[c]] + calls.slotIdx[c];
      slotOffered[gSlot]++;
      enqueue(c);
      dispatch(now);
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
        dispatch(now);
      }
    } else if (ev.type === EV_SHIFT_END) {
      const seg = roster.floorSegments[ev.target];
      const a = seg.agentIndex;
      const wi = seg.windowIndex;
      if (!agentBusy[a]) {
        const idleStart = agentIdleSince[a];
        const blkStart = agentBlockedSince[a];
        if (blkStart >= 0) {
          addSegTime(wi, a, idleStart, blkStart, 'V');
          addSegTime(wi, a, blkStart, now, 'U');
        } else {
          addSegTime(wi, a, idleStart, now, 'V');
        }
      }
      agentOnFloor[a] = 0;
      agentSegIdx[a] = -1;
      agentBlockedSince[a] = -1;
      agentEndIsContMidnight[a] = 0;
    } else if (ev.type === EV_WINDOW_CLOSE) {
      const closeTime = winEndSec[ev.target];
      while (qHead >= 0) {
        const c = qHead;
        removeFromQueue(c);
        calls.waitTime[c] = closeTime - calls.arrival[c];
        calls.outcome[c] = OUTCOME_ABANDONED_AT_CLOSE;
      }
    }
  }

  const edgeTrim = compute247EdgeTrim(demand.windows, cfg.slotMinutes);
  const useEdgeTrim = edgeTrim.info.applied;
  const edgeMask = edgeTrim.mask;

  let offered = 0;
  let answered = 0;
  let abandoned = 0;
  let inSla = 0;
  let abandonedAfterT = 0;
  let sumWaitAnswered = 0;
  let sumWaitAll = 0;

  for (let c = 0; c < numCalls; c++) {
    const gSlot = winSlotOffset[calls.windowIdx[c]] + calls.slotIdx[c];
    const w = calls.waitTime[c];
    const oc = calls.outcome[c];
    const inHeadline = !useEdgeTrim || !edgeMask[gSlot];
    if (inHeadline) {
      offered++;
      sumWaitAll += w;
    }
    if (oc === OUTCOME_ANSWERED_IN_SLA || oc === OUTCOME_ANSWERED_LATE) {
      slotAnswered[gSlot]++;
      slotAsaSum[gSlot] += w;
      slotAsaCount[gSlot]++;
      slotSlaDenom[gSlot]++;
      if (oc === OUTCOME_ANSWERED_IN_SLA) {
        slotInSla[gSlot]++;
      }
      if (inHeadline) {
        answered++;
        sumWaitAnswered += w;
        if (oc === OUTCOME_ANSWERED_IN_SLA) inSla++;
      }
    } else {
      if (includeAbandInAsa) {
        slotAsaSum[gSlot] += w;
        slotAsaCount[gSlot]++;
      }
      if (slaDenomMode === 'answered_plus_abandoned_after_T') {
        if (oc !== OUTCOME_ABANDONED_SHORT && w > T) {
          slotSlaDenom[gSlot]++;
        }
      } else {
        slotSlaDenom[gSlot]++;
      }
      if (inHeadline) {
        abandoned++;
        if (slaDenomMode === 'answered_plus_abandoned_after_T' && oc !== OUTCOME_ABANDONED_SHORT && w > T) {
          abandonedAfterT++;
        }
      }
    }
  }

  let handledSec = 0;
  let acwSec = 0;
  let availableSec = 0;
  let unavailableSec = 0;
  let floorStaffedSec = 0;
  let conservationErrMax = 0;

  for (let i = 0; i < N * W; i++) {
    const h = agentDayHandled[i];
    const acw = agentDayAcw[i];
    const v = agentDayAvail[i];
    const u = agentDayUnavail[i];
    const f = agentDayFloorStaffed[i];
    if (!useEdgeTrim) {
      handledSec += h;
      acwSec += acw;
      availableSec += v;
      unavailableSec += u;
      floorStaffedSec += f;
    }
    const err = Math.abs(h + acw + v + u - f);
    if (err > conservationErrMax) conservationErrMax = err;
  }

  if (useEdgeTrim) {
    for (let gSlot = 0; gSlot < totalSlots; gSlot++) {
      if (edgeMask[gSlot]) continue;
      const h = slotHandledSec[gSlot];
      const acw = slotAcwSec[gSlot];
      const v = slotAvailableSec[gSlot];
      const u = slotUnavailableSec[gSlot];
      handledSec += h;
      acwSec += acw;
      availableSec += v;
      unavailableSec += u;
      floorStaffedSec += h + acw + v + u;
    }
  }

  let breakSec = 0;
  let lunchSec = 0;
  let meetingSec = 0;
  let trainingSec = 0;
  for (const ad of roster.assignments) {
    breakSec += ad.breakSec;
    lunchSec += ad.lunchSec;
    meetingSec += ad.meetingSec;
    trainingSec += ad.trainingSec;
  }
  const breakAuxSec = breakSec + lunchSec + meetingSec + trainingSec;
  const grossShiftSec = floorStaffedSec + breakAuxSec;

  const slaDenom = slaDenomMode === 'answered_plus_abandoned_after_T' ? answered + abandonedAfterT : offered;
  const slaPct = slaDenom > 0 ? (inSla / slaDenom) * 100 : 100;
  const asaSec = includeAbandInAsa
    ? offered > 0 ? sumWaitAll / offered : 0
    : answered > 0 ? sumWaitAnswered / answered : 0;
  const ansPct = offered > 0 ? (answered / offered) * 100 : 100;
  const abandonRatePct = offered > 0 ? (abandoned / offered) * 100 : 0;
  const workSec = handledSec + acwSec;
  const occupancyPct = workSec + availableSec > 0 ? (workSec / (workSec + availableSec)) * 100 : 0;
  const utilizationPct = floorStaffedSec > 0 ? ((workSec + availableSec) / floorStaffedSec) * 100 : 0;

  return {
    offered,
    answered,
    abandoned,
    inSla,
    slaDenom,
    asaSum: includeAbandInAsa ? sumWaitAll : sumWaitAnswered,
    asaCount: includeAbandInAsa ? offered : answered,
    slaPct,
    asaSec,
    ansPct,
    abandonRatePct,
    handledSec,
    acwSec,
    availableSec,
    unavailableSec,
    floorStaffedSec,
    breakAuxSec,
    breakSec,
    lunchSec,
    meetingSec,
    trainingSec,
    grossShiftSec,
    occupancyPct,
    utilizationPct,
    agentDayHandled,
    agentDayAcw,
    agentDayAvail,
    agentDayUnavail,
    agentDayCalls,
    slotOffered,
    slotAnswered,
    slotInSla,
    slotSlaDenom,
    slotAsaSum,
    slotAsaCount,
    slotHandledSec,
    slotAcwSec,
    slotAvailableSec,
    conservationErrMax,
  };
}

function statOf(values: number[], tCrit: number): KpiStat {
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
  return { mean, sd, ciLow: mean - tCrit * se, ciHigh: mean + tCrit * se, min, max };
}

export function evaluateAgentScenario(
  demand: ProcessedDemand,
  seatsOrPoolSize: number,
  cfg: AppConfig,
  options?: {
    replications?: number;
    seedBase?: number;
    overrideCoverageByWindow?: number[][];
    uploadedRosteredHeadcount?: Array<Array<number | null>>;
    zeroBreakParityMode?: boolean;
    includeWhatIf?: boolean;
    stageLabel?: string;
    onProgress?: (p: AgentSearchProgress) => void;
    shouldCancel?: () => boolean;
  }
): AgentSimEvaluation {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const reps = Math.max(1, options?.replications ?? cfg.agentSim.replications);
  const seedBase = options?.seedBase ?? cfg.agentSim.seed + cfg.sim.finalSeedBase;
  const stageLabel = options?.stageLabel || 'Evaluating';

  const roster = buildAgentRoster(seatsOrPoolSize, demand, cfg, {
    overrideCoverageByWindow: options?.overrideCoverageByWindow,
    zeroBreakParityMode: options?.zeroBreakParityMode,
  });

  const repOuts: AgentSingleRepOut[] = [];
  let cancelled = false;
  for (let r = 0; r < reps; r++) {
    if (options?.shouldCancel?.()) {
      cancelled = true;
      break;
    }
    repOuts.push(simulateAgentReplication(demand, roster, cfg, r, seedBase));
    options?.onProgress?.({
      stage: stageLabel,
      seats: Math.max(seatsOrPoolSize, roster.agentCount),
      repDone: r + 1,
      repTotal: reps,
    });
  }
  if (repOuts.length === 0) {
    repOuts.push(simulateAgentReplication(demand, roster, cfg, 0, seedBase));
  }
  const actualReps = repOuts.length;

  const tCrit = actualReps > 1 ? studentTQuantile(cfg.sim.confidenceLevel, actualReps - 1) : 0;
  const sOf = (fn: (o: AgentSingleRepOut) => number) => statOf(repOuts.map(fn), tCrit);

  const overall = {
    offered: sOf((o) => o.offered),
    answered: sOf((o) => o.answered),
    abandoned: sOf((o) => o.abandoned),
    slaPct: sOf((o) => o.slaPct),
    asaSec: sOf((o) => o.asaSec),
    ansPct: sOf((o) => o.ansPct),
    abandonRatePct: sOf((o) => o.abandonRatePct),
    occupancyPct: sOf((o) => o.occupancyPct),
    utilizationPct: sOf((o) => o.utilizationPct),
    grossShiftSec: sOf((o) => o.grossShiftSec),
    floorStaffedSec: sOf((o) => o.floorStaffedSec),
    handledSec: sOf((o) => o.handledSec),
    acwSec: sOf((o) => o.acwSec),
    availableSec: sOf((o) => o.availableSec),
    unavailableSec: sOf((o) => o.unavailableSec),
    breakAuxSec: sOf((o) => o.breakAuxSec),
    breakSec: sOf((o) => o.breakSec),
    lunchSec: sOf((o) => o.lunchSec),
    meetingSec: sOf((o) => o.meetingSec),
    trainingSec: sOf((o) => o.trainingSec),
    conservationErrorMaxSec: Math.max(...repOuts.map((o) => o.conservationErrMax), 0),
  };

  let passed = roster.audit.passed;
  if (cfg.calendar.minCoverageEnabled && cfg.calendar.minCoverageSeats > 0 && !roster.floorAuditPassed) {
    passed = false;
  }
  if (cfg.targets.sla.enabled && overall.slaPct.mean < cfg.targets.sla.pct) passed = false;
  if (cfg.targets.asa.enabled && overall.asaSec.mean > cfg.targets.asa.maxSec) passed = false;
  if (cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none' && overall.ansPct.mean < cfg.targets.ans.minPct) {
    passed = false;
  }

  const occCap = cfg.agentSim.maxOccupancyCapPct;
  const occupancyCapPassed = occCap === null || overall.occupancyPct.mean <= occCap;
  if (!occupancyCapPassed) passed = false;

  const shrinkage = computeEffectiveShrinkageSummary(cfg);
  const slotSec = demand.slotSeconds;

  // Build per-agent-day summary
  const W = demand.windows.length;
  const agentDays: AgentDayKpi[] = roster.assignments.map((ad) => {
    const idx = ad.agentIndex * W + ad.windowIndex;
    const hMean = repOuts.reduce((acc, o) => acc + o.agentDayHandled[idx], 0) / actualReps;
    const acwMean = repOuts.reduce((acc, o) => acc + o.agentDayAcw[idx], 0) / actualReps;
    const vMean = repOuts.reduce((acc, o) => acc + o.agentDayAvail[idx], 0) / actualReps;
    const uMean = repOuts.reduce((acc, o) => acc + o.agentDayUnavail[idx], 0) / actualReps;
    const cMean = repOuts.reduce((acc, o) => acc + o.agentDayCalls[idx], 0) / actualReps;
    const workMean = hMean + acwMean;
    const occ = workMean + vMean > 0 ? (workMean / (workMean + vMean)) * 100 : 0;
    const util = ad.staffedFloorSec > 0 ? ((workMean + vMean) / ad.staffedFloorSec) * 100 : 0;
    const consOk =
      Math.abs(hMean + acwMean + vMean + uMean - ad.staffedFloorSec) < 1e-4 &&
      Math.abs(ad.staffedFloorSec + ad.breakAuxSec - ad.grossShiftSec) < 1e-4;

    return {
      agentIndex: ad.agentIndex,
      agentLabel: ad.agentLabel,
      tierLabel: ad.tierLabel,
      ahtMultiplier: ad.ahtMultiplier,
      windowIndex: ad.windowIndex,
      displayDate: ad.displayDate,
      weekdayLabel: ad.weekdayLabel,
      isOffDay: ad.isOffDay,
      startTimeStr: ad.startTimeStr,
      endTimeStr: ad.endTimeStr,
      grossHours: ad.grossShiftSec / 3600,
      floorStaffedHours: ad.staffedFloorSec / 3600,
      handledHours: hMean / 3600,
      acwHours: acwMean / 3600,
      availableHours: vMean / 3600,
      unavailableHours: uMean / 3600,
      breakAuxHours: ad.breakAuxSec / 3600,
      breakHours: ad.breakSec / 3600,
      lunchHours: ad.lunchSec / 3600,
      meetingHours: ad.meetingSec / 3600,
      trainingHours: ad.trainingSec / 3600,
      callsHandled: cMean,
      occupancyPct: occ,
      utilizationPct: util,
      conservationOk: consOk,
    };
  });

  // Compute interval table + gap vs uploaded rostered headcount
  const edgeTrim = compute247EdgeTrim(demand.windows, cfg.slotMinutes);
  const byInterval: AgentIntervalGapRow[] = [];
  let gSlot = 0;
  let sumReqHc = 0;
  let sumUpHc = 0;
  let upCount = 0;
  let deficitCount = 0;
  let avgPeakFloorSeats = 0;

  for (let wi = 0; wi < W; wi++) {
    const w = demand.windows[wi];
    const cov = roster.floorCoverageByWindow[wi] || [];
    const dayRostered = roster.rosteredAgentsByWindow[wi] ?? roster.agentCount;
    for (let s = 0; s < w.slotCount; s++) {
      const idx = gSlot++;
      const isEdgeExcluded = edgeTrim.info.applied && edgeTrim.mask[idx] === 1;
      const slaM =
        repOuts.reduce((a, o) => a + (o.slotSlaDenom[idx] > 0 ? (o.slotInSla[idx] / o.slotSlaDenom[idx]) * 100 : 100), 0) /
        actualReps;
      const asaM =
        repOuts.reduce((a, o) => a + (o.slotAsaCount[idx] > 0 ? o.slotAsaSum[idx] / o.slotAsaCount[idx] : 0), 0) / actualReps;
      const ansM =
        repOuts.reduce((a, o) => a + (o.slotOffered[idx] > 0 ? (o.slotAnswered[idx] / o.slotOffered[idx]) * 100 : 100), 0) /
        actualReps;
      const occM =
        repOuts.reduce((a, o) => {
          const wSec = o.slotHandledSec[idx] + o.slotAcwSec[idx];
          const hv = wSec + o.slotAvailableSec[idx];
          return a + (hv > 0 ? (wSec / hv) * 100 : 0);
        }, 0) / actualReps;

      const floorSeats = cov[s] ?? 0;
      if (floorSeats > avgPeakFloorSeats) avgPeakFloorSeats = floorSeats;
      const reqHcFlat = computeRequiredHeadcountFlat(floorSeats, shrinkage.fraction);
      const upHc = options?.uploadedRosteredHeadcount?.[wi]?.[s] ?? null;
      const gap = upHc !== null ? upHc - reqHcFlat : null;
      sumReqHc += reqHcFlat;
      if (upHc !== null) {
        sumUpHc += upHc;
        upCount++;
        if (gap !== null && gap < -1e-6) deficitCount++;
      }

      byInterval.push({
        windowIndex: wi,
        slotIndex: s,
        dateStr: w.dateStr,
        displayDate: w.displayDate,
        intervalLabel: formatMinHHMM(w.openMin + s * cfg.slotMinutes),
        plannedVol: w.slotVol[s],
        workloadSeats: (w.slotVol[s] * w.slotAht[s]) / slotSec,
        floorSeatsScheduled: floorSeats,
        requiredFloorSeats: floorSeats,
        requiredHeadcountFlat: reqHcFlat,
        rosteredHeadcountUploaded: upHc,
        headcountGap: gap,
        slaPct: slaM,
        asaSec: asaM,
        ansPct: ansM,
        occupancyPct: occM,
        breakAuxSeats: Math.max(0, dayRostered - floorSeats),
        edgeExcluded: isEdgeExcluded,
      });
    }
  }

  const maxRosteredPerDay =
    roster.rosteredAgentsByWindow.length > 0
      ? Math.max(...roster.rosteredAgentsByWindow)
      : roster.agentCount;

  const requiredFloorSeats =
    options?.zeroBreakParityMode || options?.overrideCoverageByWindow
      ? roster.agentCount
      : Math.max(1, Math.ceil(avgPeakFloorSeats));

  const rosteredAgentsPerDay =
    options?.zeroBreakParityMode || options?.overrideCoverageByWindow
      ? requiredFloorSeats
      : Math.max(requiredFloorSeats, maxRosteredPerDay);

  const is247 = is247Demand(demand, cfg);
  const daysOffPerAgent = Math.max(0, Math.min(5, Math.round(cfg.agentSim.weeklyPattern.daysOffPerAgent)));
  const workDaysPerWeek = Math.max(1, 7 - daysOffPerAgent);
  const daysOffFactor =
    cfg.agentSim.shrinkageMode === 'flat_pct' && is247 && !options?.zeroBreakParityMode
      ? 7 / workDaysPerWeek
      : 1;

  const hcBeforeShrinkage =
    cfg.agentSim.shrinkageMode === 'flat_pct'
      ? rosteredAgentsPerDay * daysOffFactor
      : Math.max(roster.agentCount, rosteredAgentsPerDay);

  const requiredHeadcountExact = computeRequiredHeadcountFlat(hcBeforeShrinkage, shrinkage.fraction);
  const requiredHeadcountCeil = Math.ceil(requiredHeadcountExact);

  const formulaText =
    cfg.agentSim.shrinkageMode === 'flat_pct'
      ? is247 && !options?.zeroBreakParityMode
        ? `HC = ${rosteredAgentsPerDay} agents/day × 7 / (7 - ${daysOffPerAgent}) ÷ (1 - ${(shrinkage.fraction).toFixed(4)}) = ${requiredHeadcountExact.toFixed(2)}`
        : `HC = ${rosteredAgentsPerDay} agents/day ÷ (1 - ${(shrinkage.fraction).toFixed(4)}) = ${requiredHeadcountExact.toFixed(2)}`
      : `HC = ${Math.max(roster.agentCount, rosteredAgentsPerDay)} pooled agents (off-days simulated) ÷ (1 - ${(shrinkage.fraction).toFixed(4)}) = ${requiredHeadcountExact.toFixed(2)}`;

  const headcountAssumptions: HeadcountAssumptions = {
    is247,
    shrinkageMode: cfg.agentSim.shrinkageMode,
    requiredFloorSeats,
    rosteredAgentsPerDay,
    daysOffPerAgent,
    daysOffFactor,
    hcBeforeShrinkage,
    nonSimulatedShrinkagePct: shrinkage.totalPct,
    formulaText,
    edgeEffectHandling: edgeTrim.info,
  };

  // What-If Sensitivity Table
  const whatIfRows: WhatIfRow[] = [];
  if (options?.includeWhatIf && !cancelled) {
    const shocks = cfg.agentSim.whatIfShocks;
    const cases: Array<{ label: string; volF: number; ahtF: number; shrAdd: number }> = [
      { label: 'Baseline', volF: 1.0, ahtF: 1.0, shrAdd: 0 },
      { label: `Volume +${shocks.volumePct}%`, volF: 1 + shocks.volumePct / 100, ahtF: 1.0, shrAdd: 0 },
      { label: `AHT +${shocks.ahtPct}%`, volF: 1.0, ahtF: 1 + shocks.ahtPct / 100, shrAdd: 0 },
      { label: `Shrinkage +${shocks.shrinkagePts} pts`, volF: 1.0, ahtF: 1.0, shrAdd: shocks.shrinkagePts },
      {
        label: `Combined (+${shocks.volumePct}% Vol, +${shocks.ahtPct}% AHT, +${shocks.shrinkagePts}pt Shr)`,
        volF: 1 + shocks.volumePct / 100,
        ahtF: 1 + shocks.ahtPct / 100,
        shrAdd: shocks.shrinkagePts,
      },
    ];

    const reachCheck = checkAgentReachability(demand, cfg);

    for (const sc of cases) {
      if (options?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      if (sc.volF === 1 && sc.ahtF === 1 && sc.shrAdd === 0) {
        whatIfRows.push({
          scenario: sc.label,
          volumeFactor: 1,
          ahtFactor: 1,
          shrinkagePct: shrinkage.totalPct,
          requiredFloorSeats,
          rosteredAgentsPerDay,
          requiredHeadcountExact,
          requiredHeadcountCeil,
          deltaHeadcount: 0,
          slaPct: overall.slaPct.mean,
          asaSec: overall.asaSec.mean,
          ansPct: overall.ansPct.mean,
          occupancyPct: overall.occupancyPct.mean,
          passedTargets: passed,
          replicationsVerified: actualReps,
          seedBaseUsed: seedBase,
          monotonicityFlagged: false,
        });
        continue;
      }

      if (sc.volF === 1 && sc.ahtF === 1) {
        const newShrPct = Math.min(95, shrinkage.totalPct + sc.shrAdd);
        const newHcExact = computeRequiredHeadcountFlat(hcBeforeShrinkage, newShrPct / 100);
        const newHcCeil = Math.ceil(newHcExact);
        whatIfRows.push({
          scenario: sc.label,
          volumeFactor: 1,
          ahtFactor: 1,
          shrinkagePct: newShrPct,
          requiredFloorSeats,
          rosteredAgentsPerDay,
          requiredHeadcountExact: newHcExact,
          requiredHeadcountCeil: newHcCeil,
          deltaHeadcount: newHcCeil - requiredHeadcountCeil,
          slaPct: overall.slaPct.mean,
          asaSec: overall.asaSec.mean,
          ansPct: overall.ansPct.mean,
          occupancyPct: overall.occupancyPct.mean,
          passedTargets: passed,
          replicationsVerified: actualReps,
          seedBaseUsed: seedBase,
          monotonicityFlagged: false,
        });
        continue;
      }

      // Scale demand and find minimum passing pool with same CRN seedBase and full replication verification
      const shockedDemand: ProcessedDemand = {
        ...demand,
        totalWorkloadSeconds: demand.totalWorkloadSeconds * sc.volF * sc.ahtF,
        totalWorkloadHours: demand.totalWorkloadHours * sc.volF * sc.ahtF,
        usedVolume: Math.round(demand.usedVolume * sc.volF),
        windows: demand.windows.map((w) => ({
          ...w,
          slotVol: w.slotVol.map((v) => v * sc.volF),
          slotAht: w.slotAht.map((a) => a * sc.ahtF),
        })),
      };
      const shockedCfg = cloneConfig(cfg);
      shockedCfg.agentSim.shrinkage.annualLeavePct += sc.shrAdd;
      // Full baseline replication count (no 20-rep cap) & exact same CRN seedBase
      shockedCfg.agentSim.replications = actualReps;

      const isMonotoneShock = sc.volF >= 1 && sc.ahtF >= 1 && sc.shrAdd >= 0;
      const warmHint = isMonotoneShock ? seatsOrPoolSize : undefined;
      let res = reachCheck.infeasibleReason
        ? evaluateAgentScenario(shockedDemand, seatsOrPoolSize, shockedCfg, {
            replications: actualReps,
            seedBase,
            includeWhatIf: false,
            stageLabel: `What-If: ${sc.label}`,
            onProgress: options?.onProgress,
            shouldCancel: options?.shouldCancel,
          })
        : runAgentPoolSearch(shockedDemand, shockedCfg, {
            includeWhatIf: false,
            seedBase,
            stageLabel: `What-If: ${sc.label}`,
            startPoolHint: warmHint,
            maxNoGainSteps: 5,
            onProgress: options?.onProgress,
            shouldCancel: options?.shouldCancel,
          });

      if (res.cancelled) {
        cancelled = true;
        break;
      }

      let monotonicityFlagged = false;
      let monotonicityNote: string | undefined;
      let verifiedReps = actualReps;

      // Enforce monotonicity when Volume/AHT/Shrinkage shocks are non-decreasing
      if (
        isMonotoneShock &&
        !reachCheck.infeasibleReason &&
        (res.requiredHeadcountExact < requiredHeadcountExact - 1e-9 ||
          res.requiredHeadcountCeil < requiredHeadcountCeil ||
          res.seatsOrPoolSize < seatsOrPoolSize)
      ) {
        monotonicityFlagged = true;
        const initialHcStr = res.requiredHeadcountExact.toFixed(2);
        const initialPool = res.seatsOrPoolSize;
        const retryReps = Math.min(200, Math.max(actualReps * 2, cfg.sim.rFinal, 30));
        const retryCfg = cloneConfig(shockedCfg);
        retryCfg.agentSim.replications = retryReps;
        retryCfg.sim.rSearch = Math.min(retryReps, Math.max(cfg.sim.rSearch * 2, retryReps));

        let retryRes = runAgentPoolSearch(shockedDemand, retryCfg, {
          includeWhatIf: false,
          seedBase,
          minPoolSize: seatsOrPoolSize,
          startPoolHint: seatsOrPoolSize,
          stageLabel: `What-If Retry (${retryReps}r): ${sc.label}`,
          maxNoGainSteps: 5,
          onProgress: options?.onProgress,
          shouldCancel: options?.shouldCancel,
        });
        if (retryRes.cancelled) {
          cancelled = true;
          break;
        }

        // If HC exact/ceil is still strictly lower despite pool >= baseline (e.g. subtle floor rounding), step pool up
        let clampPool = retryRes.seatsOrPoolSize;
        while (
          !retryRes.cancelled &&
          clampPool < retryCfg.seats.maxSeatsCap &&
          (retryRes.requiredHeadcountExact < requiredHeadcountExact - 1e-9 ||
            retryRes.requiredHeadcountCeil < requiredHeadcountCeil ||
            !retryRes.passed)
        ) {
          clampPool++;
          retryRes = evaluateAgentScenario(shockedDemand, clampPool, retryCfg, {
            replications: retryReps,
            seedBase,
            includeWhatIf: false,
            stageLabel: `What-If Monotone Guard (${retryReps}r): ${sc.label}`,
            onProgress: options?.onProgress,
            shouldCancel: options?.shouldCancel,
          });
        }
        res = retryRes;
        verifiedReps = retryReps;
        monotonicityNote = `Monte Carlo noise initially gave pool ${initialPool} (HC ${initialHcStr} < baseline ${requiredHeadcountExact.toFixed(
          2
        )}); re-searched at ${retryReps} reps with floor >= baseline -> pool ${res.seatsOrPoolSize} (HC ${res.requiredHeadcountExact.toFixed(
          2
        )}).`;
      }

      whatIfRows.push({
        scenario: sc.label,
        volumeFactor: sc.volF,
        ahtFactor: sc.ahtF,
        shrinkagePct: res.shrinkage.totalPct,
        requiredFloorSeats: res.requiredFloorSeats,
        rosteredAgentsPerDay: res.rosteredAgentsPerDay,
        requiredHeadcountExact: res.requiredHeadcountExact,
        requiredHeadcountCeil: res.requiredHeadcountCeil,
        deltaHeadcount: res.requiredHeadcountCeil - requiredHeadcountCeil,
        slaPct: res.overall.slaPct.mean,
        asaSec: res.overall.asaSec.mean,
        ansPct: res.overall.ansPct.mean,
        occupancyPct: res.overall.occupancyPct.mean,
        passedTargets: res.passed,
        replicationsVerified: verifiedReps,
        seedBaseUsed: seedBase,
        monotonicityFlagged,
        monotonicityNote,
      });
    }
  }

  const grossHoursMean = overall.grossShiftSec.mean / 3600;
  const floorStaffedHoursMean = overall.floorStaffedSec.mean / 3600;
  const handledHoursMean = overall.handledSec.mean / 3600;
  const acwHoursMean = overall.acwSec.mean / 3600;
  const availableHoursMean = overall.availableSec.mean / 3600;
  const unavailableHoursMean = overall.unavailableSec.mean / 3600;
  const breakHoursMean = overall.breakSec.mean / 3600;
  const lunchHoursMean = overall.lunchSec.mean / 3600;
  const meetingHoursMean = overall.meetingSec.mean / 3600;
  const trainingHoursMean = overall.trainingSec.mean / 3600;
  const denomWorkIdle = handledHoursMean + acwHoursMean + availableHoursMean;
  const agentFloorOccupancyPct = overall.occupancyPct.mean;
  const agentTalkOnlyOccupancyPct = denomWorkIdle > 0 ? (handledHoursMean / denomWorkIdle) * 100 : 0;
  const agentGrossTalkPct = grossHoursMean > 0 ? (handledHoursMean / grossHoursMean) * 100 : 0;
  const agentGrossWorkPct = grossHoursMean > 0 ? ((handledHoursMean + acwHoursMean) / grossHoursMean) * 100 : 0;
  const pctG = (h: number) => (grossHoursMean > 0 ? (h / grossHoursMean) * 100 : 0);

  const occupancyBreakdown: OccupancyBreakdown = {
    agentFloorOccupancyPct,
    agentTalkOnlyOccupancyPct,
    agentGrossTalkPct,
    agentGrossWorkPct,
    simpleModeOccupancyPct: null,
    deltaFloorOccVsSimplePts: null,
    deltaTalkOccVsSimplePts: null,
    deltaGrossOccVsSimplePts: null,
    acwFloorOccPts: agentFloorOccupancyPct - agentTalkOnlyOccupancyPct,
    grossHoursMean,
    floorStaffedHoursMean,
    handledHoursMean,
    acwHoursMean,
    availableHoursMean,
    unavailableHoursMean,
    breakHoursMean,
    lunchHoursMean,
    meetingHoursMean,
    trainingHoursMean,
    breakPctOfGross: pctG(breakHoursMean),
    lunchPctOfGross: pctG(lunchHoursMean),
    auxPctOfGross: pctG(meetingHoursMean + trainingHoursMean),
    acwPctOfGross: pctG(acwHoursMean),
    talkPctOfGross: pctG(handledHoursMean),
    idlePctOfGross: pctG(availableHoursMean),
    unavailPctOfGross: pctG(unavailableHoursMean),
    summaryText: `Talk ${pctG(handledHoursMean).toFixed(1)}% + ACW ${pctG(acwHoursMean).toFixed(1)}% + Idle ${pctG(
      availableHoursMean
    ).toFixed(1)}% + Unavail ${pctG(unavailableHoursMean).toFixed(1)}% + Breaks ${pctG(breakHoursMean).toFixed(
      1
    )}% + Lunch ${pctG(lunchHoursMean).toFixed(1)}% + Meetings/Train ${pctG(
      meetingHoursMean + trainingHoursMean
    ).toFixed(1)}% = 100% gross paid hours.`,
  };

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    seatsOrPoolSize,
    requiredFloorSeats,
    rosteredAgentsPerDay,
    requiredHeadcountExact,
    requiredHeadcountCeil,
    shrinkage,
    headcountAssumptions,
    occupancyBreakdown,
    roster,
    passed,
    occupancyCapPassed,
    overall,
    agentDays,
    byInterval,
    uploadedRosterSummary: {
      hasUploadedCurve: upCount > 0,
      avgUploadedHeadcount: upCount > 0 ? sumUpHc / upCount : 0,
      avgRequiredHeadcount: byInterval.length > 0 ? sumReqHc / byInterval.length : 0,
      avgGapHeadcount: upCount > 0 ? (sumUpHc - sumReqHc) / upCount : 0,
      deficitIntervalsCount: deficitCount,
    },
    whatIfRows,
    cancelled,
    runtimeMs: t1 - t0,
  };
}

export function checkAgentReachability(
  demand: ProcessedDemand,
  cfg: AppConfig
): { infeasibleReason?: string; uncoveredSlots: number; uncoveredVolume: number } {
  if (!demand.valid || demand.windows.length === 0) {
    return { infeasibleReason: demand.fatalError || 'Invalid or empty demand dataset.', uncoveredSlots: 0, uncoveredVolume: 0 };
  }
  if (cfg.agentSim.staffingInputType === 'per_interval_csv') {
    return { uncoveredSlots: 0, uncoveredVolume: 0 };
  }

  const slotMin = cfg.slotMinutes;
  const isAutoEligible = cfg.agentSim.staffingInputType === 'auto_eligible';
  const templates = cfg.agentSim.shiftTemplates;
  const autoTpl = cfg.agentSim.autoShiftTemplate || templates[0];
  const eligibleModSet =
    isAutoEligible && cfg.agentSim.eligibleStartsEnabled
      ? getEligibleStartModMinSet(cfg.agentSim.eligibleStartIntervals, slotMin)
      : null;

  const contToNext = computeContiguous247Flags(demand.windows);
  const reachableByWindow = demand.windows.map((w) => new Uint8Array(w.slotCount));
  let uncoveredSlots = 0;
  let uncoveredVolume = 0;
  let emptyWindows = 0;

  for (let wi = 0; wi < demand.windows.length; wi++) {
    const w = demand.windows[wi];
    const canCrossNext = contToNext[wi] === 1;
    let spanCloseMin = w.closeMin;
    let spanEndWi = wi;
    while (contToNext[spanEndWi]) {
      spanEndWi++;
      spanCloseMin += demand.windows[spanEndWi].slotCount * slotMin;
    }

    const markReachable = (sMin: number, eMin: number) => {
      const sSlotStart = Math.max(0, Math.floor((sMin - w.openMin) / slotMin));
      const sSlotEnd = Math.ceil((eMin - w.openMin) / slotMin);
      for (let offSlot = sSlotStart; offSlot < sSlotEnd; offSlot++) {
        let curWi = wi;
        let rem = offSlot;
        while (curWi <= spanEndWi) {
          const sc = demand.windows[curWi].slotCount;
          if (rem < sc) {
            reachableByWindow[curWi][rem] = 1;
            break;
          }
          rem -= sc;
          curWi++;
        }
      }
    };

    let candCount = 0;
    if (isAutoEligible && autoTpl) {
      const lenMin = Math.min(Math.round(autoTpl.lengthHours * 60), w.slotCount * slotMin);
      const stepSlots = Math.max(1, cfg.sim.shiftGranularitySlots);
      const maxStartOffset = canCrossNext
        ? Math.max(0, w.closeMin - w.openMin - slotMin)
        : Math.max(0, w.closeMin - w.openMin - lenMin);
      for (let offMin = 0; offMin <= maxStartOffset; offMin += stepSlots * slotMin) {
        const sMin = w.openMin + offMin;
        const eMin = sMin + lenMin;
        if (eMin > spanCloseMin) continue;
        if (eligibleModSet && !eligibleModSet.has(((sMin % 1440) + 1440) % 1440)) continue;
        candCount++;
        markReachable(sMin, eMin);
      }
    } else {
      for (const tpl of templates) {
        const lenMin = Math.min(Math.round(tpl.lengthHours * 60), w.slotCount * slotMin);
        let sMin = parseTimeHHMM(tpl.startTime);
        if (w.closeMin > 1440 && sMin < w.openMin) sMin += 1440;
        if (sMin < w.openMin) sMin = w.openMin;
        if (!canCrossNext && sMin + lenMin > w.closeMin) {
          sMin = Math.max(w.openMin, w.closeMin - lenMin);
        } else if (sMin + lenMin > spanCloseMin) {
          sMin = Math.max(w.openMin, spanCloseMin - lenMin);
        }
        const eMin = Math.min(spanCloseMin, sMin + lenMin);
        candCount++;
        markReachable(sMin, eMin);
      }
    }

    if (candCount === 0) emptyWindows++;
  }

  for (let wi = 0; wi < demand.windows.length; wi++) {
    const w = demand.windows[wi];
    const reachable = reachableByWindow[wi];
    for (let s = 0; s < w.slotCount; s++) {
      if (!reachable[s]) {
        uncoveredSlots++;
        uncoveredVolume += w.slotVol[s];
      }
    }
  }

  if (emptyWindows > 0) {
    return {
      infeasibleReason: `No valid shift starts fit inside ${emptyWindows} open window(s). Check eligible start intervals or shift length.`,
      uncoveredSlots,
      uncoveredVolume,
    };
  }

  const floorX = cfg.calendar.minCoverageEnabled ? Math.max(0, Math.round(cfg.calendar.minCoverageSeats)) : 0;
  if (floorX > 0 && uncoveredSlots > 0) {
    return {
      infeasibleReason: `Minimum coverage floor (${floorX} seats) is unreachable: ${uncoveredSlots} open slot(s) are not covered by any configured shift start.`,
      uncoveredSlots,
      uncoveredVolume,
    };
  }

  if (demand.usedVolume > 0 && cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none') {
    const maxAnsPct = ((demand.usedVolume - uncoveredVolume) / demand.usedVolume) * 100;
    if (maxAnsPct < cfg.targets.ans.minPct - 1e-6) {
      return {
        infeasibleReason: `Targets unreachable with current shift coverage: ${uncoveredSlots} open slot(s) (${uncoveredVolume.toFixed(
          0
        )} calls) have zero shift coverage, capping Answer % at ${maxAnsPct.toFixed(1)}% (< target ${cfg.targets.ans.minPct}%). Enable Auto-Shift Roster or add night/early shift starts.`,
        uncoveredSlots,
        uncoveredVolume,
      };
    }
  }

  return { uncoveredSlots, uncoveredVolume };
}

export function runAgentPoolSearch(
  demand: ProcessedDemand,
  cfg: AppConfig,
  options?: {
    overrideCoverageByWindow?: number[][];
    uploadedRosteredHeadcount?: Array<Array<number | null>>;
    includeWhatIf?: boolean;
    skipReferenceComparisons?: boolean;
    seedBase?: number;
    minPoolSize?: number;
    stageLabel?: string;
    startPoolHint?: number;
    maxNoGainSteps?: number;
    onProgress?: (p: AgentSearchProgress) => void;
    shouldCancel?: () => boolean;
  }
): AgentSimEvaluation {
  const seedBase = options?.seedBase ?? cfg.agentSim.seed + cfg.sim.finalSeedBase;

  if (options?.overrideCoverageByWindow) {
    return evaluateAgentScenario(demand, 0, cfg, {
      seedBase,
      overrideCoverageByWindow: options.overrideCoverageByWindow,
      uploadedRosteredHeadcount: options.uploadedRosteredHeadcount,
      includeWhatIf: options.includeWhatIf,
      stageLabel: options.stageLabel || 'Per-Interval Curve',
      onProgress: options.onProgress,
      shouldCancel: options.shouldCancel,
    });
  }

  const D = cfg.seats.productiveHoursPerDay;
  const totalAvail = demand.windows.reduce(
    (s, w) => s + Math.min(D, (w.slotCount * cfg.slotMinutes) / 60),
    0
  );
  let n = Math.max(1, Math.ceil(demand.totalWorkloadSeconds / Math.max(1, totalAvail * 3600)));
  const floorLb = computeMinFloorSeatsLowerBound(demand.windows, cfg);
  if (floorLb > n) n = floorLb;
  if (cfg.agentSim.shrinkageMode === 'real_offdays') {
    const workDaysPerWeek = Math.max(1, 7 - cfg.agentSim.weeklyPattern.daysOffPerAgent);
    n = Math.ceil((n * 7) / workDaysPerWeek);
  }
  const minAllowedPool = Math.max(1, floorLb, options?.minPoolSize ?? 1);
  if (minAllowedPool > n) n = minAllowedPool;
  if (options?.startPoolHint && options.startPoolHint > n) {
    n = options.startPoolHint;
  }

  const cap = cfg.seats.maxSeatsCap;
  const fullReps = Math.max(1, cfg.agentSim.replications);
  const searchReps = Math.min(cfg.sim.rSearch, fullReps);
  const stagePrefix = options?.stageLabel ? `${options.stageLabel} · ` : '';

  // Fast reachability pre-check to prevent futile climbing on uncovered hours
  const reach = checkAgentReachability(demand, cfg);
  if (reach.infeasibleReason) {
    const diag = evaluateAgentScenario(demand, Math.min(n, cap), cfg, {
      replications: searchReps,
      seedBase,
      uploadedRosteredHeadcount: options?.uploadedRosteredHeadcount,
      includeWhatIf: options?.includeWhatIf,
      stageLabel: `${stagePrefix}Diagnostic`,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });
    return {
      ...diag,
      infeasibleReason: reach.infeasibleReason,
    };
  }

  let passing = -1;
  let cur = Math.min(n, cap);
  let bestSlaSeen = -1;
  let bestAnsSeen = -1;
  let noGainStreak = 0;
  const noGainLimit = options?.maxNoGainSteps ?? 8;
  let bestFailedSeats = Math.min(cur, cap);

  while (cur <= cap) {
    if (options?.shouldCancel?.()) {
      return evaluateAgentScenario(demand, bestFailedSeats, cfg, {
        replications: 1,
        seedBase,
        includeWhatIf: false,
        stageLabel: `${stagePrefix}Cancelled`,
        shouldCancel: options?.shouldCancel,
      });
    }
    const ev = evaluateAgentScenario(demand, cur, cfg, {
      replications: searchReps,
      seedBase,
      includeWhatIf: false,
      stageLabel: `${stagePrefix}Search`,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });
    if (ev.cancelled) return ev;
    if (ev.passed) {
      passing = cur;
      break;
    }
    const improved = ev.overall.slaPct.mean > bestSlaSeen + 0.05 || ev.overall.ansPct.mean > bestAnsSeen + 0.05;
    if (improved) {
      bestSlaSeen = Math.max(bestSlaSeen, ev.overall.slaPct.mean);
      bestAnsSeen = Math.max(bestAnsSeen, ev.overall.ansPct.mean);
      bestFailedSeats = cur;
      noGainStreak = 0;
    } else {
      noGainStreak++;
      if (noGainStreak >= noGainLimit) {
        break;
      }
    }
    cur += cfg.sim.ascentIncrement;
  }

  if (passing < 0) {
    const bestDiag = evaluateAgentScenario(demand, bestFailedSeats, cfg, {
      replications: fullReps,
      seedBase,
      uploadedRosteredHeadcount: options?.uploadedRosteredHeadcount,
      includeWhatIf: options?.includeWhatIf,
      stageLabel: `${stagePrefix}Final (Unmet)`,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });
    return {
      ...bestDiag,
      infeasibleReason:
        bestDiag.infeasibleReason ||
        `No feasible pool <= ${bestFailedSeats} seats met all targets & floor checks (progress stalled).`,
    };
  }

  let best = passing;
  for (let cand = passing - 1; cand >= minAllowedPool; cand--) {
    if (options?.shouldCancel?.()) break;
    const ev = evaluateAgentScenario(demand, cand, cfg, {
      replications: searchReps,
      seedBase,
      includeWhatIf: false,
      stageLabel: `${stagePrefix}Descend`,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });
    if (ev.cancelled) return ev;
    if (ev.passed) best = cand;
    else break;
  }

  // Verify chosen pool with FULL replication count and same seedBase; step up if full-rep verification fails
  let verifiedEval = evaluateAgentScenario(demand, best, cfg, {
    replications: fullReps,
    seedBase,
    uploadedRosteredHeadcount: options?.uploadedRosteredHeadcount,
    includeWhatIf: false,
    stageLabel: `${stagePrefix}Verify Full (${fullReps}r)`,
    onProgress: options?.onProgress,
    shouldCancel: options?.shouldCancel,
  });

  while (!verifiedEval.passed && !verifiedEval.cancelled && best < cap) {
    best++;
    verifiedEval = evaluateAgentScenario(demand, best, cfg, {
      replications: fullReps,
      seedBase,
      uploadedRosteredHeadcount: options?.uploadedRosteredHeadcount,
      includeWhatIf: false,
      stageLabel: `${stagePrefix}Verify Step-Up (${fullReps}r)`,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });
  }

  // Non-minimal baseline check: always test pool-1 and pool-2 at full reps with the same seedBase
  const initialBestPool = best;
  let lastM1Tested: number | null = null;
  let lastM1Passed: boolean | null = null;
  let lastM2Tested: number | null = null;
  let lastM2Passed: boolean | null = null;

  while (verifiedEval.passed && !verifiedEval.cancelled && best > minAllowedPool) {
    const cand1 = best - 1;
    lastM1Tested = cand1;
    const ev1 = evaluateAgentScenario(demand, cand1, cfg, {
      replications: fullReps,
      seedBase,
      includeWhatIf: false,
      stageLabel: `${stagePrefix}Min-Check (pool-1=${cand1})`,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });
    lastM1Passed = ev1.passed;

    const cand2 = best - 2;
    let ev2: AgentSimEvaluation | null = null;
    if (cand2 >= minAllowedPool && !ev1.cancelled) {
      lastM2Tested = cand2;
      ev2 = evaluateAgentScenario(demand, cand2, cfg, {
        replications: fullReps,
        seedBase,
        includeWhatIf: false,
        stageLabel: `${stagePrefix}Min-Check (pool-2=${cand2})`,
        onProgress: options?.onProgress,
        shouldCancel: options?.shouldCancel,
      });
      lastM2Passed = ev2.passed;
    } else {
      lastM2Tested = null;
      lastM2Passed = null;
    }

    if (ev2 && ev2.passed) {
      best = cand2;
      verifiedEval = ev2;
      continue;
    }
    if (ev1.passed) {
      best = cand1;
      verifiedEval = ev1;
      continue;
    }
    break;
  }

  const minimalityVerification: MinimalityVerification = {
    confirmedMinimum:
      verifiedEval.passed &&
      (lastM1Passed === null || lastM1Passed === false) &&
      (lastM2Passed === null || lastM2Passed === false),
    verifiedAtReps: fullReps,
    initialBestPool,
    acceptedPool: best,
    reducedBy: initialBestPool - best,
    poolMinus1Tested: lastM1Tested,
    poolMinus1Passed: lastM1Passed,
    poolMinus2Tested: lastM2Tested,
    poolMinus2Passed: lastM2Passed,
  };

  const finalEval = options?.includeWhatIf && !verifiedEval.cancelled
    ? evaluateAgentScenario(demand, best, cfg, {
        replications: fullReps,
        seedBase,
        uploadedRosteredHeadcount: options?.uploadedRosteredHeadcount,
        includeWhatIf: true,
        stageLabel: `${stagePrefix}Final`,
        onProgress: options?.onProgress,
        shouldCancel: options?.shouldCancel,
      })
    : verifiedEval;

  finalEval.minimalityVerification = minimalityVerification;

  if (options?.includeWhatIf && !options?.skipReferenceComparisons && !finalEval.cancelled) {
    // 1. Simple-mode reference for floor/occupancy comparison
    const simpleCfg = cloneConfig(cfg);
    simpleCfg.agentSim.applyEligibleStartsToSimpleMode = false;
    simpleCfg.sim.rSearch = Math.min(8, cfg.sim.rSearch);
    simpleCfg.sim.rFinal = Math.min(12, cfg.sim.rFinal);
    const simpleRes = runMinimumSeatSearch(demand, simpleCfg, undefined, options?.shouldCancel);
    if (simpleRes.acceptedSeats !== null && simpleRes.finalCase) {
      const simplePeak = Math.max(0, ...simpleRes.finalCase.roster.coverageByWindow.flat());
      const simpleOcc = simpleRes.finalCase.overall.occupancyPct.mean;
      finalEval.simpleModeComparison = {
        simpleModeMinSeats: simpleRes.acceptedSeats,
        simpleModePeakFloorSeats: simplePeak,
        simpleModeOccupancyPct: simpleOcc,
        agentRosteredPerDay: finalEval.rosteredAgentsPerDay,
        agentPeakFloorSeats: finalEval.requiredFloorSeats,
        deltaDailyShifts: finalEval.rosteredAgentsPerDay - simpleRes.acceptedSeats,
        deltaFloorSeats: finalEval.requiredFloorSeats - simpleRes.acceptedSeats,
        eligibleStartsCount: cfg.agentSim.eligibleStartsEnabled ? cfg.agentSim.eligibleStartIntervals.length : null,
      };
      if (finalEval.occupancyBreakdown) {
        const ob = finalEval.occupancyBreakdown;
        ob.simpleModeOccupancyPct = simpleOcc;
        ob.deltaFloorOccVsSimplePts = ob.agentFloorOccupancyPct - simpleOcc;
        ob.deltaTalkOccVsSimplePts = ob.agentTalkOnlyOccupancyPct - simpleOcc;
        ob.deltaGrossOccVsSimplePts = ob.agentGrossTalkPct - simpleOcc;
        const shapePts = ob.agentTalkOnlyOccupancyPct - simpleOcc;
        ob.summaryText = `Floor Occ ${ob.agentFloorOccupancyPct.toFixed(1)}% vs Simple ${simpleOcc.toFixed(
          1
        )}% (${(ob.agentFloorOccupancyPct - simpleOcc) >= 0 ? '+' : ''}${(ob.agentFloorOccupancyPct - simpleOcc).toFixed(
          1
        )} pts): Coverage shape/shift overhang ${(shapePts >= 0 ? '+' : '')}${shapePts.toFixed(1)} pts on floor, ACW +${ob.acwFloorOccPts.toFixed(
          1
        )} pts on floor; Gross shift time goes ${ob.breakPctOfGross.toFixed(1)}% to breaks, ${ob.lunchPctOfGross.toFixed(
          1
        )}% to lunch, ${ob.auxPctOfGross.toFixed(1)}% to meetings/training (${ob.agentGrossTalkPct.toFixed(1)}% pure talk of gross).`;
      }
    }

    // 2. Cost of restricting shift starts vs standard 2-hour auto-roster (in headcount)
    const default2h = ['00:00', '02:00', '04:00', '06:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'];
    const curEligSorted = Array.from(new Set(cfg.agentSim.eligibleStartIntervals)).sort();
    const isSameAs2hRoster =
      cfg.agentSim.staffingInputType === 'auto_eligible' &&
      cfg.agentSim.eligibleStartsEnabled &&
      JSON.stringify(curEligSorted) === JSON.stringify(default2h);

    const activeModeLabel =
      cfg.agentSim.staffingInputType === 'auto_eligible'
        ? cfg.agentSim.eligibleStartsEnabled
          ? `Auto-Eligible (${cfg.agentSim.eligibleStartIntervals.length} starts)`
          : 'Auto-Eligible (Unrestricted)'
        : cfg.agentSim.staffingInputType === 'template_search'
          ? `Shift Templates (${cfg.agentSim.shiftTemplates.length} fixed starts)`
          : 'Per-Interval Curve';

    if (isSameAs2hRoster) {
      finalEval.startRestrictionCost = {
        isSameAs2hRoster: true,
        activeModeLabel,
        twoHourFloorSeats: finalEval.requiredFloorSeats,
        twoHourAgentsPerDay: finalEval.rosteredAgentsPerDay,
        twoHourHeadcountExact: finalEval.requiredHeadcountExact,
        twoHourHeadcountCeil: finalEval.requiredHeadcountCeil,
        twoHourOccupancyPct: finalEval.overall.occupancyPct.mean,
        extraFloorSeatsVs2h: 0,
        extraAgentsPerDayVs2h: 0,
        extraHeadcountExactVs2h: 0,
        extraHeadcountCeilVs2h: 0,
        summaryText: 'Active roster uses the baseline 2-hour start grid (0 extra headcount from start-time restriction).',
      };
    } else if (cfg.agentSim.staffingInputType === 'auto_eligible' || cfg.agentSim.staffingInputType === 'template_search') {
      const ref2hCfg = cloneConfig(cfg);
      ref2hCfg.agentSim.staffingInputType = 'auto_eligible';
      ref2hCfg.agentSim.eligibleStartsEnabled = true;
      ref2hCfg.agentSim.eligibleStartIntervals = [...default2h];
      if (cfg.agentSim.staffingInputType === 'template_search' && cfg.agentSim.shiftTemplates.length > 0) {
        ref2hCfg.agentSim.autoShiftTemplate = { ...cfg.agentSim.shiftTemplates[0] };
      }
      ref2hCfg.agentSim.replications = Math.min(12, fullReps);
      ref2hCfg.sim.rSearch = Math.min(6, ref2hCfg.agentSim.replications);

      const ref2h = runAgentPoolSearch(demand, ref2hCfg, {
        includeWhatIf: false,
        skipReferenceComparisons: true,
        seedBase,
        stageLabel: `${stagePrefix}2h Roster Ref`,
        shouldCancel: options?.shouldCancel,
      });
      if (!ref2h.cancelled && !ref2h.infeasibleReason && ref2h.passed) {
        const extraFloor = finalEval.requiredFloorSeats - ref2h.requiredFloorSeats;
        const extraAg = finalEval.rosteredAgentsPerDay - ref2h.rosteredAgentsPerDay;
        const extraHcExact = finalEval.requiredHeadcountExact - ref2h.requiredHeadcountExact;
        const extraHcCeil = finalEval.requiredHeadcountCeil - ref2h.requiredHeadcountCeil;
        finalEval.startRestrictionCost = {
          isSameAs2hRoster: false,
          activeModeLabel,
          twoHourFloorSeats: ref2h.requiredFloorSeats,
          twoHourAgentsPerDay: ref2h.rosteredAgentsPerDay,
          twoHourHeadcountExact: ref2h.requiredHeadcountExact,
          twoHourHeadcountCeil: ref2h.requiredHeadcountCeil,
          twoHourOccupancyPct: ref2h.overall.occupancyPct.mean,
          extraFloorSeatsVs2h: extraFloor,
          extraAgentsPerDayVs2h: extraAg,
          extraHeadcountExactVs2h: extraHcExact,
          extraHeadcountCeilVs2h: extraHcCeil,
          summaryText: `${activeModeLabel} requires ${finalEval.requiredHeadcountCeil} HC (${finalEval.requiredHeadcountExact.toFixed(
            2
          )} exact) vs ${ref2h.requiredHeadcountCeil} HC (${ref2h.requiredHeadcountExact.toFixed(
            2
          )} exact) on the 2-hour roster -> ${extraHcCeil >= 0 ? '+' : ''}${extraHcCeil} HC (${
            extraHcExact >= 0 ? '+' : ''
          }${extraHcExact.toFixed(2)} exact, ${extraAg >= 0 ? '+' : ''}${extraAg} agents/day).`,
        };
      }
    }
  }

  return finalEval;
}

export const AGENT_STATE_LIST: AgentState[] = [
  'available',
  'on_call',
  'acw',
  'break',
  'lunch',
  'meeting',
  'training',
  'offline',
];
