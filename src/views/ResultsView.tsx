// Section 9 & 9B: Results, Roster & Reports View (all 11 tables, hand-drawn SVG charts, and full workbook export)
import React from 'react';
import { DailySlaChart, IntervalProfileChart, SearchPathChart } from '../components/Charts';
import { DataTable, TableColumnDef } from '../components/DataTable';
import { IconDownload } from '../components/Icons';
import { NavPage } from '../components/Sidebar';
import { AppConfig } from '../engine/config';
import { ProcessedDemand } from '../engine/csvCalendar';
import { erlangA, erlangASAAll, erlangC, erlangSL } from '../engine/erlang';
import {
  CallTraceRow,
  CaseEvaluation,
  DayAggregated,
  IntervalAggregated,
  RepSummary,
  SeatDayAggregated,
  SeatSummaryAggregated,
  SizingSearchResult,
  TargetCheckDetail,
  computeErlangPerfectRosterSeats,
  simulateSingleReplication,
} from '../engine/simulator';
import { SheetSpec, buildXlsxBytes, timestampFileSuffix, triggerBlobDownload } from '../engine/xlsxBuilder';

const StatusChip: React.FC<{ pass: boolean; labelPass?: string; labelFail?: string }> = ({
  pass,
  labelPass = 'PASS',
  labelFail = 'FAIL',
}) => (
  <span
    className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold tracking-wider text-white ${
      pass ? 'bg-black' : 'bg-[var(--sq-red)]'
    }`}
  >
    {pass ? labelPass : labelFail}
  </span>
);

export const ResultsView: React.FC<{
  subPage: NavPage;
  cfg: AppConfig;
  demand: ProcessedDemand | null;
  searchResult: SizingSearchResult | null;
  onNavigate: (p: NavPage) => void;
}> = ({ subPage, cfg, demand, searchResult, onNavigate }) => {
  const fc = searchResult?.finalCase || null;

  const [selectedDate, setSelectedDate] = React.useState<string>('');
  const [traceRep, setTraceRep] = React.useState<number>(1);
  const [customTraceRows, setCustomTraceRows] = React.useState<CallTraceRow[] | null>(null);

  React.useEffect(() => {
    if (fc && fc.byDay.length > 0 && !fc.byDay.some((d) => d.dateStr === selectedDate)) {
      setSelectedDate(fc.byDay[0].dateStr);
    }
    if (fc) {
      setTraceRep(fc.callTraceRep);
      setCustomTraceRows(null);
    }
  }, [fc, selectedDate]);

  // Reconciliation works even before a run
  if (subPage === 'results_reconciliation') {
    if (!demand) {
      return (
        <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500">
          Load a CSV file first to inspect Volume Reconciliation.
        </div>
      );
    }
    const reconRows = [
      { item: 'Total CSV rows read', count: demand.totalRowsRead, volume: demand.allFileVolume, notes: 'Raw data rows excluding header' },
      { item: 'Errored / skipped rows (DQ)', count: demand.rowsErrored, volume: 0, notes: 'Bad date, interval, negative or non-numeric' },
      { item: 'Duplicate rows handled', count: demand.rowsDuplicated, volume: 0, notes: `Policy: ${cfg.input.duplicatePolicy}` },
      { item: 'Excluded by segment filter', count: 0, volume: demand.excludedVolumeSegment, notes: `Selected segment: ${demand.selectedSegment}` },
      { item: 'File volume (selected queue scope)', count: demand.rowsUsed + demand.rowsExcludedClosed + demand.rowsExcludedWindow, volume: demand.fileVolume, notes: 'Used + Closed + Outside Window' },
      { item: 'Excluded: closed weekdays', count: demand.rowsExcludedClosed, volume: demand.excludedVolumeClosed, notes: 'Never simulated or staffed' },
      { item: 'Excluded: outside business window', count: demand.rowsExcludedWindow, volume: demand.excludedVolumeOutside, notes: 'Never simulated or staffed' },
      { item: 'Used in-window demand', count: demand.rowsUsed, volume: demand.usedVolume, notes: `Workload: ${demand.totalWorkloadHours.toFixed(2)} hours across ${demand.openDays} open days` },
      { item: 'Missing in-window slots (0-filled)', count: demand.missingIntervalsFilled, volume: 0, notes: 'Treated as 0 offered calls' },
    ];
    const cols: TableColumnDef[] = [
      { key: 'item', label: 'Reconciliation Line Item', type: 'string' },
      { key: 'count', label: 'Row / Slot Count', type: 'number' },
      { key: 'volume', label: 'Call Volume', type: 'number' },
      { key: 'notes', label: 'Notes', type: 'string' },
    ];
    return (
      <div className="space-y-4">
        <DataTable
          title="Volume & Row Reconciliation"
          sheetName="Reconciliation"
          filePrefix="reconciliation"
          columns={cols}
          rows={reconRows}
          pageSize={cfg.sim.tablePageSize}
        />
      </div>
    );
  }

  if (!searchResult || !fc || !demand) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center">
        <p className="text-sm text-neutral-600">No completed simulation results yet.</p>
        <button
          type="button"
          onClick={() => onNavigate('run_sizing')}
          className="mt-4 rounded-md bg-[var(--sq-red)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)]"
        >
          Go to Run Sizing →
        </button>
      </div>
    );
  }

  const ov = fc.overall;
  const activeDay = selectedDate || fc.byDay[0]?.dateStr || '';
  const dayIntervals = fc.byInterval.filter((i) => i.dateStr === activeDay);

  // Header summary cards (Section 9)
  const renderHeaderCards = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="font-semibold text-neutral-900">
            Accepted Result: <span className="font-mono-num text-[var(--sq-red)]">{searchResult.acceptedSeats} seats</span>
          </span>
          <span className="text-neutral-300">|</span>
          <span className="text-neutral-600">
            Binding Target: <strong className="text-neutral-900">{fc.bindingTargetLabel}</strong>
          </span>
          <span className="text-neutral-300">|</span>
          <span className="text-neutral-600">
            Headroom: <strong className="font-mono-num text-neutral-900">{searchResult.headroomHours.toFixed(1)} h</strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded px-2.5 py-1 text-[11px] font-bold tracking-wide text-white ${
              fc.auditPassed ? 'bg-black' : 'bg-[var(--sq-red)]'
            }`}
          >
            {fc.auditPassed ? 'AUDIT PASSED: CAP & WINDOW OK' : 'INVALID: AUDIT VIOLATION'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-lg border border-neutral-200 bg-white p-3.5">
          <div className="text-[11px] text-neutral-500">Required Seats</div>
          <div className="mt-0.5 font-mono-num text-2xl font-bold text-[var(--sq-red)]">{searchResult.acceptedSeats}</div>
          <div className="mt-1 font-mono-num text-[11px] text-neutral-500">N0 seed: {searchResult.n0}</div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-3.5">
          <div className="text-[11px] text-neutral-500">Required Productive Hours</div>
          <div className="mt-0.5 font-mono-num text-2xl font-bold text-neutral-900">{searchResult.requiredProductiveHours.toFixed(1)} h</div>
          <div className="mt-1 font-mono-num text-[11px] text-neutral-500">Workload: {searchResult.totalWorkloadHours.toFixed(1)} h</div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-neutral-500">SLA % (T={cfg.targets.sla.thresholdSec}s)</span>
            <StatusChip pass={!cfg.targets.sla.enabled || ov.slaPct.mean >= cfg.targets.sla.pct} />
          </div>
          <div className="mt-0.5 font-mono-num text-xl font-bold text-neutral-900">{ov.slaPct.mean.toFixed(2)}%</div>
          <div className="mt-1 font-mono-num text-[10px] text-neutral-500">
            CI [{ov.slaPct.ciLow.toFixed(2)}, {ov.slaPct.ciHigh.toFixed(2)}] · Target {cfg.targets.sla.pct}%
          </div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-neutral-500">ASA (s)</span>
            {cfg.targets.asa.enabled ? (
              <StatusChip pass={ov.asaSec.mean <= cfg.targets.asa.maxSec} />
            ) : (
              <span className="rounded bg-neutral-200 px-2 py-0.5 text-[10px] font-bold tracking-wide text-neutral-700">
                REPORT ONLY
              </span>
            )}
          </div>
          <div className="mt-0.5 font-mono-num text-xl font-bold text-neutral-900">{ov.asaSec.mean.toFixed(2)} s</div>
          <div className="mt-1 font-mono-num text-[10px] text-neutral-500">
            CI [{ov.asaSec.ciLow.toFixed(2)}, {ov.asaSec.ciHigh.toFixed(2)}] ·{' '}
            {cfg.targets.asa.enabled ? `Max ${cfg.targets.asa.maxSec}s` : 'Report-only (OFF)'}
          </div>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-neutral-500">Ans% / Aband%</span>
            <StatusChip pass={!cfg.targets.ans.enabled || cfg.targets.patience.mode === 'none' || ov.ansPct.mean >= cfg.targets.ans.minPct} />
          </div>
          <div className="mt-0.5 font-mono-num text-xl font-bold text-neutral-900">
            {ov.ansPct.mean.toFixed(2)}% <span className="text-sm font-normal text-neutral-500">/ {ov.abandonRatePct.mean.toFixed(2)}%</span>
          </div>
          <div className="mt-1 font-mono-num text-[10px] text-neutral-500">
            Occ {ov.occupancyPct.mean.toFixed(1)}% · Util {ov.utilizationPct.mean.toFixed(2)}%
          </div>
        </div>
      </div>

      {(() => {
        const erlangShape = computeErlangPerfectRosterSeats(demand, cfg);
        const diff = (searchResult.acceptedSeats ?? 0) - erlangShape.perSlotIntDailySeats;
        return (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-xs text-neutral-700">
            <strong className="text-neutral-900">Roster Shape &amp; 24/7 Continuity vs Per-Slot Erlang C:</strong>{' '}
            Simulated fixed {cfg.seats.productiveHoursPerDay}h shift blocks require{' '}
            <strong className="font-mono-num">{searchResult.acceptedSeats}</strong> daily seats vs{' '}
            <strong className="font-mono-num">{erlangShape.perSlotIntDailySeats.toFixed(2)}</strong> integer Erlang-C seats/day (
            <span className="font-mono-num">{erlangShape.perSlotFracDailySeats.toFixed(2)}</span> fractional) for an idealized slot-by-slot curve (
            <strong className="font-mono-num">{diff >= 0 ? '+' : ''}{diff.toFixed(2)}</strong> seats from rigid 8h block shapes &amp; continuous cross-midnight backlog without a 24:00 reset).
          </div>
        );
      })()}
      {fc.edgeEffectHandling?.applied && (
        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2 text-[11px] text-neutral-700">
          <strong className="text-neutral-900">24/7 Edge-Effect Assumptions ({fc.edgeEffectHandling.methodLabel}):</strong>{' '}
          {fc.edgeEffectHandling.description}
        </div>
      )}
    </div>
  );

  // Build Workbook Sheets helper for Section 9B Export
  const buildFullWorkbookSheets = (): SheetSpec[] => {
    const kpiRows = buildKpiSummaryRows();
    const searchRows = searchResult.searchCases.map((c) => ({
      seats: c.seats,
      phase: c.phase,
      reps: c.replications,
      sla: c.overall.slaPct.mean,
      slaCI: `[${c.overall.slaPct.ciLow.toFixed(2)}, ${c.overall.slaPct.ciHigh.toFixed(2)}]`,
      asa: c.overall.asaSec.mean,
      ans: c.overall.ansPct.mean,
      ab: c.overall.abandonRatePct.mean,
      occ: c.overall.occupancyPct.mean,
      util: c.overall.utilizationPct.mean,
      result: c.passed ? 'PASS' : 'FAIL',
      audit: c.auditPassed ? 'OK' : 'INVALID',
      runtimeMs: Number(c.runtimeMs.toFixed(1)),
    }));

    const gridCols: SheetSpec['columns'] = [
      { key: 'seat', label: 'Seat', type: 'string' },
      ...(dayIntervals.map((i) => ({ key: i.intervalLabel, label: i.intervalLabel, type: 'number' as const }))),
    ];
    const gridRows = buildRosterGridRows(activeDay);

    return [
      {
        name: 'README',
        columns: [
          { key: 'prop', label: 'Property', type: 'string' },
          { key: 'val', label: 'Value', type: 'string' },
        ],
        rows: [
          { prop: 'Application', val: cfg.appName },
          { prop: 'Version', val: cfg.appVersion },
          { prop: 'Export Timestamp', val: new Date().toISOString() },
          { prop: 'Base Seed', val: String(cfg.randomness.seed) },
          { prop: 'Search Seed Base', val: String(cfg.randomness.seed + cfg.sim.searchSeedBase) },
          { prop: 'Final Seed Base', val: String(cfg.randomness.seed + cfg.sim.finalSeedBase) },
          { prop: 'Replications (Search / Final)', val: `${cfg.sim.rSearch} / ${cfg.sim.rFinal}` },
        ],
      },
      {
        name: 'Config',
        columns: [
          { key: 'section', label: 'Section', type: 'string' },
          { key: 'json', label: 'JSON Value', type: 'string' },
        ],
        rows: Object.entries(cfg)
          .filter(([k]) => k !== 'demoDatasets' && k !== 'uatBenchmark')
          .map(([k, v]) => ({ section: k, json: JSON.stringify(v) })),
      },
      {
        name: 'Targets & Result',
        columns: [
          { key: 'level', label: 'Level', type: 'string' },
          { key: 'metric', label: 'Metric', type: 'string' },
          { key: 'target', label: 'Target', type: 'string' },
          { key: 'mean', label: 'Achieved Mean', type: 'number' },
          { key: 'slack', label: 'Slack', type: 'number' },
          { key: 'status', label: 'Status', type: 'string' },
          { key: 'binding', label: 'Binding', type: 'string' },
        ],
        rows: fc.targetChecks.map((t) => ({
          level: t.level,
          metric: t.metric,
          target: t.targetDesc,
          mean: Number(t.achievedMean.toFixed(4)),
          slack: Number(t.slack.toFixed(4)),
          status: t.passed ? 'PASS' : 'FAIL',
          binding: t.isBinding ? 'YES' : 'NO',
        })),
      },
      {
        name: 'KPI Summary',
        columns: [
          { key: 'level', label: 'Level', type: 'string' },
          { key: 'kpi', label: 'KPI', type: 'string' },
          { key: 'target', label: 'Target', type: 'string' },
          { key: 'mean', label: 'Mean', type: 'number' },
          { key: 'sd', label: 'SD', type: 'number' },
          { key: 'ciLow', label: 'CI Low', type: 'number' },
          { key: 'ciHigh', label: 'CI High', type: 'number' },
          { key: 'min', label: 'Min', type: 'number' },
          { key: 'max', label: 'Max', type: 'number' },
          { key: 'status', label: 'Status', type: 'string' },
        ],
        rows: kpiRows,
      },
      {
        name: 'Search Cases',
        columns: [
          { key: 'seats', label: 'Seats', type: 'number' },
          { key: 'phase', label: 'Phase', type: 'string' },
          { key: 'reps', label: 'Replications', type: 'number' },
          { key: 'sla', label: 'SLA %', type: 'percent' },
          { key: 'slaCI', label: 'SLA CI', type: 'string' },
          { key: 'asa', label: 'ASA (s)', type: 'number' },
          { key: 'ans', label: 'Ans %', type: 'percent' },
          { key: 'ab', label: 'Abandon %', type: 'percent' },
          { key: 'occ', label: 'Occupancy %', type: 'percent' },
          { key: 'util', label: 'Utilization %', type: 'percent' },
          { key: 'result', label: 'Result', type: 'string' },
          { key: 'audit', label: 'Audit', type: 'string' },
          { key: 'runtimeMs', label: 'Runtime (ms)', type: 'number' },
        ],
        rows: searchRows,
      },
      {
        name: 'By Day',
        columns: [
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'weekday', label: 'Weekday', type: 'string' },
          { key: 'seats', label: 'Seats', type: 'number' },
          { key: 'offered', label: 'Offered', type: 'number' },
          { key: 'answered', label: 'Answered', type: 'number' },
          { key: 'abandoned', label: 'Abandoned', type: 'number' },
          { key: 'sla', label: 'SLA %', type: 'percent' },
          { key: 'asa', label: 'ASA (s)', type: 'number' },
          { key: 'ans', label: 'Ans %', type: 'percent' },
          { key: 'abPct', label: 'Abandon %', type: 'percent' },
          { key: 'occ', label: 'Occupancy %', type: 'percent' },
          { key: 'util', label: 'Utilization %', type: 'percent' },
          { key: 'avgQ', label: 'Avg Queue', type: 'number' },
          { key: 'maxQ', label: 'Max Queue', type: 'number' },
        ],
        rows: fc.byDay.map((d) => ({
          date: d.displayDate,
          weekday: d.weekdayLabel,
          seats: d.seats,
          offered: d.offered.mean,
          answered: d.answered.mean,
          abandoned: d.abandoned.mean,
          sla: d.slaPct.mean,
          asa: d.asaSec.mean,
          ans: d.ansPct.mean,
          abPct: d.abandonRatePct.mean,
          occ: d.occupancyPct.mean,
          util: d.utilizationPct.mean,
          avgQ: d.avgQueue.mean,
          maxQ: d.maxQueue.mean,
        })),
      },
      {
        name: 'By Interval',
        columns: [
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'interval', label: 'Interval', type: 'string' },
          { key: 'coverage', label: 'Seats', type: 'number' },
          { key: 'offered', label: 'Offered', type: 'number' },
          { key: 'answered', label: 'Answered', type: 'number' },
          { key: 'abandoned', label: 'Abandoned', type: 'number' },
          { key: 'sla', label: 'SLA %', type: 'percent' },
          { key: 'asa', label: 'ASA (s)', type: 'number' },
          { key: 'ans', label: 'Ans %', type: 'percent' },
          { key: 'occ', label: 'Occupancy %', type: 'percent' },
          { key: 'util', label: 'Utilization %', type: 'percent' },
          { key: 'avgQ', label: 'Avg Queue', type: 'number' },
        ],
        rows: fc.byInterval.map((r) => ({
          date: r.displayDate,
          interval: r.intervalLabel,
          coverage: r.coverage,
          offered: r.offered.mean,
          answered: r.answered.mean,
          abandoned: r.abandoned.mean,
          sla: r.slaPct.mean,
          asa: r.asaSec.mean,
          ans: r.ansPct.mean,
          occ: r.occupancyPct.mean,
          util: r.utilizationPct.mean,
          avgQ: r.avgQueue.mean,
        })),
      },
      {
        name: 'Seat Roster',
        columns: [
          { key: 'seat', label: 'Seat', type: 'string' },
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'weekday', label: 'Weekday', type: 'string' },
          { key: 'start', label: 'Start', type: 'string' },
          { key: 'end', label: 'End', type: 'string' },
          { key: 'schedH', label: 'Scheduled (h)', type: 'number' },
          { key: 'calls', label: 'Calls Handled', type: 'number' },
          { key: 'h', label: 'Handle (h)', type: 'number' },
          { key: 'v', label: 'Available (h)', type: 'number' },
          { key: 'u', label: 'Tail Idle (h)', type: 'number' },
          { key: 'occ', label: 'Occupancy %', type: 'percent' },
          { key: 'util', label: 'Utilization %', type: 'percent' },
          { key: 'audit', label: 'Audit', type: 'string' },
        ],
        rows: fc.seatRoster.map((sr) => ({
          seat: sr.seatLabel,
          date: sr.displayDate,
          weekday: sr.weekdayLabel,
          start: sr.startTimeStr,
          end: sr.endTimeStr,
          schedH: sr.scheduledHours,
          calls: sr.callsHandled.mean,
          h: sr.handleHours.mean,
          v: sr.availableHours.mean,
          u: sr.unavailableHours.mean,
          occ: sr.occupancyPct.mean,
          util: sr.utilizationPct.mean,
          audit: sr.auditOk ? 'OK' : 'VIOLATION',
        })),
      },
      {
        name: 'Seat Summary',
        columns: [
          { key: 'seat', label: 'Seat', type: 'string' },
          { key: 'days', label: 'Days Worked', type: 'number' },
          { key: 'schedH', label: 'Scheduled (h)', type: 'number' },
          { key: 'calls', label: 'Calls Handled', type: 'number' },
          { key: 'h', label: 'Handle (h)', type: 'number' },
          { key: 'occ', label: 'Occupancy %', type: 'percent' },
          { key: 'util', label: 'Utilization %', type: 'percent' },
        ],
        rows: fc.seatSummary.map((ss) => ({
          seat: ss.seatLabel,
          days: ss.daysWorked,
          schedH: ss.scheduledHours,
          calls: ss.callsHandled.mean,
          h: ss.handleHours.mean,
          occ: ss.occupancyPct.mean,
          util: ss.utilizationPct.mean,
        })),
      },
      { name: 'Roster Grid', columns: gridCols, rows: gridRows },
      {
        name: 'Replications',
        columns: [
          { key: 'rep', label: 'Rep', type: 'number' },
          { key: 'seed', label: 'Seed', type: 'number' },
          { key: 'offered', label: 'Offered', type: 'number' },
          { key: 'answered', label: 'Answered', type: 'number' },
          { key: 'abandoned', label: 'Abandoned', type: 'number' },
          { key: 'sla', label: 'SLA %', type: 'percent' },
          { key: 'asa', label: 'ASA (s)', type: 'number' },
          { key: 'ans', label: 'Ans %', type: 'percent' },
          { key: 'occ', label: 'Occupancy %', type: 'percent' },
          { key: 'util', label: 'Utilization %', type: 'percent' },
        ],
        rows: fc.repSummaries.map((r) => ({
          rep: r.rep + 1,
          seed: r.seed,
          offered: r.offered,
          answered: r.answered,
          abandoned: r.abandoned,
          sla: r.slaPct,
          asa: r.asaSec,
          ans: r.ansPct,
          occ: r.occupancyPct,
          util: r.utilizationPct,
        })),
      },
      {
        name: 'Call Trace',
        columns: [
          { key: 'rep', label: 'Rep', type: 'number' },
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'interval', label: 'Interval', type: 'string' },
          { key: 'callNum', label: 'Call #', type: 'number' },
          { key: 'arr', label: 'Arrival', type: 'time' },
          { key: 'slaDead', label: 'SLA Dead Time', type: 'time' },
          { key: 'abTime', label: 'Abandon Time', type: 'string' },
          { key: 'ansTime', label: 'Answer Time', type: 'string' },
          { key: 'wait', label: 'Wait (s)', type: 'number' },
          { key: 'handle', label: 'Handle (s)', type: 'number' },
          { key: 'seat', label: 'Seat', type: 'number' },
          { key: 'outcome', label: 'Outcome', type: 'string' },
          { key: 'inSla', label: 'In SLA', type: 'string' },
        ],
        rows: (customTraceRows || fc.callTrace).map((c) => ({
          rep: c.replication,
          date: c.date,
          interval: c.interval,
          callNum: c.callNumber,
          arr: c.arrivalStr,
          slaDead: c.slaDeadTimeStr,
          abTime: c.abandonTimeStr,
          ansTime: c.answerTimeStr,
          wait: Number(c.waitSec.toFixed(2)),
          handle: Number(c.handleSec.toFixed(2)),
          seat: c.seat,
          outcome: c.outcome,
          inSla: c.inSla ? 'YES' : 'NO',
        })),
      },
      {
        name: 'Reconciliation',
        columns: [
          { key: 'metric', label: 'Metric', type: 'string' },
          { key: 'val', label: 'Value', type: 'number' },
        ],
        rows: [
          { metric: 'Total Rows Read', val: demand.totalRowsRead },
          { metric: 'Rows Used', val: demand.rowsUsed },
          { metric: 'File Volume', val: demand.fileVolume },
          { metric: 'Used Volume', val: demand.usedVolume },
          { metric: 'Excluded Volume (Closed Days)', val: demand.excludedVolumeClosed },
          { metric: 'Excluded Volume (Outside Window)', val: demand.excludedVolumeOutside },
          { metric: 'Workload Hours', val: demand.totalWorkloadHours },
        ],
      },
      {
        name: 'Validation',
        columns: [
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'interval', label: 'Interval', type: 'string' },
          { key: 'coverage', label: 'Seats', type: 'number' },
          { key: 'simSL', label: 'Sim SLA %', type: 'percent' },
          { key: 'erlangCSL', label: 'Erlang C SLA %', type: 'percent' },
          { key: 'simAns', label: 'Sim Ans %', type: 'percent' },
          { key: 'erlangAAns', label: 'Erlang A Ans %', type: 'percent' },
        ],
        rows: buildAnalyticRows().map((r) => ({
          date: r.displayDate,
          interval: r.intervalLabel,
          coverage: r.coverage,
          simSL: r.simSla,
          erlangCSL: r.erlangCSla,
          simAns: r.simAns,
          erlangAAns: r.erlangAAns,
        })),
      },
    ];
  };

  function buildKpiSummaryRows() {
    const kpis: Array<{
      level: string;
      kpi: string;
      target: string;
      stat: typeof ov.slaPct;
      status: string;
    }> = [
      { level: 'Overall', kpi: 'Offered Calls', target: '—', stat: ov.offered, status: 'INFO' },
      { level: 'Overall', kpi: 'Answered Calls', target: '—', stat: ov.answered, status: 'INFO' },
      { level: 'Overall', kpi: 'Abandoned (Total)', target: '—', stat: ov.abandoned, status: 'INFO' },
      { level: 'Overall', kpi: 'Abandoned (Patience)', target: '—', stat: ov.abandonedPatience, status: 'INFO' },
      { level: 'Overall', kpi: 'Abandoned (At Close)', target: '—', stat: ov.abandonedAtClose, status: 'INFO' },
      {
        level: 'Overall',
        kpi: `SLA % (<= ${cfg.targets.sla.thresholdSec}s)`,
        target: cfg.targets.sla.enabled ? `>= ${cfg.targets.sla.pct}%` : 'Disabled',
        stat: ov.slaPct,
        status: !cfg.targets.sla.enabled ? 'OFF' : ov.slaPct.mean >= cfg.targets.sla.pct ? 'PASS' : 'FAIL',
      },
      {
        level: 'Overall',
        kpi: 'ASA (s)',
        target: cfg.targets.asa.enabled ? `<= ${cfg.targets.asa.maxSec}s` : 'Report-only (OFF)',
        stat: ov.asaSec,
        status: !cfg.targets.asa.enabled ? 'REPORT' : ov.asaSec.mean <= cfg.targets.asa.maxSec ? 'PASS' : 'FAIL',
      },
      { level: 'Overall', kpi: 'Avg Wait All Offered (s)', target: '—', stat: ov.avgWaitAllSec, status: 'INFO' },
      { level: 'Overall', kpi: 'Avg Abandon Wait (s)', target: '—', stat: ov.avgAbandonWaitSec, status: 'INFO' },
      { level: 'Overall', kpi: 'Longest Wait (s)', target: '—', stat: ov.longestWaitSec, status: 'INFO' },
      { level: 'Overall', kpi: '90th Percentile Wait (s)', target: '—', stat: ov.p90WaitSec, status: 'INFO' },
      {
        level: 'Overall',
        kpi: 'Ans %',
        target: cfg.targets.ans.enabled && cfg.targets.patience.mode !== 'none' ? `>= ${cfg.targets.ans.minPct}%` : 'Disabled',
        stat: ov.ansPct,
        status: !cfg.targets.ans.enabled || cfg.targets.patience.mode === 'none' ? 'OFF' : ov.ansPct.mean >= cfg.targets.ans.minPct ? 'PASS' : 'FAIL',
      },
      { level: 'Overall', kpi: 'Abandon Rate %', target: '—', stat: ov.abandonRatePct, status: 'INFO' },
      { level: 'Overall', kpi: 'Short-Abandon %', target: '—', stat: ov.shortAbandonPct, status: 'INFO' },
      { level: 'Overall', kpi: 'Occupancy %', target: '—', stat: ov.occupancyPct, status: 'INFO' },
      { level: 'Overall', kpi: 'Utilization %', target: '—', stat: ov.utilizationPct, status: 'INFO' },
      { level: 'Overall', kpi: 'Workload Ratio %', target: '—', stat: ov.workloadRatioPct, status: 'INFO' },
      { level: 'Overall', kpi: 'Time-Weighted Avg Queue', target: '—', stat: ov.avgQueue, status: 'INFO' },
      { level: 'Overall', kpi: 'Max Queue Length', target: '—', stat: ov.maxQueue, status: 'INFO' },
      { level: 'Overall', kpi: 'Peak Seats On Shift', target: '—', stat: ov.peakSeatsOnShift, status: 'INFO' },
    ];

    return kpis.map((k) => ({
      level: k.level,
      kpi: k.kpi,
      target: k.target,
      mean: Number(k.stat.mean.toFixed(4)),
      sd: Number(k.stat.sd.toFixed(4)),
      ciLow: Number(k.stat.ciLow.toFixed(4)),
      ciHigh: Number(k.stat.ciHigh.toFixed(4)),
      min: Number(k.stat.min.toFixed(4)),
      max: Number(k.stat.max.toFixed(4)),
      status: k.status,
    }));
  }

  function buildRosterGridRows(dateIso: string) {
    const dayBlocks = fc!.roster.blocks.filter((b) => b.dateStr === dateIso);
    const w = demand!.windows.find((win) => win.dateStr === dateIso);
    if (!w) return [];
    const dayBaseSec =
      (Math.floor(Date.parse(w.dateStr + 'T00:00:00Z') / 86400000) - fc!.roster.epochDayNum) * 86400;
    const slotSec = demand!.slotSeconds;
    const slotLabels = dayIntervals.map((i) => i.intervalLabel);
    return Array.from({ length: fc!.seats }, (_, sIdx) => {
      const blk = dayBlocks.find((b) => b.seatIndex === sIdx);
      const seatBlocks = fc!.roster.blocks.filter((b) => b.seatIndex === sIdx);
      const row: Record<string, any> = {
        seat: `Seat ${sIdx + 1}`,
        shift: blk ? `${blk.startTimeStr}–${blk.endTimeStr}` : 'Spans/OFF',
      };
      slotLabels.forEach((lbl, slotIdx) => {
        const sStart = dayBaseSec + (w.openMin + slotIdx * cfg.slotMinutes) * 60;
        const sEnd = sStart + slotSec;
        const on = seatBlocks.some((b) => b.startSec < sEnd - 1e-6 && b.endSec > sStart + 1e-6) ? 1 : 0;
        row[lbl] = on;
      });
      return row;
    });
  }

  function buildAnalyticRows() {
    const slotSec = demand!.slotSeconds;
    const T = cfg.targets.sla.thresholdSec;
    const P = cfg.targets.patience.meanOrCutoffSec;
    const noAband = cfg.targets.patience.mode === 'none';

    return fc!.byInterval.map((r) => {
      const A = (r.plannedVol * r.plannedAht) / slotSec;
      const n = r.coverage;
      const ecSla = n <= 0 ? 0 : erlangSL(n, A, r.plannedAht || 1, T) * 100;
      const ecAsa = n <= 0 || A >= n ? Infinity : erlangASAAll(n, A, r.plannedAht || 1);
      const ecPw = n <= 0 ? 100 : erlangC(n, A) * 100;
      const eaAns =
        n <= 0
          ? 0
          : noAband
          ? 100
          : erlangA(n, r.plannedVol, slotSec, r.plannedAht || 1, P).ansPct * 100;

      return {
        displayDate: r.displayDate,
        intervalLabel: r.intervalLabel,
        coverage: n,
        plannedVol: r.plannedVol,
        erlangs: Number(A.toFixed(2)),
        simSla: Number(r.slaPct.mean.toFixed(2)),
        erlangCSla: Number(ecSla.toFixed(2)),
        simAsa: Number(r.asaSec.mean.toFixed(2)),
        erlangCAsa: isFinite(ecAsa) ? Number(ecAsa.toFixed(2)) : 'Unstable (A>=n)',
        erlangCPw: Number(ecPw.toFixed(2)),
        simAns: Number(r.ansPct.mean.toFixed(2)),
        erlangAAns: Number(eaAns.toFixed(2)),
      };
    });
  }

  return (
    <div className="space-y-6">
      {renderHeaderCards()}

      {subPage === 'results_kpi' && (
        <div className="space-y-6">
          <DataTable<TargetCheckDetail>
            title="Target & Floor Evaluation (Binding Target Detection)"
            sheetName="Targets Check"
            filePrefix="targets_check"
            columns={[
              { key: 'level', label: 'Level', type: 'string' },
              { key: 'metric', label: 'Metric', type: 'string' },
              { key: 'targetDesc', label: 'Target Rule', type: 'string' },
              { key: 'achievedMean', label: 'Achieved Mean', type: 'number', render: (r) => r.achievedMean.toFixed(2) },
              { key: 'ciLow', label: 'CI Low', type: 'number', render: (r) => r.ciLow.toFixed(2) },
              { key: 'ciHigh', label: 'CI High', type: 'number', render: (r) => r.ciHigh.toFixed(2) },
              { key: 'slack', label: 'Slack', type: 'number', render: (r) => (r.slack >= 0 ? `+${r.slack.toFixed(2)}` : r.slack.toFixed(2)) },
              {
                key: 'isBinding',
                label: 'Binding',
                type: 'string',
                render: (r) => (r.isBinding ? <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300">BINDING</span> : '—'),
                exportValue: (r) => (r.isBinding ? 'BINDING' : ''),
              },
              {
                key: 'passed',
                label: 'Status',
                type: 'string',
                render: (r) => <StatusChip pass={r.passed} />,
                exportValue: (r) => (r.passed ? 'PASS' : 'FAIL'),
              },
            ]}
            rows={fc.targetChecks}
            pageSize={cfg.sim.tablePageSize}
          />

          <DataTable
            title="Overall KPI Summary (Across Replications)"
            sheetName="KPI Summary"
            filePrefix="kpi_summary"
            columns={[
              { key: 'level', label: 'Level', type: 'string' },
              { key: 'kpi', label: 'KPI', type: 'string' },
              { key: 'target', label: 'Target', type: 'string' },
              { key: 'mean', label: 'Mean', type: 'number', render: (r) => r.mean.toFixed(2) },
              { key: 'sd', label: 'Std Dev', type: 'number', render: (r) => r.sd.toFixed(2) },
              { key: 'ciLow', label: 'CI Low', type: 'number', render: (r) => r.ciLow.toFixed(2) },
              { key: 'ciHigh', label: 'CI High', type: 'number', render: (r) => r.ciHigh.toFixed(2) },
              { key: 'min', label: 'Min', type: 'number', render: (r) => r.min.toFixed(2) },
              { key: 'max', label: 'Max', type: 'number', render: (r) => r.max.toFixed(2) },
              { key: 'status', label: 'Status', type: 'string' },
            ]}
            rows={buildKpiSummaryRows()}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_search' && (
        <div className="space-y-6">
          <SearchPathChart cases={searchResult.searchCases} acceptedSeats={searchResult.acceptedSeats} />
          <DataTable<CaseEvaluation>
            title="All Evaluated Search Cases"
            sheetName="Search Cases"
            filePrefix="search_cases"
            rowHighlight={(c) => (c.phase === 'final' && c.seats === searchResult.acceptedSeats && c.passed ? 'accepted' : !c.passed ? 'fail' : undefined)}
            columns={[
              { key: 'seats', label: 'Seats', type: 'number' },
              { key: 'phase', label: 'Phase', type: 'string' },
              { key: 'replications', label: 'Reps', type: 'number' },
              { key: 'sla', label: 'SLA %', type: 'percent', exportValue: (c) => c.overall.slaPct.mean, render: (c) => `${c.overall.slaPct.mean.toFixed(2)}% [${c.overall.slaPct.ciLow.toFixed(1)}, ${c.overall.slaPct.ciHigh.toFixed(1)}]` },
              { key: 'asa', label: 'ASA (s)', type: 'number', exportValue: (c) => c.overall.asaSec.mean, render: (c) => `${c.overall.asaSec.mean.toFixed(2)}s` },
              { key: 'ans', label: 'Ans %', type: 'percent', exportValue: (c) => c.overall.ansPct.mean, render: (c) => `${c.overall.ansPct.mean.toFixed(2)}%` },
              { key: 'ab', label: 'Aband %', type: 'percent', exportValue: (c) => c.overall.abandonRatePct.mean, render: (c) => `${c.overall.abandonRatePct.mean.toFixed(2)}%` },
              { key: 'occ', label: 'Occ %', type: 'percent', exportValue: (c) => c.overall.occupancyPct.mean, render: (c) => `${c.overall.occupancyPct.mean.toFixed(2)}%` },
              { key: 'util', label: 'Util %', type: 'percent', exportValue: (c) => c.overall.utilizationPct.mean, render: (c) => `${c.overall.utilizationPct.mean.toFixed(2)}%` },
              { key: 'passed', label: 'Result', type: 'string', render: (c) => <StatusChip pass={c.passed} />, exportValue: (c) => (c.passed ? 'PASS' : 'FAIL') },
              { key: 'auditPassed', label: 'Audit', type: 'string', render: (c) => <StatusChip pass={c.auditPassed} labelPass="OK" labelFail="INVALID" />, exportValue: (c) => (c.auditPassed ? 'OK' : 'INVALID') },
              { key: 'runtimeMs', label: 'Runtime (ms)', type: 'number', render: (c) => c.runtimeMs.toFixed(0) },
            ]}
            rows={searchResult.searchCases}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_day' && (
        <div className="space-y-6">
          <DailySlaChart days={fc.byDay} slaTargetPct={cfg.targets.sla.enabled ? cfg.targets.sla.pct : undefined} />
          <DataTable<DayAggregated>
            title="By Day KPIs"
            sheetName="By Day"
            filePrefix="by_day"
            columns={[
              { key: 'displayDate', label: 'Date', type: 'date' },
              { key: 'weekdayLabel', label: 'Weekday', type: 'string' },
              { key: 'seats', label: 'Seats', type: 'number' },
              { key: 'offered', label: 'Offered', type: 'number', exportValue: (d) => d.offered.mean, render: (d) => d.offered.mean.toFixed(1) },
              { key: 'answered', label: 'Answered', type: 'number', exportValue: (d) => d.answered.mean, render: (d) => d.answered.mean.toFixed(1) },
              { key: 'abandoned', label: 'Abandoned', type: 'number', exportValue: (d) => d.abandoned.mean, render: (d) => d.abandoned.mean.toFixed(1) },
              { key: 'sla', label: 'SLA %', type: 'percent', exportValue: (d) => d.slaPct.mean, render: (d) => `${d.slaPct.mean.toFixed(2)}%` },
              { key: 'asa', label: 'ASA (s)', type: 'number', exportValue: (d) => d.asaSec.mean, render: (d) => d.asaSec.mean.toFixed(2) },
              { key: 'ans', label: 'Ans %', type: 'percent', exportValue: (d) => d.ansPct.mean, render: (d) => `${d.ansPct.mean.toFixed(2)}%` },
              { key: 'abPct', label: 'Aband %', type: 'percent', exportValue: (d) => d.abandonRatePct.mean, render: (d) => `${d.abandonRatePct.mean.toFixed(2)}%` },
              { key: 'occ', label: 'Occ %', type: 'percent', exportValue: (d) => d.occupancyPct.mean, render: (d) => `${d.occupancyPct.mean.toFixed(2)}%` },
              { key: 'util', label: 'Util %', type: 'percent', exportValue: (d) => d.utilizationPct.mean, render: (d) => `${d.utilizationPct.mean.toFixed(2)}%` },
              { key: 'longestWait', label: 'Max Wait (s)', type: 'number', exportValue: (d) => d.longestWaitSec.mean, render: (d) => d.longestWaitSec.mean.toFixed(1) },
              { key: 'avgQueue', label: 'Avg Queue', type: 'number', exportValue: (d) => d.avgQueue.mean, render: (d) => d.avgQueue.mean.toFixed(2) },
              { key: 'maxQueue', label: 'Max Queue', type: 'number', exportValue: (d) => d.maxQueue.mean, render: (d) => d.maxQueue.mean.toFixed(1) },
            ]}
            rows={fc.byDay}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_interval' && (
        <div className="space-y-6">
          <div className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-2.5 text-xs">
            <span className="font-semibold text-neutral-700">Chart Date:</span>
            <select
              value={activeDay}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="rounded border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-900"
            >
              {fc.byDay.map((d) => (
                <option key={d.dateStr} value={d.dateStr}>
                  {d.displayDate} ({d.weekdayLabel})
                </option>
              ))}
            </select>
          </div>
          <IntervalProfileChart intervals={dayIntervals} title={`Interval Profile — ${activeDay}`} />
          <DataTable<IntervalAggregated>
            title={`By Interval (${cfg.slotMinutes}-min)`}
            sheetName="By Interval"
            filePrefix="by_interval"
            columns={[
              { key: 'displayDate', label: 'Date', type: 'date' },
              { key: 'intervalLabel', label: 'Slot', type: 'string' },
              { key: 'coverage', label: 'Seats', type: 'number' },
              { key: 'offered', label: 'Offered', type: 'number', exportValue: (r) => r.offered.mean, render: (r) => r.offered.mean.toFixed(1) },
              { key: 'answered', label: 'Answered', type: 'number', exportValue: (r) => r.answered.mean, render: (r) => r.answered.mean.toFixed(1) },
              { key: 'abandoned', label: 'Aband', type: 'number', exportValue: (r) => r.abandoned.mean, render: (r) => r.abandoned.mean.toFixed(1) },
              { key: 'sla', label: 'Pooled SLA %', type: 'percent', exportValue: (r) => r.pooledSlaPct, render: (r) => `${r.pooledSlaPct.toFixed(2)}%` },
              { key: 'asa', label: 'Pooled ASA (s)', type: 'number', exportValue: (r) => r.pooledAsaSec, render: (r) => r.pooledAsaSec.toFixed(2) },
              { key: 'ans', label: 'Pooled Ans %', type: 'percent', exportValue: (r) => r.pooledAnsPct, render: (r) => `${r.pooledAnsPct.toFixed(2)}%` },
              { key: 'occ', label: 'Occ %', type: 'percent', exportValue: (r) => r.occupancyPct.mean, render: (r) => `${r.occupancyPct.mean.toFixed(2)}%` },
              { key: 'util', label: 'Util %', type: 'percent', exportValue: (r) => r.utilizationPct.mean, render: (r) => `${r.utilizationPct.mean.toFixed(2)}%` },
              { key: 'avgQueue', label: 'Avg Q', type: 'number', exportValue: (r) => r.avgQueue.mean, render: (r) => r.avgQueue.mean.toFixed(2) },
              { key: 'maxQueue', label: 'Max Q', type: 'number', exportValue: (r) => r.maxQueue.mean, render: (r) => r.maxQueue.mean.toFixed(1) },
              { key: 'floor', label: 'Floor', type: 'string', exportValue: (r) => (r.qualifiesForFloor ? (r.passesIntervalFloor ? 'PASS' : 'FAIL') : 'N/Q'), render: (r) => (r.qualifiesForFloor ? (r.passesIntervalFloor ? 'PASS' : 'FAIL') : '—') },
            ]}
            rows={fc.byInterval}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_roster' && (
        <DataTable<SeatDayAggregated>
          title={`Seat Roster (${fc.seats} Seats · Automatic Cap Audit)`}
          sheetName="Seat Roster"
          filePrefix="seat_roster"
          columns={[
            { key: 'seatLabel', label: 'Seat', type: 'string' },
            { key: 'displayDate', label: 'Date', type: 'date' },
            { key: 'weekdayLabel', label: 'Weekday', type: 'string' },
            { key: 'startTimeStr', label: 'Start', type: 'string' },
            { key: 'endTimeStr', label: 'End', type: 'string' },
            { key: 'scheduledHours', label: 'Sched (h)', type: 'number', render: (r) => r.scheduledHours.toFixed(2) },
            { key: 'callsHandled', label: 'Calls', type: 'number', exportValue: (r) => r.callsHandled.mean, render: (r) => r.callsHandled.mean.toFixed(1) },
            { key: 'handleHours', label: 'Handle (h)', type: 'number', exportValue: (r) => r.handleHours.mean, render: (r) => r.handleHours.mean.toFixed(3) },
            { key: 'availableHours', label: 'Avail (h)', type: 'number', exportValue: (r) => r.availableHours.mean, render: (r) => r.availableHours.mean.toFixed(3) },
            { key: 'unavailableHours', label: 'Tail Idle (h)', type: 'number', exportValue: (r) => r.unavailableHours.mean, render: (r) => r.unavailableHours.mean.toFixed(3) },
            { key: 'occ', label: 'Occ %', type: 'percent', exportValue: (r) => r.occupancyPct.mean, render: (r) => `${r.occupancyPct.mean.toFixed(2)}%` },
            { key: 'util', label: 'Util %', type: 'percent', exportValue: (r) => r.utilizationPct.mean, render: (r) => `${r.utilizationPct.mean.toFixed(2)}%` },
            {
              key: 'auditOk',
              label: `Audit (<= ${cfg.seats.productiveHoursPerDay}h)`,
              type: 'string',
              render: (r) => <StatusChip pass={r.auditOk} labelPass="OK" labelFail="VIOLATION" />,
              exportValue: (r) => (r.auditOk ? 'OK' : 'VIOLATION'),
            },
          ]}
          rows={fc.seatRoster}
          pageSize={cfg.sim.tablePageSize}
        />
      )}

      {subPage === 'results_seat_summary' && (
        <DataTable<SeatSummaryAggregated>
          title="Seat Summary Across Horizon"
          sheetName="Seat Summary"
          filePrefix="seat_summary"
          columns={[
            { key: 'seatLabel', label: 'Seat', type: 'string' },
            { key: 'daysWorked', label: 'Days Worked', type: 'number' },
            { key: 'scheduledHours', label: 'Scheduled (h)', type: 'number', render: (r) => r.scheduledHours.toFixed(2) },
            { key: 'callsHandled', label: 'Calls Handled', type: 'number', exportValue: (r) => r.callsHandled.mean, render: (r) => r.callsHandled.mean.toFixed(1) },
            { key: 'handleHours', label: 'Handle (h)', type: 'number', exportValue: (r) => r.handleHours.mean, render: (r) => r.handleHours.mean.toFixed(2) },
            { key: 'availableHours', label: 'Available (h)', type: 'number', exportValue: (r) => r.availableHours.mean, render: (r) => r.availableHours.mean.toFixed(2) },
            { key: 'unavailableHours', label: 'Tail Idle (h)', type: 'number', exportValue: (r) => r.unavailableHours.mean, render: (r) => r.unavailableHours.mean.toFixed(2) },
            { key: 'occ', label: 'Occupancy %', type: 'percent', exportValue: (r) => r.occupancyPct.mean, render: (r) => `${r.occupancyPct.mean.toFixed(2)}%` },
            { key: 'util', label: 'Utilization %', type: 'percent', exportValue: (r) => r.utilizationPct.mean, render: (r) => `${r.utilizationPct.mean.toFixed(2)}%` },
          ]}
          rows={fc.seatSummary}
          pageSize={cfg.sim.tablePageSize}
        />
      )}

      {subPage === 'results_grid' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-2.5 text-xs">
            <span className="font-semibold text-neutral-700">Roster Date:</span>
            <select
              value={activeDay}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="rounded border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-900"
            >
              {fc.byDay.map((d) => (
                <option key={d.dateStr} value={d.dateStr}>
                  {d.displayDate} ({d.weekdayLabel})
                </option>
              ))}
            </select>
            <span className="text-neutral-500">Shifted slots highlighted in red (#e11d2e).</span>
          </div>
          <DataTable
            title={`Roster Grid — ${activeDay}`}
            sheetName="Roster Grid"
            filePrefix="roster_grid"
            columns={[
              { key: 'seat', label: 'Seat', type: 'string' },
              { key: 'shift', label: 'Shift Block', type: 'string' },
              ...dayIntervals.map((i) => ({
                key: i.intervalLabel,
                label: i.intervalLabel,
                type: 'number' as const,
                align: 'center' as const,
                render: (row: Record<string, any>) =>
                  row[i.intervalLabel] === 1 ? (
                    <span className="inline-block w-full rounded bg-[var(--sq-red)] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      1
                    </span>
                  ) : (
                    <span className="text-neutral-300">·</span>
                  ),
              })),
            ]}
            rows={buildRosterGridRows(activeDay)}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_replications' && (
        <DataTable<RepSummary>
          title={`Final Run Replications (R = ${fc.replications})`}
          sheetName="Replications"
          filePrefix="replications"
          columns={[
            { key: 'rep', label: 'Rep #', type: 'number', render: (r) => r.rep + 1, exportValue: (r) => r.rep + 1 },
            { key: 'seed', label: 'Seed Base', type: 'number' },
            { key: 'offered', label: 'Offered', type: 'number' },
            { key: 'answered', label: 'Answered', type: 'number' },
            { key: 'abandoned', label: 'Abandoned', type: 'number' },
            { key: 'abandonedAtClose', label: 'At Close', type: 'number' },
            { key: 'slaPct', label: 'SLA %', type: 'percent', render: (r) => `${r.slaPct.toFixed(2)}%` },
            { key: 'asaSec', label: 'ASA (s)', type: 'number', render: (r) => r.asaSec.toFixed(2) },
            { key: 'ansPct', label: 'Ans %', type: 'percent', render: (r) => `${r.ansPct.toFixed(2)}%` },
            { key: 'occupancyPct', label: 'Occ %', type: 'percent', render: (r) => `${r.occupancyPct.toFixed(2)}%` },
            { key: 'utilizationPct', label: 'Util %', type: 'percent', render: (r) => `${r.utilizationPct.toFixed(2)}%` },
            { key: 'passesAllTargets', label: 'Pass', type: 'string', render: (r) => <StatusChip pass={r.passesAllTargets} />, exportValue: (r) => (r.passesAllTargets ? 'PASS' : 'FAIL') },
          ]}
          rows={fc.repSummaries}
          pageSize={cfg.sim.tablePageSize}
        />
      )}

      {subPage === 'results_trace' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-2.5 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-semibold text-neutral-700">Inspect Replication:</span>
              <select
                value={traceRep}
                onChange={(e) => {
                  const r1 = Number(e.target.value);
                  setTraceRep(r1);
                  if (r1 === fc.callTraceRep) {
                    setCustomTraceRows(null);
                  } else {
                    const out = simulateSingleReplication(demand, fc.roster, cfg, r1 - 1, fc.seedBase, true);
                    if (out.calls) {
                      const ca = out.calls;
                      const limit = Math.min(ca.count, cfg.sim.callTraceMaxRows);
                      const rows: CallTraceRow[] = [];
                      for (let i = 0; i < limit; i++) {
                        const w = demand.windows[ca.windowIdx[i]];
                        const dayBase = (Math.floor(Date.parse(w.dateStr + 'T00:00:00Z') / 86400000) - fc.roster.epochDayNum) * 86400;
                        const arrRel = ca.arrival[i] - dayBase;
                        const slaRel = ca.slaDeadTime[i] - dayBase;
                        const abRel = isFinite(ca.abandonTime[i]) ? ca.abandonTime[i] - dayBase : Infinity;
                        const ansRel = ca.answerTime[i] >= 0 ? ca.answerTime[i] - dayBase : -1;
                        rows.push({
                          replication: r1,
                          date: w.displayDate,
                          interval: `${String(Math.floor((w.openMin + ca.slotIdx[i] * cfg.slotMinutes) / 60)).padStart(2, '0')}:${String((w.openMin + ca.slotIdx[i] * cfg.slotMinutes) % 60).padStart(2, '0')}`,
                          callNumber: i + 1,
                          arrivalSec: arrRel,
                          arrivalStr: new Date(arrRel * 1000).toISOString().slice(11, 21),
                          slaDeadTimeSec: slaRel,
                          slaDeadTimeStr: new Date(slaRel * 1000).toISOString().slice(11, 21),
                          abandonTimeSec: abRel,
                          abandonTimeStr: isFinite(abRel) ? new Date(abRel * 1000).toISOString().slice(11, 21) : 'Infinite',
                          answerTimeSec: ansRel,
                          answerTimeStr: ansRel >= 0 ? new Date(ansRel * 1000).toISOString().slice(11, 21) : '—',
                          waitSec: ca.waitTime[i],
                          handleSec: ca.handle[i],
                          seat: ca.seatIndex[i] >= 0 ? ca.seatIndex[i] + 1 : 0,
                          outcome: ca.outcome[i] === 1 ? 'Answered (In SLA)' : ca.outcome[i] === 2 ? 'Answered (Late)' : ca.outcome[i] === 5 ? 'Abandoned at Close' : 'Abandoned',
                          inSla: ca.outcome[i] === 1,
                        });
                      }
                      setCustomTraceRows(rows);
                    }
                  }
                }}
                className="rounded border border-neutral-300 bg-white px-3 py-1 font-mono-num text-xs text-neutral-900"
              >
                {fc.repSummaries.map((rs) => (
                  <option key={rs.rep} value={rs.rep + 1}>
                    Rep #{rs.rep + 1} (SLA {rs.slaPct.toFixed(2)}%){rs.rep + 1 === fc.callTraceRep ? ' — Closest to Mean' : ''}
                  </option>
                ))}
              </select>
            </div>
            <span className="text-neutral-500">
              Showing up to {cfg.sim.callTraceMaxRows.toLocaleString()} calls. Use Column Filters to filter by Date, Interval, or Outcome.
            </span>
          </div>
          <DataTable<CallTraceRow>
            title={`Call Trace Audit (Replication #${traceRep})`}
            sheetName="Call Trace"
            filePrefix="call_trace"
            columns={[
              { key: 'replication', label: 'Rep', type: 'number' },
              { key: 'date', label: 'Date', type: 'date' },
              { key: 'interval', label: 'Interval', type: 'string' },
              { key: 'callNumber', label: 'Call #', type: 'number' },
              { key: 'arrivalStr', label: 'Arrival', type: 'time' },
              { key: 'slaDeadTimeStr', label: 'SLA Dead Time', type: 'time' },
              { key: 'abandonTimeStr', label: 'Abandon Time', type: 'string' },
              { key: 'answerTimeStr', label: 'Answer Time', type: 'string' },
              { key: 'waitSec', label: 'Wait (s)', type: 'number', render: (r) => r.waitSec.toFixed(2) },
              { key: 'handleSec', label: 'Handle (s)', type: 'number', render: (r) => r.handleSec.toFixed(2) },
              { key: 'seat', label: 'Seat', type: 'number', render: (r) => (r.seat > 0 ? r.seat : '—') },
              { key: 'outcome', label: 'Outcome', type: 'string' },
              { key: 'inSla', label: 'In SLA', type: 'string', render: (r) => <StatusChip pass={r.inSla} labelPass="YES" labelFail="NO" />, exportValue: (r) => (r.inSla ? 'YES' : 'NO') },
            ]}
            rows={customTraceRows || fc.callTrace}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_analytic' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <strong>Analytic Cross-Check Note:</strong> Erlang C/A assumes stationary Poisson arrivals and zero carry-over between 30-minute intervals, and uses strict-fit-free steady state. In default <code className="font-mono">Random</code> fixed-count arrival mode, simulated SLA is typically higher than Erlang C.
          </div>
          <DataTable
            title="Per-Slot Analytic Cross-Check (Erlang C / Erlang A vs Simulated)"
            sheetName="Analytic Cross-Check"
            filePrefix="analytic_crosscheck"
            columns={[
              { key: 'displayDate', label: 'Date', type: 'date' },
              { key: 'intervalLabel', label: 'Slot', type: 'string' },
              { key: 'coverage', label: 'Seats', type: 'number' },
              { key: 'plannedVol', label: 'Vol', type: 'number' },
              { key: 'erlangs', label: 'Erlangs (A)', type: 'number' },
              { key: 'simSla', label: 'Sim SLA %', type: 'percent', render: (r) => `${r.simSla.toFixed(2)}%` },
              { key: 'erlangCSla', label: 'Erlang C SLA %', type: 'percent', render: (r) => `${r.erlangCSla.toFixed(2)}%` },
              { key: 'simAsa', label: 'Sim ASA (s)', type: 'number' },
              { key: 'erlangCAsa', label: 'Erlang C ASA (s)', type: 'string' },
              { key: 'simAns', label: 'Sim Ans %', type: 'percent', render: (r) => `${r.simAns.toFixed(2)}%` },
              { key: 'erlangAAns', label: 'Erlang A Ans %', type: 'percent', render: (r) => `${r.erlangAAns.toFixed(2)}%` },
            ]}
            rows={buildAnalyticRows()}
            pageSize={cfg.sim.tablePageSize}
          />
        </div>
      )}

      {subPage === 'results_export' && (
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-semibold text-neutral-900">Full Workbook Export (.xlsx)</h2>
          <p className="text-xs text-neutral-600">
            Generates a single pure-JavaScript ECMA-376 Excel workbook containing 14 worksheets: README, Config, Targets &amp; Result, KPI Summary, Search Cases, By Day, By Interval, Seat Roster, Seat Summary, Roster Grid, Replications, Call Trace, Reconciliation, and Validation.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                const bytes = buildXlsxBytes(buildFullWorkbookSheets());
                triggerBlobDownload(
                  bytes,
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  `Queue_Sim_Workbook_${timestampFileSuffix()}.xlsx`
                );
              }}
              className="inline-flex items-center gap-2 rounded-md bg-[var(--sq-red)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)]"
            >
              <IconDownload className="w-4 h-4" />
              Export Full Workbook (.xlsx)
            </button>
            <a
              href="/Queue_Simulator.html"
              download="Queue_Simulator.html"
              className="inline-flex items-center gap-2 rounded-md border border-neutral-900 bg-white px-4 py-2.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              <IconDownload className="w-4 h-4" />
              Download Standalone Queue_Simulator.html
            </a>
          </div>
        </div>
      )}
    </div>
  );
};
