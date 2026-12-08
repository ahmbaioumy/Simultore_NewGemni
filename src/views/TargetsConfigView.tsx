// Section 3: Targets & Config View (Decision points 1, 2, 3, 5, 6, 7)
import React from 'react';
import { AppConfig } from '../engine/config';

export const TargetsConfigView: React.FC<{
  cfg: AppConfig;
  onUpdateConfig: (next: AppConfig) => void;
}> = ({ cfg, onUpdateConfig }) => {
  const noAband = cfg.targets.patience.mode === 'none';
  const atLeastOneTarget =
    cfg.targets.sla.enabled || cfg.targets.asa.enabled || (cfg.targets.ans.enabled && !noAband);

  const patchTargets = (patch: Partial<AppConfig['targets']>) =>
    onUpdateConfig({ ...cfg, targets: { ...cfg.targets, ...patch } });
  const patchLevels = (patch: Partial<AppConfig['levels']>) =>
    onUpdateConfig({ ...cfg, levels: { ...cfg.levels, ...patch } });
  const patchRand = (patch: Partial<AppConfig['randomness']>) =>
    onUpdateConfig({ ...cfg, randomness: { ...cfg.randomness, ...patch } });
  const patchSeats = (patch: Partial<AppConfig['seats']>) =>
    onUpdateConfig({ ...cfg, seats: { ...cfg.seats, ...patch } });
  const patchSim = (patch: Partial<AppConfig['sim']>) =>
    onUpdateConfig({ ...cfg, sim: { ...cfg.sim, ...patch } });

  const inputCls =
    'w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 font-mono-num text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none';

  return (
    <div className="space-y-6">
      {!atLeastOneTarget && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-900">
          At least one pass/fail target (SLA, ASA, or Ans%) must be enabled.
        </div>
      )}

      {/* 3.1 Targets & Patience */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-neutral-900">3.1 Service Targets &amp; Caller Patience</h2>
        <p className="mt-0.5 text-xs text-neutral-500">
          Pass rule is the logical AND of every enabled target across every enabled evaluation level.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {/* SLA */}
          <div className="rounded-lg border border-neutral-200 p-4 space-y-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-neutral-900">
              <input
                type="checkbox"
                checked={cfg.targets.sla.enabled}
                onChange={(e) => patchTargets({ sla: { ...cfg.targets.sla, enabled: e.target.checked } })}
                className="accent-[var(--sq-red)]"
              />
              SLA Target (X% in T sec)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="block text-[11px] text-neutral-500">Target X (%)</span>
                <input
                  type="number"
                  step="0.5"
                  value={cfg.targets.sla.pct}
                  onChange={(e) => patchTargets({ sla: { ...cfg.targets.sla, pct: Number(e.target.value) } })}
                  className={inputCls}
                />
              </div>
              <div>
                <span className="block text-[11px] text-neutral-500">Answer threshold T (s)</span>
                <input
                  type="number"
                  step="1"
                  value={cfg.targets.sla.thresholdSec}
                  onChange={(e) => patchTargets({ sla: { ...cfg.targets.sla, thresholdSec: Number(e.target.value) } })}
                  className={inputCls}
                />
              </div>
            </div>
            <p className="text-[10px] text-neutral-500">
              Single T drives SL% everywhere: Main, Daily/Interval Floors, Agent Sim &amp; What-If.
            </p>
          </div>

          {/* ASA */}
          <div className="rounded-lg border border-neutral-200 p-4 space-y-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-neutral-900">
              <input
                type="checkbox"
                checked={cfg.targets.asa.enabled}
                onChange={(e) => patchTargets({ asa: { ...cfg.targets.asa, enabled: e.target.checked } })}
                className="accent-[var(--sq-red)]"
              />
              ASA Limit (optional; report-only when OFF)
            </label>
            <div>
              <span className="block text-[11px] text-neutral-500">Max ASA Y (s)</span>
              <input
                type="number"
                step="0.5"
                disabled={!cfg.targets.asa.enabled}
                value={cfg.targets.asa.maxSec}
                onChange={(e) => patchTargets({ asa: { ...cfg.targets.asa, maxSec: Number(e.target.value) } })}
                className={`${inputCls} disabled:bg-neutral-100`}
              />
            </div>
            <label className="flex items-center gap-2 text-[11px] text-neutral-600">
              <input
                type="checkbox"
                checked={cfg.targets.asa.includeAbandonedWaits}
                onChange={(e) =>
                  patchTargets({ asa: { ...cfg.targets.asa, includeAbandonedWaits: e.target.checked } })
                }
                className="accent-[var(--sq-red)]"
              />
              Include abandoned waits
            </label>
            <p className="text-[10px] text-neutral-500">
              Default OFF (report-only KPI). When enabled, Daily &amp; Interval floors reuse this limit.
            </p>
          </div>

          {/* Ans % */}
          <div className="rounded-lg border border-neutral-200 p-4 space-y-3">
            <label className={`flex items-center gap-2 text-xs font-semibold ${noAband ? 'text-neutral-400' : 'text-neutral-900'}`}>
              <input
                type="checkbox"
                disabled={noAband}
                checked={!noAband && cfg.targets.ans.enabled}
                onChange={(e) => patchTargets({ ans: { ...cfg.targets.ans, enabled: e.target.checked } })}
                className="accent-[var(--sq-red)]"
              />
              Answer Rate (&gt;= Z%)
            </label>
            <div>
              <span className="block text-[11px] text-neutral-500">Min Ans% Z</span>
              <input
                type="number"
                step="0.5"
                disabled={noAband}
                value={cfg.targets.ans.minPct}
                onChange={(e) => patchTargets({ ans: { ...cfg.targets.ans, minPct: Number(e.target.value) } })}
                className={`${inputCls} disabled:bg-neutral-100`}
              />
            </div>
            {noAband && (
              <div className="rounded bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-800 border border-amber-200">
                Disabled: Ans% is 100% by definition under No abandonment.
              </div>
            )}
          </div>

          {/* Max Patience */}
          <div className="rounded-lg border border-neutral-200 p-4 space-y-3">
            <div className="text-xs font-semibold text-neutral-900">Caller Patience (Behavior)</div>
            <div>
              <span className="block text-[11px] text-neutral-500">Patience Mode</span>
              <select
                value={cfg.targets.patience.mode}
                onChange={(e) =>
                  patchTargets({ patience: { ...cfg.targets.patience, mode: e.target.value as any } })
                }
                className={inputCls}
              >
                <option value="exponential">Random exponential (mean P)</option>
                <option value="hard">Hard cutoff (exact P s)</option>
                <option value="none">No abandonment (infinite)</option>
              </select>
            </div>
            <div>
              <span className="block text-[11px] text-neutral-500">Patience P (s)</span>
              <input
                type="number"
                disabled={noAband}
                value={cfg.targets.patience.meanOrCutoffSec}
                onChange={(e) =>
                  patchTargets({ patience: { ...cfg.targets.patience, meanOrCutoffSec: Number(e.target.value) } })
                }
                className={`${inputCls} disabled:bg-neutral-100`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3.2 Evaluation Levels */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-neutral-900">3.2 Evaluation Levels</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-neutral-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs font-semibold text-neutral-900">
                <input
                  type="checkbox"
                  checked={cfg.levels.dailyFloor.enabled}
                  onChange={(e) =>
                    patchLevels({ dailyFloor: { ...cfg.levels.dailyFloor, enabled: e.target.checked } })
                  }
                  className="accent-[var(--sq-red)]"
                />
                Daily Floor (every open day mean must pass)
              </label>
              <span className="rounded bg-black px-2 py-0.5 text-[10px] font-semibold text-white">Overall: Always ON</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="block text-[11px] text-neutral-500">Floor SLA (%)</span>
                <input
                  type="number"
                  disabled={!cfg.levels.dailyFloor.enabled}
                  value={cfg.levels.dailyFloor.slaPct}
                  onChange={(e) =>
                    patchLevels({ dailyFloor: { ...cfg.levels.dailyFloor, slaPct: Number(e.target.value) } })
                  }
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
              <div>
                <span className="block text-[11px] text-neutral-500">Floor Ans (%)</span>
                <input
                  type="number"
                  disabled={!cfg.levels.dailyFloor.enabled}
                  value={cfg.levels.dailyFloor.ansMinPct}
                  onChange={(e) =>
                    patchLevels({ dailyFloor: { ...cfg.levels.dailyFloor, ansMinPct: Number(e.target.value) } })
                  }
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
            </div>
            <p className="text-[10px] text-neutral-500">
              Uses Answer threshold T={cfg.targets.sla.thresholdSec}s{cfg.targets.asa.enabled ? ` and Max ASA <= ${cfg.targets.asa.maxSec}s` : ' (ASA report-only)'}.
            </p>
          </div>

          <div className="rounded-lg border border-neutral-200 p-4 space-y-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-neutral-900">
              <input
                type="checkbox"
                checked={cfg.levels.intervalFloor.enabled}
                onChange={(e) =>
                  patchLevels({ intervalFloor: { ...cfg.levels.intervalFloor, enabled: e.target.checked } })
                }
                className="accent-[var(--sq-red)]"
              />
              {cfg.slotMinutes}-min Interval Floor (pooled across replications)
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <span className="block text-[11px] text-neutral-500">SLA (%)</span>
                <input
                  type="number"
                  disabled={!cfg.levels.intervalFloor.enabled}
                  value={cfg.levels.intervalFloor.slaPct}
                  onChange={(e) =>
                    patchLevels({ intervalFloor: { ...cfg.levels.intervalFloor, slaPct: Number(e.target.value) } })
                  }
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
              <div>
                <span className="block text-[11px] text-neutral-500">Ans (%)</span>
                <input
                  type="number"
                  disabled={!cfg.levels.intervalFloor.enabled}
                  value={cfg.levels.intervalFloor.ansMinPct}
                  onChange={(e) =>
                    patchLevels({ intervalFloor: { ...cfg.levels.intervalFloor, ansMinPct: Number(e.target.value) } })
                  }
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
              <div>
                <span className="block text-[11px] text-neutral-500">Min Offered / Slot</span>
                <input
                  type="number"
                  min={1}
                  disabled={!cfg.levels.intervalFloor.enabled}
                  value={cfg.levels.intervalFloor.minVolumeToQualify}
                  onChange={(e) =>
                    patchLevels({
                      intervalFloor: { ...cfg.levels.intervalFloor, minVolumeToQualify: Number(e.target.value) },
                    })
                  }
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
              <div>
                <span className="block text-[11px] text-neutral-500">Pass Share (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  disabled={!cfg.levels.intervalFloor.enabled}
                  value={cfg.levels.intervalFloor.minPassSharePct}
                  onChange={(e) =>
                    patchLevels({
                      intervalFloor: { ...cfg.levels.intervalFloor, minPassSharePct: Number(e.target.value) },
                    })
                  }
                  className={`${inputCls} disabled:bg-neutral-100`}
                />
              </div>
            </div>
            <p className="text-[10px] text-neutral-500">
              Minimum offered calls per slot to qualify (default 5); evaluated on pooled replications (total in-SLA / total answered across reps). Uses T={cfg.targets.sla.thresholdSec}s{cfg.targets.asa.enabled ? ` and Max ASA <= ${cfg.targets.asa.maxSec}s` : ' (ASA report-only)'}.
            </p>
          </div>
        </div>
      </div>

      {/* 3.3 Randomness & 3.4 Seat Parameters */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <h2 className="text-sm font-semibold text-neutral-900">3.3 Arrival, Handle Time &amp; Seed Controls</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Arrival Pattern</span>
              <select
                value={cfg.randomness.arrivalPattern}
                onChange={(e) => patchRand({ arrivalPattern: e.target.value as any })}
                className={inputCls}
              >
                <option value="poisson">Poisson count (default — Erlang parity)</option>
                <option value="random">Random (fixed count — understates seats)</option>
                <option value="evenly_spaced">Evenly spaced (deterministic)</option>
              </select>
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Fractional Vol Rounding</span>
              <select
                value={cfg.randomness.volumeRounding}
                onChange={(e) => patchRand({ volumeRounding: e.target.value as any })}
                className={inputCls}
              >
                <option value="stochastic">Stochastic</option>
                <option value="round">Round</option>
                <option value="floor">Floor</option>
              </select>
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Handle-Time Distribution</span>
              <select
                value={cfg.randomness.ahtDist}
                onChange={(e) => patchRand({ ahtDist: e.target.value as any })}
                className={inputCls}
              >
                <option value="exponential">Exponential (Erlang-compatible)</option>
                <option value="lognormal">Lognormal (CV)</option>
                <option value="gamma">Gamma (CV)</option>
                <option value="fixed">Fixed</option>
              </select>
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">AHT CV (Lognormal/Gamma)</span>
              <input
                type="number"
                step="0.1"
                disabled={cfg.randomness.ahtDist === 'exponential' || cfg.randomness.ahtDist === 'fixed'}
                value={cfg.randomness.ahtCV}
                onChange={(e) => patchRand({ ahtCV: Number(e.target.value) })}
                className={`${inputCls} disabled:bg-neutral-100`}
              />
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">PRNG Seed</span>
              <input
                type="number"
                value={cfg.randomness.seed}
                onChange={(e) => patchRand({ seed: Number(e.target.value) })}
                className={inputCls}
              />
            </div>
            <div className="flex items-end pb-1.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-neutral-700">
                <input
                  type="checkbox"
                  checked={cfg.randomness.newSeedEachRun}
                  onChange={(e) => patchRand({ newSeedEachRun: e.target.checked })}
                  className="accent-[var(--sq-red)]"
                />
                New random seed on every run
              </label>
            </div>
          </div>
          {cfg.randomness.arrivalPattern === 'random' && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <span className="font-semibold">Warning (Arrival-Mode Bias):</span> &quot;Random (fixed count)&quot; holds per-slot arrival counts constant, eliminating Poisson count variance and overstating Service Level (69% vs 64% Erlang C on the reference 100 calls/30m scenario). This systematically understates required seats compared to Poisson count mode.
            </div>
          )}
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <h2 className="text-sm font-semibold text-neutral-900">3.4 Seat Parameters</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Productive Hours / Day (D)</span>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="24"
                value={cfg.seats.productiveHoursPerDay}
                onChange={(e) => patchSeats({ productiveHoursPerDay: Number(e.target.value) })}
                className={inputCls}
              />
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-700">Max Seats Cap (Search)</span>
              <input
                type="number"
                min="1"
                value={cfg.seats.maxSeatsCap}
                onChange={(e) => patchSeats({ maxSeatsCap: Number(e.target.value) })}
                className={inputCls}
              />
            </div>

            {/* Disabled placeholders required by Section 3.4 */}
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-400">
                Shrinkage % (Reserved placeholder — no effect)
              </span>
              <input
                type="number"
                disabled
                value={cfg.seats.shrinkagePctPlaceholder}
                className="w-full rounded-md border border-neutral-200 bg-neutral-100 px-3 py-1.5 font-mono-num text-xs text-neutral-400 cursor-not-allowed"
              />
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-neutral-400">
                Off days (Reserved placeholder — no effect)
              </span>
              <input
                type="number"
                disabled
                value={cfg.seats.offDaysPlaceholder}
                className="w-full rounded-md border border-neutral-200 bg-neutral-100 px-3 py-1.5 font-mono-num text-xs text-neutral-400 cursor-not-allowed"
              />
            </div>
          </div>
          <div className="border-t border-neutral-200 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-800">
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
                Enforce Minimum Coverage Floor in Business Window
              </label>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-neutral-600 whitespace-nowrap">Min Seats (X):</span>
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
                  className="w-20 rounded-md border border-neutral-300 bg-white px-2.5 py-1 font-mono-num text-xs text-neutral-900 disabled:bg-neutral-100"
                />
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-neutral-700">
              <input
                type="checkbox"
                disabled={!cfg.agentSim.eligibleStartsEnabled}
                checked={cfg.agentSim.applyEligibleStartsToSimpleMode}
                onChange={(e) =>
                  onUpdateConfig({
                    ...cfg,
                    agentSim: { ...cfg.agentSim, applyEligibleStartsToSimpleMode: e.target.checked },
                  })
                }
                className="accent-[var(--sq-red)]"
              />
              Apply Agent Sim eligible shift-start intervals ({cfg.agentSim.eligibleStartIntervals.length} selected) to Simple Mode roster
              {!cfg.agentSim.eligibleStartsEnabled && <span className="text-neutral-400">(enable Eligible Starts in Agent Sim first)</span>}
            </label>
          </div>
          <p className="text-[11px] text-neutral-500">
            Strict fit rule (fixed): a seat takes a call only if answer time + handle time &lt;= shift end. Shift blocks never exceed D productive hours per calendar day.
          </p>
        </div>
      </div>

      {/* 3.5 Simulation Controls */}
      <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
        <h2 className="text-sm font-semibold text-neutral-900">3.5 Simulation &amp; Dispatch Controls</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Search Replications</span>
            <input
              type="number"
              min="1"
              value={cfg.sim.rSearch}
              onChange={(e) => patchSim({ rSearch: Math.max(1, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Final Replications</span>
            <input
              type="number"
              min="1"
              value={cfg.sim.rFinal}
              onChange={(e) => patchSim({ rFinal: Math.max(1, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Confidence Level</span>
            <select
              value={cfg.sim.confidenceLevel}
              onChange={(e) => patchSim({ confidenceLevel: Number(e.target.value) })}
              className={inputCls}
            >
              <option value={0.9}>90%</option>
              <option value={0.95}>95%</option>
              <option value={0.99}>99%</option>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Decision Basis</span>
            <select
              value={cfg.sim.decisionBasis}
              onChange={(e) => patchSim({ decisionBasis: e.target.value as any })}
              className={inputCls}
            >
              <option value="mean">Mean</option>
              <option value="conservative">Conservative (CI bound)</option>
              <option value="share">Share of replications &gt;= p%</option>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Pass Share p% (if Share)</span>
            <input
              type="number"
              disabled={cfg.sim.decisionBasis !== 'share'}
              value={cfg.sim.passShareThresholdPct}
              onChange={(e) => patchSim({ passShareThresholdPct: Number(e.target.value) })}
              className={`${inputCls} disabled:bg-neutral-100`}
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Demand Curve (Roster)</span>
            <select
              value={cfg.sim.demandCurveMode}
              onChange={(e) => patchSim({ demandCurveMode: e.target.value as any })}
              className={inputCls}
            >
              <option value="workload">Offered workload (Erlangs)</option>
              <option value="erlang">Erlang-required seats</option>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Idle-Seat Pick Rule</span>
            <select
              value={cfg.sim.idleSeatPickRule}
              onChange={(e) => patchSim({ idleSeatPickRule: e.target.value as any })}
              className={inputCls}
            >
              <option value="longest_idle">Longest idle</option>
              <option value="lowest_index">Lowest index</option>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">SLA Denominator</span>
            <select
              value={cfg.sim.slaDenominator}
              onChange={(e) => patchSim({ slaDenominator: e.target.value as any })}
              className={inputCls}
            >
              <option value="offered">Offered</option>
              <option value="answered_plus_abandoned_after_T">Answered + aband after T</option>
            </select>
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Short-Abandon Cutoff (s)</span>
            <input
              type="number"
              min="0"
              value={cfg.sim.shortAbandonSeconds}
              onChange={(e) => patchSim({ shortAbandonSeconds: Math.max(0, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-neutral-700">Table Page Size</span>
            <input
              type="number"
              min="5"
              value={cfg.sim.tablePageSize}
              onChange={(e) => patchSim({ tablePageSize: Math.max(5, Number(e.target.value)) })}
              className={inputCls}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 border-t border-neutral-200 pt-4 text-xs">
          <label className="flex cursor-pointer items-center gap-2 text-neutral-700">
            <input
              type="checkbox"
              checked={cfg.sim.allowCrossMidnight}
              onChange={(e) => patchSim({ allowCrossMidnight: e.target.checked })}
              className="accent-[var(--sq-red)]"
            />
            Allow shifts to cross midnight (only inside overnight windows)
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-amber-800">
            <input
              type="checkbox"
              checked={cfg.sim.deprioritisePastDeadTime}
              onChange={(e) => patchSim({ deprioritisePastDeadTime: e.target.checked })}
              className="accent-[var(--sq-red)]"
            />
            Deprioritise calls already past SLA dead time (Non-Erlang behavior)
          </label>
        </div>
      </div>
    </div>
  );
};
