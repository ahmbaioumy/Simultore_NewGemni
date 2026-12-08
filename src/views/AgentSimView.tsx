// Phase C: Agent & Shift Simulator View
import React from 'react';
import { DataTable, TableColumnDef } from '../components/DataTable';
import { IconAlert, IconDownload, IconPlay, IconUploadCloud } from '../components/Icons';
import {
  AGENT_STATE_LIST,
  AgentDayKpi,
  AgentIntervalGapRow,
  AgentSearchProgress,
  AgentSimEvaluation,
  ParsedStaffingCurve,
  WhatIfRow,
  computeEffectiveShrinkageSummary,
  generateEligibleIntervalsCsv,
  generateSampleStaffingCsv,
  parseEligibleIntervalsCsv,
  parseStaffingCurveCsv,
} from '../engine/agentSimulator';
import { AppConfig, ShiftTemplateConfig } from '../engine/config';
import { ProcessedDemand, formatMinHHMM } from '../engine/csvCalendar';
import { triggerBlobDownload } from '../engine/xlsxBuilder';

const WEEKDAYS_ORDER = [
  { weekday: 1, short: 'Mon' },
  { weekday: 2, short: 'Tue' },
  { weekday: 3, short: 'Wed' },
  { weekday: 4, short: 'Thu' },
  { weekday: 5, short: 'Fri' },
  { weekday: 6, short: 'Sat' },
  { weekday: 0, short: 'Sun' },
];

