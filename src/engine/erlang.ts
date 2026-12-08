// Section 7: Exact Erlang B, Erlang C, Erlang SL, Erlang ASA, Erlang A, and Fractional Agents.
// Section 6.9: Exact Student-t quantile (no normal approximation below 30 replications).

export function erlangB(n: number, A: number): number {
  if (n <= 0) return 1;
  if (A <= 0) return 0;
  let b = 1;
  for (let k = 1; k <= n; k++) {
    b = (A * b) / (k + A * b);
  }
  return b;
}

export function erlangC(n: number, A: number): number {
  if (n <= 0) return 1;
  if (A <= 0) return 0;
  if (A >= n) return 1;
  const b = erlangB(n, A);
  const denom = 1 - (A / n) * (1 - b);
  if (denom <= 0) return 1;
  const c = b / denom;
  return Math.max(0, Math.min(1, c));
}

export function erlangSL(n: number, A: number, ahtSec: number, T: number): number {
  if (A <= 0) return n >= 0 ? 1 : 0;
  if (A >= n) return 0;
  const c = erlangC(n, A);
  return Math.max(0, Math.min(1, 1 - c * Math.exp(-((n - A) * T) / ahtSec)));
}

export function erlangASAAll(n: number, A: number, ahtSec: number): number {
  if (A <= 0) return 0;
  if (A >= n) return Infinity;
  const c = erlangC(n, A);
  return (c * ahtSec) / (n - A);
}

export function erlangASAQueued(n: number, A: number, ahtSec: number): number {
  if (A >= n) return Infinity;
  return ahtSec / (n - A);
}

export function erlangA(
  n: number,
  callsPerSlot: number,
  slotSeconds: number,
  ahtSec: number,
  patienceSec: number
): { abandon: number; ansPct: number } {
  if (callsPerSlot <= 0) return { abandon: 0, ansPct: 1 };
  if (patienceSec <= 0) return { abandon: 1, ansPct: 0 };
  if (!isFinite(patienceSec)) return { abandon: 0, ansPct: 1 };

  const lam = (callsPerSlot * 3600) / slotSeconds;
  const mu = 3600 / ahtSec;
  const th = 3600 / patienceSec;

  const evalInt = (nInt: number) => {
    let w = 1;
    let sumW = 1;
    let sumQ = 0;
    const maxIter = Math.max(5000, nInt * 20 + 2000);
    for (let k = 1; k <= maxIter; k++) {
      const rate = k <= nInt ? k * mu : nInt * mu + (k - nInt) * th;
      w = (w * lam) / rate;
      sumW += w;
      if (k > nInt) {
        sumQ += w * (k - nInt);
      }
      if (w > 1e150) {
        w *= 1e-150;
        sumW *= 1e-150;
        sumQ *= 1e-150;
      }
      if (k > nInt && lam / rate < 1 && w < sumW * 1e-12) {
        break;
      }
    }
    const abandon = Math.max(0, Math.min(1, (th * sumQ) / (lam * sumW)));
    return { abandon, ansPct: 1 - abandon };
  };

  const nFloor = Math.floor(n);
  if (Math.abs(n - nFloor) < 1e-12) {
    return evalInt(nFloor);
  }
  const resLow = evalInt(nFloor);
  const resHigh = evalInt(nFloor + 1);
  const frac = n - nFloor;
  const abandon = resLow.abandon + frac * (resHigh.abandon - resLow.abandon);
  return { abandon, ansPct: 1 - abandon };
}

export function erlangAgentsExact(
  A: number,
  ahtSec: number,
  T: number,
  targetSLFraction: number,
  maxAgents = 5000
): { agents: number; fracAgents: number } {
  if (A <= 0) return { agents: 0, fracAgents: 0 };
  let n = Math.max(1, Math.floor(A) + 1);
  // Step until strictly above target (ernlg_C.txt semantics)
  while (n < maxAgents && erlangSL(n, A, ahtSec, T) <= targetSLFraction) {
    n++;
  }
  const slCurr = erlangSL(n, A, ahtSec, T);
  const slPrev = n - 1 <= A ? 0 : erlangSL(n - 1, A, ahtSec, T);
  const denom = slCurr - slPrev;
  const fracRaw = denom > 0 ? n - 1 + (targetSLFraction - slPrev) / denom : n;
  const fracAgents = Math.round(fracRaw * 100) / 100;
  return { agents: n, fracAgents };
}

// Section 6.9: Exact two-tailed Student-t critical value t_{1 - alpha/2, df}
function logGamma(z: number): number {
  const c = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += c[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function betainc(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

export function studentTCDF(t: number, df: number): number {
  if (df <= 0) return 0.5;
  const x = df / (df + t * t);
  const ib = betainc(df / 2, 0.5, x);
  if (t >= 0) return 1 - 0.5 * ib;
  return 0.5 * ib;
}

export function studentTQuantile(confidenceLevel: number, df: number): number {
  if (df <= 0) return 0;
  const target = 0.5 + confidenceLevel / 2;
  let lo = 0;
  let hi = 100;
  while (studentTCDF(hi, df) < target && hi < 1e6) {
    hi *= 2;
  }
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (studentTCDF(mid, df) < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}
