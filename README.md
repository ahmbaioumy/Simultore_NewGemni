# Queue Sim — Random-Arrival Queue Simulator & Minimum-Seat Finder

A 100% client-side, zero-runtime-dependency discrete-event contact center queue simulator, greedy shift roster builder, minimum-seat finder, Erlang C / A analytic cross-checker, and pure-JS `.xlsx` exporter. Runs offline in the browser or as a single self-contained HTML artifact (`public/Queue_Simulator.html`).

## Core Simulation & Formulas

- **Single-Queue Discrete-Event Engine**: Uses deterministic `sfc32` PRNG with 32-bit `hashSeed(baseSeed, rep, dateIndex, slotIndex, callIndex, stream)` and Common Random Numbers (CRN). Calls use typed arrays and a binary min-heap event loop ordered as `SERVICE_END -> SHIFT_START -> ARRIVAL -> ABANDON -> SHIFT_END -> WINDOW_CLOSE`.
- **Arrival Patterns**:
  - `poisson` *(default for sizing)*: Per-slot call count drawn from $\text{Poisson}(\lambda = V)$, with arrival timestamps distributed as uniform order statistics inside the interval. Matches Erlang C / A steady-state variance.
  - `random`: Fixed slot call count $V$ (with fractional volume rounding) and uniform timestamps inside each slot. Produces lower arrival-count variance than Poisson and is flagged with a calibration warning.
  - `evenly_spaced`: Deterministic grid offsets $\frac{(i+0.5) \cdot \Delta t}{n}$.
- **Strict-Fit Rule & Time Accounting**:
  - A seat answers a call only if $\text{now} + \text{handle} \le \text{shiftEnd}$.
  - Idle time spent refusing calls too long to fit before shift end is accounted as tail-idle **Unavailable ($U$)** rather than **Available ($V$)**.
  - Exact per-seat-day conservation holds across every replication:
    $$H + V + U = S$$
    where **Occupancy** $= \frac{H}{H + V}$ and **Utilization** $= \frac{H + V}{S} = 1 - \frac{U}{S}$.
- **Single Answer Threshold & Optional Report-Only ASA**:
  - One **Answer threshold $T$ (s)** (`targets.sla.thresholdSec`) drives Service Level ($\text{SL}\%$) everywhere: Main Overall target, Daily Floor, Interval Floor, Agent & Shift Sim, and What-If scenarios.
  - **ASA** is an optional report-only KPI by default (`targets.asa.enabled = false`). When enabled, its single Max ASA limit $Y$ (s) is shared by Overall, Daily Floor, and Interval Floor checks.
- **Erlang C / A & Student-t Confidence Intervals**:
  - Traffic intensity: $A = \frac{\text{CallsPerSlot} \cdot \text{AHT}}{\text{SlotSec}}$
  - Delay probability: $P_w = C(n, A)$ via numerically stable Erlang-B recursion
  - Service Level: $\text{SL}(T) = 1 - C(n, A) \exp\left(-\frac{(n - A) T}{\text{AHT}}\right)$
  - Average Speed of Answer (all calls): $\text{ASA} = \frac{C(n, A) \cdot \text{AHT}}{n - A}$
  - Erlang-A birth-death abandonment rate with exponential patience $\theta = 3600 / P$.
  - Replication CIs use exact regularized incomplete beta quantiles for Student's $t_{\alpha/2, R-1}$.
- **24/7 Continuous Timeline & Midnight Boundary**:
  - When consecutive open days run 00:00–24:00 back-to-back, they are simulated as **one seamless timeline**: no artificial queue purge at midnight, no boundary refusal, in-progress calls finish across midnight, and shifts cross midnight smoothly.
  - **Edge-Effect Handling**: On continuous multi-day 24/7 operations, the first 2 hours (`00:00–02:00`, 4 slots) and last 2 hours (`22:00–24:00`, 4 slots) of the entire horizon are excluded from Interval Floor qualification and headline KPI totals to prevent start-up queue void and end-of-horizon truncation bias, while preserving exact $H + V + U = S$ block conservation across all shifts.
- **Seat Sizing & Theoretical Erlang C Benchmark**:
  - Fixed 8-hour shift rosters are benchmarked against an idealized per-slot Erlang C perfect roster (`computeErlangPerfectRosterSeats`), which computes the minimum seats needed if staffing could follow 30-minute demand curves with zero shift-length constraints.
  - The gap between theoretical Erlang C daily seats and discrete-event simulation accepted seats isolates the true mathematical cost of fixed 8h shift-shape overhang and continuous queue carryover across the midnight boundary.
