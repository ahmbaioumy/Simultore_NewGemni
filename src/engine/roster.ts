// Section 5: Greedy Roster Assignment and Automatic Roster Audit

import { AppConfig } from './config';
import { WindowInstance, formatMinHHMM, dayNumToTuple, parseIntervalStartMinutes, parseRawCsv } from './csvCalendar';
import { erlangAgentsExact } from './erlang';

export interface SeatShiftBlock {
  seatIndex: number;    // 0-based (display Seat 1..N)
  windowIndex: number;
  dateStr: string;
  displayDate: string;
  weekdayLabel: string;
  startSlot: number;    // 0-based within window
  lengthSlots: number;  // L
  startTimeStr: string; // HH:MM
  endTimeStr: string;   // HH:MM
  startSec: number;     // Global simulation seconds relative to epochDayNum * 86400
  endSec: number;
  scheduledSeconds: number;
  scheduledHours: number;
}

export interface RosterResult {
  seats: number;
  blocks: SeatShiftBlock[];
  coverageByWindow: number[][]; // [windowIndex][slotIdx]
  demandByWindow: number[][];   // [windowIndex][slotIdx]
  epochDayNum: number;
  auditPassed: boolean;
  auditErrors: string[];
  floorAuditPassed: boolean;
  floorAuditErrors: string[];
  minCoverageObserved: number;
  totalScheduledHours: number;
  maxSeatDayHours: number;
}

function isoToDayNum(iso: string): number {
  return Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000);
}

export function computeContiguous247Flags(windows: WindowInstance[]): Uint8Array {
  const W = windows.length;
  const contToNext = new Uint8Array(W);
  for (let wi = 0; wi < W - 1; wi++) {
    const a = windows[wi];
    const b = windows[wi + 1];
    if (
      a.openMin === 0 &&
      a.closeMin === 1440 &&
      b.openMin === 0 &&
      b.closeMin === 1440 &&
      isoToDayNum(b.dateStr) === isoToDayNum(a.dateStr) + 1
    ) {
      contToNext[wi] = 1;
    }
  }
  return contToNext;
}

export interface EdgeEffectHandlingSummary {
  applied: boolean;
  edgeMinutesEachEnd: number;
  excludedStartSlots: number;
  excludedEndSlots: number;
  excludedTotalSlots: number;
  methodLabel: string;
  description: string;
}

export function compute247EdgeTrim(
  windows: WindowInstance[],
  slotMinutes: number
): { mask: Uint8Array; info: EdgeEffectHandlingSummary } {
  const W = windows.length;
  const totalSlots = windows.reduce((s, w) => s + w.slotCount, 0);
  const mask = new Uint8Array(totalSlots);
  const contToNext = computeContiguous247Flags(windows);
  const isCont247MultiDay =
    W >= 2 &&
    contToNext.some((c) => c === 1) &&
    windows.every((w) => w.openMin === 0 && w.closeMin === 1440);

  if (!isCont247MultiDay) {
    return {
      mask,
      info: {
        applied: false,
        edgeMinutesEachEnd: 0,
        excludedStartSlots: 0,
        excludedEndSlots: 0,
        excludedTotalSlots: 0,
        methodLabel: 'Full horizon included (non-24/7 or single window)',
        description: 'All open intervals are included in headline KPIs and interval floor checks.',
      },
    };
  }

  const edgeSlots = Math.max(1, Math.round(120 / Math.max(1, slotMinutes)));
  const firstCount = Math.min(edgeSlots, windows[0].slotCount);
  for (let s = 0; s < firstCount; s++) {
    mask[s] = 1;
  }
  const lastWin = windows[W - 1];
  const lastOffset = totalSlots - lastWin.slotCount;
  const lastCount = Math.min(edgeSlots, lastWin.slotCount);
  for (let s = lastWin.slotCount - lastCount; s < lastWin.slotCount; s++) {
    if (s >= 0) mask[lastOffset + s] = 1;
  }
  const excludedTotal = firstCount + lastCount;
  return {
    mask,
    info: {
      applied: true,
      edgeMinutesEachEnd: 120,
      excludedStartSlots: firstCount,
      excludedEndSlots: lastCount,
      excludedTotalSlots: excludedTotal,
      methodLabel: 'Exclude first 2h & last 2h (24/7 boundary trim)',
      description: `24/7 multi-day continuity excludes the first 2h (${windows[0].displayDate} 00:00–02:00, ${firstCount} slots) cold-start and last 2h (${lastWin.displayDate} 22:00–24:00, ${lastCount} slots) boundary drain from headline KPIs and Interval Floor checks while preserving full-horizon H+V+U=S conservation.`,
    },
  };
}

