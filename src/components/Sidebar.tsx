import React from 'react';
import {
  IconBarChart,
  IconCheckShield,
  IconChevron,
  IconCode,
  IconDatabase,
  IconDownload,
  IconPlay,
  IconSliders,
} from './Icons';

export type NavPage =
  | 'demand_upload'
  | 'demand_map'
  | 'demand_calendar'
  | 'demand_dq'
  | 'targets_config'
  | 'run_sizing'
  | 'agent_sim'
  | 'results_kpi'
  | 'results_search'
  | 'results_day'
  | 'results_interval'
  | 'results_roster'
  | 'results_seat_summary'
  | 'results_grid'
  | 'results_replications'
  | 'results_trace'
  | 'results_reconciliation'
  | 'results_analytic'
  | 'results_export'
  | 'erlang_validation'
  | 'uat_benchmark'
  | 'params_inspector';

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  hasResults: boolean;
  hasData: boolean;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onRequestReset: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onNavigate,
  inspectorOpen,
  onToggleInspector,
  hasResults,
  hasData,
  onExportJson,
  onImportJson,
  onRequestReset,
}) => {
  const [demandExpanded, setDemandExpanded] = React.useState(true);
  const [resultsExpanded, setResultsExpanded] = React.useState(true);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const isDemandActive = activePage.startsWith('demand_');
  const isResultsActive = activePage.startsWith('results_');

  const subBtnCls = (page: NavPage, disabled = false) =>
    `w-full flex items-center justify-between rounded px-3 py-1.5 text-left text-xs transition-colors whitespace-nowrap ${
      activePage === page
        ? 'bg-[var(--sq-red)] text-white font-semibold'
        : disabled
        ? 'text-neutral-600 cursor-not-allowed'
        : 'text-neutral-400 hover:bg-neutral-900 hover:text-white'
    }`;

  const topBtnCls = (active: boolean) =>
    `w-full flex items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
      active
        ? 'bg-[var(--sq-red)] text-white font-semibold'
        : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
    }`;

  return (
    <aside
      className="flex h-screen w-64 shrink-0 flex-col border-r border-neutral-800 text-white select-none"
      style={{ backgroundColor: 'var(--sq-sidebar-bg)' }}
    >
      {/* Brand Lockup */}
      <div className="flex items-center gap-3 border-b border-neutral-800 px-4 py-4">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold tracking-tight text-white"
          style={{ backgroundColor: 'var(--sq-red)' }}
        >
          SQ
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold tracking-wide text-white truncate">QUEUE SIM</div>
          <div className="text-[10px] leading-tight text-neutral-400 truncate">
            Random-Arrival Discrete Event Simulation
          </div>
        </div>
      </div>

      {/* Navigation Tree */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        <div className="px-2 pb-2 text-[10px] font-semibold tracking-[0.14em] text-neutral-500 uppercase">
          SIZING WORKFLOW
        </div>

        {/* 1. Demand & Inflow */}
        <div>
          <button
            type="button"
            onClick={() => setDemandExpanded((v) => !v)}
            className={`w-full flex items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              isDemandActive ? 'bg-neutral-900 text-white' : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <IconDatabase className="w-4 h-4 text-neutral-400 shrink-0" />
              <span className="truncate">1. Demand &amp; Inflow</span>
            </span>
            <IconChevron open={demandExpanded} className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          </button>
          {demandExpanded && (
            <div className="mt-1 ml-3 space-y-0.5 border-l border-neutral-800 pl-2">
              <button type="button" onClick={() => onNavigate('demand_upload')} className={subBtnCls('demand_upload')}>
                Upload
              </button>
              <button
                type="button"
                disabled={!hasData}
                onClick={() => hasData && onNavigate('demand_map')}
                className={subBtnCls('demand_map', !hasData)}
              >
                Column Map
              </button>
              <button type="button" onClick={() => onNavigate('demand_calendar')} className={subBtnCls('demand_calendar')}>
                Business Calendar
              </button>
              <button
                type="button"
                disabled={!hasData}
                onClick={() => hasData && onNavigate('demand_dq')}
                className={subBtnCls('demand_dq', !hasData)}
              >
                Data Quality (DQ)
              </button>
            </div>
          )}
        </div>

        {/* 2. Targets & Config */}
        <button
          type="button"
          onClick={() => onNavigate('targets_config')}
          className={topBtnCls(activePage === 'targets_config')}
        >
          <span className="flex items-center gap-2.5 truncate">
            <IconSliders className="w-4 h-4 shrink-0 opacity-80" />
            <span className="truncate">2. Targets &amp; Config</span>
          </span>
        </button>

        {/* 3. Run Sizing */}
        <button
          type="button"
          onClick={() => onNavigate('run_sizing')}
          className={topBtnCls(activePage === 'run_sizing')}
        >
          <span className="flex items-center gap-2.5 truncate">
            <IconPlay className="w-4 h-4 shrink-0 opacity-80" />
            <span className="truncate">3. Run Sizing</span>
          </span>
        </button>

        {/* 3B. Agent & Shift Sim */}
        <button
          type="button"
          onClick={() => onNavigate('agent_sim')}
          className={topBtnCls(activePage === 'agent_sim')}
        >
          <span className="flex items-center gap-2.5 truncate">
            <IconSliders className="w-4 h-4 shrink-0 opacity-80" />
            <span className="truncate">3B. Agent &amp; Shift Sim</span>
          </span>
        </button>

        {/* 4. Results, Roster & Reports */}
        <div>
          <button
            type="button"
            onClick={() => setResultsExpanded((v) => !v)}
            className={`w-full flex items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              isResultsActive ? 'bg-neutral-900 text-white' : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <IconBarChart className="w-4 h-4 text-neutral-400 shrink-0" />
              <span className="truncate">4. Results, Roster &amp; Reports</span>
            </span>
            <IconChevron open={resultsExpanded} className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          </button>
          {resultsExpanded && (
            <div className="mt-1 ml-3 space-y-0.5 border-l border-neutral-800 pl-2">
              {[
                ['results_kpi', 'KPI Summary'],
                ['results_search', 'Search Cases'],
                ['results_day', 'By Day'],
                ['results_interval', 'By Interval'],
                ['results_roster', 'Seat Roster'],
                ['results_seat_summary', 'Seat Summary'],
                ['results_grid', 'Roster Grid'],
                ['results_replications', 'Replications'],
                ['results_trace', 'Call Trace'],
                ['results_reconciliation', 'Reconciliation'],
                ['results_analytic', 'Analytic Cross-Check'],
                ['results_export', 'Export'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  disabled={!hasResults && id !== 'results_reconciliation'}
                  onClick={() => (hasResults || id === 'results_reconciliation') && onNavigate(id as NavPage)}
                  className={subBtnCls(id as NavPage, !hasResults && id !== 'results_reconciliation')}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 5. Erlang Validation & UAT */}
        <button
          type="button"
          onClick={() => onNavigate('erlang_validation')}
          className={topBtnCls(activePage === 'erlang_validation')}
        >
          <span className="flex items-center gap-2.5 truncate">
            <IconCheckShield className="w-4 h-4 shrink-0 opacity-80" />
            <span className="truncate">5. Erlang Validation</span>
          </span>
        </button>

        <div className="ml-3 border-l border-neutral-800 pl-2">
          <button
            type="button"
            onClick={() => onNavigate('uat_benchmark')}
            className={subBtnCls('uat_benchmark')}
          >
            UAT &amp; Self-Tests
          </button>
        </div>

        {/* Separator */}
        <div className="my-3 border-t border-neutral-800" />

        {/* 6. Params & Logic Inspector */}
        <button
          type="button"
          onClick={onToggleInspector}
          className={topBtnCls(activePage === 'params_inspector')}
        >
          <span className="flex items-center gap-2.5 truncate">
            <IconCode className="w-4 h-4 shrink-0 opacity-80" />
            <span className="truncate">Params &amp; Logic Inspector</span>
          </span>
          <span
            className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
              inspectorOpen ? 'bg-white text-black' : 'bg-neutral-800 text-neutral-400'
            }`}
          >
            {inspectorOpen ? 'ON' : 'OFF'}
          </span>
        </button>
      </nav>

      {/* Footer */}
      <div className="border-t border-neutral-800 p-3 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onExportJson}
            className="flex items-center justify-center gap-1.5 rounded border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 hover:bg-neutral-800 whitespace-nowrap"
          >
            <IconDownload className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 hover:bg-neutral-800 whitespace-nowrap"
          >
            Import JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportJson(f);
              e.target.value = '';
            }}
          />
        </div>
        <button
          type="button"
          onClick={onRequestReset}
          className="w-full rounded border border-[var(--sq-red)] px-3 py-1.5 text-[11px] font-medium text-[var(--sq-red)] hover:bg-[var(--sq-red)] hover:text-white transition-colors whitespace-nowrap"
        >
          Reset All Data &amp; Params
        </button>
        {typeof window !== 'undefined' && window.location.protocol !== 'file:' ? (
          <a
            href="/Queue_Simulator.html"
            download="Queue_Simulator.html"
            className="flex w-full items-center justify-center gap-1.5 rounded border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 hover:bg-neutral-800 whitespace-nowrap"
          >
            <IconDownload className="w-3.5 h-3.5" />
            Download Offline HTML
          </a>
        ) : (
          <div className="pt-0.5 text-center font-mono text-[10px] text-neutral-500">
            Running Offline Single HTML
          </div>
        )}
      </div>
    </aside>
  );
};
