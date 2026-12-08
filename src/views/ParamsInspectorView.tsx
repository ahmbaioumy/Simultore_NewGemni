// Section 0, 1, 9A, 12A: Params & Logic Inspector (displays & edits entire CONFIG + exact KPI definitions)
import React from 'react';
import { DataTable, TableColumnDef } from '../components/DataTable';
import { AppConfig, DEFAULT_CONFIG, cloneConfig } from '../engine/config';

export const ParamsInspectorView: React.FC<{
  cfg: AppConfig;
  onUpdateConfig: (next: AppConfig) => void;
}> = ({ cfg, onUpdateConfig }) => {
  const [jsonText, setJsonText] = React.useState(() => JSON.stringify(cfg, null, 2));
  const [parseError, setParseError] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState(false);

  React.useEffect(() => {
    setJsonText(JSON.stringify(cfg, null, 2));
  }, [cfg]);

  const handleApplyJson = () => {
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.slotMinutes !== 'number') {
        setParseError('Invalid CONFIG object: missing slotMinutes or root structure.');
        return;
      }
      setParseError(null);
      onUpdateConfig(parsed as AppConfig);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } catch (e: any) {
      setParseError(e?.message || 'Invalid JSON syntax.');
    }
  };

  const kpiCols: TableColumnDef[] = [
    { key: 'name', label: 'KPI', type: 'string' },
    { key: 'formula', label: 'Exact Definition', type: 'string' },
    { key: 'bucketing', label: 'Bucketing Rule', type: 'string' },
  ];

  return (
    <div className="space-y-6">
      {/* Quick Theme & Core Config Overrides */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">Params &amp; Logic Inspector (Single CONFIG Source)</h2>
            <p className="text-xs text-neutral-500">
              Every business value, threshold, alias list, seed, replication count, palette CSS variable, and UAT benchmark lives inside CONFIG.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onUpdateConfig(cloneConfig(DEFAULT_CONFIG))}
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Reset CONFIG to Defaults
            </button>
          </div>
        </div>

        {/* Core Structural & Theme Variables */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6 border-t border-neutral-200 pt-4">
          <div>
            <span className="mb-1 block text-[11px] font-medium text-neutral-600">Slot Length (min)</span>
            <input
              type="number"
              min="5"
              max="60"
              value={cfg.slotMinutes}
              onChange={(e) => onUpdateConfig({ ...cfg, slotMinutes: Math.max(5, Number(e.target.value)) })}
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 font-mono-num text-xs"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-neutral-600">Ascent 1st Offset</span>
            <input
              type="number"
              value={cfg.sim.ascentFirstOffset}
              onChange={(e) => onUpdateConfig({ ...cfg, sim: { ...cfg.sim, ascentFirstOffset: Number(e.target.value) } })}
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 font-mono-num text-xs"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-neutral-600">Ascent Increment</span>
            <input
              type="number"
              value={cfg.sim.ascentIncrement}
              onChange={(e) => onUpdateConfig({ ...cfg, sim: { ...cfg.sim, ascentIncrement: Number(e.target.value) } })}
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 font-mono-num text-xs"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-neutral-600">Verify Lower Steps</span>
            <input
              type="number"
              value={cfg.sim.verifyLowerSteps}
              onChange={(e) => onUpdateConfig({ ...cfg, sim: { ...cfg.sim, verifyLowerSteps: Number(e.target.value) } })}
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 font-mono-num text-xs"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-neutral-600">Accent Red (Theme)</span>
            <input
              type="text"
              value={cfg.theme.accentRed}
              onChange={(e) => onUpdateConfig({ ...cfg, theme: { ...cfg.theme, accentRed: e.target.value } })}
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 font-mono-num text-xs"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-neutral-600">Sidebar Bg (Theme)</span>
            <input
              type="text"
              value={cfg.theme.sidebarBg}
              onChange={(e) => onUpdateConfig({ ...cfg, theme: { ...cfg.theme, sidebarBg: e.target.value } })}
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 font-mono-num text-xs"
            />
          </div>
        </div>
      </div>

      {/* Section 9A: Exact KPI Definitions Table */}
      <DataTable
        title="Section 9A — Exact KPI Definitions & Bucketing Rules"
        sheetName="KPI Definitions"
        filePrefix="kpi_definitions"
        columns={kpiCols}
        rows={cfg.kpiDefinitions}
        pageSize={25}
      />

      {/* Full Live CONFIG JSON Editor */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">Full CONFIG &amp; UAT_BENCHMARK JSON Editor</h3>
            <p className="text-xs text-neutral-500">Edit any alias list, UAT benchmark expectation, tolerance, or simulation parameter directly.</p>
          </div>
          <div className="flex items-center gap-2">
            {savedNotice && <span className="rounded bg-black px-2 py-1 text-[11px] font-semibold text-white">Applied</span>}
            <button
              type="button"
              onClick={handleApplyJson}
              className="rounded-md bg-[var(--sq-red)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)]"
            >
              Apply CONFIG JSON
            </button>
          </div>
        </div>
        {parseError && (
          <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">{parseError}</div>
        )}
        <textarea
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          spellCheck={false}
          className="h-96 w-full rounded-lg border border-neutral-300 bg-neutral-950 p-4 font-mono text-xs text-neutral-100 focus:border-[var(--sq-red)] focus:outline-none"
        />
      </div>
    </div>
  );
};
