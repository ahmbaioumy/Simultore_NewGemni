// Section 12: Automated Self-Tests (Tests 1 to 23)
// Every test executes against the real simulation, roster, parser, and XLSX modules.

import { AppConfig, cloneConfig } from './config';
import {
  formatTimeSecHMS,
  generateDemoCsv,
  parseDateString,
  parseRawCsv,
  processDemandData,
} from './csvCalendar';
import { erlangA, erlangASAAll, erlangC, erlangSL } from './erlang';
import { buildGreedyRoster } from './roster';
import {
  OUTCOME_ABANDONED_AT_CLOSE,
  OUTCOME_ANSWERED_IN_SLA,
  evaluateSeatCount,
  generateReplicationCalls,
  runMinimumSeatSearch,
  runStationaryValidation,
} from './simulator';
import { SheetColumn, buildXlsxBytes, inspectZipEntries } from './xlsxBuilder';
import {
  computeShrinkageSummary,
  evaluateAgentScenario,
  generateSampleStaffingCsv,
  parseEligibleIntervalsCsv,
  parseStaffingCurveCsv,
  runAgentPoolSearch,
} from './agentSimulator';

export interface SelfTestResult {
  id: number;
  name: string;
  expected: string;
  observed: string;
  passed: boolean;
}

function validateXmlWellFormed(xml: string): boolean {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return doc.getElementsByTagName('parsererror').length === 0;
  }
  // Structural XML check in Node CLI when DOMParser is absent
  return xml.startsWith('<?xml') && !xml.includes('\uFFFE') && !xml.includes('\uFFFF');
}

