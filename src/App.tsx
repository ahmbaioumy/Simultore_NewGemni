/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ConfirmModal } from './components/ConfirmModal';
import { IconAlert } from './components/Icons';
import { NavPage, Sidebar } from './components/Sidebar';
import { AppConfig, DEFAULT_CONFIG, DemoDatasetSpec, cloneConfig, mergeConfig } from './engine/config';
import {
  ColumnMapping,
  ParsedRawCsv,
  ProcessedDemand,
  generateDemoCsv,
  parseRawCsv,
  processDemandData,
} from './engine/csvCalendar';
import {
  AgentSearchProgress,
  AgentSimEvaluation,
  ParsedStaffingCurve,
  apply247AgentDefaults,
  is247Demand,
} from './engine/agentSimulator';
import { SizingSearchResult } from './engine/simulator';
import {
  CompareSizingResult,
  RunningJob,
  SearchProgress,
  startAgentSimJob,
  startCompareSizingJob,
  startSizingSearchJob,
} from './engine/workerBridge';
import { AgentSimView } from './views/AgentSimView';
import { CalendarView, ColumnMapView, DqView, UploadView } from './views/DemandViews';
import { ParamsInspectorView } from './views/ParamsInspectorView';
import { ResultsView } from './views/ResultsView';
import { RunSizingView } from './views/RunSizingView';
import { TargetsConfigView } from './views/TargetsConfigView';
import { ErlangValidationView, UatView } from './views/ValidationAndUatViews';
import { timestampFileSuffix, triggerBlobDownload } from './engine/xlsxBuilder';

const STORAGE_KEY = 'queue_sim_state_v1';

const PAGE_BREADCRUMBS: Record<NavPage, [string, string]> = {
  demand_upload: ['DEMAND', 'Upload'],
  demand_map: ['DEMAND', 'Column Map'],
  demand_calendar: ['DEMAND', 'Business Calendar'],
  demand_dq: ['DEMAND', 'Data Quality (DQ)'],
  targets_config: ['CONFIG', 'Targets & Parameters'],
  run_sizing: ['SIZING', 'Run Minimum-Seat Search'],
  agent_sim: ['AGENT SIM', 'Shifts, Breaks, Shrinkage & What-If'],
  results_kpi: ['RESULTS', 'KPI Summary'],
  results_search: ['RESULTS', 'Search Cases'],
  results_day: ['RESULTS', 'By Day'],
  results_interval: ['RESULTS', 'By Interval'],
  results_roster: ['RESULTS', 'Seat Roster'],
  results_seat_summary: ['RESULTS', 'Seat Summary'],
  results_grid: ['RESULTS', 'Roster Grid'],
  results_replications: ['RESULTS', 'Replications'],
  results_trace: ['RESULTS', 'Call Trace'],
  results_reconciliation: ['RESULTS', 'Reconciliation'],
  results_analytic: ['RESULTS', 'Analytic Cross-Check'],
  results_export: ['RESULTS', 'Export Workbook'],
  erlang_validation: ['VALIDATION', 'Erlang C / A Parity'],
  uat_benchmark: ['VALIDATION', 'UAT Trust Benchmark & Self-Tests'],
  params_inspector: ['INSPECTOR', 'Params & Logic Inspector'],
};

