/**
 * Statistics for the benchmark. Only plus, minus, times, divide and square
 * root are used, which IEEE 754 makes exact everywhere, so every machine
 * writes the same numbers.
 */

/** Resamples per bootstrap. */
export const BOOTSTRAP_RESAMPLES = 10_000;
/** Two-sided 95% normal quantile, for Wilson intervals. */
const Z95 = 1.959963984540054;

/** A small fast mutable sfc32, seeded like src/rng, for resampling only. */
export class Sampler {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    let s = seed >>> 0;
    const next = (): number => {
      s = (s + 0x9e3779b9) >>> 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.a = next();
    this.b = next();
    this.c = next();
    this.d = next();
    for (let i = 0; i < 12; i++) this.u32();
  }

  u32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = ((this.c << 21) | (this.c >>> 11)) >>> 0;
    this.c = (this.c + t) >>> 0;
    return t;
  }

  /** An index in [0, n). Multiply-shift: a tiny bias, but the same everywhere. */
  index(n: number): number {
    return Math.floor((this.u32() * n) / 0x100000000);
  }
}

export function mean(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** The q-quantile of sorted values by the nearest-rank rule. */
export function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil(q * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))] as number;
}

export function quantile(xs: readonly number[], q: number): number {
  return quantileSorted(
    [...xs].sort((a, b) => a - b),
    q,
  );
}

export interface Interval {
  readonly mean: number;
  readonly lo: number;
  readonly hi: number;
}

function percentileInterval(estimate: number, resampled: Float64Array): Interval {
  resampled.sort();
  const b = resampled.length;
  return {
    mean: estimate,
    lo: resampled[Math.floor(0.025 * b)] as number,
    hi: resampled[Math.ceil(0.975 * b) - 1] as number,
  };
}

/** Bootstrap 95% percentile interval for the mean. */
export function bootstrapMean(
  xs: readonly number[],
  seed: number,
  resamples = BOOTSTRAP_RESAMPLES,
): Interval {
  const n = xs.length;
  const est = mean(xs);
  if (n === 0) return { mean: 0, lo: 0, hi: 0 };
  const rng = new Sampler(seed);
  const out = new Float64Array(resamples);
  for (let r = 0; r < resamples; r++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += xs[rng.index(n)] as number;
    out[r] = s / n;
  }
  return percentileInterval(est, out);
}

/** Bootstrap 95% interval for mean(a) - mean(b), resampling each side on its own. */
export function bootstrapUnpaired(
  a: readonly number[],
  b: readonly number[],
  seed: number,
  resamples = BOOTSTRAP_RESAMPLES,
): Interval {
  const est = mean(a) - mean(b);
  if (a.length === 0 || b.length === 0) return { mean: est, lo: est, hi: est };
  const rng = new Sampler(seed);
  const out = new Float64Array(resamples);
  for (let r = 0; r < resamples; r++) {
    let sa = 0;
    for (let i = 0; i < a.length; i++) sa += a[rng.index(a.length)] as number;
    let sb = 0;
    for (let i = 0; i < b.length; i++) sb += b[rng.index(b.length)] as number;
    out[r] = sa / a.length - sb / b.length;
  }
  return percentileInterval(est, out);
}

/** Wilson 95% interval for a proportion. */
export function wilson(successes: number, n: number): Interval {
  if (n === 0) return { mean: 0, lo: 0, hi: 0 };
  const p = successes / n;
  const z2 = Z95 * Z95;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { mean: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

export type Verdict = 'beats' | 'ties' | 'loses';

/** Beats when the whole interval is above zero, loses when it is below, ties otherwise. */
export function verdictOf(diff: Interval): Verdict {
  if (diff.lo > 0) return 'beats';
  if (diff.hi < 0) return 'loses';
  return 'ties';
}

/** Rounds for the report, so files stay readable. Same result on every machine. */
export function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

export function roundInterval(i: Interval): Interval {
  return { mean: round6(i.mean), lo: round6(i.lo), hi: round6(i.hi) };
}