export function parseEligibleIntervalsCsv(
  text: string,
  slotMinutes: number,
  cfg?: AppConfig
): { intervals: string[]; invalidTokens: string[] } {
  const validSet = new Set<number>();
  const invalidTokens: string[] = [];
  const trimmed = (text || '').trim();
  if (!trimmed) return { intervals: [], invalidTokens: [] };

  const lines = trimmed.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { intervals: [], invalidTokens: [] };

  const headerTokens = ['interval', 'int', 'start', 'starttime', 'start_time', 'time', 'slot', 'eligible_start'];
  const firstLower = lines[0].toLowerCase();

  // Check if CSV with multiple columns & recognized header
  if (cfg && (lines[0].includes(',') || lines[0].includes(';') || lines[0].includes('\t') || lines[0].includes('|'))) {
    const raw = parseRawCsv(trimmed, cfg);
    const headersLower = raw.headers.map((h) => h.trim().toLowerCase());
    const colIdx = headersLower.findIndex((h) => headerTokens.includes(h));
    if (colIdx >= 0) {
      for (const r of raw.rows) {
        const tok = (r[colIdx] ?? '').trim();
        if (!tok) continue;
        const m = parseIntervalStartMinutes(tok, slotMinutes);
        if (m === null) invalidTokens.push(tok);
        else validSet.add(((m % 1440) + 1440) % 1440);
      }
      const intervals = Array.from(validSet)
        .sort((a, b) => a - b)
        .map((m) => formatMinHHMM(m));
      return { intervals, invalidTokens };
    }
  }

  // Otherwise scan line by line / delimiter separated tokens (skip optional header row)
  const startLineIdx = headerTokens.includes(firstLower) ? 1 : 0;
  for (let i = startLineIdx; i < lines.length; i++) {
    const parts = lines[i].split(/[,;\t|]/).map((p) => p.trim()).filter(Boolean);
    for (const tok of parts) {
      if (headerTokens.includes(tok.toLowerCase())) continue;
      const m = parseIntervalStartMinutes(tok, slotMinutes);
      if (m === null) invalidTokens.push(tok);
      else validSet.add(((m % 1440) + 1440) % 1440);
    }
  }

  const intervals = Array.from(validSet)
    .sort((a, b) => a - b)
    .map((m) => formatMinHHMM(m));
  return { intervals, invalidTokens };
}

export function generateEligibleIntervalsCsv(intervals: string[]): string {
  return ['Interval', ...intervals].join('\n');
}

export function getEligibleStartModMinSet(intervals: string[], slotMinutes: number): Set<number> {
  const out = new Set<number>();
  for (const s of intervals || []) {
    const m = parseIntervalStartMinutes(s, slotMinutes);
    if (m !== null) out.add(((m % 1440) + 1440) % 1440);
  }
  return out;
}

export function computeMinFloorSeatsLowerBound(windows: WindowInstance[], cfg: AppConfig): number {
  if (!cfg.calendar.minCoverageEnabled || cfg.calendar.minCoverageSeats <= 0 || windows.length === 0) {
    return 0;
  }
  const floorX = Math.max(1, Math.round(cfg.calendar.minCoverageSeats));
  const slotSec = cfg.slotMinutes * 60;
  const targetL = Math.max(1, Math.round((cfg.seats.productiveHoursPerDay * 3600) / slotSec));
  let maxReq = 0;
  for (const w of windows) {
    const L = Math.max(1, Math.min(targetL, w.slotCount));
    const req = floorX * Math.ceil(w.slotCount / L);
    if (req > maxReq) maxReq = req;
  }
  return maxReq;
}