export default function App() {
  const [cfg, setCfg] = React.useState<AppConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.cfg) return mergeConfig(parsed.cfg);
      }
    } catch {
      // Ignore storage errors under restricted file:// contexts
    }
    return cloneConfig(DEFAULT_CONFIG);
  });

  const [activePage, setActivePage] = React.useState<NavPage>('demand_upload');
  const [prevNonInspectorPage, setPrevNonInspectorPage] = React.useState<NavPage>('demand_upload');

  const [fileName, setFileName] = React.useState<string>('');
  const [rawCsv, setRawCsv] = React.useState<ParsedRawCsv | null>(null);
  const [mapping, setMapping] = React.useState<ColumnMapping>({
    date: '',
    interval: '',
    vol: '',
    aht: '',
    segment: '',
  });
  const [selectedSegment, setSelectedSegment] = React.useState<string>('__ALL__');
  const [errorBanner, setErrorBanner] = React.useState<string | null>(null);

  const [running, setRunning] = React.useState(false);
  const [progress, setProgress] = React.useState<SearchProgress | null>(null);
  const [searchResult, setSearchResult] = React.useState<SizingSearchResult | null>(null);
  const [compareMode, setCompareMode] = React.useState(false);
  const [compareResult, setCompareResult] = React.useState<CompareSizingResult | null>(null);
  const [agentRunning, setAgentRunning] = React.useState(false);
  const [agentProgress, setAgentProgress] = React.useState<AgentSearchProgress | null>(null);
  const [agentResult, setAgentResult] = React.useState<AgentSimEvaluation | null>(null);
  const [staffingCsvText, setStaffingCsvText] = React.useState<string>('');
  const [resetModalOpen, setResetModalOpen] = React.useState(false);
  const agentJobRef = React.useRef<RunningJob | null>(null);

  const runningJobRef = React.useRef<RunningJob | null>(null);

  // Sync theme CSS variables from CONFIG.theme
  React.useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--sq-sidebar-bg', cfg.theme.sidebarBg);
    root.style.setProperty('--sq-red', cfg.theme.accentRed);
    root.style.setProperty('--sq-main-bg', cfg.theme.mainBg);
    root.style.setProperty('--sq-card-bg', cfg.theme.cardBg);
    root.style.setProperty('--sq-amber', cfg.theme.amberWarn);
    root.style.setProperty('--sq-black', cfg.theme.blackChip);
  }, [cfg.theme]);

  // Persist CONFIG safely
  React.useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ cfg }));
    } catch {
      // Ignore storage errors
    }
  }, [cfg]);

  // Recompute processed demand whenever rawCsv, mapping, selectedSegment, or cfg changes
  const demand: ProcessedDemand | null = React.useMemo(() => {
    if (!rawCsv) return null;
    return processDemandData(rawCsv, mapping, selectedSegment, cfg);
  }, [rawCsv, mapping, selectedSegment, cfg]);

  const handleLoadCsvText = (name: string, text: string) => {
    try {
      const parsed = parseRawCsv(text, cfg);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        setErrorBanner(`File "${name}" contains no readable CSV rows.`);
        return;
      }
      const previewDemand = processDemandData(parsed, parsed.detectedMapping, '__ALL__', cfg);
      if (previewDemand.valid && is247Demand(previewDemand, cfg)) {
        setCfg((prev) => apply247AgentDefaults(previewDemand, prev));
      }
      setErrorBanner(null);
      setFileName(name);
      setRawCsv(parsed);
      setMapping(parsed.detectedMapping);
      setSelectedSegment('__ALL__');
      setSearchResult(null);
      setAgentResult(null);
    } catch (e: any) {
      setErrorBanner(`Failed to parse "${name}": ${e?.message || 'Unknown error'}`);
    }
  };

  const handleLoadDemo = (spec: DemoDatasetSpec) => {
    let nextCfg = cloneConfig(cfg);
    nextCfg.calendar.weekdays = nextCfg.calendar.weekdays.map((w) => ({
      ...w,
      open: spec.recommendedCalendar.openWeekdays.includes(w.weekday),
      openTime: spec.recommendedCalendar.openTime,
      closeTime: spec.recommendedCalendar.closeTime,
    }));
    nextCfg.targets.sla = {
      enabled: spec.recommendedTargets.slaEnabled,
      pct: spec.recommendedTargets.slaPct,
      thresholdSec: spec.recommendedTargets.slaThresholdSec,
    };
    nextCfg.targets.asa = {
      enabled: spec.recommendedTargets.asaEnabled,
      maxSec: spec.recommendedTargets.asaMaxSec,
      includeAbandonedWaits: false,
    };
    nextCfg.targets.ans = {
      enabled: spec.recommendedTargets.ansEnabled,
      minPct: spec.recommendedTargets.ansMinPct,
    };
    nextCfg.targets.patience = {
      mode: spec.recommendedTargets.patienceMode,
      meanOrCutoffSec: spec.recommendedTargets.patienceSec,
    };

    const csvText = generateDemoCsv(spec, nextCfg);
    const parsed = parseRawCsv(csvText, nextCfg);
    const demoDemand = processDemandData(parsed, parsed.detectedMapping, '__ALL__', nextCfg);
    if (demoDemand.valid && is247Demand(demoDemand, nextCfg)) {
      nextCfg = apply247AgentDefaults(demoDemand, nextCfg);
    }
    setCfg(nextCfg);
    setErrorBanner(null);
    setFileName(`${spec.id}.csv`);
    setRawCsv(parsed);
    setMapping(parsed.detectedMapping);
    setSelectedSegment('__ALL__');
    setSearchResult(null);
    setAgentResult(null);
    setActivePage('demand_dq');
  };

  const handleStartRun = () => {
    if (!demand || !demand.valid) {
      setErrorBanner('Cannot run simulation: demand dataset is invalid or missing.');
      return;
    }
    setErrorBanner(null);

    let runCfg = cfg;
    if (cfg.randomness.newSeedEachRun) {
      let nextSeed = (Date.now() ^ 0x5f3759df) >>> 0;
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const arr = new Uint32Array(1);
        crypto.getRandomValues(arr);
        nextSeed = arr[0] % 10000000;
      }
      runCfg = { ...cfg, randomness: { ...cfg.randomness, seed: nextSeed } };
      setCfg(runCfg);
    }

    setRunning(true);
    setProgress(null);
    setCompareResult(null);

    if (compareMode) {
      runningJobRef.current = startCompareSizingJob(
        demand,
        runCfg,
        (p) => setProgress(p),
        (cmp) => {
          setRunning(false);
          setCompareResult(cmp);
          const primary = runCfg.randomness.arrivalPattern === 'random' ? cmp.random : cmp.poisson;
          setSearchResult(primary);
          if (primary.status === 'INFEASIBLE' || primary.status === 'INVALID_AUDIT') {
            setErrorBanner(primary.message);
          }
        },
        (err) => {
          setRunning(false);
          setErrorBanner(err);
        }
      );
      return;
    }

    runningJobRef.current = startSizingSearchJob(
      demand,
      runCfg,
      (p) => setProgress(p),
      (res) => {
        setRunning(false);
        setSearchResult(res);
        if (res.status === 'INFEASIBLE' || res.status === 'INVALID_AUDIT') {
          setErrorBanner(res.message);
        }
      },
      (err) => {
        setRunning(false);
        setErrorBanner(err);
      }
    );
  };

  const handleCancelRun = () => {
    runningJobRef.current?.cancel();
    setRunning(false);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      config: cfg,
      fileName,
      mapping,
      selectedSegment,
      rawCsv,
      lastResultSummary: searchResult
        ? {
            status: searchResult.status,
            message: searchResult.message,
            n0: searchResult.n0,
            acceptedSeats: searchResult.acceptedSeats,
            requiredProductiveHours: searchResult.requiredProductiveHours,
            headroomHours: searchResult.headroomHours,
            overall: searchResult.finalCase?.overall ?? null,
          }
        : null,
    };
    triggerBlobDownload(
      JSON.stringify(payload, null, 2),
      'application/json',
      `Queue_Sim_State_${timestampFileSuffix()}.json`
    );
  };

  const handleImportJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (parsed.config) {
          setCfg(mergeConfig(parsed.config));
        }
        if (parsed.rawCsv) {
          setRawCsv(parsed.rawCsv);
          setFileName(parsed.fileName || 'imported_state.csv');
        }
        if (parsed.mapping) setMapping(parsed.mapping);
        if (parsed.selectedSegment) setSelectedSegment(parsed.selectedSegment);
        setSearchResult(null);
        setErrorBanner(null);
      } catch (e: any) {
        setErrorBanner(`Failed to import JSON: ${e?.message || 'Invalid JSON file'}`);
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmReset = () => {
    setResetModalOpen(false);
    setCfg(cloneConfig(DEFAULT_CONFIG));
    setFileName('');
    setRawCsv(null);
    setMapping({ date: '', interval: '', vol: '', aht: '', segment: '' });
    setSelectedSegment('__ALL__');
    setSearchResult(null);
    setCompareResult(null);
    setAgentResult(null);
    setStaffingCsvText('');
    setErrorBanner(null);
    setActivePage('demand_upload');
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const handleNavigate = (page: NavPage) => {
    if (page !== 'params_inspector') {
      setPrevNonInspectorPage(page);
    }
    setActivePage(page);
  };

  const handleToggleInspector = () => {
    if (activePage === 'params_inspector') {
      setActivePage(prevNonInspectorPage);
    } else {
      setPrevNonInspectorPage(activePage);
      setActivePage('params_inspector');
    }
  };

  const [crumbGroup, crumbTitle] = PAGE_BREADCRUMBS[activePage];

  return (
    <div className="flex h-screen w-screen overflow-hidden" style={{ backgroundColor: 'var(--sq-main-bg)' }}>
      <Sidebar
        activePage={activePage}
        onNavigate={handleNavigate}
        inspectorOpen={activePage === 'params_inspector'}
        onToggleInspector={handleToggleInspector}
        hasResults={Boolean(searchResult?.finalCase)}
        hasData={Boolean(rawCsv)}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onRequestReset={() => setResetModalOpen(true)}
      />

      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Bar with Breadcrumb */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-6">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold tracking-wider text-neutral-400 uppercase">{crumbGroup}</span>
            <span className="text-neutral-300">/</span>
            <span className="font-semibold text-neutral-900">{crumbTitle}</span>
          </div>
          <div className="flex items-center gap-4 text-xs text-neutral-500">
            {demand && (
              <span className="font-mono-num">
                {fileName} · {demand.usedVolume.toLocaleString()} calls · {demand.openDays} open days
              </span>
            )}
            {searchResult?.acceptedSeats && (
              <span className="rounded bg-black px-2.5 py-1 font-mono-num text-[11px] font-bold text-white">
                {searchResult.acceptedSeats} SEATS
              </span>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 overflow-y-auto p-6">
          {errorBanner && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900">
              <div className="flex items-center gap-2">
                <IconAlert className="w-4 h-4 shrink-0 text-[var(--sq-red)]" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="font-semibold text-red-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {activePage === 'demand_upload' && (
            <UploadView
              cfg={cfg}
              fileName={fileName}
              demand={demand}
              onLoadCsvText={handleLoadCsvText}
              onLoadDemo={handleLoadDemo}
              onGoToMap={() => handleNavigate('demand_map')}
            />
          )}

          {activePage === 'demand_map' && (
            <ColumnMapView
              cfg={cfg}
              rawCsv={rawCsv}
              mapping={mapping}
              selectedSegment={selectedSegment}
              demand={demand}
              onUpdateMapping={setMapping}
              onUpdateSegment={setSelectedSegment}
              onUpdateInputCfg={(patch) => setCfg({ ...cfg, input: { ...cfg.input, ...patch } })}
            />
          )}

          {activePage === 'demand_calendar' && (
            <CalendarView
              cfg={cfg}
              demand={demand}
              onUpdateCalendar={(cal) => setCfg({ ...cfg, calendar: cal })}
            />
          )}

          {activePage === 'demand_dq' && <DqView cfg={cfg} demand={demand} />}

          {activePage === 'targets_config' && <TargetsConfigView cfg={cfg} onUpdateConfig={setCfg} />}

          {activePage === 'run_sizing' && (
            <RunSizingView
              cfg={cfg}
              demand={demand}
              running={running}
              progress={progress}
              result={searchResult}
              compareMode={compareMode}
              compareResult={compareResult}
              onToggleCompareMode={setCompareMode}
              onStartRun={handleStartRun}
              onCancelRun={handleCancelRun}
              onViewResults={() => handleNavigate('results_kpi')}
            />
          )}

          {activePage === 'agent_sim' && (
            <AgentSimView
              cfg={cfg}
              demand={demand}
              running={agentRunning}
              progress={agentProgress}
              result={agentResult}
              staffingCsvText={staffingCsvText}
              onUpdateStaffingCsv={setStaffingCsvText}
              onUpdateConfig={setCfg}
              onRunAgentSim={(parsedCurve: ParsedStaffingCurve | null) => {
                if (!demand || !demand.valid) return;
                setErrorBanner(null);
                setAgentRunning(true);
                setAgentProgress(null);
                const opts =
                  cfg.agentSim.staffingInputType === 'per_interval_csv' && parsedCurve?.valid
                    ? {
                        overrideCoverageByWindow: parsedCurve.floorSeatsByWindow,
                        uploadedRosteredHeadcount: parsedCurve.rosteredHeadcountByWindow,
                        onProgress: (p: AgentSearchProgress) => setAgentProgress(p),
                      }
                    : {
                        uploadedRosteredHeadcount: parsedCurve?.valid
                          ? parsedCurve.rosteredHeadcountByWindow
                          : undefined,
                        onProgress: (p: AgentSearchProgress) => setAgentProgress(p),
                      };
                agentJobRef.current = startAgentSimJob(
                  demand,
                  cfg,
                  opts,
                  (res) => {
                    setAgentRunning(false);
                    setAgentProgress(null);
                    setAgentResult(res);
                    if (res.infeasibleReason) {
                      setErrorBanner(res.infeasibleReason);
                    }
                  },
                  (err) => {
                    setAgentRunning(false);
                    setAgentProgress(null);
                    setErrorBanner(err);
                  }
                );
              }}
              onCancelAgentSim={() => {
                agentJobRef.current?.cancel();
                setAgentRunning(false);
                setAgentProgress(null);
              }}
            />
          )}

          {activePage.startsWith('results_') && (
            <ResultsView
              subPage={activePage}
              cfg={cfg}
              demand={demand}
              searchResult={searchResult}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'erlang_validation' && (
            <ErlangValidationView
              cfg={cfg}
              onUpdateValidation={(patch) => setCfg({ ...cfg, validation: { ...cfg.validation, ...patch } })}
            />
          )}

          {activePage === 'uat_benchmark' && <UatView cfg={cfg} />}

          {activePage === 'params_inspector' && <ParamsInspectorView cfg={cfg} onUpdateConfig={setCfg} />}
        </main>
      </div>

      <ConfirmModal
        open={resetModalOpen}
        title="Reset All Data & Parameters?"
        message="This will clear the uploaded CSV, simulation results, and restore all CONFIG parameters to their factory defaults."
        confirmLabel="Reset Everything"
        onConfirm={handleConfirmReset}
        onCancel={() => setResetModalOpen(false)}
      />
    </div>
  );
}
