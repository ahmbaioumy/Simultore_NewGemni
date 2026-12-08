// Section 2 Views: Upload, Column Map, Business Calendar, Data Quality (DQ)
import React from 'react';
import { DataTable, TableColumnDef } from '../components/DataTable';
import { IconAlert, IconUploadCloud } from '../components/Icons';
import { AppConfig, DemoDatasetSpec } from '../engine/config';
import {
  ColumnMapping,
  DqIssue,
  ParsedRawCsv,
  ProcessedDemand,
  generateTemplateCsv,
  parseTimeHHMM,
} from '../engine/csvCalendar';
import { timestampFileSuffix, triggerBlobDownload } from '../engine/xlsxBuilder';

export const UploadView: React.FC<{
  cfg: AppConfig;
  fileName: string;
  demand: ProcessedDemand | null;
  onLoadCsvText: (name: string, text: string) => void;
  onLoadDemo: (spec: DemoDatasetSpec) => void;
  onGoToMap: () => void;
}> = ({ cfg, fileName, demand, onLoadCsvText, onLoadDemo, onGoToMap }) => {
  const [dragging, setDragging] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      onLoadCsvText(file.name, String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6">
      {/* Main Upload Card */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
            dragging ? 'border-[var(--sq-red)] bg-red-50/40' : 'border-neutral-300 bg-neutral-50/40'
          }`}
        >
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-[var(--sq-red)]">
            <IconUploadCloud className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-neutral-900">
            Drag and drop your {cfg.slotMinutes}-minute demand CSV here
          </h2>
          <p className="mt-1 text-xs text-neutral-500">
            Supports comma, semicolon, tab or pipe delimited files
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="rounded-md bg-[#0a0a0a] px-5 py-2.5 text-xs font-semibold text-white hover:bg-neutral-800 transition-colors"
            >
              Browse Files on Computer
            </button>
            <button
              type="button"
              onClick={() => {
                const csv = generateTemplateCsv(cfg);
                triggerBlobDownload(csv, 'text/csv;charset=utf-8;', `Queue_Sim_Template_${timestampFileSuffix()}.csv`);
              }}
              className="text-xs font-medium text-neutral-700 underline hover:text-[var(--sq-red)]"
            >
              Download CSV template
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.txt,.tsv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = '';
              }}
            />
          </div>

          {fileName && demand && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-4 rounded-lg border border-neutral-200 bg-white px-4 py-2.5 text-xs">
              <span className="font-semibold text-neutral-900">{fileName}</span>
              <span className="text-neutral-400">·</span>
              <span className="font-mono-num text-neutral-700">{demand.totalRowsRead.toLocaleString()} rows read</span>
              <span className="text-neutral-400">·</span>
              <span className="font-mono-num text-neutral-700">{demand.usedVolume.toLocaleString()} in-window calls</span>
              <span className="text-neutral-400">·</span>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                  demand.valid ? 'bg-black text-white' : 'bg-[var(--sq-red)] text-white'
                }`}
              >
                {demand.valid ? 'READY' : 'CHECK DQ / CALENDAR'}
              </span>
              <button
                type="button"
                onClick={onGoToMap}
                className="font-semibold text-[var(--sq-red)] hover:underline"
              >
                Inspect Column Map →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Instant Load Demo Datasets */}
      <div>
        <div className="mb-3 text-[11px] font-semibold tracking-[0.12em] text-neutral-500 uppercase">
          INSTANT LOAD DEMO DATASETS
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {cfg.demoDatasets.map((spec) => (
            <button
              key={spec.id}
              type="button"
              onClick={() => onLoadDemo(spec)}
              className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-neutral-900 hover:shadow-sm transition-all"
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="rounded bg-neutral-900 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white">
                    {spec.badge}
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--sq-red)]">Load →</span>
                </div>
                <div className="text-sm font-semibold text-neutral-900">{spec.title}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-500">{spec.subtitle}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export const ColumnMapView: React.FC<{
  cfg: AppConfig;
  rawCsv: ParsedRawCsv | null;
  mapping: ColumnMapping;
  selectedSegment: string;
  demand: ProcessedDemand | null;
  onUpdateMapping: (m: ColumnMapping) => void;
  onUpdateSegment: (seg: string) => void;
  onUpdateInputCfg: (patch: Partial<AppConfig['input']>) => void;
}> = ({ cfg, rawCsv, mapping, selectedSegment, demand, onUpdateMapping, onUpdateSegment, onUpdateInputCfg }) => {
  if (!rawCsv) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500">
        Upload a CSV file or load a demo dataset first.
      </div>
    );
  }

  const previewCols: TableColumnDef[] = rawCsv.headers.map((h) => ({
    key: h,
    label: h,
    type: 'string',
  }));
  const previewRows = rawCsv.rows.slice(0, cfg.input.previewRowLimit).map((r) => {
    const obj: Record<string, any> = {};
    rawCsv.headers.forEach((h, i) => {
      obj[h] = r[i] ?? '';
    });
    return obj;
  });

  const fieldRow = (key: keyof ColumnMapping, label: string, required: boolean) => (
    <div>
      <label className="mb-1 block text-xs font-medium text-neutral-700">
        {label} {required && <span className="text-[var(--sq-red)]">*</span>}
      </label>
      <select
        value={mapping[key]}
        onChange={(e) => onUpdateMapping({ ...mapping, [key]: e.target.value })}
        className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
      >
        <option value="">{required ? '-- Select column --' : '-- None / Not present --'}</option>
        {rawCsv.headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">Column Mapping &amp; Input Parsing</h2>
            <p className="text-xs text-neutral-500">
              Detected delimiter: <span className="font-mono-num font-semibold text-neutral-800">{rawCsv.delimiter === '\t' ? 'TAB' : rawCsv.delimiter}</span> · {rawCsv.headers.length} columns · {rawCsv.rows.length.toLocaleString()} rows
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {fieldRow('date', 'Date', true)}
          {fieldRow('interval', 'Interval', true)}
          {fieldRow('vol', 'Volume (Calls)', true)}
          {fieldRow('aht', 'AHT', true)}
          {fieldRow('segment', 'Segment (Optional)', false)}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-neutral-200 pt-5 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">Date Format</label>
            <select
              value={cfg.input.dateFormat}
              onChange={(e) => onUpdateInputCfg({ dateFormat: e.target.value as any })}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900"
            >
              {cfg.input.dateFormatOptions.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">AHT Unit</label>
            <select
              value={cfg.input.ahtUnit}
              onChange={(e) => onUpdateInputCfg({ ahtUnit: e.target.value as any })}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900"
            >
              <option value="seconds">Seconds</option>
              <option value="minutes">Minutes</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">Duplicate Policy</label>
            <select
              value={cfg.input.duplicatePolicy}
              onChange={(e) => onUpdateInputCfg({ duplicatePolicy: e.target.value as any })}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900"
            >
              <option value="sum">Sum Vol &amp; Weighted AHT</option>
              <option value="keep_last">Keep Last Row</option>
              <option value="error">Flag as DQ Error</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">Segment Filter (Single Queue)</label>
            <select
              value={selectedSegment}
              disabled={!demand || demand.availableSegments.length <= 1}
              onChange={(e) => onUpdateSegment(e.target.value)}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 disabled:bg-neutral-100"
            >
              <option value="__ALL__">All merged (single queue)</option>
              {(demand?.availableSegments || []).map((seg) => (
                <option key={seg} value={seg}>
                  {seg}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end pb-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-neutral-700">
              <input
                type="checkbox"
                checked={cfg.input.allowExcelSerialDate}
                onChange={(e) => onUpdateInputCfg({ allowExcelSerialDate: e.target.checked })}
                className="accent-[var(--sq-red)]"
              />
              Allow Excel serial dates
            </label>
          </div>
        </div>
      </div>

      <DataTable
        title={`Raw CSV Preview (first ${previewRows.length} rows)`}
        sheetName="CSV Preview"
        filePrefix="csv_preview"
        columns={previewCols}
        rows={previewRows}
        pageSize={cfg.sim.tablePageSize}
      />
    </div>
  );
};

export const CalendarView: React.FC<{
  cfg: AppConfig;
  demand: ProcessedDemand | null;
  onUpdateCalendar: (cal: AppConfig['calendar']) => void;
}> = ({ cfg, demand, onUpdateCalendar }) => {
  const slotMin = cfg.slotMinutes;

  const setPreset = (preset: '24_7' | 'mon_fri_8_20' | 'overnight') => {
    const next = cfg.calendar.weekdays.map((w) => {
      if (preset === '24_7') return { ...w, open: true, openTime: '00:00', closeTime: '24:00' };
      if (preset === 'mon_fri_8_20') {
        const isMf = w.weekday >= 1 && w.weekday <= 5;
        return { ...w, open: isMf, openTime: '08:00', closeTime: '20:00' };
      }
      return { ...w, open: true, openTime: '22:00', closeTime: '06:00' };
    });
    onUpdateCalendar({ ...cfg.calendar, weekdays: next });
  };

  const updateDay = (weekday: number, patch: Partial<AppConfig['calendar']['weekdays'][number]>) => {
    onUpdateCalendar({
      ...cfg.calendar,
      weekdays: cfg.calendar.weekdays.map((w) => (w.weekday === weekday ? { ...w, ...patch } : w)),
    });
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">Business Calendar &amp; Window Rules</h2>
            <p className="text-xs text-neutral-500">
              Times must align to {slotMin}-minute boundaries. Close at or before open (e.g. 22:00 to 06:00) creates an overnight window belonging to its opening date.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setPreset('24_7')} className="rounded border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-50">
              24/7 All Days
            </button>
            <button type="button" onClick={() => setPreset('mon_fri_8_20')} className="rounded border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-50">
              Mon–Fri 08:00–20:00
            </button>
            <button type="button" onClick={() => setPreset('overnight')} className="rounded border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-50">
              Overnight 22:00–06:00
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-900 text-white">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Weekday</th>
                <th className="px-4 py-2.5 font-semibold">Open</th>
                <th className="px-4 py-2.5 font-semibold">Open Time</th>
                <th className="px-4 py-2.5 font-semibold">Close Time</th>
                <th className="px-4 py-2.5 font-semibold">Window Length &amp; Mode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {cfg.calendar.weekdays.map((w) => {
                const om = parseTimeHHMM(w.openTime, false);
                const cm = parseTimeHHMM(w.closeTime, true);
                const aligned = om !== null && cm !== null && om % slotMin === 0 && cm % slotMin === 0;
                const overnight = om !== null && cm !== null && cm <= om;
                const mins = om !== null && cm !== null ? (overnight ? cm + 1440 - om : cm - om) : 0;
                return (
                  <tr key={w.weekday} className={w.open ? 'bg-white' : 'bg-neutral-50 text-neutral-400'}>
                    <td className="px-4 py-2.5 font-medium text-neutral-900">{w.label}</td>
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={w.open}
                        onChange={(e) => updateDay(w.weekday, { open: e.target.checked })}
                        className="h-4 w-4 accent-[var(--sq-red)]"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <input
                        type="text"
                        value={w.openTime}
                        disabled={!w.open}
                        onChange={(e) => updateDay(w.weekday, { openTime: e.target.value })}
                        className="w-24 rounded border border-neutral-300 px-2.5 py-1 font-mono-num text-xs text-neutral-900 disabled:bg-neutral-100"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <input
                        type="text"
                        value={w.closeTime}
                        disabled={!w.open}
                        onChange={(e) => updateDay(w.weekday, { closeTime: e.target.value })}
                        className="w-24 rounded border border-neutral-300 px-2.5 py-1 font-mono-num text-xs text-neutral-900 disabled:bg-neutral-100"
                      />
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {!w.open ? (
                        <span className="rounded bg-neutral-200 px-2 py-0.5 text-[11px] font-medium text-neutral-700">Closed</span>
                      ) : !aligned ? (
                        <span className="rounded bg-[var(--sq-red)] px-2 py-0.5 text-[11px] font-semibold text-white">
                          Invalid / Not {slotMin}m aligned
                        </span>
                      ) : (
                        <span className="font-mono-num text-neutral-700">
                          {(mins / 60).toFixed(1)}h {overnight ? '· Overnight window' : cm === 1440 && om === 0 ? '· 24/7' : ''}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-neutral-200 pt-4 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-medium text-neutral-700">Open Days Counting Rule (for N0):</span>
            <select
              value={cfg.calendar.openDaysMode}
              onChange={(e) => onUpdateCalendar({ ...cfg.calendar, openDaysMode: e.target.value as any })}
              className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-900"
            >
              <option value="calendar_span">All open weekdays from first to last file date</option>
              <option value="dates_with_volume">Only open dates that have volume</option>
            </select>
          </div>
          {demand && (
            <div className="font-mono-num text-neutral-700">
              Active open windows: <strong>{demand.openDays}</strong> · In-window volume: <strong>{demand.usedVolume.toLocaleString()}</strong>
            </div>
          )}
        </div>

        <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-neutral-900">
              <input
                type="checkbox"
                checked={cfg.calendar.minCoverageEnabled}
                onChange={(e) =>
                  onUpdateCalendar({ ...cfg.calendar, minCoverageEnabled: e.target.checked })
                }
                className="h-4 w-4 accent-[var(--sq-red)]"
              />
              Enforce Minimum Business-Window Coverage Floor (keep X seats even at zero workload)
            </label>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium text-neutral-700 whitespace-nowrap">Min Seats (X):</span>
              <input
                type="number"
                min="1"
                max={cfg.seats.maxSeatsCap}
                disabled={!cfg.calendar.minCoverageEnabled}
                value={cfg.calendar.minCoverageSeats}
                onChange={(e) =>
                  onUpdateCalendar({
                    ...cfg.calendar,
                    minCoverageSeats: Math.max(1, Math.round(Number(e.target.value) || 1)),
                  })
                }
                className="w-20 rounded border border-neutral-300 bg-white px-2.5 py-1 font-mono-num text-xs text-neutral-900 disabled:bg-neutral-100 disabled:text-neutral-400"
              />
            </div>
          </div>
          <p className="mt-1.5 text-[11px] text-neutral-500">
            When ON, both Simple Mode (Run Sizing) and Agent Simulator keep at least {Math.max(1, Math.round(cfg.calendar.minCoverageSeats))} staffed seat(s) in every open interval across active business hours, including zero-volume slots or zero-workload windows. When OFF, simulations match standard workload-only sizing.
          </p>
        </div>
      </div>
    </div>
  );
};

export const DqView: React.FC<{
  cfg: AppConfig;
  demand: ProcessedDemand | null;
}> = ({ cfg, demand }) => {
  if (!demand) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500">
        Upload a CSV file or load a demo dataset to inspect Data Quality.
      </div>
    );
  }

  const excludedTotal = demand.excludedVolumeClosed + demand.excludedVolumeOutside;
  const reconOk = Math.abs(demand.fileVolume - (demand.usedVolume + excludedTotal)) < 1e-6;

  const cols: TableColumnDef<DqIssue>[] = [
    { key: 'rowNumber', label: 'CSV Row', type: 'number', render: (r) => (r.rowNumber === 0 ? '—' : r.rowNumber) },
    { key: 'rule', label: 'Rule', type: 'string' },
    { key: 'detail', label: 'Detail', type: 'string' },
    {
      key: 'action',
      label: 'Action',
      type: 'string',
      render: (r) => {
        const isErr = r.action.startsWith('Error');
        const isExcl = r.action.startsWith('Excluded');
        return (
          <span
            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
              isErr ? 'bg-[var(--sq-red)] text-white' : isExcl ? 'bg-amber-100 text-amber-900 border border-amber-300' : 'bg-neutral-900 text-white'
            }`}
          >
            {r.action}
          </span>
        );
      },
    },
    { key: 'volume', label: 'Volume', type: 'number' },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Totals */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
        {[
          ['Rows Read', demand.totalRowsRead.toLocaleString()],
          ['Rows Used', demand.rowsUsed.toLocaleString()],
          ['Rows Errored', demand.rowsErrored.toLocaleString()],
          ['File Volume', demand.fileVolume.toLocaleString()],
          ['Used Volume', demand.usedVolume.toLocaleString()],
          ['Excluded Volume', excludedTotal.toLocaleString()],
          ['Workload Hours', demand.totalWorkloadHours.toFixed(2)],
        ].map(([label, val]) => (
          <div key={label} className="rounded-lg border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] font-medium text-neutral-500">{label}</div>
            <div className="mt-1 font-mono-num text-lg font-bold text-neutral-900">{val}</div>
          </div>
        ))}
      </div>

      {/* Reconciliation Equation */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
          reconOk ? 'border-neutral-300 bg-white text-neutral-900' : 'border-red-300 bg-red-50 text-red-900'
        }`}
      >
        <div className="flex items-center gap-2 font-mono-num">
          <IconAlert className="w-4 h-4 text-[var(--sq-red)]" />
          <span>
            Volume Reconciliation: File ({demand.fileVolume.toLocaleString()}) = Used ({demand.usedVolume.toLocaleString()}) + Closed Day ({demand.excludedVolumeClosed.toLocaleString()}) + Outside Window ({demand.excludedVolumeOutside.toLocaleString()})
          </span>
        </div>
        <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${reconOk ? 'bg-black text-white' : 'bg-[var(--sq-red)] text-white'}`}>
          {reconOk ? 'BALANCED' : 'MISMATCH'}
        </span>
      </div>

      <DataTable
        title={`Data Quality Audit Log (${demand.dqIssues.length} entries)`}
        sheetName="Data Quality"
        filePrefix="dq_issues"
        columns={cols}
        rows={demand.dqIssues}
        pageSize={cfg.sim.tablePageSize}
      />
    </div>
  );
};