- **Agent & Shift Simulator (`3B. Agent & Shift Sim`)**:
  - Supports **per-interval staffing curves** (CSV per date/interval), **auto-eligible 2h start grids** (defaulting to every 2h on 24/7), configurable **shift templates** (start, length, paid breaks, lunch window, ACW, scheduled aux), **peak-protection** break rules, **agent proficiency tiers** (AHT multiplier & optional occupancy cap), and **Mon–Sun off-day patterns** (e.g., UAE Fri–Sat weekends).
  - Agent states tracked: `available`, `on_call`, `acw`, `break`, `lunch`, `meeting`, `training`, `offline`.
  - Exact extended time conservation per agent-day:
    $$H + \text{ACW} + V + U = S_{\text{floor}}, \qquad S_{\text{floor}} + B_{\text{break+lunch+meeting+training}} = S_{\text{gross}}$$
  - **Occupancy Multi-State Breakdown**: Deconstructs gross paid shift hours into Talk ($H$), ACW, Available ($V$), Unavailable ($U$), Breaks, Lunch, and Meetings/Training, explaining why agent floor occupancy is below simple-mode occupancy.
  - **Shift Start Restriction Cost**: Quantifies the exact headcount penalty incurred by restricting shift starts (e.g. 3-wave morning/mid/night starts) compared against the unconstrained 2-hour auto-roster.
  - **Headcount Sizing with Days-Off Cover**:
    $$\text{Headcount} = \frac{\text{AgentsPerDay} \times \text{DaysOffFactor}_{24/7}}{1 - \text{NonSimulatedShrinkage}}$$
    where for 24/7 operations $\text{DaysOffFactor}_{24/7} = \frac{7}{7 - \text{DaysOffPerAgent}}$ (e.g., $7/5 = 1.40$ for 5-day work weeks). Only non-simulated shrinkage (Leave, Sick, Coaching, Attrition) is applied to prevent double counting simulated breaks, lunches, and scheduled aux.
  - **What-If Reliability & Monotonicity**: All What-If scenarios share the exact baseline `seedBase` CRN stream and are verified at the full replication count. Monotonicity is enforced so Volume $+x\%$, AHT $+x\%$, and Shrinkage $+x$ pts can never require lower headcount than baseline.
  - **Non-Minimal Baseline Check**: Tests `pool - 1` and `pool - 2` at full replications with identical seeds to guarantee the accepted pool is the true mathematical minimum.

## 24/7 Real Dataset Benchmark (`EGS_vol_f551750a.csv`)

Evaluated on the 31-day, 24/7 contact center dataset (`public/assets/aistudio/EGS_vol_f551750a.csv`, 17,625 calls, 2,447.9 workload hours, AHT = 500s, SLA 80% in 20s, Answer% $\ge 90\%$):

| Model / Mode | Floor / Peak Seats | Daily Shifts / Agents | Required Headcount (Exact / Ceil) | Overall SLA | Overall Ans% | Notes |
|---|---|---|---|---|---|---|
| **Erlang C Theoretical Perfect Roster** | 15.62 (16.78 int) | - | - | 80.0% | 100.0% | Idealized unconstrained 30m staffing curve |
| **Simple Mode (Headline SLA 80/20, Ans 90%)** | 19 | 19 | 22.35 / 23 | 83.7% | 91.3% | Fixed 8h shifts + 24/7 continuity carryover (+2.22 seats vs Erlang C) |
| **Simple Mode with 95% Interval Floor** | 20 | 20 | 23.53 / 24 | 86.3% | 92.9% | Qualified slots ($\ge 5$ calls) pooled pass share $\ge 95\%$ |
| **Agent Sim (Auto 2-hour Roster)** | 19 | 24 | 39.07 / 40 | 83.1% | 90.2% | 12 eligible starts; includes 7/5 days-off cover & 15% shrinkage |
| **Agent Sim (Restricted 3-Wave: 00/08/16)** | 27 | 32 | 52.09 / 53 | 85.8% | 90.1% | Restricting to 3 starts costs **+13 HC** (+13.02 exact) vs 2h auto-roster |

## Running Locally

```bash
# Install dependencies (clean peer resolution)
npm install

# Run all 41 self-tests and 28 UAT trust benchmark gates (G1-G8)
npm test

# Benchmark 24/7 real dataset
npx tsx scripts/benchmark-247.ts

# Rebuild inline worker bundle and start Vite dev server on port 3000
npm run dev

# Typecheck and lint
npm run lint
```

## Building & Opening the Standalone Single HTML

- After downloading the project, open **`Queue_Simulator.html`** (at the project root) or **`dist/index.html`** directly in any browser—no server, Node.js, or internet connection required.
- Note: the root `/index.html` is the Vite development entry point (`src/main.tsx`) used by `npm run dev` and does not run directly via `file://`.

```bash
# Rebuilds workerBundle.ts, runs vite build, and packages Queue_Simulator.html + dist/index.html
npm run build
```
