// Section 8 & 11: Run Minimum-Seat Search View with Progress Bar, Cancel, Arrival Safety Warning & Compare Modes
import React from 'react';
import { IconAlert, IconPlay } from '../components/Icons';
import { AppConfig } from '../engine/config';
import { ProcessedDemand } from '../engine/csvCalendar';
import { computeMinFloorSeatsLowerBound } from '../engine/roster';
import { SizingSearchResult, computeErlangPerfectRosterSeats } from '../engine/simulator';
import { CompareSizingResult, SearchProgress } from '../engine/workerBridge';

export const RunSizingView: React.FC<{
  cfg: AppConfig;
  demand: ProcessedDemand | null;
  running: boolean;
  progress: SearchProgress | null;
  result: SizingSearchResult | null;
  compareMode: boolean;
  compareResult: CompareSizingResult | null;
  onToggleCompareMode: (val: boolean) => void;
  onStartRun: () => void;
  onCancelRun: () => void;
  onViewResults: () => void;
}> = ({
  cfg,
  demand,
  running,
  progress,
  result,
  compareMode,
  compareResult,
  onToggleCompareMode,
  onStartRun,
  onCancelRun,
  onViewResults,
}) => {
  const noAband = cfg.targets.patience.mode === 'none';
  const hasEnabledTarget =
    cfg.targets.sla.enabled || cfg.targets.asa.enabled || (cfg.targets.ans.enabled && !noAband);

  const D = cfg.seats.productiveHoursPerDay;
  const totalSeatHoursAvail = demand
    ? demand.windows.reduce((s, w) => s + Math.min(D, (w.slotCount * cfg.slotMinutes) / 60), 0)
    : 0;
  const workloadN0 =
    demand && totalSeatHoursAvail > 0
      ? Math.max(1, Math.ceil(demand.totalWorkloadSeconds / (totalSeatHoursAvail * 3600)))
      : 0;
  const floorLb = demand ? computeMinFloorSeatsLowerBound(demand.windows, cfg) : 0;
  const n0Preview = demand ? Math.max(workloadN0, floorLb) : 0;

  const canRun = Boolean(demand && demand.valid && hasEnabledTarget && !running);
  const pct = progress && progress.repTotal > 0 ? Math.round((progress.repDone / progress.repTotal) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Pre-flight Check Card */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">Minimum-Seat Finder</h2>
            <p className="mt-1 text-xs text-neutral-500">
              Derives workload start number N0, runs common-random-number ascent and descent with greedy rosters, verifies lower counts fail, and confirms with {cfg.sim.rFinal} final replications.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-800">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={compareMode}
                  onChange={(e) => onToggleCompareMode(e.target.checked)}
                  className="accent-[var(--sq-red)]"
                />
                Compare arrival modes (run both Poisson count &amp; Random fixed-count side by side)
              </label>
              <span className="rounded bg-neutral-100 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-neutral-700">
                Active mode: {cfg.randomness.arrivalPattern === 'poisson' ? 'Poisson count' : cfg.randomness.arrivalPattern === 'random' ? 'Random (fixed count)' : 'Evenly spaced'}
              </span>
              {cfg.calendar.minCoverageEnabled && cfg.calendar.minCoverageSeats > 0 && (
                <span className="rounded bg-black px-2 py-0.5 font-mono-num text-[11px] font-semibold text-white">
                  Min Floor: {Math.max(1, Math.round(cfg.calendar.minCoverageSeats))} seats/slot
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            {running ? (
              <button
                type="button"
                onClick={onCancelRun}
                className="rounded-md border border-[var(--sq-red)] bg-white px-5 py-2.5 text-xs font-semibold text-[var(--sq-red)] hover:bg-red-50"
              >
                Cancel Simulation
              </button>
            ) : (
              <button
                type="button"
                disabled={!canRun}
                onClick={onStartRun}
                className="flex items-center gap-2 rounded-md bg-[var(--sq-red)] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[var(--sq-red-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <IconPlay className="w-4 h-4" />
                {compareMode ? 'Run Compare Modes (Poisson & Random)' : 'Run Minimum-Seat Search'}
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-5">
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="text-[11px] text-neutral-500">In-Window Volume</div>
            <div className="mt-0.5 font-mono-num text-base font-bold text-neutral-900">
              {demand ? demand.usedVolume.toLocaleString() : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="text-[11px] text-neutral-500">Workload Hours</div>
            <div className="mt-0.5 font-mono-num text-base font-bold text-neutral-900">
              {demand ? `${demand.totalWorkloadHours.toFixed(2)} h` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="text-[11px] text-neutral-500">Open Days</div>
            <div className="mt-0.5 font-mono-num text-base font-bold text-neutral-900">
              {demand ? demand.openDays : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="text-[11px] text-neutral-500">Workload Start Number (N0)</div>
            <div className="mt-0.5 font-mono-num text-base font-bold text-[var(--sq-red)]">
              {n0Preview > 0 ? `${n0Preview} seats` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="text-[11px] text-neutral-500">Replications (Search / Final)</div>
            <div className="mt-0.5 font-mono-num text-base font-bold text-neutral-900">
              {cfg.sim.rSearch} / {cfg.sim.rFinal}
            </div>
          </div>
        </div>

        {/* Warnings */}
        {cfg.randomness.arrivalPattern === 'random' && !compareMode && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <IconAlert className="w-4 h-4 shrink-0 text-[var(--sq-amber)]" />
            <span>
              <strong>Warning:</strong> Active arrival mode is <strong>Random (fixed count)</strong>, which understates required seats vs Erlang/Poisson (69% vs 64% SL on the reference scenario). Enable <em>Poisson count</em> or turn on <em>Compare arrival modes</em> above.
            </span>
          </div>
        )}
        {!demand && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <IconAlert className="w-4 h-4 shrink-0" />
            Load a demand CSV or demo dataset before running the simulation.
          </div>
        )}
        {demand && !demand.valid && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs text-red-900">
            <IconAlert className="w-4 h-4 shrink-0" />
            {demand.fatalError || 'Demand dataset has validation errors.'}
          </div>
        )}
        {demand && demand.calendarWarnings.length > 0 && (
          <div className="mt-4 space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            {demand.calendarWarnings.map((w, i) => (
              <div key={i} className="flex items-center gap-2">
                <IconAlert className="w-4 h-4 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Progress Bar */}
        {running && (
          <div className="mt-5 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-neutral-900">
                {progress
                  ? `Phase: ${progress.phase.toUpperCase()} · Testing ${progress.seats} seats (${progress.repDone}/${progress.repTotal} reps)`
                  : 'Initializing simulation worker...'}
              </span>
              <span className="font-mono-num text-neutral-600">{pct}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-200">
              <div
                className="h-full transition-all duration-150"
                style={{ width: `${pct}%`, backgroundColor: 'var(--sq-red)' }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Compare Modes Side-by-Side Card */}
      {compareResult && (
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900">
                Arrival-Mode Comparison: Poisson Count vs Random (Fixed Count)
              </h3>
              <p className="text-xs text-neutral-500">
                Side-by-side minimum-seat sizing under realistic Poisson call count variance vs deterministic fixed-count arrivals.
              </p>
            </div>
            {compareResult.poisson.acceptedSeats !== null && compareResult.random.acceptedSeats !== null && (
              <span
                className={`rounded px-2.5 py-1 font-mono-num text-xs font-bold text-white ${
                  compareResult.poisson.acceptedSeats > compareResult.random.acceptedSeats
                    ? 'bg-[var(--sq-red)]'
                    : 'bg-black'
                }`}
              >
                DELTA: {compareResult.poisson.acceptedSeats - compareResult.random.acceptedSeats >= 0 ? '+' : ''}
                {compareResult.poisson.acceptedSeats - compareResult.random.acceptedSeats} SEATS (Poisson vs Fixed)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              { label: 'Poisson Count (Default — Erlang Parity)', res: compareResult.poisson, highlight: true },
              { label: 'Random (Fixed Count — Lower Variance Warning)', res: compareResult.random, highlight: false },
            ].map((item) => {
              const ov = item.res.finalCase?.overall;
              return (
                <div
                  key={item.label}
                  className={`rounded-lg border p-4 space-y-3 ${
                    item.highlight ? 'border-neutral-900 bg-neutral-50' : 'border-amber-300 bg-amber-50/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-900">{item.label}</span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold text-white ${
                        item.res.status === 'COMPLETED' ? 'bg-black' : 'bg-[var(--sq-red)]'
                      }`}
                    >
                      {item.res.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="text-[11px] text-neutral-500">Required Seats</div>
                      <div className="font-mono-num text-xl font-bold text-[var(--sq-red)]">
                        {item.res.acceptedSeats ?? '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-neutral-500">Productive Hours</div>
                      <div className="font-mono-num text-base font-bold text-neutral-900">
                        {item.res.requiredProductiveHours.toFixed(1)} h
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-neutral-500">N0 Seed</div>
                      <div className="font-mono-num text-base font-bold text-neutral-900">{item.res.n0}</div>
                    </div>
                  </div>
                  {ov && (
                    <div className="grid grid-cols-4 gap-2 border-t border-neutral-200 pt-2.5 text-[11px]">
                      <div>
                        <span className="text-neutral-500 block">SLA %</span>
                        <span className="font-mono-num font-semibold text-neutral-900">{ov.slaPct.mean.toFixed(2)}%</span>
                      </div>
                      <div>
                        <span className="text-neutral-500 block">ASA (s)</span>
                        <span className="font-mono-num font-semibold text-neutral-900">{ov.asaSec.mean.toFixed(2)}s</span>
                      </div>
                      <div>
                        <span className="text-neutral-500 block">Ans %</span>
                        <span className="font-mono-num font-semibold text-neutral-900">{ov.ansPct.mean.toFixed(2)}%</span>
                      </div>
                      <div>
                        <span className="text-neutral-500 block">Occ %</span>
                        <span className="font-mono-num font-semibold text-neutral-900">{ov.occupancyPct.mean.toFixed(2)}%</span>
                      </div>
                    </div>
                  )}
                  <div className="text-[11px] text-neutral-600">
                    Path: <span className="font-mono-num">{item.res.searchCases.filter((c) => c.phase !== 'final').map((c) => `${c.seats}:${c.passed ? 'P' : 'F'}`).join(' -> ')}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Completion Banner */}
      {result && (
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span
                className={`rounded px-2.5 py-1 text-xs font-bold tracking-wide text-white ${
                  result.status === 'COMPLETED' ? 'bg-black' : 'bg-[var(--sq-red)]'
                }`}
              >
                {result.status}
              </span>
              <span className="text-sm font-semibold text-neutral-900">{result.message}</span>
            </div>
            {result.finalCase && (
              <button
                type="button"
                onClick={onViewResults}
                className="rounded-md bg-neutral-900 px-4 py-2 text-xs font-semibold text-white hover:bg-neutral-800"
              >
                Open Full Results &amp; Audit →
              </button>
            )}
          </div>

          {result.infeasibleWorstSlots && result.infeasibleWorstSlots.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50/70 p-4 space-y-2">
              <div className="text-xs font-semibold text-red-900">
                Top {result.infeasibleWorstSlots.length} Worst Interval Slots at Cap &amp; Why Targets Could Not Be Met
              </div>
              <div className="space-y-1.5 text-xs text-red-950">
                {result.infeasibleWorstSlots.map((slot, idx) => (
                  <div key={`${slot.date}-${slot.interval}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-200 bg-white px-3 py-2">
                    <span className="font-mono-num font-semibold">
                      #{idx + 1} · {slot.date} {slot.interval}
                    </span>
                    <span className="text-neutral-700">{slot.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {result.finalCase && demand && (() => {
            const erlangShape = computeErlangPerfectRosterSeats(demand, cfg);
            const shapeDelta = (result.acceptedSeats ?? 0) - erlangShape.perSlotIntDailySeats;
            return (
              <div className="space-y-3 border-t border-neutral-200 pt-4">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] text-neutral-500">Accepted Seats</div>
                    <div className="font-mono-num text-xl font-bold text-[var(--sq-red)]">
                      {result.acceptedSeats}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-neutral-500">Required Productive Hours</div>
                    <div className="font-mono-num text-xl font-bold text-neutral-900">
                      {result.requiredProductiveHours.toFixed(1)} h
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-neutral-500">Headroom Hours</div>
                    <div className="font-mono-num text-xl font-bold text-neutral-900">
                      {result.headroomHours.toFixed(1)} h
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-neutral-500">Binding Target</div>
                    <div className="text-sm font-semibold text-neutral-900 mt-1">
                      {result.finalCase.bindingTargetLabel}
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-xs text-neutral-700">
                  <strong className="text-neutral-900">Why {result.acceptedSeats} seats vs Erlang C perfect-shape benchmark ({erlangShape.perSlotIntDailySeats.toFixed(1)} seats/day):</strong>{' '}
                  Per-slot integer Erlang C sums to <strong className="font-mono-num">{erlangShape.perSlotIntDailySeats.toFixed(2)}</strong> seats/day (<span className="font-mono-num">{erlangShape.perSlotFracDailySeats.toFixed(2)}</span> fractional) assuming capacity can resize every {cfg.slotMinutes} min with zero cross-slot queue carryover. Fixed {cfg.seats.productiveHoursPerDay}h shift blocks add <strong className="font-mono-num">+{shapeDelta.toFixed(1)}</strong> seats/day of shift-shape coverage across shoulder hours, and true 24/7 continuity carries late-night queue backlog and in-progress calls across midnight instead of terminating at 24:00.
                </div>
              </div>
            );
          })()}

          {/* Execution Log */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold text-neutral-500 uppercase">Search Log</div>
            <div className="max-h-48 overflow-y-auto rounded-md border border-neutral-200 bg-neutral-950 p-3 font-mono text-[11px] text-neutral-200 space-y-1">
              {result.log.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