export function buildGreedyRoster(
  seatCount: number,
  windows: WindowInstance[],
  cfg: AppConfig
): RosterResult {
  const slotMin = cfg.slotMinutes;
  const slotSec = slotMin * 60;
  const D = cfg.seats.productiveHoursPerDay;
  const targetL = Math.round((D * 3600) / slotSec);
  const gran = Math.max(1, cfg.sim.shiftGranularitySlots);
  const allowCross = cfg.sim.allowCrossMidnight;
  const floorX = cfg.calendar.minCoverageEnabled ? Math.max(0, Math.round(cfg.calendar.minCoverageSeats)) : 0;
  const useEligibleStarts = Boolean(cfg.agentSim.applyEligibleStartsToSimpleMode && cfg.agentSim.eligibleStartsEnabled);
  const allowedStartModMin = useEligibleStarts
    ? getEligibleStartModMinSet(cfg.agentSim.eligibleStartIntervals, slotMin)
    : null;

  if (windows.length === 0 || seatCount <= 0) {
    return {
      seats: seatCount,
      blocks: [],
      coverageByWindow: [],
      demandByWindow: [],
      epochDayNum: 0,
      auditPassed: false,
      auditErrors: ['No open windows or zero seats.'],
      floorAuditPassed: floorX === 0,
      floorAuditErrors: floorX > 0 ? ['Minimum coverage floor could not be satisfied: no open windows or zero seats.'] : [],
      minCoverageObserved: 0,
      totalScheduledHours: 0,
      maxSeatDayHours: 0,
    };
  }

  const W = windows.length;
  const contToNext = computeContiguous247Flags(windows);
  const hasAnyContinuousSpan = contToNext.some((v) => v === 1);

  const epochDayNum = isoToDayNum(windows[0].dateStr);
  const blocks: SeatShiftBlock[] = [];
  const coverageByWindow: number[][] = windows.map((w) => new Array<number>(w.slotCount).fill(0));
  const demandByWindow: number[][] = windows.map((w) => {
    const dem = new Array<number>(w.slotCount).fill(0);
    for (let s = 0; s < w.slotCount; s++) {
      const a = (w.slotVol[s] * w.slotAht[s]) / slotSec;
      if (cfg.sim.demandCurveMode === 'erlang') {
        const ahtVal = w.slotAht[s] > 0 ? w.slotAht[s] : 1;
        dem[s] = a <= 0 ? 0 : erlangAgentsExact(a, ahtVal, cfg.targets.sla.thresholdSec, cfg.targets.sla.pct / 100).agents;
      } else {
        dem[s] = a;
      }
    }
    return dem;
  });
  const auditErrors: string[] = [];
  const floorAuditErrors: string[] = [];

  // Helper to read/write (wi, offsetSlot) seamlessly across continuous 24/7 boundaries
  const resolveSlot = (startWi: number, offsetSlot: number): { wi: number; slot: number } | null => {
    let curWi = startWi;
    let rem = offsetSlot;
    while (curWi < W) {
      const sc = windows[curWi].slotCount;
      if (rem < sc) return { wi: curWi, slot: rem };
      if (!contToNext[curWi]) return null;
      rem -= sc;
      curWi++;
    }
    return null;
  };

  // Per-seat state for non-overlap and per-clock-day productive-hours cap
  const seatPrevEndMin = new Float64Array(seatCount).fill(-1e12);
  const seatClockDaySlots: Array<Map<number, number>> = Array.from({ length: seatCount }, () => new Map());

  // When consecutive 24/7 windows span midnight, advance seats layer-by-layer across all windows
  // so future windows do not look artificially unstaffed (cov=0) and pull extra shifts onto 23:30.
  const assignSeatWindow = (wi: number, seatIdx: number) => {
    const w = windows[wi];
    const openDayNum = isoToDayNum(w.dateStr);
    const L = Math.min(targetL, w.slotCount);
    const coverage = coverageByWindow[wi];
    const canCrossNext = contToNext[wi] === 1;
    const maxStartSlot = canCrossNext ? w.slotCount - 1 : w.slotCount - L;

    let spanSlotLimit = w.slotCount;
    let spanWi = wi;
    while (contToNext[spanWi]) {
      spanWi++;
      spanSlotLimit += windows[spanWi].slotCount;
    }

    // Gather all feasible starts for this seat & window
    const candidates: Array<{ s: number; score: number }> = [];
    for (let s = 0; s <= maxStartSlot; s += gran) {
      if (s + L > spanSlotLimit) break;

      const startRelMin = w.openMin + s * slotMin;
      const endRelMin = startRelMin + L * slotMin;

      if (allowedStartModMin) {
        const modMin = ((startRelMin % 1440) + 1440) % 1440;
        if (!allowedStartModMin.has(modMin)) continue;
      }

      // Cross-midnight check when allowCross === false AND not a contiguous 24/7 boundary
      if (!allowCross && !canCrossNext) {
        const startClockDayOffset = Math.floor(startRelMin / 1440);
        const endClockDayOffset = Math.floor((endRelMin - 1) / 1440);
        if (startClockDayOffset !== endClockDayOffset) continue;
      }

      const globalStartMin = (openDayNum - epochDayNum) * 1440 + startRelMin;
      if (globalStartMin < seatPrevEndMin[seatIdx]) continue;

      // Check per-clock-date cap <= targetL slots (<= D hours)
      const clockCounts = new Map<number, number>();
      let capOk = true;
      for (let k = 0; k < L; k++) {
        const slotRelMin = w.openMin + (s + k) * slotMin;
        const clockDay = openDayNum + Math.floor(slotRelMin / 1440);
        const cur = (seatClockDaySlots[seatIdx].get(clockDay) ?? 0) + (clockCounts.get(clockDay) ?? 0) + 1;
        if (cur > targetL) {
          capOk = false;
          break;
        }
        clockCounts.set(clockDay, (clockCounts.get(clockDay) ?? 0) + 1);
      }
      if (!capOk) continue;

      let score = 0;
      for (let k = s; k < s + L; k++) {
        const pos = resolveSlot(wi, k);
        if (pos) {
          score += demandByWindow[pos.wi][pos.slot] - coverageByWindow[pos.wi][pos.slot];
        }
      }
      candidates.push({ s, score });
    }

    if (candidates.length === 0) {
      const hadSpillIntoToday = wi > 0 && contToNext[wi - 1] === 1 && (seatClockDaySlots[seatIdx].get(openDayNum) ?? 0) > 0;
      if (!hadSpillIntoToday) {
        auditErrors.push(
          allowedStartModMin
            ? `Seat ${seatIdx + 1} has no eligible shift start on ${w.displayDate}.`
            : `Seat ${seatIdx + 1} has no feasible start on ${w.displayDate}.`
        );
      }
      return;
    }

    let bestStart = -1;

    if (floorX > 0) {
      let minCov = Infinity;
      let k0 = -1;
      for (let slot = 0; slot < w.slotCount; slot++) {
        if (coverage[slot] < minCov) {
          minCov = coverage[slot];
          k0 = slot;
        }
      }
      if (minCov < floorX && k0 >= 0) {
        // Optimal line-interval-covering: cover earliest slot at lowest layer (minCov)
        const covering = candidates.filter((c) => c.s <= k0 && c.s + L > k0);
        if (covering.length > 0) {
          let bestReach = -1;
          let bestDemandScore = -Infinity;
          for (const c of covering) {
            const reach = Math.min(w.slotCount, c.s + L);
            if (reach > bestReach || (reach === bestReach && c.score > bestDemandScore + 1e-12)) {
              bestReach = reach;
              bestDemandScore = c.score;
              bestStart = c.s;
            }
          }
        } else {
          // Fallback when eligible-start gaps prevent covering k0: maximize floor deficit reduction, then workload
          let bestFloorDef = -1;
          let bestDemandScore = -Infinity;
          for (const c of candidates) {
            let fDef = 0;
            for (let k = c.s; k < c.s + L; k++) {
              const pos = resolveSlot(wi, k);
              if (pos && coverageByWindow[pos.wi][pos.slot] < floorX) {
                fDef += floorX - coverageByWindow[pos.wi][pos.slot];
              }
            }
            if (fDef > bestFloorDef || (fDef === bestFloorDef && c.score > bestDemandScore + 1e-12)) {
              bestFloorDef = fDef;
              bestDemandScore = c.score;
              bestStart = c.s;
            }
          }
        }
      }
    }

    if (bestStart < 0) {
      let bestScore = -Infinity;
      for (const c of candidates) {
        if (c.score > bestScore + 1e-12) {
          bestScore = c.score;
          bestStart = c.s;
        }
      }
    }

    // Commit block (across wi and into wi+1 if spanning midnight)
    for (let k = bestStart; k < bestStart + L; k++) {
      const pos = resolveSlot(wi, k);
      if (pos) {
        coverageByWindow[pos.wi][pos.slot] += 1;
      }
      const slotRelMin = w.openMin + k * slotMin;
      const clockDay = openDayNum + Math.floor(slotRelMin / 1440);
      seatClockDaySlots[seatIdx].set(clockDay, (seatClockDaySlots[seatIdx].get(clockDay) ?? 0) + 1);
    }

    const startRelMin = w.openMin + bestStart * slotMin;
    const endRelMin = startRelMin + L * slotMin;
    const globalStartMin = (openDayNum - epochDayNum) * 1440 + startRelMin;
    const globalEndMin = (openDayNum - epochDayNum) * 1440 + endRelMin;
    seatPrevEndMin[seatIdx] = globalEndMin;

    const endMinMod = endRelMin % 1440;
    const endTimeStr = endMinMod === 0 && endRelMin === 1440 && endRelMin > startRelMin ? '24:00' : formatMinHHMM(endRelMin);

    blocks.push({
      seatIndex: seatIdx,
      windowIndex: wi,
      dateStr: w.dateStr,
      displayDate: w.displayDate,
      weekdayLabel: w.weekdayLabel,
      startSlot: bestStart,
      lengthSlots: L,
      startTimeStr: formatMinHHMM(startRelMin),
      endTimeStr,
      startSec: globalStartMin * 60,
      endSec: globalEndMin * 60,
      scheduledSeconds: L * slotSec,
      scheduledHours: (L * slotSec) / 3600,
    });
  };

  if (hasAnyContinuousSpan) {
    for (let seatIdx = 0; seatIdx < seatCount; seatIdx++) {
      for (let wi = 0; wi < W; wi++) {
        assignSeatWindow(wi, seatIdx);
      }
    }
  } else {
    for (let wi = 0; wi < W; wi++) {
      for (let seatIdx = 0; seatIdx < seatCount; seatIdx++) {
        assignSeatWindow(wi, seatIdx);
      }
    }
  }

  // Section 5 Automatic Roster Audit
  let totalScheduledHours = 0;
  let maxSeatDayHours = 0;

  const blocksPerSeatWindow = new Set<string>();
  const blocksBySeat = new Map<number, SeatShiftBlock[]>();
  const hoursBySeatClockDay = new Map<string, number>();
  const blockAllocatedSlotsPerWindow = new Array<number>(W).fill(0);

  for (const b of blocks) {
    totalScheduledHours += b.scheduledHours;
    const w = windows[b.windowIndex];
    const expectedL = Math.min(targetL, w.slotCount);
    const expectedHrs = (expectedL * slotSec) / 3600;

    if (b.lengthSlots !== expectedL) {
      auditErrors.push(`Seat ${b.seatIndex + 1} on ${b.displayDate}: length ${b.lengthSlots} != expected ${expectedL}`);
    }
    if (b.scheduledHours > D + 1e-9) {
      auditErrors.push(`Seat ${b.seatIndex + 1} on ${b.displayDate}: scheduled ${b.scheduledHours}h > D=${D}h`);
    }
    let spanLimitFromWi = w.slotCount;
    let sw = b.windowIndex;
    while (contToNext[sw]) {
      sw++;
      spanLimitFromWi += windows[sw].slotCount;
    }
    if (b.startSlot < 0 || b.startSlot >= w.slotCount || b.startSlot + b.lengthSlots > spanLimitFromWi) {
      auditErrors.push(`Seat ${b.seatIndex + 1} on ${b.displayDate}: block exceeds window bounds`);
    }
    for (let k = b.startSlot; k < b.startSlot + b.lengthSlots; k++) {
      const pos = resolveSlot(b.windowIndex, k);
      if (pos) blockAllocatedSlotsPerWindow[pos.wi] += 1;
    }
    if (allowedStartModMin) {
      const sRel = w.openMin + b.startSlot * slotMin;
      const modMin = ((sRel % 1440) + 1440) % 1440;
      if (!allowedStartModMin.has(modMin)) {
        auditErrors.push(`Seat ${b.seatIndex + 1} on ${b.displayDate}: start ${b.startTimeStr} is outside eligible intervals.`);
      }
    }

    const swKey = `${b.seatIndex}|${b.windowIndex}`;
    if (blocksPerSeatWindow.has(swKey)) {
      auditErrors.push(`Seat ${b.seatIndex + 1} has multiple blocks on ${b.displayDate}`);
    }
    blocksPerSeatWindow.add(swKey);

    if (!blocksBySeat.has(b.seatIndex)) blocksBySeat.set(b.seatIndex, []);
    blocksBySeat.get(b.seatIndex)!.push(b);

    // Clock day hours check
    const openDayNum = isoToDayNum(w.dateStr);
    for (let k = 0; k < b.lengthSlots; k++) {
      const slotRelMin = w.openMin + (b.startSlot + k) * slotMin;
      const clockDay = openDayNum + Math.floor(slotRelMin / 1440);
      const clockTuple = dayNumToTuple(clockDay);
      const key = `${b.seatIndex}|${clockTuple.iso}`;
      const hrs = (hoursBySeatClockDay.get(key) ?? 0) + slotSec / 3600;
      hoursBySeatClockDay.set(key, hrs);
      if (hrs > maxSeatDayHours) maxSeatDayHours = hrs;
      if (hrs > D + 1e-9) {
        auditErrors.push(`Seat ${b.seatIndex + 1} on clock date ${clockTuple.display}: ${hrs.toFixed(3)}h > D=${D}h`);
      }
    }
    void expectedHrs;
  }

  // Non-overlap check per seat
  for (const [seatIdx, list] of blocksBySeat.entries()) {
    list.sort((a, b) => a.startSec - b.startSec);
    for (let i = 1; i < list.length; i++) {
      if (list[i].startSec < list[i - 1].endSec - 1e-9) {
        auditErrors.push(`Seat ${seatIdx + 1} has overlapping shift blocks.`);
      }
    }
  }

  // Coverage sum check & minimum coverage floor check per window
  let minCoverageObserved = Infinity;
  for (let wi = 0; wi < windows.length; wi++) {
    const w = windows[wi];
    const cov = coverageByWindow[wi] || [];
    const expectedL = Math.min(targetL, w.slotCount);
    const covSum = cov.reduce((acc, v) => acc + v, 0);
    const expectedWinSlots = hasAnyContinuousSpan ? blockAllocatedSlotsPerWindow[wi] : seatCount * expectedL;
    if (covSum !== expectedWinSlots) {
      auditErrors.push(`Window ${w.displayDate}: coverage sum ${covSum} != expected (${expectedWinSlots})`);
    }
    for (let s = 0; s < cov.length; s++) {
      if (cov[s] < minCoverageObserved) minCoverageObserved = cov[s];
      if (floorX > 0 && cov[s] < floorX) {
        floorAuditErrors.push(
          `${w.displayDate} ${formatMinHHMM(w.openMin + s * slotMin)}: ${cov[s]} < min floor ${floorX}`
        );
      }
    }
  }
  if (!isFinite(minCoverageObserved)) minCoverageObserved = 0;

  return {
    seats: seatCount,
    blocks,
    coverageByWindow,
    demandByWindow,
    epochDayNum,
    auditPassed: auditErrors.length === 0 && (hasAnyContinuousSpan || blocks.length === seatCount * windows.length),
    auditErrors,
    floorAuditPassed: floorAuditErrors.length === 0,
    floorAuditErrors,
    minCoverageObserved,
    totalScheduledHours,
    maxSeatDayHours,
  };
}
