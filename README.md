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
- **Erlang C / A & Student-t Confidence Intervals**:
  - Traffic intensity: $A = \frac{\text{CallsPerSlot} \cdot \text{AHT}}{\text{SlotSec}}$
  - Delay probability: $P_w = C(n, A)$ via numerically stable Erlang-B recursion
  - Service Level: $\text{SL}(T) = 1 - C(n, A) \exp\left(-\frac{(n - A) T}{\text{AHT}}\right)$
  - Average Speed of Answer (all calls): $\text{ASA} = \frac{C(n, A) \cdot \text{AHT}}{n - A}$
  - Erlang-A birth-death abandonment rate with exponential patience $\theta = 3600 / P$.
  - Replication CIs use exact regularized incomplete beta quantiles for Student's $t_{\alpha/2, R-1}$.
- **Agent & Shift Simulator (`3B. Agent & Shift Sim`)**:
  - Supports **per-interval staffing curves** (CSV per date/interval), configurable **shift templates** (start, length, paid breaks, lunch window, ACW, scheduled aux), **peak-protection** break rules, **agent proficiency tiers** (AHT multiplier & optional occupancy cap), and **Mon–Sun off-day patterns** (e.g., UAE Fri–Sat weekends).
  - Agent states tracked: `available`, `on_call`, `acw`, `break`, `lunch`, `meeting`, `training`, `offline`.
  - Exact extended time conservation per agent-day:
    $$H + \text{ACW} + V + U = S_{\text{floor}}, \qquad S_{\text{floor}} + B_{\text{break+lunch+meeting+training}} = S_{\text{gross}}$$
  - Shrinkage converts floor seats into required headcount via:
    $$\text{Headcount} = \frac{\text{FloorSeats}}{1 - \text{Shrinkage}}$$
    (or directly via simulated Mon–Sun off-days and aux blocks), plus gap vs. uploaded rostered headcount and What-If sensitivity (+10% volume, +5% AHT, +3 pt shrinkage, Combined).

## Running Locally

```bash
# Install dependencies (clean peer resolution)
npm install

# Run all 27 self-tests and UAT trust benchmark gates (G1-G8)
npm test

# Rebuild inline worker bundle and start Vite dev server on port 3000
npm run dev

# Typecheck
npm run lint
```

## Building & Opening the Standalone Single HTML

- After downloading the project, open **`Queue_Simulator.html`** (at the project root) or **`dist/index.html`** directly in any browser—no server, Node.js, or internet connection required.
- Note: the root `/index.html` is the Vite development entry point (`src/main.tsx`) used by `npm run dev` and does not run directly via `file://`.

```bash
# Rebuilds workerBundle.ts, runs vite build, and packages Queue_Simulator.html + dist/index.html
npm run build
```
