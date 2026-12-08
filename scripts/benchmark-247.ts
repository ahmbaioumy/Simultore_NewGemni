import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, cloneConfig } from '../src/engine/config';
import { parseRawCsv, processDemandData } from '../src/engine/csvCalendar';
import { runMinimumSeatSearch, computeErlangPerfectRosterSeats } from '../src/engine/simulator';
import { runAgentPoolSearch } from '../src/engine/agentSimulator';

async function main() {
  const csvPath = path.resolve(process.cwd(), 'public/assets/aistudio/EGS_vol_f551750a.csv');
  const text = fs.readFileSync(csvPath, 'utf8');

  const baseCfg = cloneConfig(DEFAULT_CONFIG);
  baseCfg.calendar.weekdays.forEach((w) => {
    w.open = true;
    w.openTime = '00:00';
    w.closeTime = '24:00';
  });
  baseCfg.targets.sla = { enabled: true, pct: 80, thresholdSec: 20 };
  baseCfg.targets.ans = { enabled: true, minPct: 90 };
  baseCfg.targets.asa = { enabled: false, maxSec: 30, includeAbandonedWaits: false };
  baseCfg.seats.productiveHoursPerDay = 8;
  baseCfg.sim.rSearch = 10;
  baseCfg.sim.rFinal = 20;

  const raw = parseRawCsv(text, baseCfg);
  const demand = processDemandData(raw, raw.detectedMapping, '__ALL__', baseCfg);
  console.log(`Demand loaded: ${demand.openDays} open days, ${demand.totalWorkloadHours.toFixed(1)}h workload, ${demand.usedVolume} calls.`);

  const erlangBench = computeErlangPerfectRosterSeats(demand, baseCfg);
  console.log(`Erlang C Perfect-Shape Benchmark: ${erlangBench.perSlotFracDailySeats.toFixed(2)} fractional seats, ${erlangBench.perSlotIntDailySeats.toFixed(2)} integer seats.`);

  // 1. Simple Mode (Overall Targets, Interval Floor OFF)
  console.log('\n--- 1. Simple Mode (Overall SL 80/20, Ans 90) ---');
  const cfgSimple = cloneConfig(baseCfg);
  cfgSimple.levels.intervalFloor.enabled = false;
  const resSimple = runMinimumSeatSearch(demand, cfgSimple);
  console.log(`Simple Mode Result: ${resSimple.acceptedSeats} seats (Status: ${resSimple.status})`);
  if (resSimple.finalCase) {
    console.log(`  SLA: ${resSimple.finalCase.overall.slaPct.mean.toFixed(2)}%, Ans: ${resSimple.finalCase.overall.ansPct.mean.toFixed(2)}%, Occ: ${resSimple.finalCase.overall.occupancyPct.mean.toFixed(2)}%`);
  }

  // 2. Simple Mode with 95% Interval Floor
  console.log('\n--- 2. Simple Mode with 95% Interval Floor ---');
  const cfgFloor = cloneConfig(baseCfg);
  cfgFloor.levels.intervalFloor = {
    enabled: true,
    slaPct: 80,
    ansMinPct: 80,
    minVolumeToQualify: 5,
    minPassSharePct: 95,
  };
  const resFloor = runMinimumSeatSearch(demand, cfgFloor);
  console.log(`Interval Floor Result: ${resFloor.acceptedSeats} seats (Status: ${resFloor.status})`);
  if (resFloor.finalCase) {
    console.log(`  SLA: ${resFloor.finalCase.overall.slaPct.mean.toFixed(2)}%, Ans: ${resFloor.finalCase.overall.ansPct.mean.toFixed(2)}%, Floor Met: ${resFloor.finalCase.passed}`);
  }

  // 3. Agent Sim (Auto 2-hour roster)
  console.log('\n--- 3. Agent Sim (Auto 2-hour Roster) ---');
  const cfgAg2h = cloneConfig(baseCfg);
  cfgAg2h.agentSim.staffingInputType = 'auto_eligible';
  cfgAg2h.agentSim.eligibleStartsEnabled = true;
  cfgAg2h.agentSim.eligibleStartIntervals = [
    '00:00', '02:00', '04:00', '06:00', '08:00', '10:00',
    '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'
  ];
  cfgAg2h.agentSim.replications = 12;
  cfgAg2h.sim.rSearch = 6;
  cfgAg2h.sim.rFinal = 12;
  const resAg2h = runAgentPoolSearch(demand, cfgAg2h, { includeWhatIf: false });
  console.log(`Agent Sim (Auto 2h): Floor Seats: ${resAg2h.requiredFloorSeats}, Agents/Day: ${resAg2h.rosteredAgentsPerDay}, Headcount: ${resAg2h.requiredHeadcountCeil} (${resAg2h.requiredHeadcountExact.toFixed(2)} exact)`);
  console.log(`  Passed: ${resAg2h.passed}, SLA: ${resAg2h.overall.slaPct.mean.toFixed(2)}%, Ans: ${resAg2h.overall.ansPct.mean.toFixed(2)}%, Floor Occ: ${resAg2h.occupancyBreakdown?.agentFloorOccupancyPct.toFixed(1)}%`);

  // 4. Agent Sim (Restricted 3-wave starts: 00:00, 08:00, 16:00)
  console.log('\n--- 4. Agent Sim (Restricted 3-Wave Starts: 00:00, 08:00, 16:00) ---');
  const cfgAgRestricted = cloneConfig(baseCfg);
  cfgAgRestricted.agentSim.staffingInputType = 'auto_eligible';
  cfgAgRestricted.agentSim.eligibleStartsEnabled = true;
  cfgAgRestricted.agentSim.eligibleStartIntervals = ['00:00', '08:00', '16:00'];
  cfgAgRestricted.agentSim.replications = 12;
  cfgAgRestricted.sim.rSearch = 6;
  cfgAgRestricted.sim.rFinal = 12;
  const resAgRestricted = runAgentPoolSearch(demand, cfgAgRestricted, { includeWhatIf: false });
  console.log(`Agent Sim (Restricted 3-Wave): Floor Seats: ${resAgRestricted.requiredFloorSeats}, Agents/Day: ${resAgRestricted.rosteredAgentsPerDay}, Headcount: ${resAgRestricted.requiredHeadcountCeil} (${resAgRestricted.requiredHeadcountExact.toFixed(2)} exact)`);
  console.log(`  Passed: ${resAgRestricted.passed}, SLA: ${resAgRestricted.overall.slaPct.mean.toFixed(2)}%, Ans: ${resAgRestricted.overall.ansPct.mean.toFixed(2)}%, Floor Occ: ${resAgRestricted.occupancyBreakdown?.agentFloorOccupancyPct.toFixed(1)}%`);

  console.log('\n================ FINAL BENCHMARK SUMMARY TABLE ================');
  console.log('| Model / Mode | Floor / Peak Seats | Daily Shifts / Agents | Required Headcount (Exact / Ceil) | Overall SLA | Overall Ans% |');
  console.log('|---|---|---|---|---|---|');
  console.log(`| Erlang C Theoretical Perfect Roster | ${erlangBench.perSlotFracDailySeats.toFixed(2)} (${erlangBench.perSlotIntDailySeats.toFixed(2)} int) | - | - | 80.0% | 100.0% |`);
  console.log(`| Simple Mode (Headline SLA 80/20, Ans 90%) | ${resSimple.acceptedSeats} | ${resSimple.acceptedSeats} | ${(resSimple.acceptedSeats! / (1 - 0.15)).toFixed(2)} / ${Math.ceil(resSimple.acceptedSeats! / (1 - 0.15))} | ${resSimple.finalCase?.overall.slaPct.mean.toFixed(1)}% | ${resSimple.finalCase?.overall.ansPct.mean.toFixed(1)}% |`);
  console.log(`| Simple Mode with 95% Interval Floor | ${resFloor.acceptedSeats} | ${resFloor.acceptedSeats} | ${(resFloor.acceptedSeats! / (1 - 0.15)).toFixed(2)} / ${Math.ceil(resFloor.acceptedSeats! / (1 - 0.15))} | ${resFloor.finalCase?.overall.slaPct.mean.toFixed(1)}% | ${resFloor.finalCase?.overall.ansPct.mean.toFixed(1)}% |`);
  console.log(`| Agent Sim (Auto 2-hour Roster) | ${resAg2h.requiredFloorSeats} | ${resAg2h.rosteredAgentsPerDay} | ${resAg2h.requiredHeadcountExact.toFixed(2)} / ${resAg2h.requiredHeadcountCeil} | ${resAg2h.overall.slaPct.mean.toFixed(1)}% | ${resAg2h.overall.ansPct.mean.toFixed(1)}% |`);
  console.log(`| Agent Sim (Restricted 3-Wave: 00/08/16) | ${resAgRestricted.requiredFloorSeats} | ${resAgRestricted.rosteredAgentsPerDay} | ${resAgRestricted.requiredHeadcountExact.toFixed(2)} / ${resAgRestricted.requiredHeadcountCeil} | ${resAgRestricted.overall.slaPct.mean.toFixed(1)}% | ${resAgRestricted.overall.ansPct.mean.toFixed(1)}% |`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