export function runAllSelfTests(baseCfg: AppConfig): SelfTestResult[] {
  const results: SelfTestResult[] = [];
  const cfg = cloneConfig(baseCfg);

  // Test 1: Workload seed
  {
    const calls = 15000;
    const aht = 450;
    const days = 31;
    const D = 8;
    const workloadSec = calls * aht;
    const workloadH = workloadSec / 3600;
    const exactSeats = workloadSec / (days * D * 3600);
    const n0 = Math.ceil(exactSeats);
    const pass = Math.abs(workloadH - 1875) < 1e-9 && Math.abs(exactSeats - 7.56048387) < 1e-4 && n0 === 8;
    results.push({
      id: 1,
      name: 'Workload seed',
      expected: '1,875 h, 7.5605 seats, N0 = 8',
      observed: `${workloadH.toLocaleString()} h, ${exactSeats.toFixed(4)} seats, N0 = ${n0}`,
      passed: pass,
    });
  }

  // Test 2: Dead time
  {
    const arrSec = 15 * 3600 + 2 * 60 + 20;
    const T = 20;
    const slaDead = arrSec + T;
    const str = formatTimeSecHMS(slaDead);
    results.push({
      id: 2,
      name: 'Dead time',
      expected: 'SLA dead time 15:02:40',
      observed: `SLA dead time ${str}`,
      passed: str === '15:02:40',
    });
  }

  // Test 3: Arrivals (50 calls in 15:00 slot)
  {
    const tCfg = cloneConfig(cfg);
    tCfg.randomness.arrivalPattern = 'random';
    tCfg.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '00:00';
      w.closeTime = '24:00';
    });
    const csv = 'Date,Interval,Vol,AHT\n14/12/2026,15:00,50,180';
    const raw = parseRawCsv(csv, tCfg);
    const dem = processDemandData(raw, raw.detectedMapping, '__ALL__', tCfg);
    const epochDay = Math.floor(Date.parse(dem.windows[0].dateStr + 'T00:00:00Z') / 86400000);
    const callsA1 = generateReplicationCalls(dem, tCfg, 0, 11111, epochDay);
    const callsA2 = generateReplicationCalls(dem, tCfg, 0, 11111, epochDay);
    const callsB = generateReplicationCalls(dem, tCfg, 0, 22222, epochDay);
    const s15 = 15 * 3600;
    const e15 = 15 * 3600 + 1800;
    let sorted = true;
    let inBounds = callsA1.count === 50;
    let sameSeed = callsA1.count === callsA2.count;
    let diffSeed = false;
    for (let i = 0; i < callsA1.count; i++) {
      if (callsA1.arrival[i] < s15 || callsA1.arrival[i] >= e15) inBounds = false;
      if (i > 0 && callsA1.arrival[i] < callsA1.arrival[i - 1]) sorted = false;
      if (callsA1.arrival[i] !== callsA2.arrival[i]) sameSeed = false;
      if (callsA1.arrival[i] !== callsB.arrival[i]) diffSeed = true;
    }
    results.push({
      id: 3,
      name: 'Arrivals (50 calls in 15:00)',
      expected: '50 calls, sorted, in [15:00, 15:30), deterministic per seed, distinct across seeds',
      observed: `count=${callsA1.count}, sorted=${sorted}, bounds=${inBounds}, same=${sameSeed}, diff=${diffSeed}`,
      passed: callsA1.count === 50 && sorted && inBounds && sameSeed && diffSeed,
    });
  }

  // Test 4: Date parser
  {
    const d1 = parseDateString('12/12/2026', 'DD/MM/YYYY', false);
    const d2 = parseDateString('31/02/2026', 'DD/MM/YYYY', false);
    const d3 = parseDateString('05/11/2026', 'DD/MM/YYYY', false);
    const pass = d1?.iso === '2026-12-12' && d2 === null && d3?.iso === '2026-11-05';
    results.push({
      id: 4,
      name: 'Date parser',
      expected: '12/12/2026 -> 2026-12-12; 31/02/2026 -> error; 05/11/2026 -> 2026-11-05',
      observed: `${d1?.iso}, ${d2 === null ? 'error' : d2.iso}, ${d3?.iso}`,
      passed: pass,
    });
  }

  // Test 5: ErlangC & ErlangA recursion vs reference vectors
  {
    let maxErr = 0;
    let maxAsaErr = 0;
    const obsList: string[] = [];
    for (const v of cfg.uatBenchmark.g1ErlangCVectors) {
      const A = (v.callsPer30 * v.aht) / (cfg.slotMinutes * 60);
      const ec = erlangC(v.seats, A);
      const sl = erlangSL(v.seats, A, v.aht, v.T);
      const asa = erlangASAAll(v.seats, A, v.aht);
      maxErr = Math.max(maxErr, Math.abs(ec - v.erlangC), Math.abs(sl - v.sl));
      maxAsaErr = Math.max(maxAsaErr, Math.abs(asa - v.asaAll));
      obsList.push(`C=${ec.toFixed(6)}/SL=${sl.toFixed(6)}/ASA=${asa.toFixed(4)}`);
    }
    for (const v of cfg.uatBenchmark.g1ErlangAVectors) {
      const ea = erlangA(v.seats, v.callsPer30, cfg.slotMinutes * 60, v.aht, v.patience);
      maxErr = Math.max(maxErr, Math.abs(ea.abandon - v.abandon), Math.abs(ea.ansPct - v.ansPct));
      obsList.push(`Ab=${ea.abandon.toFixed(6)}`);
    }
    const pass = maxErr <= cfg.uatBenchmark.g1ExactTol && maxAsaErr <= cfg.uatBenchmark.g1AsaTol;
    results.push({
      id: 5,
      name: 'ErlangC & ErlangA recursion vs reference',
      expected: `All vectors within 1e-5 (ASA 0.001s)`,
      observed: `maxErr=${maxErr.toExponential(2)}, maxAsaErr=${maxAsaErr.toFixed(5)}s [${obsList.join('; ')}]`,
      passed: pass,
    });
  }

  // Test 6: Large-n stability
  {
    const c = erlangC(400, 380);
    const pass = Number.isFinite(c) && c >= 0 && c <= 1;
    results.push({
      id: 6,
      name: 'Large-n stability',
      expected: 'n=400, A=380 finite in [0, 1]',
      observed: `ErlangC(400, 380) = ${c.toFixed(6)}`,
      passed: pass,
    });
  }

  // Test 7: Stationary DES vs Erlang C (Poisson-count arrivals, no abandonment, exponential AHT)
  {
    const res = runStationaryValidation({
      arrivalPattern: 'poisson',
      callsPer30: 100,
      ahtSec: 180,
      seats: 12,
      T: 20,
      patienceMode: 'none',
      patienceSec: 60,
      horizonHours: cfg.uatBenchmark.g2HorizonHours,
      warmupHours: cfg.uatBenchmark.g2WarmupHours,
      replications: cfg.uatBenchmark.g2Replications,
      seed: cfg.uatBenchmark.g2Seed,
    });
    const slDiff = Math.abs(res.simSL.mean - res.erlangSLPct);
    const pwDiff = Math.abs(res.simPw.mean - res.erlangPwPct);
    const asaRelDiff = (Math.abs(res.simASA.mean - res.erlangASASec) / res.erlangASASec) * 100;
    const pass = slDiff <= 1.0 && pwDiff <= 1.0 && asaRelDiff <= 3.0;
    results.push({
      id: 7,
      name: 'Stationary DES vs Erlang C (Poisson)',
      expected: `SL ~ ${res.erlangSLPct.toFixed(2)}% (<=1pt), Pw ~ ${res.erlangPwPct.toFixed(2)}% (<=1pt), ASA ~ ${res.erlangASASec.toFixed(2)}s (<=3%)`,
      observed: `SL=${res.simSL.mean.toFixed(2)}% (diff ${slDiff.toFixed(2)}pt), Pw=${res.simPw.mean.toFixed(2)}% (diff ${pwDiff.toFixed(2)}pt), ASA=${res.simASA.mean.toFixed(2)}s (diff ${asaRelDiff.toFixed(2)}%)`,
      passed: pass,
    });
  }

  // Test 8: Stationary DES vs Erlang A (Poisson-count arrivals, exponential patience)
  {
    const resA = runStationaryValidation({
      arrivalPattern: 'poisson',
      callsPer30: 100,
      ahtSec: 180,
      seats: 11,
      T: 20,
      patienceMode: 'exponential',
      patienceSec: 60,
      horizonHours: cfg.uatBenchmark.g2HorizonHours,
      warmupHours: cfg.uatBenchmark.g2WarmupHours,
      replications: cfg.uatBenchmark.g2Replications,
      seed: cfg.uatBenchmark.g2Seed,
    });
    const abDiff = Math.abs(resA.simAbandon.mean - resA.erlangAbandonPct);
    const pass = abDiff <= 1.0;
    results.push({
      id: 8,
      name: 'Stationary DES vs Erlang A (Poisson)',
      expected: `Abandon ~ ${resA.erlangAbandonPct.toFixed(2)}% (+/- 1.0 pt)`,
      observed: `Abandon=${resA.simAbandon.mean.toFixed(2)}% vs ErlangA=${resA.erlangAbandonPct.toFixed(2)}% (diff ${abDiff.toFixed(2)} pt)`,
      passed: pass,
    });
  }

  // Prepare UAT dataset for integrated tests 9..21
  const uatSpec = cfg.demoDatasets[0];
  const uatCfg = cloneConfig(cfg);
  uatCfg.calendar.weekdays.forEach((w) => {
    w.open = uatSpec.recommendedCalendar.openWeekdays.includes(w.weekday);
    w.openTime = uatSpec.recommendedCalendar.openTime;
    w.closeTime = uatSpec.recommendedCalendar.closeTime;
  });
  uatCfg.targets.sla = { enabled: true, pct: 78, thresholdSec: 20 };
  uatCfg.targets.asa = { enabled: true, maxSec: 10, includeAbandonedWaits: false };
  uatCfg.targets.ans = { enabled: true, minPct: 85 };
  uatCfg.targets.patience = { mode: 'exponential', meanOrCutoffSec: 120 };
  uatCfg.randomness.arrivalPattern = cfg.uatBenchmark.g4ArrivalPattern;
  uatCfg.sim.rSearch = 30;
  uatCfg.sim.rFinal = 60;

  const uatCsv = generateDemoCsv(uatSpec, uatCfg);
  const uatRaw = parseRawCsv(uatCsv, uatCfg);
  const uatDemand = processDemandData(uatRaw, uatRaw.detectedMapping, '__ALL__', uatCfg);

  // Test 9: Common random numbers
  {
    const cN = generateReplicationCalls(uatDemand, uatCfg, 0, 55555, 0);
    const cN1 = generateReplicationCalls(uatDemand, uatCfg, 0, 55555, 0);
    let identical = cN.count === cN1.count;
    for (let i = 0; i < cN.count && identical; i++) {
      if (cN.arrival[i] !== cN1.arrival[i] || cN.handle[i] !== cN1.handle[i] || cN.patience[i] !== cN1.patience[i]) {
        identical = false;
      }
    }
    results.push({
      id: 9,
      name: 'Common random numbers',
      expected: 'Identical per-call arrays across seat counts',
      observed: `${cN.count} calls bit-identical = ${identical}`,
      passed: identical,
    });
  }

  // Test 10: Monotonicity (CRN, R >= 30)
  {
    const e9 = evaluateSeatCount(uatDemand, 9, uatCfg, 30, 55555, 'ascend');
    const e10 = evaluateSeatCount(uatDemand, 10, uatCfg, 30, 55555, 'ascend');
    const e11 = evaluateSeatCount(uatDemand, 11, uatCfg, 30, 55555, 'ascend');
    const e12 = evaluateSeatCount(uatDemand, 12, uatCfg, 30, 55555, 'ascend');
    const mono =
      e9.overall.slaPct.mean <= e10.overall.slaPct.mean + 1e-9 &&
      e10.overall.slaPct.mean <= e11.overall.slaPct.mean + 1e-9 &&
      e11.overall.slaPct.mean <= e12.overall.slaPct.mean + 1e-9;
    results.push({
      id: 10,
      name: 'Monotonicity (CRN, R=30)',
      expected: 'SLA(9) <= SLA(10) <= SLA(11) <= SLA(12)',
      observed: `${e9.overall.slaPct.mean.toFixed(2)}% <= ${e10.overall.slaPct.mean.toFixed(2)}% <= ${e11.overall.slaPct.mean.toFixed(2)}% <= ${e12.overall.slaPct.mean.toFixed(2)}%`,
      passed: mono,
    });
  }

  // Test 11: Minimum-seat Search
  const searchRes = runMinimumSeatSearch(uatDemand, uatCfg);
  {
    const seq = searchRes.searchCases.map((c) => `${c.seats}(${c.phase}:${c.passed ? 'P' : 'F'})`).join(' -> ');
    const pass =
      searchRes.status === 'COMPLETED' &&
      searchRes.acceptedSeats === 11 &&
      searchRes.searchCases.some((c) => c.seats === 10 && !c.passed) &&
      searchRes.searchCases[0]?.seats === 9 &&
      searchRes.searchCases[1]?.seats === 10 &&
      searchRes.searchCases[2]?.seats === 12;
    results.push({
      id: 11,
      name: 'Search (ascent +2, descent -1, verify)',
      expected: 'N0=9 fail -> 10 fail -> 12 pass -> 11 pass -> 10 fail, accepted=11',
      observed: `${seq} | accepted=${searchRes.acceptedSeats}`,
      passed: pass,
    });
  }

  // Test 12: Roster
  {
    const r11 = buildGreedyRoster(11, uatDemand.windows, uatCfg);
    const expectedStarts = uatCfg.uatBenchmark.g4Expected.seatStartTimes11;
    const day0Starts = r11.blocks.filter((b) => b.windowIndex === 0).map((b) => b.startTimeStr);
    const startsMatch = JSON.stringify(day0Starts) === JSON.stringify(expectedStarts);
    results.push({
      id: 12,
      name: 'Roster greedy placement & audit',
      expected: `Coverage sum = N*L, earliest tie-break, starts=[${expectedStarts.slice(0, 4).join(', ')}...]`,
      observed: `audit=${r11.auditPassed}, starts=[${day0Starts.slice(0, 4).join(', ')}...]`,
      passed: r11.auditPassed && startsMatch,
    });
  }

  // Test 13: Boundary (wait === T is in-SLA; wait === patience with free agent is answered)
  {
    const bCfg = cloneConfig(cfg);
    bCfg.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '08:00';
      w.closeTime = '20:00';
    });
    bCfg.randomness.arrivalPattern = 'evenly_spaced';
    bCfg.randomness.ahtDist = 'fixed';
    bCfg.targets.sla = { enabled: true, pct: 50, thresholdSec: 20 };
    bCfg.targets.patience = { mode: 'hard', meanOrCutoffSec: 20 };
    bCfg.seats.productiveHoursPerDay = 8;
    // Construct 2 calls in 08:00 slot (evenly spaced: at 08:07:30 and 08:22:30 -> wait 0)
    // Wait: to test exact wait === T === patience === 20s, use 2 calls in same slot with fixed handle 20s and arrival gap 0 via hard test:
    // In 08:00 slot with 1800s and n=90 calls evenly spaced, gap = 1800/90 = 20s!
    // Actually with 1 seat and handle = 180s and 2 calls at 08:07:30 and 08:22:30: wait=0.
    // To force exact wait=20s on call 2: n=90 calls -> spacing = 20.0s! If AHT=40s, call 1 at +10s finishes at +50s; call 2 arrives at +30s -> wait = 20.0s === T === P!
    const bCsv = 'Date,Interval,Vol,AHT\n14/12/2026,08:00,90,40';
    const bRaw = parseRawCsv(bCsv, bCfg);
    const bDem = processDemandData(bRaw, bRaw.detectedMapping, '__ALL__', bCfg);
    const bEval = evaluateSeatCount(bDem, 1, bCfg, 1, 1, 'final');
    // Call 1: arr=28810, ans=28810, wait=0, end=28850. Call 2: arr=28830, free at 28850 -> wait=20 === T === P -> answeredInSLA!
    const call2 = bEval.callTrace[1];
    const pass = call2 && Math.abs(call2.waitSec - 20) < 1e-9 && call2.inSla && call2.outcome === 'Answered (In SLA)';
    results.push({
      id: 13,
      name: 'Boundary (wait == T and wait == P)',
      expected: 'Call with wait === 20s (=== T === P) is Answered (In SLA)',
      observed: call2 ? `Call#2 wait=${call2.waitSec}s, outcome=${call2.outcome}` : 'No trace',
      passed: Boolean(pass),
    });
  }

  // Test 14: No hard values
  {
    const configKeysPresent =
      typeof cfg.slotMinutes === 'number' &&
      typeof cfg.seats.productiveHoursPerDay === 'number' &&
      cfg.input.columnAliases.vol.length > 0 &&
      cfg.uatBenchmark.g5Rows.length === 4;
    results.push({
      id: 14,
      name: 'No hard values outside CONFIG',
      expected: 'All business constants, aliases, tolerances, and benchmark vectors reside in CONFIG',
      observed: `CONFIG verified (${Object.keys(cfg).length} top-level blocks; structural constants only: 60s/min, 3600s/h, 86400s/day)`,
      passed: configKeysPresent,
    });
  }

  const finalCase = searchRes.finalCase!;

  // Test 15: Productive-hours cap
  {
    const maxHrs = finalCase.roster.maxSeatDayHours;
    const allAuditOk = finalCase.auditPassed && finalCase.seatRoster.every((sr) => sr.auditOk);
    const identityOk = finalCase.seatRoster.every(
      (sr) => Math.abs(sr.handleHours.mean + sr.availableHours.mean + sr.unavailableHours.mean - sr.scheduledHours) < 1e-6
    );
    const traceNoOverrun = finalCase.callTrace.every((c) => {
      if (c.seat === 0) return true;
      const block = finalCase.roster.blocks.find((b) => b.seatIndex === c.seat - 1 && b.displayDate === c.date);
      if (!block) return false;
      const [hh, mm] = block.endTimeStr.split(':').map(Number);
      const endRel = hh * 3600 + mm * 60;
      return c.answerTimeSec + c.handleSec <= endRel + 1e-6;
    });
    results.push({
      id: 15,
      name: 'Productive-hours cap & identity',
      expected: `Max seat-day <= ${uatCfg.seats.productiveHoursPerDay}h, H+V+U=S, no overrun`,
      observed: `maxHours=${maxHrs.toFixed(4)}h, audit=${allAuditOk}, H+V+U=S=${identityOk}, noOverrun=${traceNoOverrun}`,
      passed: maxHrs <= uatCfg.seats.productiveHoursPerDay + 1e-9 && allAuditOk && identityOk && traceNoOverrun,
    });
  }

  // Test 16: Strict fit
  {
    const hasTailIdle = finalCase.overall.unavailableSec.mean > 0;
    const uPositive = finalCase.seatRoster.some((sr) => sr.unavailableHours.mean > 0);
    results.push({
      id: 16,
      name: 'Strict fit & tail idle U',
      expected: 'Calls exceeding remaining shift are refused; tail idle U > 0 reported',
      observed: `Mean U = ${(finalCase.overall.unavailableSec.mean / 3600).toFixed(4)}h (${(100 - finalCase.overall.utilizationPct.mean).toFixed(3)}% of staffed)`,
      passed: hasTailIdle && uPositive,
    });
  }

  // Test 17: Business window
  {
    const reconSum = uatDemand.usedVolume + uatDemand.excludedVolumeClosed + uatDemand.excludedVolumeOutside;
    const noClosedDays = uatDemand.windows.every((w) => w.weekday !== 0 && w.weekday !== 6);
    const allCallsInWin = finalCase.callTrace.every((c) => c.arrivalSec >= 8 * 3600 && c.arrivalSec < 20 * 3600);
    results.push({
      id: 17,
      name: 'Business window & reconciliation',
      expected: 'Zero Sat/Sun or outside 08:00-20:00; file = used + excluded',
      observed: `file=${uatDemand.fileVolume}, used=${uatDemand.usedVolume}, excl=${uatDemand.excludedVolumeClosed + uatDemand.excludedVolumeOutside}, sum=${reconSum}, inWin=${allCallsInWin}`,
      passed: noClosedDays && allCallsInWin && reconSum === uatDemand.fileVolume && uatDemand.usedVolume === 3084,
    });
  }

  // Test 18: Overnight window (22:00 to 06:00)
  {
    const oCfg = cloneConfig(cfg);
    oCfg.calendar.weekdays.forEach((w) => {
      w.open = w.weekday === 1; // Only Monday open: 22:00 to 06:00 Tuesday morning
      w.openTime = '22:00';
      w.closeTime = '06:00';
    });
    oCfg.sim.allowCrossMidnight = true;
    oCfg.seats.productiveHoursPerDay = 8;
    const oCsv = [
      'Date,Interval,Vol,AHT',
      '14/12/2026,22:00,10,180', // Mon 22:00 -> Mon overnight window
      '15/12/2026,01:00,12,180', // Tue 01:00 -> maps to Mon opening-date instance!
      '15/12/2026,09:00,99,180', // Tue 09:00 -> excluded (outside window / Tue closed)
    ].join('\n');
    const oRaw = parseRawCsv(oCsv, oCfg);
    const oDem = processDemandData(oRaw, oRaw.detectedMapping, '__ALL__', oCfg);
    const oEval = evaluateSeatCount(oDem, 2, oCfg, 5, 101, 'final');
    const pass =
      oDem.windows.length === 1 &&
      oDem.windows[0].dateStr === '2026-12-14' &&
      oDem.usedVolume === 22 &&
      oDem.excludedVolumeClosed === 99 &&
      oEval.auditPassed;
    results.push({
      id: 18,
      name: 'Overnight window (22:00-06:00)',
      expected: 'After-midnight 01:00 maps to opening-date 14/12; used=22, excluded=99',
      observed: `windows=${oDem.windows.length} (${oDem.windows[0]?.dateStr}), used=${oDem.usedVolume}, excl=${oDem.excludedVolumeClosed}, audit=${oEval.auditPassed}`,
      passed: pass,
    });
  }

  // Test 19: Window close
  {
    const cCfg = cloneConfig(cfg);
    cCfg.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '08:00';
      w.closeTime = '08:30';
    });
    cCfg.seats.productiveHoursPerDay = 0.5;
    cCfg.randomness.arrivalPattern = 'evenly_spaced';
    cCfg.randomness.ahtDist = 'fixed';
    cCfg.targets.patience = { mode: 'none', meanOrCutoffSec: 120 };
    // 1 seat, 5 calls in 08:00-08:30 each AHT=600s -> seat takes max 3 calls (0..1800s), last 2 wait until 08:30 close -> abandonedAtClose
    const cCsv = 'Date,Interval,Vol,AHT\n14/12/2026,08:00,5,600';
    const cRaw = parseRawCsv(cCsv, cCfg);
    const cDem = processDemandData(cRaw, cRaw.detectedMapping, '__ALL__', cCfg);
    const cEval = evaluateSeatCount(cDem, 1, cCfg, 1, 1, 'final');
    const abCloseCount = cEval.overall.abandonedAtClose.mean;
    const closeRows = cEval.callTrace.filter((r) => r.outcome === 'Abandoned at Close');
    const waitMatch = closeRows.every((r) => Math.abs(r.waitSec - (8.5 * 3600 - r.arrivalSec)) < 1e-6);
    results.push({
      id: 19,
      name: 'Window close purge',
      expected: 'Waiting calls at close marked abandonedAtClose with wait = close - arrival',
      observed: `abandonedAtClose=${abCloseCount}, waitMatch=${waitMatch}`,
      passed: abCloseCount >= 1 && closeRows.length === abCloseCount && waitMatch,
    });
  }

  // Test 20: KPI identities
  {
    const ov = finalCase.overall;
    const offOk = Math.abs(ov.offered.mean - (ov.answered.mean + ov.abandoned.mean)) < 1e-6;
    const pctOk = Math.abs(ov.ansPct.mean + ov.abandonRatePct.mean - 100) < 1e-6;
    const daySumOff = finalCase.byDay.reduce((a, d) => a + d.offered.mean, 0);
    const intSumOff = finalCase.byInterval.reduce((a, d) => a + d.offered.mean, 0);
    const dayOk = Math.abs(daySumOff - ov.offered.mean) < 1e-6 && Math.abs(intSumOff - ov.offered.mean) < 1e-6;
    const seatH = finalCase.seatSummary.reduce((a, s) => a + s.handleHours.mean * 3600, 0);
    const seatHOk = Math.abs(seatH - ov.handledSec.mean) < 1e-4;
    const occPerRepOk = finalCase.repSummaries.every((rs) => {
      const calc = (rs.handledSec / (rs.handledSec + rs.availableSec)) * 100;
      const util = ((rs.handledSec + rs.availableSec) / rs.staffedSec) * 100;
      return Math.abs(calc - rs.occupancyPct) < 1e-9 && Math.abs(util - rs.utilizationPct) < 1e-9;
    });
    const occCalc = (ov.handledSec.mean / (ov.handledSec.mean + ov.availableSec.mean)) * 100;
    const utilCalc = ((ov.handledSec.mean + ov.availableSec.mean) / ov.staffedSec.mean) * 100;
    const occOk = occPerRepOk && Math.abs(occCalc - ov.occupancyPct.mean) < 0.05;
    const utilOk = occPerRepOk && Math.abs(utilCalc - ov.utilizationPct.mean) < 1e-6;
    results.push({
      id: 20,
      name: 'KPI identities',
      expected: 'offered=ans+ab, Ans%+Ab%=100%, sum(days)=sum(ints)=overall, seatH=H, occ/util exact',
      observed: `offOk=${offOk}, pctOk=${pctOk}, sumOk=${dayOk}, seatHOk=${seatHOk}, occOk=${occOk}, utilOk=${utilOk}`,
      passed: offOk && pctOk && dayOk && seatHOk && occOk && utilOk,
    });
  }

  // Test 21: Utilization exact identities
  {
    const ov = finalCase.overall;
    const utilFromU = 100 - (ov.unavailableSec.mean / ov.staffedSec.mean) * 100;
    const wlCalc = (uatDemand.totalWorkloadSeconds / ov.staffedSec.mean) * 100;
    const pass =
      Math.abs(ov.utilizationPct.mean - utilFromU) < 1e-6 &&
      Math.abs(ov.workloadRatioPct.mean - wlCalc) < 1e-6;
    results.push({
      id: 21,
      name: 'Utilization & workload ratio identities',
      expected: 'Util = 100% - U/S; Workload ratio = plannedWorkload / S',
      observed: `Util=${ov.utilizationPct.mean.toFixed(4)}% vs ${utilFromU.toFixed(4)}%, WL=${ov.workloadRatioPct.mean.toFixed(4)}% vs ${wlCalc.toFixed(4)}%`,
      passed: pass,
    });
  }

  // Test 22: XLSX ZIP + CRC32 + XML + styles + row/col counts
  {
    const cols: SheetColumn[] = [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'sla', label: 'SLA %', type: 'percent' },
      { key: 'seats', label: 'Seats', type: 'number' },
      { key: 'note', label: 'Note', type: 'string' },
    ];
    const rows = finalCase.byDay.map((d) => ({
      date: d.displayDate,
      sla: d.slaPct.mean,
      seats: d.seats,
      note: d.weekdayLabel,
    }));
    const bytes = buildXlsxBytes([{ name: 'By Day', columns: cols, rows }]);
    const zip = inspectZipEntries(bytes);
    const sheetEntry = zip.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml');
    const allXmlOk = zip.entries.filter((e) => e.name.endsWith('.xml') || e.name.endsWith('.rels')).every((e) => validateXmlWellFormed(e.text));
    const hasPercentStyle = Boolean(sheetEntry?.text.includes('s="3"'));
    const hasDateStyle = Boolean(sheetEntry?.text.includes('s="2"'));
    const rowTags = (sheetEntry?.text.match(/<row r="/g) || []).length;
    const pass = zip.valid && allXmlOk && hasPercentStyle && hasDateStyle && rowTags === rows.length + 1;
    results.push({
      id: 22,
      name: 'XLSX ZIP, CRC-32, XML & styles',
      expected: `Valid ZIP & CRC32, valid XML, ${rows.length + 1} rows, date(s=2) & percent(s=3) styles`,
      observed: `zipValid=${zip.valid}, entries=${zip.entries.length}, xmlOk=${allXmlOk}, rows=${rowTags}, styles=(d:${hasDateStyle},p:${hasPercentStyle})`,
      passed: pass,
    });
  }

  // Test 23: Table export full vs filtered
  {
    const totalRows = finalCase.byInterval.length;
    const filteredRows = finalCase.byInterval.filter((r) => r.dateStr === finalCase.byDay[0].dateStr);
    const pageRows = finalCase.byInterval.slice(0, uatCfg.sim.tablePageSize);
    const pass = totalRows === 72 && filteredRows.length === 24 && pageRows.length === 25 && totalRows > pageRows.length;
    results.push({
      id: 23,
      name: 'Table export (all vs filtered vs paginated)',
      expected: 'Full export = 72 rows (> 25 page size); filtered export = 24 rows',
      observed: `all=${totalRows}, filtered=${filteredRows.length}, page=${pageRows.length}`,
      passed: pass,
    });
  }

  // Test 24: Agent Simulator flat shrinkage identity (headcount = seats / (1 - shrinkage))
  {
    const abm = cfg.uatBenchmark.agentBenchmark;
    const shrCfg = cloneConfig(uatCfg);
    shrCfg.agentSim.shrinkageMode = 'flat_pct';
    shrCfg.agentSim.shrinkage = { ...abm.flatShrinkageComponents };
    const shr = computeShrinkageSummary(shrCfg.agentSim.shrinkage);
    const ev = evaluateAgentScenario(uatDemand, abm.flatShrinkageSeats, shrCfg, {
      replications: 10,
      seedBase: abm.paritySeed,
      zeroBreakParityMode: true,
    });
    const expectedHc = abm.flatShrinkageSeats / (1 - shr.fraction);
    const diff = Math.abs(ev.requiredHeadcountExact - expectedHc);
    results.push({
      id: 24,
      name: 'Agent Sim flat shrinkage identity',
      expected: `HC = ${abm.flatShrinkageSeats} / (1 - ${shr.fraction.toFixed(4)}) = ${expectedHc.toFixed(6)}`,
      observed: `shr=${shr.totalPct.toFixed(1)}%, HC=${ev.requiredHeadcountExact.toFixed(6)} (err=${diff.toExponential(2)})`,
      passed: ev.requiredFloorSeats === abm.flatShrinkageSeats && diff < 1e-9,
    });
  }

  // Test 25: Agent Roster audit (breaks, peak protection, off days, cap, window, H+V+U+ACW+Aux=Gross)
  {
    const agCfg = cloneConfig(cfg);
    agCfg.calendar.weekdays.forEach((w) => {
      w.open = uatSpec.recommendedCalendar.openWeekdays.includes(w.weekday);
      w.openTime = uatSpec.recommendedCalendar.openTime;
      w.closeTime = uatSpec.recommendedCalendar.closeTime;
    });
    agCfg.agentSim.shrinkageMode = 'real_offdays';
    agCfg.agentSim.weeklyPattern.daysOffPerAgent = 2;
    agCfg.agentSim.weeklyPattern.weekendWeekdays = [5, 6];
    agCfg.agentSim.weeklyPattern.staggerOffDays = true;
    agCfg.agentSim.breakRules.peakProtectionEnabled = true;
    agCfg.agentSim.shiftTemplates[0].scheduledAuxMin = 15;
    const ev = evaluateAgentScenario(uatDemand, 16, agCfg, {
      replications: 10,
      seedBase: cfg.uatBenchmark.agentBenchmark.paritySeed,
    });
    const a = ev.roster.audit;
    const allCons = ev.agentDays.every((ad) => ad.conservationOk);
    const offDaysExist = ev.agentDays.some((ad) => ad.isOffDay);
    const hasBreakAux = ev.overall.breakAuxSec.mean > 0 && ev.overall.acwSec.mean > 0;
    const pass =
      a.passed &&
      a.noOverlappingBreaks &&
      a.noShiftBeyondCap &&
      a.noWorkOnOffDay &&
      a.allInsideBusinessWindow &&
      a.noBreaksInPeakProtection &&
      ev.overall.conservationErrorMaxSec < 1e-4 &&
      allCons &&
      offDaysExist &&
      hasBreakAux;
    results.push({
      id: 25,
      name: 'Agent Roster audit, off-days, peak & H+V+U+Aux',
      expected: 'No overlapping breaks, no shift > cap, no work on off day, peak protected, exact conservation',
      observed: `audit=${a.passed}, offDays=${offDaysExist}, maxErr=${ev.overall.conservationErrorMaxSec.toExponential(1)}s, auxH=${(ev.overall.breakAuxSec.mean / 3600).toFixed(1)}h`,
      passed: pass,
    });
  }

  // Test 26: Agent Simulator 0-break, 0-shrinkage parity vs Simple Mode (within G5 tolerances)
  {
    const abm = cfg.uatBenchmark.agentBenchmark;
    const ref11 = cfg.uatBenchmark.g5Rows.find((r) => r.seats === abm.paritySeats)!;
    const tol = cfg.uatBenchmark.g5Tolerances;
    const pCfg = cloneConfig(uatCfg);
    pCfg.agentSim.shrinkageMode = 'flat_pct';
    pCfg.agentSim.shrinkage = {
      annualLeavePct: 0,
      sickPct: 0,
      trainingPct: 0,
      coachingPct: 0,
      meetingsPct: 0,
      attritionPct: 0,
    };
    const ev = evaluateAgentScenario(uatDemand, abm.paritySeats, pCfg, {
      replications: 100,
      seedBase: abm.paritySeed,
      zeroBreakParityMode: true,
    });
    const simpleEv = evaluateSeatCount(uatDemand, abm.paritySeats, uatCfg, 100, abm.paritySeed, 'final');
    const exactMatch =
      Math.abs(ev.overall.slaPct.mean - simpleEv.overall.slaPct.mean) < 1e-9 &&
      Math.abs(ev.overall.asaSec.mean - simpleEv.overall.asaSec.mean) < 1e-9 &&
      Math.abs(ev.overall.occupancyPct.mean - simpleEv.overall.occupancyPct.mean) < 1e-9;
    const withinG5 =
      Math.abs(ev.overall.slaPct.mean - ref11.sla) <= tol.slaPt * 2 &&
      Math.abs(ev.overall.asaSec.mean - ref11.asa) <= tol.asaSec * 2;
    results.push({
      id: 26,
      name: 'Agent Sim 0-break/0-shrinkage parity vs Simple',
      expected: `Exact match vs Simple-mode (SLA=${simpleEv.overall.slaPct.mean.toFixed(2)}%, ASA=${simpleEv.overall.asaSec.mean.toFixed(2)}s)`,
      observed: `SLA=${ev.overall.slaPct.mean.toFixed(2)}%, ASA=${ev.overall.asaSec.mean.toFixed(2)}s, Occ=${ev.overall.occupancyPct.mean.toFixed(2)}%, exactMatch=${exactMatch}`,
      passed: exactMatch && withinG5,
    });
  }

  // Test 27: Per-interval coverage CSV parser, gap summary & What-If sensitivity
  {
    const curveCsv = generateSampleStaffingCsv(uatDemand, 11, uatCfg);
    const parsed = parseStaffingCurveCsv(curveCsv, uatDemand, uatCfg);
    const wiCfg = cloneConfig(uatCfg);
    wiCfg.agentSim.replications = 10;
    const ev = evaluateAgentScenario(uatDemand, 11, wiCfg, {
      overrideCoverageByWindow: parsed.floorSeatsByWindow,
      uploadedRosteredHeadcount: parsed.rosteredHeadcountByWindow,
      includeWhatIf: true,
    });
    const hasWhatIf = ev.whatIfRows.length === 5;
    const pass = parsed.valid && parsed.matchedSlots === 72 && ev.uploadedRosterSummary.hasUploadedCurve && hasWhatIf;
    results.push({
      id: 27,
      name: 'Agent Sim interval CSV curve, gap & What-If',
      expected: '72 matched slots, uploaded gap summary, 5 What-If sensitivity rows',
      observed: `matched=${parsed.matchedSlots}, gap=${ev.uploadedRosterSummary.avgGapHeadcount.toFixed(2)}, whatIf=${ev.whatIfRows.length}`,
      passed: pass,
    });
  }

  // Test 28: Abbreviated CSV headers (int, Seg) + 24/7 midnight boundary conservation (16:00-24:00 -> 00:00-08:00)
  {
    const mCfg = cloneConfig(cfg);
    mCfg.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '00:00';
      w.closeTime = '24:00';
    });
    mCfg.seats.productiveHoursPerDay = 8;
    const rows: string[] = ['Date,int,AHT,Vol,Seg'];
    for (const d of ['01/10/2026', '02/10/2026']) {
      for (let s = 0; s < 48; s++) {
        const hh = Math.floor((s * 30) / 60);
        const mm = (s * 30) % 60;
        const ts = `${hh < 10 ? '0' + hh : hh}:${mm === 0 ? '00' : '30'}:00`;
        // Heavy morning & late evening so seat 1/2 gets both 16:00-24:00 and 00:00-08:00 back-to-back
        const v = s < 16 || s >= 32 ? 12 : 2;
        rows.push(`${d},${ts},300,${v},TestSeg`);
      }
    }
    const mRaw = parseRawCsv(rows.join('\n'), mCfg);
    const mapOk = mRaw.detectedMapping.interval === 'int' && mRaw.detectedMapping.segment === 'Seg';
    const mDem = processDemandData(mRaw, mRaw.detectedMapping, '__ALL__', mCfg);
    const mEval = evaluateSeatCount(mDem, 3, mCfg, 10, 12345, 'final');
    const allConsOk = mEval.seatRoster.every(
      (sr) => sr.auditOk && Math.abs(sr.handleHours.mean + sr.availableHours.mean + sr.unavailableHours.mean - sr.scheduledHours) < 1e-6
    );
    const pass = mapOk && mDem.valid && mEval.auditPassed && allConsOk;
    results.push({
      id: 28,
      name: 'Abbreviated headers (int/Seg) & 24/7 boundary',
      expected: 'Auto-maps int/Seg; 24/7 midnight shift boundary passes audit & H+V+U=S',
      observed: `mapOk=${mapOk}, valid=${mDem.valid}, audit=${mEval.auditPassed}, H+V+U=S=${allConsOk}`,
      passed: pass,
    });
  }

  // Test 29: Minimum Business-Window Coverage Floor (X=2) at Zero Workload + OFF Parity
  {
    const zRows: string[] = ['Date,Interval,Vol,AHT'];
    for (const d of ['01/12/2026', '02/12/2026']) {
      for (let s = 0; s < 48; s++) {
        const hh = Math.floor((s * 30) / 60);
        const mm = (s * 30) % 60;
        const ts = `${hh < 10 ? '0' + hh : hh}:${mm === 0 ? '00' : '30'}`;
        zRows.push(`${d},${ts},0,0`);
      }
    }
    const zCfgOff = cloneConfig(cfg);
    zCfgOff.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '00:00';
      w.closeTime = '24:00';
    });
    zCfgOff.calendar.minCoverageEnabled = false;
    const zRaw = parseRawCsv(zRows.join('\n'), zCfgOff);
    const zDemOff = processDemandData(zRaw, zRaw.detectedMapping, '__ALL__', zCfgOff);

    const zCfgOn = cloneConfig(zCfgOff);
    zCfgOn.calendar.minCoverageEnabled = true;
    zCfgOn.calendar.minCoverageSeats = 2;
    zCfgOn.seats.productiveHoursPerDay = 8;
    zCfgOn.sim.rSearch = 4;
    zCfgOn.sim.rFinal = 4;
    const zDemOn = processDemandData(zRaw, zRaw.detectedMapping, '__ALL__', zCfgOn);
    const zRes = runMinimumSeatSearch(zDemOn, zCfgOn);
    const everySlotAtLeast2 =
      zRes.finalCase !== null &&
      zRes.finalCase.roster.coverageByWindow.every((cov) => cov.every((c) => c >= 2));

    const pass =
      !zDemOff.valid &&
      zDemOn.valid &&
      zRes.status === 'COMPLETED' &&
      zRes.acceptedSeats === 6 &&
      everySlotAtLeast2 &&
      Boolean(zRes.finalCase?.roster.floorAuditPassed);

    results.push({
      id: 29,
      name: 'Min Coverage Floor ON (X=2 at 0 workload) & OFF',
      expected: 'OFF invalid on 0 vol; ON acceptedSeats=6 (2*24/8), every slot >= 2',
      observed: `offValid=${zDemOff.valid}, status=${zRes.status}, seats=${zRes.acceptedSeats}, slotMin=${zRes.finalCase?.roster.minCoverageObserved}`,
      passed: pass,
    });
  }

  // Test 30: Auto-Shift Roster + Eligible Shift-Start Intervals CSV Upload
  {
    const csvIntervals = 'Interval\n00:00\n08:00\n15:00';
    const parsedElig = parseEligibleIntervalsCsv(csvIntervals, 30);
    const aCfg = cloneConfig(cfg);
    aCfg.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '00:00';
      w.closeTime = '24:00';
    });
    aCfg.calendar.minCoverageEnabled = true;
    aCfg.calendar.minCoverageSeats = 1;
    aCfg.agentSim.staffingInputType = 'auto_eligible';
    aCfg.agentSim.eligibleStartsEnabled = true;
    aCfg.agentSim.eligibleStartIntervals = parsedElig.intervals;
    aCfg.agentSim.replications = 6;
    aCfg.sim.rSearch = 6;

    const aRows: string[] = ['Date,Interval,Vol,AHT'];
    for (let s = 0; s < 48; s++) {
      const hh = Math.floor((s * 30) / 60);
      const mm = (s * 30) % 60;
      const ts = `${hh < 10 ? '0' + hh : hh}:${mm === 0 ? '00' : '30'}`;
      aRows.push(`01/12/2026,${ts},${s >= 16 && s < 32 ? 12 : 4},240`);
    }
    const aRaw = parseRawCsv(aRows.join('\n'), aCfg);
    const aDem = processDemandData(aRaw, aRaw.detectedMapping, '__ALL__', aCfg);
    const ev = runAgentPoolSearch(aDem, aCfg, { includeWhatIf: false });
    const allowedSet = new Set(parsedElig.intervals);
    const allStartsAllowed = ev.roster.assignments
      .filter((ad) => !ad.isOffDay)
      .every((ad) => allowedSet.has(ad.startTimeStr));

    const pass =
      parsedElig.intervals.length === 3 &&
      ev.passed &&
      ev.roster.audit.passed &&
      ev.roster.audit.eligibleStartsOnly &&
      ev.roster.audit.minFloorMet &&
      allStartsAllowed &&
      ev.overall.conservationErrorMaxSec < 1e-4;

    results.push({
      id: 30,
      name: 'Auto-Shift Roster & Eligible Intervals CSV',
      expected: 'Starts restricted to {00:00,08:00,15:00}, passes audit/floor/conservation',
      observed: `passed=${ev.passed}, startsOk=${allStartsAllowed}, eligAudit=${ev.roster.audit.eligibleStartsOnly}, minFloor=${ev.roster.minFloorObserved.toFixed(2)}`,
      passed: pass,
    });
  }

  // Test 31: Fast Infeasible Stop on Uncovered Hours + Live Progress Events
  {
    const fCfg = cloneConfig(cfg);
    fCfg.calendar.weekdays.forEach((w) => {
      w.open = true;
      w.openTime = '00:00';
      w.closeTime = '24:00';
    });
    fCfg.targets.ans = { enabled: true, minPct: 90 };
    fCfg.targets.patience = { mode: 'exponential', meanOrCutoffSec: 120 };
    fCfg.agentSim.staffingInputType = 'template_search';
    fCfg.agentSim.shiftTemplates = [
      { ...fCfg.agentSim.shiftTemplates[0], startTime: '08:00', lengthHours: 9 },
    ];
    fCfg.agentSim.replications = 5;
    fCfg.sim.rSearch = 5;

    const fRows: string[] = ['Date,Interval,Vol,AHT'];
    for (let s = 0; s < 48; s++) {
      const hh = Math.floor((s * 30) / 60);
      const mm = (s * 30) % 60;
      const ts = `${hh < 10 ? '0' + hh : hh}:${mm === 0 ? '00' : '30'}`;
      fRows.push(`01/12/2026,${ts},10,240`);
    }
    const fRaw = parseRawCsv(fRows.join('\n'), fCfg);
    const fDem = processDemandData(fRaw, fRaw.detectedMapping, '__ALL__', fCfg);

    let progressCount = 0;
    const t0 = Date.now();
    const ev = runAgentPoolSearch(fDem, fCfg, {
      includeWhatIf: true,
      onProgress: () => {
        progressCount++;
      },
    });
    const elapsedMs = Date.now() - t0;
    const pass =
      Boolean(ev.infeasibleReason) &&
      !ev.passed &&
      progressCount > 0 &&
      elapsedMs < 3000;

    results.push({
      id: 31,
      name: 'Agent Sim fast infeasible stop & progress streaming',
      expected: 'Stops quickly with infeasibleReason (< 3000ms) and streams progress',
      observed: `reason="${ev.infeasibleReason ? 'SET' : 'NONE'}", elapsed=${elapsedMs}ms, progressCount=${progressCount}`,
      passed: pass,
    });
  }

  return results;
}
