// Sections 10, 12, 12A: Erlang Validation View & UAT Trust Benchmark + Self-Tests View
import React from 'react';
import { DataTable, TableColumnDef } from '../components/DataTable';
import { IconCheckShield, IconPlay } from '../components/Icons';
import { AppConfig } from '../engine/config';
import { SelfTestResult, runAllSelfTests } from '../engine/selfTests';
import { StationaryValidationResult } from '../engine/simulator';
import { UatBenchmarkReport, UatGateRow, runUatBenchmark } from '../engine/uatBenchmark';
import { startValidationJob } from '../engine/workerBridge';

export const ErlangValidationView: React.FC<{
  cfg: AppConfig;
  onUpdateValidation: (patch: Partial<AppConfig['validation']>) => void;
}> = ({ cfg, onUpdateValidation }) => {
  const v = cfg.validation;
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [poissonRes, setPoissonRes] = React.useState<StationaryValidationResult | null>(null);
  const [randomRes, setRandomRes] = React.useState<StationaryValidationResult | null>(null);
  const jobRef = React.useRef<{ cancel: () => void } | null>(null);

  const handleRun = () => {
    setError(null);
    setRunning(true);
    jobRef.current = startValidationJob(
      {
        callsPer30: v.callsPer30,
        ahtSec: v.ahtSec,
        seats: v.seats,
        T: v.slaThresholdSec,
        patienceMode: v.patienceMode,
        patienceSec: v.patienceSec,
        horizonHours: v.horizonHours,
        warmupHours: v.warmupHours,
        replications: v.replications,
        seed: v.seed,
        slotMinutes: cfg.slotMinutes,
        confidenceLevel: cfg.sim.confidenceLevel,
      },
      (p, r) => {
        setPoissonRes(p);
        setRandomRes(r);
        setRunning(false);
      },
      (err) => {
        setError(err);
        setRunning(false);
      }
    );
  };

  const inputCls =
    'w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 font-mono-num text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none';

  const comparisonRows = React.useMemo(() => {
    if (!poissonRes || !randomRes) return [];
    const buildMetricRows = (res: StationaryValidationResult, isPoisson: boolean) => {
      const tolPt = v.tolerancePctPt;
      const inCi = (stat: { ciLow: number; ciHigh: number }, target: number) =>
        target >= stat.ciLow && target <= stat.ciHigh;

      const out = [
        {
          mode: isPoisson ? 'Poisson count (Erlang parity)' : 'Random fixed-count (Expected, not an error)',
          metric: 'SLA %',
          formula: res.erlangSLPct.toFixed(2) + '%',
          simulated: res.simSL.mean.toFixed(2) + '%',
          ci: `[${res.simSL.ciLow.toFixed(2)}%, ${res.simSL.ciHigh.toFixed(2)}%]`,
          diff: (res.simSL.mean - res.erlangSLPct).toFixed(2) + ' pt',
          inCi: isPoisson ? (inCi(res.simSL, res.erlangSLPct) ? 'YES' : 'NO') : 'Expected gap',
          status: isPoisson
            ? Math.abs(res.simSL.mean - res.erlangSLPct) <= tolPt
              ? 'PASS'
              : 'FAIL'
            : 'Expected, not an error',
        },
        {
          mode: isPoisson ? 'Poisson count (Erlang parity)' : 'Random fixed-count (Expected, not an error)',
          metric: 'Pw (Prob of waiting) %',
          formula: res.erlangPwPct.toFixed(2) + '%',
          simulated: res.simPw.mean.toFixed(2) + '%',
          ci: `[${res.simPw.ciLow.toFixed(2)}%, ${res.simPw.ciHigh.toFixed(2)}%]`,
          diff: (res.simPw.mean - res.erlangPwPct).toFixed(2) + ' pt',
          inCi: isPoisson ? (inCi(res.simPw, res.erlangPwPct) ? 'YES' : 'NO') : 'Expected gap',
          status: isPoisson
            ? Math.abs(res.simPw.mean - res.erlangPwPct) <= tolPt
              ? 'PASS'
              : 'FAIL'
            : 'Expected, not an error',
        },
        {
          mode: isPoisson ? 'Poisson count (Erlang parity)' : 'Random fixed-count (Expected, not an error)',
          metric: 'ASA (all calls, s)',
          formula: isFinite(res.erlangASASec) ? res.erlangASASec.toFixed(2) + ' s' : 'Inf',
          simulated: res.simASA.mean.toFixed(2) + ' s',
          ci: `[${res.simASA.ciLow.toFixed(2)}, ${res.simASA.ciHigh.toFixed(2)}]`,
          diff: isFinite(res.erlangASASec)
            ? (((res.simASA.mean - res.erlangASASec) / res.erlangASASec) * 100).toFixed(2) + '%'
            : '—',
          inCi: isPoisson ? (inCi(res.simASA, res.erlangASASec) ? 'YES' : 'NO') : 'Expected gap',
          status: isPoisson
            ? isFinite(res.erlangASASec) &&
              (Math.abs(res.simASA.mean - res.erlangASASec) / res.erlangASASec) * 100 <= v.asaTolerancePct
              ? 'PASS'
              : 'FAIL'
            : 'Expected, not an error',
        },
      ];

      if (res.patienceMode === 'exponential') {
        out.push({
          mode: isPoisson ? 'Poisson count (Erlang A parity)' : 'Random fixed-count (Expected, not an error)',
          metric: 'Abandon % (Erlang A)',
          formula: res.erlangAbandonPct.toFixed(2) + '%',
          simulated: res.simAbandon.mean.toFixed(2) + '%',
          ci: `[${res.simAbandon.ciLow.toFixed(2)}%, ${res.simAbandon.ciHigh.toFixed(2)}%]`,
          diff: (res.simAbandon.mean - res.erlangAbandonPct).toFixed(2) + ' pt',
          inCi: isPoisson ? (inCi(res.simAbandon, res.erlangAbandonPct) ? 'YES' : 'NO') : 'Expected gap',
          status: isPoisson
            ? Math.abs(res.simAbandon.mean - res.erlangAbandonPct) <= v.abandonTolerancePctPt
              ? 'PASS'
              : 'FAIL'
            : 'Expected, not an error',
        });
      }
      return out;
    };

    return [...buildMetricRows(poissonRes, true), ...buildMetricRows(randomRes, false)];
  }, [poissonRes, randomRes, v]);

  const cols: TableColumnDef[] = [
    { key: 'mode', label: 'Arrival Mode', type: 'string' },
    { key: 'metric', label: 'Metric', type: 'string' },
    { key: 'formula', label: 'Exact Erlang', type: 'string' },
    { key: 'simulated', label: 'Simulated Mean', type: 'string' },
    { key: 'ci', label: 'Simulation CI', type: 'string' },
    { key: 'diff', label: 'Difference', type: 'string' },
    { key: 'inCi', label: 'Formula in CI', type: 'string' },
    {
      key: 'status',
      label: 'Status',
      type: 'string',
      render: (r) => (
        <span
          className={`rounded px-2 py-0.5 text-[10px] font-bold ${
            r.status === 'PASS'
              ? 'bg-black text-white'
              : r.status === 'FAIL'
              ? 'bg-[var(--sq-red)] text-white'
              : 'bg-amber-100 text-amber-900 border border-amber-300'
          }`}
        >
          {r.status}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">Stationary Erlang C / A Validation</h2>
            <p className="text-xs text-neutral-500">
              Simulates a constant-rate stationary queue (seats always on, warm-up discarded) in Poisson-count mode (exact Erlang parity) and fixed-count Random mode (expected lower variance).
            </p>
          </div>
          {running ? (
            <button
              type="button"
              onClick={() => {
                jobRef.current?.cancel();
                setRunning(false);
              }}
              className="rounded-md border border-[var(--sq-red)] px-4 py-2 text-xs font-semibold text-[var(--sq-red)]"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRun}
              className="flex items-center gap-2 rounded-md bg-[var(--sq-red)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)]"
            >
              <IconPlay className="w-4 h-4" />
              Run Stationary Validation
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Calls / {cfg.slotMinutes} min</span>
            <input type="number" value={v.callsPer30} onChange={(e) => onUpdateValidation({ callsPer30: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">AHT (s)</span>
            <input type="number" value={v.ahtSec} onChange={(e) => onUpdateValidation({ ahtSec: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Seats</span>
            <input type="number" value={v.seats} onChange={(e) => onUpdateValidation({ seats: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">SLA Threshold T (s)</span>
            <input type="number" value={v.slaThresholdSec} onChange={(e) => onUpdateValidation({ slaThresholdSec: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Patience Mode</span>
            <select value={v.patienceMode} onChange={(e) => onUpdateValidation({ patienceMode: e.target.value as any })} className={inputCls}>
              <option value="none">No abandonment (Erlang C)</option>
              <option value="exponential">Exponential (Erlang A)</option>
              <option value="hard">Hard cutoff</option>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Patience P (s)</span>
            <input type="number" disabled={v.patienceMode === 'none'} value={v.patienceSec} onChange={(e) => onUpdateValidation({ patienceSec: Number(e.target.value) })} className={`${inputCls} disabled:bg-neutral-100`} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Measure Horizon (h)</span>
            <input type="number" value={v.horizonHours} onChange={(e) => onUpdateValidation({ horizonHours: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Warm-up (h)</span>
            <input type="number" value={v.warmupHours} onChange={(e) => onUpdateValidation({ warmupHours: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Replications</span>
            <input type="number" value={v.replications} onChange={(e) => onUpdateValidation({ replications: Number(e.target.value) })} className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs text-neutral-600">Tolerance (pt)</span>
            <input type="number" step="0.1" value={v.tolerancePctPt} onChange={(e) => onUpdateValidation({ tolerancePctPt: Number(e.target.value) })} className={inputCls} />
          </div>
        </div>

        {error && <div className="rounded bg-red-50 p-3 text-xs text-red-900 border border-red-200">{error}</div>}
      </div>

      {comparisonRows.length > 0 && (
        <DataTable
          title="Stationary Simulation vs Exact Erlang C / A"
          sheetName="Erlang Validation"
          filePrefix="erlang_validation"
          columns={cols}
          rows={comparisonRows}
          pageSize={cfg.sim.tablePageSize}
        />
      )}
    </div>
  );
};

export const UatView: React.FC<{
  cfg: AppConfig;
}> = ({ cfg }) => {
  const [runningUat, setRunningUat] = React.useState(false);
  const [runningSt, setRunningSt] = React.useState(false);
  const [uatReport, setUatReport] = React.useState<UatBenchmarkReport | null>(null);
  const [selfTests, setSelfTests] = React.useState<SelfTestResult[] | null>(null);

  const handleRunUat = () => {
    setRunningUat(true);
    setTimeout(() => {
      const rep = runUatBenchmark(cfg);
      setUatReport(rep);
      setRunningUat(false);
    }, 30);
  };

  const handleRunSelfTests = () => {
    setRunningSt(true);
    setTimeout(() => {
      const res = runAllSelfTests(cfg);
      setSelfTests(res);
      setRunningSt(false);
    }, 30);
  };

  const uatCols: TableColumnDef<UatGateRow>[] = [
    { key: 'gate', label: 'Gate', type: 'string' },
    { key: 'metric', label: 'Metric', type: 'string' },
    { key: 'expected', label: 'Expected', type: 'string' },
    { key: 'tolerance', label: 'Tolerance', type: 'string' },
    { key: 'observed', label: 'Observed', type: 'string' },
    {
      key: 'passed',
      label: 'Status',
      type: 'string',
      render: (r) => (
        <span
          className={`rounded px-2 py-0.5 text-[10px] font-bold text-white ${
            r.passed ? 'bg-black' : 'bg-[var(--sq-red)]'
          }`}
        >
          {r.passed ? 'PASS' : 'FAIL'}
        </span>
      ),
      exportValue: (r) => (r.passed ? 'PASS' : 'FAIL'),
    },
  ];

  const stCols: TableColumnDef<SelfTestResult>[] = [
    { key: 'id', label: '#', type: 'number' },
    { key: 'name', label: 'Self-Test', type: 'string' },
    { key: 'expected', label: 'Expected', type: 'string' },
    { key: 'observed', label: 'Observed', type: 'string' },
    {
      key: 'passed',
      label: 'Status',
      type: 'string',
      render: (r) => (
        <span
          className={`rounded px-2 py-0.5 text-[10px] font-bold text-white ${
            r.passed ? 'bg-black' : 'bg-[var(--sq-red)]'
          }`}
        >
          {r.passed ? 'PASS' : 'FAIL'}
        </span>
      ),
      exportValue: (r) => (r.passed ? 'PASS' : 'FAIL'),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">UAT Trust Benchmark (Gates G1–G8) &amp; Self-Tests (1–27)</h2>
            <p className="mt-0.5 text-xs text-neutral-500">
              Executes the real discrete-event engine, roster builder, agent simulator, Erlang formulas, and XLSX generator in the browser against CONFIG.uatBenchmark.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={runningSt}
              onClick={handleRunSelfTests}
              className="flex items-center gap-2 rounded-md border border-neutral-900 bg-white px-4 py-2.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-40"
            >
              <IconCheckShield className="w-4 h-4" />
              {runningSt ? 'Running Self-Tests...' : 'Run self-tests'}
            </button>
            <button
              type="button"
              disabled={runningUat}
              onClick={handleRunUat}
              className="flex items-center gap-2 rounded-md bg-[var(--sq-red)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)] disabled:opacity-40"
            >
              <IconPlay className="w-4 h-4" />
              {runningUat ? 'Running UAT Gates...' : 'Run UAT Benchmark (G1–G8)'}
            </button>
          </div>
        </div>

        {(uatReport || selfTests) && (
          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-neutral-200 pt-4 text-xs">
            {uatReport && (
              <div className="flex items-center gap-2">
                <span className={`rounded px-2.5 py-1 font-bold text-white ${uatReport.allPassed ? 'bg-black' : 'bg-[var(--sq-red)]'}`}>
                  {uatReport.allPassed ? 'UAT: ALL GATES PASS' : 'UAT: FAILURES DETECTED'}
                </span>
                <span className="font-mono-num text-neutral-500">
                  {uatReport.rows.filter((r) => r.passed).length}/{uatReport.rows.length} passed ({(uatReport.runtimeMs / 1000).toFixed(1)}s)
                </span>
              </div>
            )}
            {selfTests && (
              <div className="flex items-center gap-2">
                <span className={`rounded px-2.5 py-1 font-bold text-white ${selfTests.every((t) => t.passed) ? 'bg-black' : 'bg-[var(--sq-red)]'}`}>
                  {selfTests.every((t) => t.passed)
                    ? `SELF-TESTS: ${selfTests.filter((t) => t.passed).length}/${selfTests.length} PASS`
                    : 'SELF-TESTS: FAILURES DETECTED'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {uatReport && (
        <DataTable<UatGateRow>
          title="UAT Trust Benchmark Gates (G1–G8)"
          sheetName="UAT Benchmark"
          filePrefix="uat_benchmark"
          columns={uatCols}
          rows={uatReport.rows}
          pageSize={50}
          rowHighlight={(r) => (r.passed ? undefined : 'fail')}
        />
      )}

      {selfTests && (
        <DataTable<SelfTestResult>
          title={`Section 12 Self-Tests (Tests 1–${selfTests.length})`}
          sheetName="Self Tests"
          filePrefix="self_tests"
          columns={stCols}
          rows={selfTests}
          pageSize={50}
          rowHighlight={(r) => (r.passed ? undefined : 'fail')}
        />
      )}
    </div>
  );
};
