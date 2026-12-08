// Section 4: Seeded PRNG (sfc32), deterministic 32-bit hash seed derivation,
// and exact variate generators (Uniform, Exponential, Lognormal, Gamma, Poisson).

function mix32(x: number): number {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

export function hashSeed(
  baseSeed: number,
  rep: number,
  dateIndex: number,
  slotIndex: number,
  callIndex: number,
  stream: number
): [number, number, number, number] {
  let h1 = (baseSeed ^ 0x9e3779b9) >>> 0;
  let h2 = (rep ^ 0x7f4a7c15) >>> 0;
  let h3 = (dateIndex ^ 0x517cc1b7) >>> 0;
  let h4 = ((slotIndex * 1000003 + callIndex) ^ (stream * 0x27d4eb2d)) >>> 0;

  h1 = mix32(h1 ^ Math.imul(rep + 1, 0x9e3779b1));
  h2 = mix32(h2 ^ Math.imul(dateIndex + 1, 0x85ebca77) ^ h1);
  h3 = mix32(h3 ^ Math.imul(slotIndex + 1, 0xc2b2ae3d) ^ h2);
  h4 = mix32(h4 ^ Math.imul(callIndex + 1, 0x27d4eb2f) ^ Math.imul(stream + 1, 0x165667b1) ^ h3);

  h1 = mix32(h1 ^ h4);
  h2 = mix32(h2 ^ h1);
  h3 = mix32(h3 ^ h2);
  h4 = mix32(h4 ^ h3);

  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function createSfc32(seedTuple: [number, number, number, number]): () => number {
  let a = seedTuple[0] >>> 0;
  let b = seedTuple[1] >>> 0;
  let c = seedTuple[2] >>> 0;
  let d = seedTuple[3] >>> 0;

  const next = () => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };

  for (let i = 0; i < 12; i++) next();
  return next;
}

export function makeRng(
  baseSeed: number,
  rep: number,
  dateIndex: number,
  slotIndex: number,
  callIndex: number,
  stream: number
): () => number {
  return createSfc32(hashSeed(baseSeed, rep, dateIndex, slotIndex, callIndex, stream));
}

export function sampleExponential(rng: () => number, mean: number): number {
  if (mean <= 0) return 0;
  const u = rng();
  // u is in [0, 1), so 1 - u is in (0, 1]
  return -mean * Math.log(1 - u);
}

export function sampleNormal(rng: () => number): number {
  let u1 = rng();
  if (u1 < 1e-12) u1 = 1e-12;
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function sampleLognormal(rng: () => number, mean: number, cv: number): number {
  if (mean <= 0) return 0;
  if (cv <= 0) return mean;
  const sigma2 = Math.log(1 + cv * cv);
  const sigma = Math.sqrt(sigma2);
  const mu = Math.log(mean) - 0.5 * sigma2;
  const z = sampleNormal(rng);
  return Math.exp(mu + sigma * z);
}

export function sampleGamma(rng: () => number, mean: number, cv: number): number {
  if (mean <= 0) return 0;
  if (cv <= 0) return mean;
  const shape = 1 / (cv * cv);
  const scale = mean / shape;

  // Marsaglia and Tsang (2000) exact Gamma(shape, 1)
  if (shape < 1) {
    const g = sampleGamma(rng, 1, 1 / Math.sqrt(shape + 1)) * (shape + 1);
    let u = rng();
    if (u < 1e-15) u = 1e-15;
    // Wait: g here has mean shape+1, which is Gamma(shape+1, 1)
    return g * Math.pow(u, 1 / shape) * scale;
  }

  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
  }
}

export function sampleHandleTime(
  rng: () => number,
  meanAht: number,
  dist: 'exponential' | 'lognormal' | 'gamma' | 'fixed',
  cv: number
): number {
  if (meanAht <= 0) return 0;
  if (dist === 'fixed') return meanAht;
  if (dist === 'lognormal') return sampleLognormal(rng, meanAht, cv);
  if (dist === 'gamma') return sampleGamma(rng, meanAht, cv);
  return sampleExponential(rng, meanAht);
}

export function samplePoisson(rng: () => number, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda < 30) {
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rng();
    } while (p > L);
    return k - 1;
  }
  // Hormann PTRS algorithm for exact Poisson(lambda)
  const slam = Math.sqrt(lambda);
  const loglam = Math.log(lambda);
  const b = 0.931 + 2.53 * slam;
  const a = -0.059 + 0.02483 * b;
  const invalpha = 1.1239 + 1.1328 / (b - 3.4);
  const vr = 0.9277 - 3.6224 / (b - 2);
  for (;;) {
    const u = rng() - 0.5;
    const v = rng();
    const us = 0.5 - Math.abs(u);
    const k = Math.floor(((2 * a) / us + b) * u + lambda + 0.43);
    if (us >= 0.07 && v <= vr) return k;
    if (k < 0) continue;
    if (us < 0.013 && v > us) continue;
    if (Math.log((v * invalpha) / (a / (us * us) + b)) <= -lambda + k * loglam - logFactorial(k)) {
      return k;
    }
  }
}

function logFactorial(n: number): number {
  // Stirling / Lanczos log(n!)
  if (n <= 1) return 0;
  const x = n + 1;
  const c = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += c[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
