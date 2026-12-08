// Section 12A: UAT Trust Benchmark (Gates G1 to G7)
// Reads expected values and tolerances strictly from CONFIG.uatBenchmark (never hardcoded here).

import { AppConfig, cloneConfig } from './config';
import { generateDemoCsv, parseRawCsv, processDemandData } from './csvCalendar';
import { erlangA, erlangASAAll, erlangAgentsExact, erlangC, erlangSL } from './erlang';
import { buildGreedyRoster } from './roster';
import { runAllSelfTests } from './selfTests';
import {
  CaseEvaluation,
  evaluateSeatCount,
  runMinimumSeatSearch,
  runStationaryValidation,
} from './simulator';
import { SheetColumn, buildXlsxBytes, inspectZipEntries } from './xlsxBuilder';
import { computeShrinkageSummary, evaluateAgentScenario } from './agentSimulator';

export interface UatGateRow {
  gate: string;
  metric: string;
  expected: string;
  tolerance: string;
  observed: string;
  passed: boolean;
}

export interface UatBenchmarkReport {
  allPassed: boolean;
  rows: UatGateRow[];
  runtimeMs: number;
}

export function runUatBenchmark(baseCfg: AppConfig): UatBenchmarkReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const cfg = cloneConfig(baseCfg);
  const bm = cfg.uatBenchmark;
  const slotSec = cfg.slotMinutes * 60;
  const rows: UatGateRow[] = [];

  // G1: Exact Erlang Formula Gates
  for (const v of bm.g1ErlangCVectors) {
    const A = (v.callsPer30 * v.aht) / slotSec;
    const ec = erlangC(v.seats, A);
    const sl = erlangSL(v.seats, A, v.aht, v.T);
    const asa = erlangASAAll(v.seats, A, v.aht);
    rows.push({
      gate: 'G1',
      metric: `Erlang C (${v.callsPer30}/30m, AHT=${v.aht}, n=${v.seats})`,
      expected: `C=${v.erlangC.toFixed(6)}, SL=${v.sl.toFixed(6)}, ASA=${v.asaAll.toFixed(4)}`,
      tolerance: `+/- ${bm.g1ExactTol} (ASA ${bm.g1AsaTol}s)`,
      observed: `C=${ec.toFixed(6)}, SL=${sl.toFixed(6)}, ASA=${asa.toFixed(4)}`,
      passed:
        Math.abs(ec - v.erlangC) <= bm.g1ExactTol &&
        Math.abs(sl - v.sl) <= bm.g1ExactTol &&
        Math.abs(asa - v.asaAll) <= bm.g1AsaTol,
    });
  }

  for (const v of bm.g1ErlangAVectors) {
    const ea = erlangA(v.seats, v.callsPer30, slotSec, v.aht, v.patience);
    rows.push({
      gate: 'G1',
      metric: `Erlang A (${v.callsPer30}/30m, n=${v.seats}, P=${v.patience}s)`,
      expected: `Abandon=${v.abandon.toFixed(6)}, Ans=${v.ansPct.toFixed(6)}`,
      tolerance: `+/- ${bm.g1ExactTol}`,
      observed: `Abandon=${ea.abandon.toFixed(6)}, Ans=${ea.ansPct.toFixed(6)}`,
      passed:
        Math.abs(ea.abandon - v.abandon) <= bm.g1ExactTol &&
        Math.abs(ea.ansPct - v.ansPct) <= bm.g1ExactTol,
    });
  }

  for (const v of bm.g1FracAgentsVectors) {
    const A = (v.callsPer30 * v.aht) / slotSec;
    const res = erlangAgentsExact(A, v.aht, v.T, v.targetSL);
    rows.push({
      gate: 'G1',
      metric: `FracAgents (${v.callsPer30}/30m, T=${v.T}, target=${(v.targetSL * 100).toFixed(0)}%)`,
      expected: `n=${v.agents}, Frac=${v.fracAgents.toFixed(2)}`,
      tolerance: `+/- ${bm.g1FracTol}`,
      observed: `n=${res.agents}, Frac=${res.fracAgents.toFixed(2)}`,
      passed: res.agents === v.agents && Math.abs(res.fracAgents - v.fracAgents) <= bm.g1FracTol,
    });
  }

  // G2: Engine vs Erlang steady state (Poisson count mode)
  const g2Cache = new Map<string, ReturnType<typeof runStationaryValidation>>();
  for (const chk of bm.g2Checks) {
    const key = `${chk.callsPer30}|${chk.aht}|${chk.seats}|${chk.T}|${chk.patienceMode}|${chk.patienceSec}`;
    let sim = g2Cache.get(key);
    if (!sim) {
      sim = runStationaryValidation({
        arrivalPattern: 'poisson',
        callsPer30: chk.callsPer30,
        ahtSec: chk.aht,
        seats: chk.seats,
        T: chk.T,
        patienceMode: chk.patienceMode,
        patienceSec: chk.patienceSec,
        horizonHours: bm.g2HorizonHours,
        warmupHours: bm.g2WarmupHours,
        replications: bm.g2Replications,
        seed: bm.g2Seed,
        slotMinutes: cfg.slotMinutes,
        confidenceLevel: cfg.sim.confidenceLevel,
      });
      g2Cache.set(key, sim);
    }

    let obsVal = 0;
    let unit = '%';
    if (chk.metric === 'sl') obsVal = sim.simSL.mean;
    else if (chk.metric === 'pw') obsVal = sim.simPw.mean;
    else if (chk.metric === 'asa') {
      obsVal = sim.simASA.mean;
      unit = 's';
    } else obsVal = sim.simAbandon.mean;

    const diff = Math.abs(obsVal - chk.expected);
    const tolVal = chk.toleranceType === 'rel_pct' ? (chk.expected * chk.tolerance) / 100 : chk.tolerance;
    rows.push({
      gate: 'G2',
      metric: chk.label,
      expected: `${chk.expected.toFixed(2)}${unit}`,
      tolerance: chk.toleranceType === 'rel_pct' ? `+/- ${chk.tolerance}%` : `+/- ${chk.tolerance} pt`,
      observed: `${obsVal.toFixed(2)}${unit}`,
      passed: diff <= tolVal,
    });
  }

  // G3: Arrival-mode trap (fixed-count Random mode must differ from Erlang and match expected gap)
  {
    const g3 = bm.g3Scenario;
    const simR = runStationaryValidation({
      arrivalPattern: 'random',
      callsPer30: g3.callsPer30,
      ahtSec: g3.aht,
      seats: g3.seats,
      T: g3.T,
      patienceMode: 'none',
      patienceSec: 60,
      horizonHours: g3.horizonHours,
      warmupHours: g3.warmupHours,
      replications: g3.replications,
      seed: g3.seed,
      slotMinutes: cfg.slotMinutes,
      confidenceLevel: cfg.sim.confidenceLevel,
    });
    const gapFromErlang = simR.simSL.mean - simR.erlangSLPct;
    const slPass = Math.abs(simR.simSL.mean - g3.expectedSL) <= g3.slTolerancePt && gapFromErlang > g3.minGapFromErlangPt;
    rows.push({
      gate: 'G3',
      metric: 'Fixed-count Random mode SL% (gap vs Erlang C)',
      expected: `~${g3.expectedSL.toFixed(1)}% (gap > ${g3.minGapFromErlangPt} pt above ${simR.erlangSLPct.toFixed(2)}%)`,
      tolerance: `+/- ${g3.slTolerancePt} pt`,
      observed: `${simR.simSL.mean.toFixed(2)}% (gap +${gapFromErlang.toFixed(2)} pt), Pw=${simR.simPw.mean.toFixed(2)}%, ASA=${simR.simASA.mean.toFixed(2)}s`,
      passed: slPass,
    });
  }

  // G4: Deterministic integrated gates on UAT dataset
  const uatSpec = cfg.demoDatasets[0];
  const uatCfg = cloneConfig(cfg);
  uatCfg.calendar.weekdays.forEach((w) => {
    w.open = uatSpec.recommendedCalendar.openWeekdays.includes(w.weekday);
    w.openTime = uatSpec.recommendedCalendar.openTime;
    w.closeTime = uatSpec.recommendedCalendar.closeTime;
  });
  uatCfg.targets.sla = {
    enabled: uatSpec.recommendedTargets.slaEnabled,
    pct: uatSpec.recommendedTargets.slaPct,
    thresholdSec: uatSpec.recommendedTargets.slaThresholdSec,
  };
  uatCfg.targets.asa = {
    enabled: uatSpec.recommendedTargets.asaEnabled,
    maxSec: uatSpec.recommendedTargets.asaMaxSec,
    includeAbandonedWaits: false,
  };
  uatCfg.targets.ans = {
    enabled: uatSpec.recommendedTargets.ansEnabled,
    minPct: uatSpec.recommendedTargets.ansMinPct,
  };
  uatCfg.targets.patience = {
    mode: uatSpec.recommendedTargets.patienceMode,
    meanOrCutoffSec: uatSpec.recommendedTargets.patienceSec,
  };
  uatCfg.seats.productiveHoursPerDay = bm.g4Expected.dHours;
  uatCfg.randomness.arrivalPattern = bm.g4ArrivalPattern;
  uatCfg.randomness.ahtDist = 'exponential';
  uatCfg.randomness.seed = bm.g5Seed;
  uatCfg.sim.rSearch = bm.g5Replications;
  uatCfg.sim.rFinal = bm.g5Replications;

  const uatCsv = generateDemoCsv(uatSpec, uatCfg);
  const uatRaw = parseRawCsv(uatCsv, uatCfg);
  const uatDemand = processDemandData(uatRaw, uatRaw.detectedMapping, '__ALL__', uatCfg);

  const g4e = bm.g4Expected;
  const reconOk =
    uatDemand.fileVolume === g4e.fileVolume &&
    uatDemand.excludedVolumeClosed + uatDemand.excludedVolumeOutside === g4e.excludedVolume &&
    uatDemand.usedVolume === g4e.usedVolume &&
    Math.abs(uatDemand.totalWorkloadHours - g4e.workloadHours) < 1e-6 &&
    uatDemand.openDays === g4e.openDays;

  rows.push({
    gate: 'G4',
    metric: 'UAT dataset volume & workload reconciliation',
    expected: `file=${g4e.fileVolume}, excl=${g4e.excludedVolume}, used=${g4e.usedVolume}, WL=${g4e.workloadHours}h, openDays=${g4e.openDays}`,
    tolerance: 'Exact',
    observed: `file=${uatDemand.fileVolume}, excl=${uatDemand.excludedVolumeClosed + uatDemand.excludedVolumeOutside}, used=${uatDemand.usedVolume}, WL=${uatDemand.totalWorkloadHours.toFixed(1)}h, openDays=${uatDemand.openDays}`,
    passed: reconOk,
  });

  const roster11 = buildGreedyRoster(11, uatDemand.windows, uatCfg);
  const starts11 = roster11.blocks.filter((b) => b.windowIndex === 0).map((b) => b.startTimeStr);
  const cov11 = roster11.coverageByWindow[0] || [];
  const rosterOk =
    roster11.auditPassed &&
    JSON.stringify(starts11) === JSON.stringify(g4e.seatStartTimes11) &&
    JSON.stringify(cov11) === JSON.stringify(g4e.coverage11);

  rows.push({
    gate: 'G4',
    metric: 'Roster 11 seats start times & coverage',
    expected: `starts=${g4e.seatStartTimes11.join(',')}; covSum=${g4e.coverage11.reduce((a, b) => a + b, 0)}`,
    tolerance: 'Exact',
    observed: `starts=${starts11.join(',')}; covMatch=${JSON.stringify(cov11) === JSON.stringify(g4e.coverage11)}`,
    passed: rosterOk,
  });

  // Search path gate (G4) + G5 fixed seat evaluations (9, 10, 11, 12)
  const g5Evals = new Map<number, CaseEvaluation>();
  for (const rowSpec of bm.g5Rows) {
    g5Evals.set(
      rowSpec.seats,
      evaluateSeatCount(uatDemand, rowSpec.seats, uatCfg, bm.g5Replications, bm.g5Seed, 'final')
    );
  }

  // Run actual minimum-seat search with uatCfg
  const searchRes = runMinimumSeatSearch(uatDemand, uatCfg);
  // Check exact search path before final verification step: seed(9), ascend(10), ascend(12), descend(11), descend(10 memo)
  const observedPath = searchRes.searchCases
    .filter((c) => c.phase !== 'final' && c.phase !== 'verify')
    .map((c) => ({ seats: c.seats, pass: c.passed }));
  const pathOk =
    searchRes.n0 === g4e.n0 &&
    JSON.stringify(observedPath) === JSON.stringify(g4e.searchPath) &&
    searchRes.acceptedSeats === g4e.acceptedSeats &&
    Math.abs(searchRes.requiredProductiveHours - g4e.requiredProductiveHours) < 1e-6;

  rows.push({
    gate: 'G4',
    metric: 'Minimum-seat search path & accepted result',
    expected: `N0=${g4e.n0}, path=${g4e.searchPath.map((x) => `${x.seats}:${x.pass ? 'P' : 'F'}`).join('->')}, ans=${g4e.acceptedSeats}, hrs=${g4e.requiredProductiveHours}`,
    tolerance: 'Exact',
    observed: `N0=${searchRes.n0}, path=${observedPath.map((x) => `${x.seats}:${x.pass ? 'P' : 'F'}`).join('->')}, ans=${searchRes.acceptedSeats}, hrs=${searchRes.requiredProductiveHours}`,
    passed: pathOk,
  });

  // G5: Integrated engine gate (400 replications at 9, 10, 11, 12 seats)
  const tol = bm.g5Tolerances;
  for (const ref of bm.g5Rows) {
    const ev = g5Evals.get(ref.seats)!;
    const ov = ev.overall;
    const ok =
      Math.abs(ov.slaPct.mean - ref.sla) <= tol.slaPt &&
      Math.abs(ov.asaSec.mean - ref.asa) <= tol.asaSec &&
      Math.abs(ov.ansPct.mean - ref.ansPct) <= tol.ansPt &&
      Math.abs(ov.abandonRatePct.mean - ref.abandonPct) <= tol.abandonPt &&
      Math.abs(ov.occupancyPct.mean - ref.occupancy) <= tol.occupancyPt &&
      Math.abs(ov.utilizationPct.mean - ref.utilization) <= tol.utilizationPt &&
      ev.passed === ref.pass;

    rows.push({
      gate: 'G5',
      metric: `Integrated ${ref.seats} seats (400 reps)`,
      expected: `SLA=${ref.sla}%, ASA=${ref.asa}s, Ans=${ref.ansPct}%, Ab=${ref.abandonPct}%, Occ=${ref.occupancy}%, Util=${ref.utilization}%, ${ref.pass ? 'PASS' : 'FAIL'}`,
      tolerance: `SLA+/-${tol.slaPt}, ASA+/-${tol.asaSec}s, Ans/Ab+/-${tol.ansPt}, Occ+/-${tol.occupancyPt}, Util+/-${tol.utilizationPt}`,
      observed: `SLA=${ov.slaPct.mean.toFixed(2)}%, ASA=${ov.asaSec.mean.toFixed(2)}s, Ans=${ov.ansPct.mean.toFixed(2)}%, Ab=${ov.abandonRatePct.mean.toFixed(2)}%, Occ=${ov.occupancyPct.mean.toFixed(2)}%, Util=${ov.utilizationPct.mean.toFixed(2)}%, ${ev.passed ? 'PASS' : 'FAIL'}`,
      passed: ok,
    });
  }

  // G5 special 11-seat abandoned at close & unavailable time checks
  {
    const ev11 = g5Evals.get(11)!;
    const abClosePct = (ev11.overall.abandonedAtClose.mean / ev11.overall.offered.mean) * 100;
    const unavailPct = (ev11.overall.unavailableSec.mean / ev11.overall.staffedSec.mean) * 100;
    const closeOk = Math.abs(abClosePct - tol.abandonedAtClose11ExpectedPct) <= tol.abandonedAtClose11TolPt;
    const unavailOk = Math.abs(unavailPct - tol.unavailable11ExpectedPct) <= tol.unavailable11TolPt;
    rows.push({
      gate: 'G5',
      metric: '11 seats: Abandoned at close % & Unavailable %',
      expected: `AbClose=${tol.abandonedAtClose11ExpectedPct}%, Unavail=${tol.unavailable11ExpectedPct}%`,
      tolerance: `AbClose+/-${tol.abandonedAtClose11TolPt}pt, Unavail+/-${tol.unavailable11TolPt}pt`,
      observed: `AbClose=${abClosePct.toFixed(3)}%, Unavail=${unavailPct.toFixed(3)}%`,
      passed: closeOk && unavailOk,
    });
  }

  // G6: Invariants and reproducibility
  {
    const ev11A = g5Evals.get(11)!;
    const ev11B = evaluateSeatCount(uatDemand, 11, uatCfg, bm.g5Replications, bm.g5Seed, 'final');
    const ev11Alt = evaluateSeatCount(uatDemand, 11, uatCfg, bm.g5Replications, bm.g6AltSeed, 'final');
    const ref11 = bm.g5Rows.find((r) => r.seats === 11)!;

    const sameSeedIdentical =
      ev11A.overall.slaPct.mean === ev11B.overall.slaPct.mean &&
      ev11A.overall.asaSec.mean === ev11B.overall.asaSec.mean &&
      ev11A.overall.ansPct.mean === ev11B.overall.ansPct.mean;
    const altSeedDiffers = ev11A.overall.slaPct.mean !== ev11Alt.overall.slaPct.mean;
    const altWithinTol =
      Math.abs(ev11Alt.overall.slaPct.mean - ref11.sla) <= tol.slaPt &&
      Math.abs(ev11Alt.overall.asaSec.mean - ref11.asa) <= tol.asaSec;

    const stResults = runAllSelfTests(cfg);
    const tests15to23Pass = stResults.filter((t) => t.id >= 15 && t.id <= 23).every((t) => t.passed);

    rows.push({
      gate: 'G6',
      metric: 'Reproducibility & Invariants (Tests 15-23 + seed checks)',
      expected: 'Same seed exact match, alt seed differs within G5 tol, Tests 15-23 PASS',
      tolerance: 'Exact reproducibility + G5 tolerances',
      observed: `sameSeed=${sameSeedIdentical}, altDiff=${altSeedDiffers} (${ev11Alt.overall.slaPct.mean.toFixed(2)}%), tests15_23=${tests15to23Pass}`,
      passed: sameSeedIdentical && altSeedDiffers && altWithinTol && tests15to23Pass,
    });
  }

  // G8: Agent Simulator Module Gates (data-driven from CONFIG.uatBenchmark.agentBenchmark)
  {
    const abm = bm.agentBenchmark;
    // G8-SHRINKAGE: exact flat shrinkage identity headcount = seats / (1 - shrinkage)
    const shrCfg = cloneConfig(uatCfg);
    shrCfg.agentSim.shrinkageMode = 'flat_pct';
    shrCfg.agentSim.shrinkage = { ...abm.flatShrinkageComponents };
    const shr = computeShrinkageSummary(shrCfg.agentSim.shrinkage);
    const evShr = evaluateAgentScenario(uatDemand, abm.flatShrinkageSeats, shrCfg, {
      replications: 10,
      seedBase: abm.paritySeed,
      zeroBreakParityMode: true,
    });
    const expHc = abm.flatShrinkageSeats / (1 - shr.fraction);
    const shrOk =
      evShr.requiredFloorSeats === abm.flatShrinkageSeats &&
      Math.abs(evShr.requiredHeadcountExact - expHc) < 1e-9;

    rows.push({
      gate: 'G8',
      metric: `Agent Sim flat shrinkage identity (${abm.flatShrinkageSeats} seats, ${shr.totalPct.toFixed(1)}% shr)`,
      expected: `HC = ${expHc.toFixed(6)}`,
      tolerance: 'Exact (1e-9)',
      observed: `Floor=${evShr.requiredFloorSeats}, HC=${evShr.requiredHeadcountExact.toFixed(6)}`,
      passed: shrOk,
    });

    // G8-AUDIT: Mon-Sun off-days, breaks, lunch, peak protection, H+V+U+ACW+Aux = Gross
    const audCfg = cloneConfig(uatCfg);
    audCfg.agentSim.shrinkageMode = 'real_offdays';
    audCfg.agentSim.weeklyPattern.daysOffPerAgent = 2;
    audCfg.agentSim.weeklyPattern.weekendWeekdays = [5, 6];
    audCfg.agentSim.weeklyPattern.staggerOffDays = true;
    audCfg.agentSim.breakRules.peakProtectionEnabled = true;
    audCfg.agentSim.shiftTemplates[0].scheduledAuxMin = 15;
    const evAud = evaluateAgentScenario(uatDemand, 16, audCfg, {
      replications: 15,
      seedBase: abm.paritySeed,
    });
    const aud = evAud.roster.audit;
    const consAllOk = evAud.overall.conservationErrorMaxSec < 1e-4 && evAud.agentDays.every((d) => d.conservationOk);
    rows.push({
      gate: 'G8',
      metric: 'Agent Roster audit (breaks, peak protection, off-days, H+V+U+Aux=S)',
      expected: 'All 5 roster audit rules PASS & conservation maxErr < 1e-4s',
      tolerance: 'Exact',
      observed: `audit=${aud.passed}, maxErr=${evAud.overall.conservationErrorMaxSec.toExponential(1)}s, offDays=${evAud.agentDays.filter((d) => d.isOffDay).length}`,
      passed: aud.passed && consAllOk,
    });

    // G8-PARITY: 0 breaks, 0 shrinkage, same seat count reproduces G5 400-rep Simple-mode KPIs within G5 tolerances
    const refPar = bm.g5Rows.find((r) => r.seats === abm.paritySeats)!;
    const parCfg = cloneConfig(uatCfg);
    parCfg.agentSim.shrinkageMode = 'flat_pct';
    parCfg.agentSim.shrinkage = {
      annualLeavePct: 0,
      sickPct: 0,
      trainingPct: 0,
      coachingPct: 0,
      meetingsPct: 0,
      attritionPct: 0,
    };
    const evPar = evaluateAgentScenario(uatDemand, abm.paritySeats, parCfg, {
      replications: abm.parityReplications,
      seedBase: abm.paritySeed,
      zeroBreakParityMode: true,
    });
    const ov = evPar.overall;
    const parOk =
      Math.abs(ov.slaPct.mean - refPar.sla) <= tol.slaPt &&
      Math.abs(ov.asaSec.mean - refPar.asa) <= tol.asaSec &&
      Math.abs(ov.ansPct.mean - refPar.ansPct) <= tol.ansPt &&
      Math.abs(ov.abandonRatePct.mean - refPar.abandonPct) <= tol.abandonPt &&
      Math.abs(ov.occupancyPct.mean - refPar.occupancy) <= tol.occupancyPt &&
      Math.abs(ov.utilizationPct.mean - refPar.utilization) <= tol.utilizationPt &&
      evPar.passed === refPar.pass;

    rows.push({
      gate: 'G8',
      metric: `Agent Sim 0-break/0-shrinkage (${abm.paritySeats} seats, ${abm.parityReplications} reps) parity vs G5`,
      expected: `SLA=${refPar.sla}%, ASA=${refPar.asa}s, Ans=${refPar.ansPct}%, Occ=${refPar.occupancy}%, Util=${refPar.utilization}%`,
      tolerance: `G5 tolerances (SLA+/-${tol.slaPt}, ASA+/-${tol.asaSec}s, Occ+/-${tol.occupancyPt})`,
      observed: `SLA=${ov.slaPct.mean.toFixed(2)}%, ASA=${ov.asaSec.mean.toFixed(2)}s, Ans=${ov.ansPct.mean.toFixed(2)}%, Occ=${ov.occupancyPct.mean.toFixed(2)}%, Util=${ov.utilizationPct.mean.toFixed(2)}%, ${evPar.passed ? 'PASS' : 'FAIL'}`,
      passed: parOk,
    });
  }

  // G7: Exports (UAT table + workbook export valid ZIP, CRC32, XML, matching row counts)
  {
    const uatCols: SheetColumn[] = [
      { key: 'gate', label: 'Gate', type: 'string' },
      { key: 'metric', label: 'Metric', type: 'string' },
      { key: 'expected', label: 'Expected', type: 'string' },
      { key: 'tolerance', label: 'Tolerance', type: 'string' },
      { key: 'observed', label: 'Observed', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
    ];
    const uatExportRows = rows.map((r) => ({
      gate: r.gate,
      metric: r.metric,
      expected: r.expected,
      tolerance: r.tolerance,
      observed: r.observed,
      status: r.passed ? 'PASS' : 'FAIL',
    }));
    const bytes = buildXlsxBytes([
      { name: 'UAT', columns: uatCols, rows: uatExportRows },
      {
        name: 'README',
        columns: [
          { key: 'k', label: 'Property', type: 'string' },
          { key: 'v', label: 'Value', type: 'string' },
        ],
        rows: [
          { k: 'App', v: cfg.appName },
          { k: 'Version', v: cfg.appVersion },
        ],
      },
    ]);
    const zip = inspectZipEntries(bytes);
    const sheet1 = zip.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml');
    const rowCount = (sheet1?.text.match(/<row r="/g) || []).length;
    const g7Ok = zip.valid && rowCount === uatExportRows.length + 1;

    rows.push({
      gate: 'G7',
      metric: 'UAT & Workbook .xlsx export validity',
      expected: `Valid ZIP/CRC32/XML, ${uatExportRows.length + 1} rows (header + ${uatExportRows.length} gates)`,
      tolerance: 'Exact',
      observed: `zipValid=${zip.valid}, entries=${zip.entries.length}, sheet1Rows=${rowCount}`,
      passed: g7Ok,
    });
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    allPassed: rows.every((r) => r.passed),
    rows,
    runtimeMs: t1 - t0,
  };
}