export const AgentSimView: React.FC<{
  cfg: AppConfig;
  demand: ProcessedDemand | null;
  running: boolean;
  progress?: AgentSearchProgress | null;
  result: AgentSimEvaluation | null;
  staffingCsvText: string;
  onUpdateStaffingCsv: (txt: string) => void;
  onUpdateConfig: (next: AppConfig) => void;
  onRunAgentSim: (parsedCurve: ParsedStaffingCurve | null) => void;
  onCancelAgentSim: () => void;
}> = ({
  cfg,
  demand,
  running,
  progress,
  result,
  staffingCsvText,
  onUpdateStaffingCsv,
  onUpdateConfig,
  onRunAgentSim,
  onCancelAgentSim,
}) => {
  const [resTab, setResTab] = React.useState<'interval' | 'agent' | 'whatif'>('interval');
  const [eligibleCsvInput, setEligibleCsvInput] = React.useState<string>('');
  const [eligibleParseWarn, setEligibleParseWarn] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const eligibleFileRef = React.useRef<HTMLInputElement>(null);

  const ac = cfg.agentSim;
  const shrSummary = computeEffectiveShrinkageSummary(cfg);

  const patchAgentSim = (patch: Partial<AppConfig['agentSim']>) =>
    onUpdateConfig({ ...cfg, agentSim: { ...ac, ...patch } });

  const autoTpl = ac.autoShiftTemplate || ac.shiftTemplates[0];
  const patchAutoTpl = (patch: Partial<ShiftTemplateConfig>) =>
    patchAgentSim({ autoShiftTemplate: { ...autoTpl, ...patch } });

  const allDaySlots = React.useMemo(() => {
    const out: string[] = [];
    const step = Math.max(5, cfg.slotMinutes);
    for (let m = 0; m < 1440; m += step) {
      out.push(formatMinHHMM(m));
    }
    return out;
  }, [cfg.slotMinutes]);

  const toggleEligibleInterval = (hhmm: string) => {
    const cur = new Set(ac.eligibleStartIntervals);
    if (cur.has(hhmm)) cur.delete(hhmm);
    else cur.add(hhmm);
    const sorted = Array.from(cur).sort();
    patchAgentSim({ eligibleStartIntervals: sorted, eligibleStartsEnabled: true });
  };

  const applyEligibleCsvText = (txt: string) => {
    const parsed = parseEligibleIntervalsCsv(txt, cfg.slotMinutes, cfg);
    if (parsed.intervals.length === 0) {
      setEligibleParseWarn('No valid aligned intervals found. Expected HH:MM (e.g. 00:00, 08:00, 15:00).');
      return;
    }
    setEligibleParseWarn(
      parsed.invalidTokens.length > 0
        ? `Ignored ${parsed.invalidTokens.length} invalid token(s): ${parsed.invalidTokens.slice(0, 4).join(', ')}`
        : null
    );
    patchAgentSim({
      eligibleStartIntervals: parsed.intervals,
      eligibleStartsEnabled: true,
      staffingInputType: 'auto_eligible',
    });
  };

  const parsedCurve = React.useMemo(() => {
    if (!demand || !staffingCsvText.trim()) return null;
    return parseStaffingCurveCsv(staffingCsvText, demand, cfg);
  }, [demand, staffingCsvText, cfg]);

  const inputCls =
    'w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-mono-num text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none';

  const handleGenerateSampleCurve = () => {
    if (!demand) return;
    const baselineSeats = Math.max(
      1,
      Math.ceil(
        demand.totalWorkloadSeconds /
          Math.max(
            1,
            demand.windows.reduce((s, w) => s + Math.min(cfg.seats.productiveHoursPerDay, (w.slotCount * cfg.slotMinutes) / 60), 0) * 3600
          )
      ) + 2
    );
    onUpdateStaffingCsv(generateSampleStaffingCsv(demand, baselineSeats, cfg));
  };

  const handleDownloadSampleCurve = () => {
    if (!demand) return;
    const csv = staffingCsvText.trim() || generateSampleStaffingCsv(demand, 11, cfg);
    triggerBlobDownload(csv, 'text/csv;charset=utf-8', 'Agent_Staffing_Curve_Template.csv');
  };

  const handleAddTemplate = () => {
    const next: ShiftTemplateConfig = {
      id: `shift_${Date.now()}`,
      name: `Custom Shift ${ac.shiftTemplates.length + 1}`,
      startTime: '09:00',
      lengthHours: 9,
      paidBreaksCount: 2,
      paidBreakMin: 15,
      lunchMin: 60,
      lunchWindowStartOffsetMin: 180,
      lunchWindowEndOffsetMin: 360,
      acwSecPerCall: 10,
      scheduledAuxMin: 0,
      auxType: 'meeting',
    };
    patchAgentSim({ shiftTemplates: [...ac.shiftTemplates, next] });
  };

  const handleToggleWeekend = (wd: number) => {
    const cur = ac.weeklyPattern.weekendWeekdays;
    const next = cur.includes(wd) ? cur.filter((x) => x !== wd) : [...cur, wd];
    patchAgentSim({ weeklyPattern: { ...ac.weeklyPattern, weekendWeekdays: next } });
  };

  const intervalCols: TableColumnDef<AgentIntervalGapRow>[] = [
    { key: 'displayDate', label: 'Date', type: 'date' },
    { key: 'intervalLabel', label: 'Interval', type: 'string' },
    { key: 'plannedVol', label: 'Vol', type: 'number', render: (r) => r.plannedVol.toFixed(1) },
    { key: 'workloadSeats', label: 'Erlangs', type: 'number', render: (r) => r.workloadSeats.toFixed(2) },
    { key: 'floorSeatsScheduled', label: 'Floor Seats', type: 'number', render: (r) => r.floorSeatsScheduled.toFixed(2) },
    { key: 'breakAuxSeats', label: 'Break/Aux Seats', type: 'number', render: (r) => r.breakAuxSeats.toFixed(2) },
    { key: 'requiredHeadcountFlat', label: 'Req HC (Flat)', type: 'number', render: (r) => r.requiredHeadcountFlat.toFixed(2) },
    {
      key: 'rosteredHeadcountUploaded',
      label: 'Uploaded HC',
      type: 'number',
      render: (r) => (r.rosteredHeadcountUploaded !== null ? r.rosteredHeadcountUploaded.toFixed(1) : '—'),
    },
    {
      key: 'headcountGap',
      label: 'HC Gap',
      type: 'number',
      render: (r) =>
        r.headcountGap !== null ? (
          <span className={r.headcountGap < -1e-6 ? 'font-bold text-[var(--sq-red)]' : 'font-semibold text-neutral-900'}>
            {r.headcountGap >= 0 ? '+' : ''}
            {r.headcountGap.toFixed(2)}
          </span>
        ) : (
          '—'
        ),
    },
    { key: 'slaPct', label: 'SLA %', type: 'percent', render: (r) => `${r.slaPct.toFixed(1)}%` },
    { key: 'asaSec', label: 'ASA (s)', type: 'number', render: (r) => r.asaSec.toFixed(1) },
    { key: 'occupancyPct', label: 'Occ %', type: 'percent', render: (r) => `${r.occupancyPct.toFixed(1)}%` },
  ];

  const agentCols: TableColumnDef<AgentDayKpi>[] = [
    { key: 'displayDate', label: 'Date', type: 'date' },
    { key: 'weekdayLabel', label: 'Day', type: 'string' },
    { key: 'agentLabel', label: 'Agent', type: 'string' },
    { key: 'tierLabel', label: 'Proficiency', type: 'string' },
    { key: 'startTimeStr', label: 'Start', type: 'string' },
    { key: 'endTimeStr', label: 'End', type: 'string' },
    { key: 'grossHours', label: 'Gross (h)', type: 'number', render: (r) => r.grossHours.toFixed(2) },
    { key: 'floorStaffedHours', label: 'Floor S (h)', type: 'number', render: (r) => r.floorStaffedHours.toFixed(2) },
    { key: 'handledHours', label: 'Handle H (h)', type: 'number', render: (r) => r.handledHours.toFixed(2) },
    { key: 'acwHours', label: 'ACW (h)', type: 'number', render: (r) => r.acwHours.toFixed(2) },
    { key: 'availableHours', label: 'Avail V (h)', type: 'number', render: (r) => r.availableHours.toFixed(2) },
    { key: 'unavailableHours', label: 'Unavail U (h)', type: 'number', render: (r) => r.unavailableHours.toFixed(2) },
    { key: 'breakAuxHours', label: 'Break/Aux (h)', type: 'number', render: (r) => r.breakAuxHours.toFixed(2) },
    { key: 'occupancyPct', label: 'Occ %', type: 'percent', render: (r) => `${r.occupancyPct.toFixed(1)}%` },
    {
      key: 'conservationOk',
      label: 'H+V+U+Aux=S',
      type: 'string',
      render: (r) => (
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${r.conservationOk ? 'bg-black' : 'bg-[var(--sq-red)]'}`}>
          {r.conservationOk ? 'OK' : 'ERR'}
        </span>
      ),
      exportValue: (r) => (r.conservationOk ? 'OK' : 'ERR'),
    },
  ];

  const whatIfCols: TableColumnDef<WhatIfRow>[] = [
    { key: 'scenario', label: 'Scenario', type: 'string' },
    { key: 'requiredFloorSeats', label: 'Floor Seats', type: 'number' },
    { key: 'rosteredAgentsPerDay', label: 'Agents / Day', type: 'number' },
    { key: 'shrinkagePct', label: 'Shrinkage %', type: 'percent', render: (r) => `${r.shrinkagePct.toFixed(1)}%` },
    { key: 'requiredHeadcountExact', label: 'Req HC (Exact)', type: 'number', render: (r) => r.requiredHeadcountExact.toFixed(2) },
    { key: 'requiredHeadcountCeil', label: 'Req HC (Ceil)', type: 'number' },
    {
      key: 'deltaHeadcount',
      label: 'Delta HC',
      type: 'number',
      render: (r) => (
        <span className={r.deltaHeadcount > 0 ? 'font-bold text-[var(--sq-red)]' : 'font-mono-num'}>
          {r.deltaHeadcount >= 0 ? '+' : ''}
          {r.deltaHeadcount}
        </span>
      ),
    },
    { key: 'slaPct', label: 'SLA %', type: 'percent', render: (r) => `${r.slaPct.toFixed(2)}%` },
    { key: 'asaSec', label: 'ASA (s)', type: 'number', render: (r) => r.asaSec.toFixed(2) },
    { key: 'ansPct', label: 'Ans %', type: 'percent', render: (r) => `${r.ansPct.toFixed(2)}%` },
    { key: 'occupancyPct', label: 'Occ %', type: 'percent', render: (r) => `${r.occupancyPct.toFixed(2)}%` },
    {
      key: 'replicationsVerified',
      label: 'Reps',
      type: 'number',
      render: (r) => (
        <span className="font-mono-num" title={r.seedBaseUsed !== undefined ? `CRN seed ${r.seedBaseUsed}` : undefined}>
          {r.replicationsVerified ?? '—'}
        </span>
      ),
    },
    {
      key: 'passedTargets',
      label: 'Status',
      type: 'string',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <span className={`rounded px-2 py-0.5 text-[10px] font-bold text-white ${r.passedTargets ? 'bg-black' : 'bg-[var(--sq-red)]'}`}>
            {r.passedTargets ? 'PASS' : 'FAIL'}
          </span>
          {r.monotonicityFlagged && (
            <span
              title={r.monotonicityNote || 'Monte Carlo noise broke monotonicity; re-searched with more replications'}
              className="rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
            >
              FLAGGED (RE-SEARCHED)
            </span>
          )}
        </div>
      ),
      exportValue: (r) => `${r.passedTargets ? 'PASS' : 'FAIL'}${r.monotonicityFlagged ? ' [FLAGGED]' : ''}`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Run Card */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-neutral-900">Agent &amp; Shift Simulator</h2>
              <span className="rounded bg-black px-2 py-0.5 text-[10px] font-bold text-white uppercase">
                Multi-State DES
              </span>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              Models shift templates, paid breaks, lunch windows, peak protection, ACW, scheduled aux, Mon–Sun off-days, shrinkage, agent proficiency multipliers, occupancy caps, and uploaded rostered headcount curves alongside Simple mode.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {AGENT_STATE_LIST.map((st) => (
                <span key={st} className="rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-[10px] text-neutral-700">
                  {st}
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {running ? (
              <button
                type="button"
                onClick={onCancelAgentSim}
                className="rounded-md border border-[var(--sq-red)] bg-white px-4 py-2 text-xs font-semibold text-[var(--sq-red)] hover:bg-red-50 whitespace-nowrap"
              >
                Cancel Simulation
              </button>
            ) : (
              <button
                type="button"
                disabled={!demand || !demand.valid}
                onClick={() => onRunAgentSim(parsedCurve)}
                className="flex items-center gap-2 rounded-md bg-[var(--sq-red)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)] disabled:opacity-40 whitespace-nowrap"
              >
                <IconPlay className="w-4 h-4" />
                Run Agent Simulator &amp; What-If
              </button>
            )}
          </div>
        </div>

        {/* Scheduling Method & Floor Quick Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-neutral-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-neutral-700 mr-1">Roster Mode:</span>
            {[
              ['auto_eligible', 'Auto-Shift Roster (Eligible Starts)'],
              ['template_search', 'Shift Templates (Fixed)'],
              ['per_interval_csv', 'Per-Interval Curve CSV'],
            ].map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                disabled={running}
                onClick={() => patchAgentSim({ staffingInputType: id as any })}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold border transition-colors whitespace-nowrap ${
                  ac.staffingInputType === id
                    ? 'border-black bg-black text-white'
                    : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-neutral-800 whitespace-nowrap">
              <input
                type="checkbox"
                checked={cfg.calendar.minCoverageEnabled}
                onChange={(e) =>
                  onUpdateConfig({
                    ...cfg,
                    calendar: { ...cfg.calendar, minCoverageEnabled: e.target.checked },
                  })
                }
                className="accent-[var(--sq-red)]"
              />
              Min Window Floor
            </label>
            <input
              type="number"
              min="1"
              max={cfg.seats.maxSeatsCap}
              disabled={!cfg.calendar.minCoverageEnabled}
              value={cfg.calendar.minCoverageSeats}
              onChange={(e) =>
                onUpdateConfig({
                  ...cfg,
                  calendar: {
                    ...cfg.calendar,
                    minCoverageSeats: Math.max(1, Math.round(Number(e.target.value) || 1)),
                  },
                })
              }
              className="w-16 rounded border border-neutral-300 bg-white px-2 py-0.5 font-mono-num text-xs text-neutral-900 disabled:bg-neutral-100"
            />
            <span className="text-[11px] text-neutral-500 whitespace-nowrap">seats / open slot</span>
          </div>
        </div>

        {/* Live Progress Bar */}
        {running && (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-neutral-900">
                {progress ? `${progress.stage} · Pool Size ${progress.seats}` : 'Initializing Agent Simulation...'}
              </span>
              <span className="font-mono-num text-neutral-600">
                {progress
                  ? `Rep ${progress.repDone}/${progress.repTotal} (${progress.viaWorker ? 'Web Worker' : 'Chunked'})`
                  : 'Preparing roster...'}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-200">
              <div
                className="h-full bg-[var(--sq-red)] transition-all duration-150"
                style={{
                  width: `${
                    progress && progress.repTotal > 0
                      ? Math.min(100, Math.round((progress.repDone / progress.repTotal) * 100))
                      : 12
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {result?.infeasibleReason && !running && (
          <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
            <IconAlert className="w-4 h-4 shrink-0 mt-0.5 text-[var(--sq-red)]" />
            <span>
              <strong>Fast Infeasible Stop:</strong> {result.infeasibleReason}
            </span>
          </div>
        )}

        {!demand && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <IconAlert className="w-4 h-4 shrink-0" />
            Load a demand dataset in <strong>1. Demand &amp; Inflow → Upload</strong> first to run the Agent Simulator.
          </div>
        )}
      </div>

      {/* Auto-Shift Roster & Eligible Shift-Start Intervals Card */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-neutral-900">
                Auto-Shift Roster &amp; Eligible Shift-Start Intervals
              </h3>
              {ac.staffingInputType === 'auto_eligible' && (
                <span className="rounded bg-[var(--sq-red)] px-2 py-0.5 text-[10px] font-bold text-white uppercase">
                  Active Mode
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              Builds shifts dynamically to match interval demand, tested HC, and minimum floor coverage—starting shifts strictly on allowed intervals (or all aligned slots if unrestricted).
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-neutral-800 whitespace-nowrap">
            <input
              type="checkbox"
              checked={ac.eligibleStartsEnabled}
              onChange={(e) => patchAgentSim({ eligibleStartsEnabled: e.target.checked })}
              className="h-4 w-4 accent-[var(--sq-red)]"
            />
            Restrict Starts to Eligible Intervals ({ac.eligibleStartIntervals.length} selected)
          </label>
        </div>

        {/* Auto-Shift Parameters */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 border-t border-neutral-100 pt-3">
          <div>
            <span className="mb-1 block text-[11px] text-neutral-600">Gross Shift (h)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="16"
              value={autoTpl.lengthHours}
              onChange={(e) => patchAutoTpl({ lengthHours: Math.max(1, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-neutral-600">Paid Breaks (#)</span>
            <input
              type="number"
              min="0"
              max="4"
              value={autoTpl.paidBreaksCount}
              onChange={(e) => patchAutoTpl({ paidBreaksCount: Math.max(0, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-neutral-600">Break Dur (m)</span>
            <input
              type="number"
              min="0"
              max="60"
              value={autoTpl.paidBreakMin}
              onChange={(e) => patchAutoTpl({ paidBreakMin: Math.max(0, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-neutral-600">Lunch Dur (m)</span>
            <input
              type="number"
              min="0"
              max="120"
              value={autoTpl.lunchMin}
              onChange={(e) => patchAutoTpl({ lunchMin: Math.max(0, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-neutral-600">Lunch Win Start (m)</span>
            <input
              type="number"
              step="15"
              min="60"
              value={autoTpl.lunchWindowStartOffsetMin}
              onChange={(e) => patchAutoTpl({ lunchWindowStartOffsetMin: Math.max(0, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-neutral-600">ACW (s/call)</span>
            <input
              type="number"
              min="0"
              value={autoTpl.acwSecPerCall}
              onChange={(e) => patchAutoTpl({ acwSecPerCall: Math.max(0, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
        </div>

        {/* Presets & CSV Import/Export for Eligible Intervals */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-neutral-600 mr-1">Presets:</span>
            <button
              type="button"
              onClick={() =>
                patchAgentSim({
                  eligibleStartIntervals: ['00:00', '02:00', '04:00', '06:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'],
                  eligibleStartsEnabled: true,
                })
              }
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50"
            >
              Every 2h (Default)
            </button>
            <button
              type="button"
              onClick={() =>
                patchAgentSim({
                  eligibleStartIntervals: ['00:00', '06:00', '08:00', '09:00', '10:00', '12:00', '15:00'],
                  eligibleStartsEnabled: true,
                })
              }
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50"
            >
              24h Shift Waves
            </button>
            <button
              type="button"
              onClick={() =>
                patchAgentSim({
                  eligibleStartIntervals: allDaySlots.filter((_, i) => i % 2 === 0),
                  eligibleStartsEnabled: true,
                })
              }
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50"
            >
              Hourly
            </button>
            <button
              type="button"
              onClick={() =>
                patchAgentSim({
                  eligibleStartIntervals: [...allDaySlots],
                  eligibleStartsEnabled: true,
                })
              }
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50"
            >
              All {cfg.slotMinutes}m Slots
            </button>
            <button
              type="button"
              onClick={() =>
                patchAgentSim({
                  eligibleStartIntervals: ['08:00', '09:00', '10:00', '11:00', '12:00'],
                  eligibleStartsEnabled: true,
                })
              }
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50"
            >
              Daytime Only
            </button>
            <button
              type="button"
              onClick={() => patchAgentSim({ eligibleStartIntervals: [] })}
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Clear
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => eligibleFileRef.current?.click()}
              className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1 text-[11px] font-medium text-neutral-800 hover:bg-neutral-50"
            >
              <IconUploadCloud className="w-3.5 h-3.5" />
              Upload Eligible Intervals CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerBlobDownload(
                  generateEligibleIntervalsCsv(ac.eligibleStartIntervals),
                  'text/csv;charset=utf-8',
                  'Eligible_Shift_Start_Intervals.csv'
                )
              }
              className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1 text-[11px] font-medium text-neutral-800 hover:bg-neutral-50"
            >
              <IconDownload className="w-3.5 h-3.5" />
              Download CSV
            </button>
            <input
              ref={eligibleFileRef}
              type="file"
              accept=".csv,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  f.text().then((txt) => {
                    setEligibleCsvInput(txt);
                    applyEligibleCsvText(txt);
                  });
                }
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* Clickable 48-slot Grid */}
        <div className={`grid grid-cols-6 gap-1.5 sm:grid-cols-12 ${!ac.eligibleStartsEnabled ? 'opacity-55' : ''}`}>
          {allDaySlots.map((slot) => {
            const active = ac.eligibleStartIntervals.includes(slot);
            return (
              <button
                key={slot}
                type="button"
                onClick={() => toggleEligibleInterval(slot)}
                className={`rounded border px-1.5 py-1 font-mono-num text-[11px] font-semibold transition-colors ${
                  active
                    ? 'border-[var(--sq-red)] bg-[var(--sq-red)] text-white'
                    : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-neutral-400'
                }`}
              >
                {slot}
              </button>
            );
          })}
        </div>

        {/* Optional CSV Paste Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="text"
            value={eligibleCsvInput}
            onChange={(e) => setEligibleCsvInput(e.target.value)}
            placeholder="Or paste eligible intervals CSV / comma list (e.g. 00:00, 06:00, 08:00, 15:00)"
            className="flex-1 min-w-[240px] rounded border border-neutral-300 bg-neutral-50 px-3 py-1.5 font-mono text-[11px] text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
          <button
            type="button"
            disabled={!eligibleCsvInput.trim()}
            onClick={() => applyEligibleCsvText(eligibleCsvInput)}
            className="rounded border border-black bg-black px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40 whitespace-nowrap"
          >
            Apply Intervals
          </button>
        </div>
        {eligibleParseWarn && (
          <div className="text-[11px] font-medium text-amber-800">{eligibleParseWarn}</div>
        )}
      </div>

      {/* Config Panels Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Shrinkage & Weekly Pattern */}
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-900">Shrinkage Breakdown &amp; Headcount Mode</h3>
            <span className="rounded bg-black px-2.5 py-0.5 font-mono-num text-[11px] font-bold text-white">
              Total Shrinkage: {shrSummary.totalPct.toFixed(1)}%
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ['annualLeavePct', 'Leave %'],
              ['sickPct', 'Sick %'],
              ['trainingPct', 'Train %'],
              ['coachingPct', 'Coach %'],
              ['attritionPct', 'Attrit %'],
            ].map(([k, lbl]) => (
              <div key={k}>
                <span className="mb-1 block text-[11px] text-neutral-600">{lbl}</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="0.5"
                  value={(ac.shrinkage as any)[k]}
                  onChange={(e) =>
                    patchAgentSim({ shrinkage: { ...ac.shrinkage, [k]: Math.max(0, Number(e.target.value)), meetingsPct: 0 } })
                  }
                  className={inputCls}
                />
              </div>
            ))}
          </div>
          <p className="text-[11px] text-neutral-500">
            Breaks, lunch &amp; scheduled aux are directly simulated inside shifts — flat shrinkage % includes only non-simulated components (Leave, Sick, Training, Coaching, Attrition).
          </p>

          <div className="grid grid-cols-2 gap-4 border-t border-neutral-100 pt-3">
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Shrinkage Application</span>
              <select
                value={ac.shrinkageMode}
                onChange={(e) => patchAgentSim({ shrinkageMode: e.target.value as any })}
                className={inputCls}
              >
                <option value="flat_pct">Flat %: HC = Agents/Day × Days-Off (24/7) / (1 - shrinkage)</option>
                <option value="real_offdays">Simulate Real Off-Days (Mon–Sun Pool + Flat % Shrinkage)</option>
              </select>
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Days Off / Agent / Week</span>
              <input
                type="number"
                min="0"
                max="5"
                value={ac.weeklyPattern.daysOffPerAgent}
                onChange={(e) =>
                  patchAgentSim({
                    weeklyPattern: { ...ac.weeklyPattern, daysOffPerAgent: Math.max(0, Math.min(5, Number(e.target.value))) },
                  })
                }
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-neutral-700">Configurable Weekend Days (UAE Fri–Sat or Custom)</span>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-neutral-600">
                <input
                  type="checkbox"
                  checked={ac.weeklyPattern.staggerOffDays}
                  onChange={(e) =>
                    patchAgentSim({ weeklyPattern: { ...ac.weeklyPattern, staggerOffDays: e.target.checked } })
                  }
                  className="accent-[var(--sq-red)]"
                />
                Stagger rotating off-days across Mon–Sun
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS_ORDER.map((wd) => {
                const isWknd = ac.weeklyPattern.weekendWeekdays.includes(wd.weekday);
                return (
                  <button
                    key={wd.weekday}
                    type="button"
                    onClick={() => handleToggleWeekend(wd.weekday)}
                    className={`rounded px-3 py-1 text-xs font-semibold border transition-colors ${
                      isWknd
                        ? 'border-[var(--sq-red)] bg-[var(--sq-red)] text-white'
                        : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
                    }`}
                  >
                    {wd.short}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Break Protection, Proficiency & Occupancy Cap */}
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <h3 className="text-sm font-semibold text-neutral-900">Break Rules, Proficiency Tiers &amp; Occupancy Cap</h3>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2 flex items-center">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-800">
                <input
                  type="checkbox"
                  checked={ac.breakRules.peakProtectionEnabled}
                  onChange={(e) =>
                    patchAgentSim({
                      breakRules: { ...ac.breakRules, peakProtectionEnabled: e.target.checked },
                    })
                  }
                  className="accent-[var(--sq-red)]"
                />
                Enable Peak-Protection Window (No Breaks/Lunch)
              </label>
            </div>
            <div>
              <span className="mb-1 block text-[11px] text-neutral-600">Peak Start</span>
              <input
                type="text"
                disabled={!ac.breakRules.peakProtectionEnabled}
                value={ac.breakRules.peakProtectionStartTime}
                onChange={(e) =>
                  patchAgentSim({ breakRules: { ...ac.breakRules, peakProtectionStartTime: e.target.value } })
                }
                className={`${inputCls} disabled:bg-neutral-100`}
              />
            </div>
            <div>
              <span className="mb-1 block text-[11px] text-neutral-600">Peak End</span>
              <input
                type="text"
                disabled={!ac.breakRules.peakProtectionEnabled}
                value={ac.breakRules.peakProtectionEndTime}
                onChange={(e) =>
                  patchAgentSim({ breakRules: { ...ac.breakRules, peakProtectionEndTime: e.target.value } })
                }
                className={`${inputCls} disabled:bg-neutral-100`}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-neutral-100 pt-3">
            <div>
              <span className="mb-1 block text-[11px] text-neutral-600">Min Break Gap (m)</span>
              <input
                type="number"
                value={ac.breakRules.minGapBetweenBreaksMin}
                onChange={(e) =>
                  patchAgentSim({ breakRules: { ...ac.breakRules, minGapBetweenBreaksMin: Number(e.target.value) } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <span className="mb-1 block text-[11px] text-neutral-600">Stagger Step (m)</span>
              <input
                type="number"
                value={ac.breakRules.staggerOffsetMin}
                onChange={(e) =>
                  patchAgentSim({ breakRules: { ...ac.breakRules, staggerOffsetMin: Number(e.target.value) } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <span className="mb-1 block text-[11px] text-neutral-600">Occupancy Cap (%)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={ac.maxOccupancyCapPct !== null}
                  onChange={(e) => patchAgentSim({ maxOccupancyCapPct: e.target.checked ? 85 : null })}
                  className="accent-[var(--sq-red)]"
                />
                <input
                  type="number"
                  min="40"
                  max="100"
                  disabled={ac.maxOccupancyCapPct === null}
                  value={ac.maxOccupancyCapPct ?? 85}
                  onChange={(e) => patchAgentSim({ maxOccupancyCapPct: Number(e.target.value) })}
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
            </div>
            <div>
              <span className="mb-1 block text-[11px] text-neutral-600">Replications</span>
              <input
                type="number"
                min="5"
                max="500"
                value={ac.replications}
                onChange={(e) => patchAgentSim({ replications: Math.max(5, Number(e.target.value)) })}
                className={inputCls}
              />
            </div>
          </div>

          {/* Proficiency Tiers */}
          <div className="border-t border-neutral-100 pt-3 space-y-2">
            <div className="text-xs font-medium text-neutral-700">Agent Proficiency Tiers (AHT Multipliers)</div>
            <div className="space-y-2">
              {ac.proficiencyTiers.map((t, idx) => (
                <div key={t.id} className="grid grid-cols-3 gap-2 items-center">
                  <input
                    type="text"
                    value={t.label}
                    onChange={(e) => {
                      const next = [...ac.proficiencyTiers];
                      next[idx] = { ...t, label: e.target.value };
                      patchAgentSim({ proficiencyTiers: next });
                    }}
                    className={inputCls}
                  />
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-neutral-500">Share%</span>
                    <input
                      type="number"
                      value={t.sharePct}
                      onChange={(e) => {
                        const next = [...ac.proficiencyTiers];
                        next[idx] = { ...t, sharePct: Number(e.target.value) };
                        patchAgentSim({ proficiencyTiers: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-neutral-500">AHT×</span>
                    <input
                      type="number"
                      step="0.05"
                      value={t.ahtMultiplier}
                      onChange={(e) => {
                        const next = [...ac.proficiencyTiers];
                        next[idx] = { ...t, ahtMultiplier: Number(e.target.value) };
                        patchAgentSim({ proficiencyTiers: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Shift Templates & Per-Interval Coverage CSV */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-900">Shift Templates</h3>
            <button
              type="button"
              onClick={handleAddTemplate}
              className="rounded border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
            >
              + Add Shift
            </button>
          </div>
          <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
            {ac.shiftTemplates.map((tpl, idx) => (
              <div key={tpl.id} className="rounded-lg border border-neutral-200 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={tpl.name}
                    onChange={(e) => {
                      const next = [...ac.shiftTemplates];
                      next[idx] = { ...tpl, name: e.target.value };
                      patchAgentSim({ shiftTemplates: next });
                    }}
                    className="flex-1 rounded border border-neutral-300 px-2 py-1 text-xs font-semibold text-neutral-900"
                  />
                  {ac.shiftTemplates.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        patchAgentSim({ shiftTemplates: ac.shiftTemplates.filter((_, i) => i !== idx) })
                      }
                      className="text-[11px] font-semibold text-[var(--sq-red)] hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  <div>
                    <span className="text-[10px] text-neutral-500">Start</span>
                    <input
                      type="text"
                      value={tpl.startTime}
                      onChange={(e) => {
                        const next = [...ac.shiftTemplates];
                        next[idx] = { ...tpl, startTime: e.target.value };
                        patchAgentSim({ shiftTemplates: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-neutral-500">Gross (h)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={tpl.lengthHours}
                      onChange={(e) => {
                        const next = [...ac.shiftTemplates];
                        next[idx] = { ...tpl, lengthHours: Number(e.target.value) };
                        patchAgentSim({ shiftTemplates: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-neutral-500">Breaks (#)</span>
                    <input
                      type="number"
                      value={tpl.paidBreaksCount}
                      onChange={(e) => {
                        const next = [...ac.shiftTemplates];
                        next[idx] = { ...tpl, paidBreaksCount: Number(e.target.value) };
                        patchAgentSim({ shiftTemplates: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-neutral-500">Break (m)</span>
                    <input
                      type="number"
                      value={tpl.paidBreakMin}
                      onChange={(e) => {
                        const next = [...ac.shiftTemplates];
                        next[idx] = { ...tpl, paidBreakMin: Number(e.target.value) };
                        patchAgentSim({ shiftTemplates: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-neutral-500">Lunch (m)</span>
                    <input
                      type="number"
                      value={tpl.lunchMin}
                      onChange={(e) => {
                        const next = [...ac.shiftTemplates];
                        next[idx] = { ...tpl, lunchMin: Number(e.target.value) };
                        patchAgentSim({ shiftTemplates: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-neutral-500">ACW (s)</span>
                    <input
                      type="number"
                      value={tpl.acwSecPerCall}
                      onChange={(e) => {
                        const next = [...ac.shiftTemplates];
                        next[idx] = { ...tpl, acwSecPerCall: Number(e.target.value) };
                        patchAgentSim({ shiftTemplates: next });
                      }}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Per-Interval Coverage / Rostered Headcount CSV */}
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900">
                Per-Interval Staffing / Rostered Headcount Input
              </h3>
              <p className="text-[11px] text-neutral-500">
                Upload or paste <span className="font-mono">Date,Interval,Seats,Rostered</span> to simulate custom slot coverage directly or compute headcount gap.
              </p>
            </div>
            <select
              value={ac.staffingInputType}
              onChange={(e) => patchAgentSim({ staffingInputType: e.target.value as any })}
              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-900"
            >
              <option value="auto_eligible">Auto-Shift Roster (+ Gap vs Uploaded)</option>
              <option value="template_search">Search Shift Templates (+ Gap vs Uploaded)</option>
              <option value="per_interval_csv">Simulate Per-Interval Seats CSV Directly</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!demand}
              onClick={handleGenerateSampleCurve}
              className="rounded border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-40"
            >
              Generate Sample Curve from Demand
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 rounded border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
            >
              <IconUploadCloud className="w-3.5 h-3.5" />
              Upload CSV
            </button>
            <button
              type="button"
              disabled={!demand}
              onClick={handleDownloadSampleCurve}
              className="flex items-center gap-1.5 rounded border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-40"
            >
              <IconDownload className="w-3.5 h-3.5" />
              Download CSV
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  f.text().then((txt) => onUpdateStaffingCsv(txt));
                }
                e.target.value = '';
              }}
            />
          </div>

          <textarea
            rows={6}
            value={staffingCsvText}
            onChange={(e) => onUpdateStaffingCsv(e.target.value)}
            placeholder="Date,Interval,Seats,Rostered&#10;14/12/2026,08:00,6,7&#10;14/12/2026,08:30,8,10"
            className="w-full rounded-md border border-neutral-300 bg-neutral-50 p-2.5 font-mono text-[11px] text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />

          {parsedCurve && (
            <div className="flex items-center justify-between text-[11px] text-neutral-600">
              <span>
                Matched <strong>{parsedCurve.matchedSlots}</strong> slots (across {demand?.openDays ?? 0} open days)
              </span>
              {parsedCurve.errors.length > 0 && (
                <span className="text-[var(--sq-red)] font-semibold">{parsedCurve.errors[0]}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Simulation Results Section */}
      {result && (
        <div className="space-y-6">
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="text-[11px] text-neutral-500">Required Floor Seats</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-[var(--sq-red)]">
                {result.requiredFloorSeats}
              </div>
              <div className="text-[10px] text-neutral-500">
                Rostered/day: {result.rosteredAgentsPerDay} · Pool: {result.seatsOrPoolSize}
              </div>
            </div>
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="text-[11px] text-neutral-500">Required Headcount</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-neutral-900">
                {result.requiredHeadcountCeil}
              </div>
              <div className="font-mono-num text-[10px] text-neutral-500">
                Exact: {result.requiredHeadcountExact.toFixed(2)} ({result.shrinkage.totalPct.toFixed(1)}% shr)
              </div>
            </div>
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="text-[11px] text-neutral-500">SLA % (T={cfg.targets.sla.thresholdSec}s)</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-neutral-900">
                {result.overall.slaPct.mean.toFixed(2)}%
              </div>
              <div className="font-mono-num text-[10px] text-neutral-500">
                CI [{result.overall.slaPct.ciLow.toFixed(1)}, {result.overall.slaPct.ciHigh.toFixed(1)}]
              </div>
            </div>
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="text-[11px] text-neutral-500">
                ASA {!cfg.targets.asa.enabled ? '(report-only)' : `(<= ${cfg.targets.asa.maxSec}s)`} / Ans%
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-neutral-900">
                {result.overall.asaSec.mean.toFixed(2)}s
              </div>
              <div className="font-mono-num text-[10px] text-neutral-500">
                Ans: {result.overall.ansPct.mean.toFixed(2)}%
              </div>
            </div>
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="text-[11px] text-neutral-500">Occupancy %</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-neutral-900">
                {result.overall.occupancyPct.mean.toFixed(2)}%
              </div>
              <div className="font-mono-num text-[10px] text-neutral-500">
                Break/Aux: {(result.overall.breakAuxSec.mean / 3600).toFixed(1)}h
              </div>
            </div>
            <div className="rounded-xl border border-neutral-200 bg-white p-4">
              <div className="text-[11px] text-neutral-500">Time Accounting</div>
              <div className="mt-1 font-mono-num text-lg font-bold text-neutral-900">
                {result.overall.conservationErrorMaxSec < 1e-4 ? 'EXACT' : 'ERR'}
              </div>
              <div className="font-mono-num text-[10px] text-neutral-500">
                Max err: {result.overall.conservationErrorMaxSec.toExponential(1)}s
              </div>
            </div>
          </div>

          {result.simpleModeComparison && (
            <div className="rounded-xl border border-neutral-200 bg-white px-5 py-3 text-xs text-neutral-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-neutral-900">Shift-Start &amp; Break Cost vs Simple-Mode Minimum:</span>{' '}
                Rostered{' '}
                <strong className="font-mono-num">{result.simpleModeComparison.agentRosteredPerDay}</strong> daily shifts
                {' '}(peak floor: <strong className="font-mono-num">{result.simpleModeComparison.agentPeakFloorSeats}</strong>)
                {' '}vs Simple-mode minimum of{' '}
                <strong className="font-mono-num">{result.simpleModeComparison.simpleModeMinSeats}</strong> seats
                {' '}(<span className={result.simpleModeComparison.deltaDailyShifts > 0 ? 'font-bold text-[var(--sq-red)]' : 'font-semibold'}>
                  {result.simpleModeComparison.deltaDailyShifts >= 0 ? '+' : ''}
                  {result.simpleModeComparison.deltaDailyShifts} daily shifts
                </span>
                ; peak floor delta{' '}
                <span className="font-mono-num">
                  {result.simpleModeComparison.deltaFloorSeats >= 0 ? '+' : ''}
                  {result.simpleModeComparison.deltaFloorSeats}
                </span>
                {result.simpleModeComparison.eligibleStartsCount !== null
                  ? `, ${result.simpleModeComparison.eligibleStartsCount} eligible start slots`
                  : ', unrestricted starts'}
                ).
              </div>
            </div>
          )}

          {result.startRestrictionCost && (
            <div className="rounded-xl border border-neutral-200 bg-white px-5 py-3.5 text-xs text-neutral-800 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-neutral-900">
                  Cost of Restricting Shift Starts vs 2-Hour Roster (in Headcount)
                </span>
                <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold text-white ${result.startRestrictionCost.extraHeadcountCeilVs2h > 0 ? 'bg-[var(--sq-red)]' : 'bg-black'}`}>
                  {result.startRestrictionCost.isSameAs2hRoster
                    ? '0 EXTRA HC (2H BASELINE)'
                    : `${result.startRestrictionCost.extraHeadcountCeilVs2h >= 0 ? '+' : ''}${result.startRestrictionCost.extraHeadcountCeilVs2h} HC (${result.startRestrictionCost.extraHeadcountExactVs2h >= 0 ? '+' : ''}${result.startRestrictionCost.extraHeadcountExactVs2h.toFixed(2)} exact)`}
                </span>
              </div>
              <div className="text-[11px] text-neutral-600">{result.startRestrictionCost.summaryText}</div>
            </div>
          )}

          {result.occupancyBreakdown && (
            <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-neutral-900">
                    Occupancy &amp; Shift-Time Breakdown vs Simple Mode
                  </h3>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    {result.occupancyBreakdown.summaryText}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono-num text-[11px]">
                  <span className="rounded border border-neutral-300 bg-neutral-50 px-2.5 py-1">
                    Floor Occ: <strong>{result.occupancyBreakdown.agentFloorOccupancyPct.toFixed(1)}%</strong>
                  </span>
                  <span className="rounded border border-neutral-300 bg-neutral-50 px-2.5 py-1">
                    Talk-Only: <strong>{result.occupancyBreakdown.agentTalkOnlyOccupancyPct.toFixed(1)}%</strong>
                  </span>
                  <span className="rounded border border-neutral-300 bg-neutral-50 px-2.5 py-1">
                    Gross Talk: <strong>{result.occupancyBreakdown.agentGrossTalkPct.toFixed(1)}%</strong>
                  </span>
                  {result.occupancyBreakdown.simpleModeOccupancyPct !== null && (
                    <span className="rounded bg-black px-2.5 py-1 font-bold text-white">
                      Simple Occ: {result.occupancyBreakdown.simpleModeOccupancyPct.toFixed(1)}% ({result.occupancyBreakdown.deltaFloorOccVsSimplePts! >= 0 ? '+' : ''}{result.occupancyBreakdown.deltaFloorOccVsSimplePts!.toFixed(1)} pts)
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7 text-[11px]">
                {[
                  ['Talk (Handle H)', result.occupancyBreakdown.talkPctOfGross, result.occupancyBreakdown.handledHoursMean],
                  ['ACW', result.occupancyBreakdown.acwPctOfGross, result.occupancyBreakdown.acwHoursMean],
                  ['Available (Idle V)', result.occupancyBreakdown.idlePctOfGross, result.occupancyBreakdown.availableHoursMean],
                  ['Paid Breaks', result.occupancyBreakdown.breakPctOfGross, result.occupancyBreakdown.breakHoursMean],
                  ['Lunch', result.occupancyBreakdown.lunchPctOfGross, result.occupancyBreakdown.lunchHoursMean],
                  ['Meetings & Train', result.occupancyBreakdown.auxPctOfGross, result.occupancyBreakdown.meetingHoursMean + result.occupancyBreakdown.trainingHoursMean],
                  ['Unavail (Pre-End U)', result.occupancyBreakdown.unavailPctOfGross, result.occupancyBreakdown.unavailableHoursMean],
                ].map(([lbl, pct, hrs]) => (
                  <div key={String(lbl)} className="rounded-lg border border-neutral-200 bg-neutral-50 p-2.5">
                    <div className="text-[10px] text-neutral-500">{lbl}</div>
                    <div className="mt-0.5 font-mono-num text-sm font-bold text-neutral-900">
                      {Number(pct).toFixed(1)}%
                    </div>
                    <div className="font-mono-num text-[10px] text-neutral-500">
                      {Number(hrs).toFixed(1)}h
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {result.headcountAssumptions && (
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-5 py-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-neutral-900">Headcount &amp; Shrinkage Assumptions</span>
                <span className="rounded border border-neutral-300 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-neutral-700">
                  {result.headcountAssumptions.is247 ? '24/7 Continuous (Days-Off Cover Active)' : 'Scheduled Window (Non-24/7)'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-neutral-900 bg-white border border-neutral-200 rounded px-3 py-2">
                {result.headcountAssumptions.formulaText} → Ceil: <strong>{result.requiredHeadcountCeil}</strong>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-neutral-600">
                <span>
                  Agents/day basis: <strong>max(Floor {result.headcountAssumptions.requiredFloorSeats}, Rostered/day {result.rosteredAgentsPerDay}) = {result.headcountAssumptions.rosteredAgentsPerDay}</strong>
                </span>
                <span>
                  Days-off cover: <strong>{result.headcountAssumptions.is247 && result.headcountAssumptions.shrinkageMode === 'flat_pct' ? `7 / (7 - ${result.headcountAssumptions.daysOffPerAgent}) = ×${result.headcountAssumptions.daysOffFactor.toFixed(2)}` : 'Simulated / 1.00×'}</strong>
                </span>
                <span>
                  Non-simulated flat shrinkage: <strong>{result.headcountAssumptions.nonSimulatedShrinkagePct.toFixed(1)}%</strong> (Leave {result.shrinkage.breakdown.annualLeavePct}% + Sick {result.shrinkage.breakdown.sickPct}% + Training {result.shrinkage.breakdown.trainingPct}% + Coaching {result.shrinkage.breakdown.coachingPct}% + Attrition {result.shrinkage.breakdown.attritionPct}% — breaks, lunch &amp; scheduled aux simulated in DES)
                </span>
              </div>
              {result.headcountAssumptions.edgeEffectHandling && (
                <div className="border-t border-neutral-200 pt-2 text-[11px] text-neutral-700">
                  <strong>24/7 Edge-Effect Handling:</strong>{' '}
                  <span className="font-semibold text-neutral-900">{result.headcountAssumptions.edgeEffectHandling.methodLabel}</span>
                  {' — '}
                  {result.headcountAssumptions.edgeEffectHandling.description}
                </div>
              )}
              {result.minimalityVerification && (
                <div className="border-t border-neutral-200 pt-2 text-[11px] text-neutral-700 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>Baseline Minimality Check ({result.minimalityVerification.verifiedAtReps} reps, same seed):</strong>{' '}
                    Pool <strong>{result.minimalityVerification.acceptedPool}</strong> PASS
                    {result.minimalityVerification.poolMinus1Tested !== null
                      ? ` · pool-1 (${result.minimalityVerification.poolMinus1Tested}) ${result.minimalityVerification.poolMinus1Passed ? 'PASS' : 'FAIL'}`
                      : ''}
                    {result.minimalityVerification.poolMinus2Tested !== null
                      ? ` · pool-2 (${result.minimalityVerification.poolMinus2Tested}) ${result.minimalityVerification.poolMinus2Passed ? 'PASS' : 'FAIL'}`
                      : ''}
                    {result.minimalityVerification.reducedBy > 0
                      ? ` (stepped down -${result.minimalityVerification.reducedBy} from ${result.minimalityVerification.initialBestPool})`
                      : ''}
                  </span>
                  <span className={`rounded px-2 py-0.5 text-[10px] font-bold text-white ${result.minimalityVerification.confirmedMinimum ? 'bg-black' : 'bg-[var(--sq-red)]'}`}>
                    {result.minimalityVerification.confirmedMinimum ? 'TRUE MINIMUM CONFIRMED' : 'CHECK WARNING'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Audit & Uploaded Gap Banner */}
          <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-neutral-900">Automated Agent Roster Audit</div>
              <span
                className={`rounded px-2.5 py-0.5 text-[10px] font-bold text-white ${
                  result.roster.audit.passed ? 'bg-black' : 'bg-[var(--sq-red)]'
                }`}
              >
                {result.roster.audit.passed ? 'ALL AUDIT RULES PASS' : 'AUDIT VIOLATIONS FOUND'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {[
                ['No Overlapping Breaks', result.roster.audit.noOverlappingBreaks],
                ['No Shift Beyond Cap', result.roster.audit.noShiftBeyondCap],
                ['No Work On Off Day', result.roster.audit.noWorkOnOffDay],
                ['Inside Business Window', result.roster.audit.allInsideBusinessWindow],
                ['Peak Protection Respected', result.roster.audit.noBreaksInPeakProtection],
                ['Eligible Starts Only', result.roster.audit.eligibleStartsOnly],
                ...(cfg.calendar.minCoverageEnabled
                  ? [[`Min Floor (>= ${cfg.calendar.minCoverageSeats})`, result.roster.audit.minFloorMet]]
                  : []),
              ].map(([lbl, ok]) => (
                <span
                  key={String(lbl)}
                  className={`rounded px-2.5 py-1 font-semibold ${
                    ok ? 'bg-neutral-100 text-neutral-900 border border-neutral-300' : 'bg-red-50 text-[var(--sq-red)] border border-red-300'
                  }`}
                >
                  {ok ? '✓' : '✗'} {lbl}
                </span>
              ))}
            </div>
            {result.uploadedRosterSummary.hasUploadedCurve && (
              <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-xs flex flex-wrap gap-6">
                <span>
                  Avg Uploaded HC: <strong className="font-mono-num">{result.uploadedRosterSummary.avgUploadedHeadcount.toFixed(2)}</strong>
                </span>
                <span>
                  Avg Required HC: <strong className="font-mono-num">{result.uploadedRosterSummary.avgRequiredHeadcount.toFixed(2)}</strong>
                </span>
                <span>
                  Avg Gap:{' '}
                  <strong className={`font-mono-num ${result.uploadedRosterSummary.avgGapHeadcount < 0 ? 'text-[var(--sq-red)]' : 'text-neutral-900'}`}>
                    {result.uploadedRosterSummary.avgGapHeadcount >= 0 ? '+' : ''}
                    {result.uploadedRosterSummary.avgGapHeadcount.toFixed(2)}
                  </strong>
                </span>
                <span>
                  Understaffed Slots:{' '}
                  <strong className={`font-mono-num ${result.uploadedRosterSummary.deficitIntervalsCount > 0 ? 'text-[var(--sq-red)]' : 'text-neutral-900'}`}>
                    {result.uploadedRosterSummary.deficitIntervalsCount}
                  </strong>
                </span>
              </div>
            )}
          </div>

          {/* Sub-tabs for Output Tables */}
          <div className="flex flex-wrap gap-2">
            {[
              ['interval', 'Interval Seats, Headcount & Gap'],
              ['agent', 'Agent-Day States (H+V+U+ACW+BreakAux)'],
              ['whatif', 'What-If Sensitivity Table'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setResTab(id as any)}
                className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors ${
                  resTab === id ? 'bg-black text-white' : 'bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {resTab === 'interval' && (
            <DataTable
              title="Per-Interval Required Floor Seats, Headcount & Gap"
              sheetName="Agent Interval Gap"
              filePrefix="agent_interval_gap"
              columns={intervalCols}
              rows={result.byInterval}
              pageSize={cfg.sim.tablePageSize}
              rowHighlight={(r) => (r.headcountGap !== null && r.headcountGap < -1e-6 ? 'fail' : undefined)}
            />
          )}

          {resTab === 'agent' && (
            <DataTable
              title="Agent-Day Multi-State Breakdown & Conservation Audit"
              sheetName="Agent Roster States"
              filePrefix="agent_roster_states"
              columns={agentCols}
              rows={result.agentDays}
              pageSize={cfg.sim.tablePageSize}
              rowHighlight={(r) => (!r.conservationOk ? 'fail' : r.isOffDay ? 'warn' : undefined)}
            />
          )}

          {resTab === 'whatif' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-[11px] text-neutral-700">
                All What-If scenarios reuse the baseline CRN seed and verify final pools with the full replication count ({cfg.agentSim.replications} reps), enforcing monotonic headcount for non-decreasing shocks (+Vol, +AHT, +Shrinkage).
                {result.whatIfRows.some((r) => r.monotonicityFlagged) && (
                  <div className="mt-1.5 font-medium text-amber-900">
                    {result.whatIfRows
                      .filter((r) => r.monotonicityFlagged && r.monotonicityNote)
                      .map((r) => (
                        <div key={r.scenario}>• {r.scenario}: {r.monotonicityNote}</div>
                      ))}
                  </div>
                )}
              </div>
              <DataTable
                title="What-If Sensitivity Matrix (Volume, AHT & Shrinkage Shocks)"
                sheetName="What If Matrix"
                filePrefix="agent_what_if"
                columns={whatIfCols}
                rows={result.whatIfRows}
                pageSize={25}
                rowHighlight={(r) => (r.passedTargets ? (r.monotonicityFlagged ? 'warn' : undefined) : 'fail')}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
