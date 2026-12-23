/**
 * Seeded pseudo-random number generator (sfc32) and string hashing.
 *
 * Everything here is pure: a generator's state is a plain object that is
 * copied, never mutated, so the same seed always gives the same sequence on
 * every machine. The engine must never call Math.random.
 */

export interface RngState {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

/** 32-bit FNV-1a followed by a murmur3 finaliser, for stable string seeds. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return mix32(h);
}

/** murmur3 fmix32: spreads the bits of a 32-bit integer. */
export function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** splitmix32, used only to expand one seed into four state words. */
function splitmix32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
}

/** Creates a generator from any 32-bit integer seed. */
export function createRng(seed: number): RngState {
  const next = splitmix32(seed);
  let state: RngState = { a: next(), b: next(), c: next(), d: next() };
  // Warm up so nearby seeds diverge quickly.
  for (let i = 0; i < 12; i++) state = nextU32(state)[1];
  return state;
}

/** Returns the next unsigned 32-bit value and the new state. */
export function nextU32(s: RngState): [number, RngState] {
  let { a, b, c, d } = s;
  a >>>= 0;
  b >>>= 0;
  c >>>= 0;
  d >>>= 0;
  const t = (((a + b) >>> 0) + d) >>> 0;
  d = (d + 1) >>> 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) >>> 0;
  c = ((c << 21) | (c >>> 11)) >>> 0;
  c = (c + t) >>> 0;
  return [t, { a: a >>> 0, b, c, d }];
}

/**
 * Returns a uniform integer in [0, n) and the new state. Uses rejection
 * sampling, so every value is exactly equally likely.
 */
export function nextInt(s: RngState, n: number): [number, RngState] {
  if (!Number.isInteger(n) || n <= 0 || n > 0x100000000) {
    throw new RangeError(`nextInt: n must be an integer in 1..2^32, got ${n}`);
  }
  const limit = 0x100000000 - (0x100000000 % n);
  let state = s;
  for (;;) {
    const [v, next] = nextU32(state);
    state = next;
    if (v < limit) return [v % n, state];
  }
}

/** Returns a float in [0, 1) and the new state. */
export function nextFloat(s: RngState): [number, RngState] {
  const [v, next] = nextU32(s);
  return [v / 0x100000000, next];
}

/**
 * A small mutable generator for cosmetic choices (which fruit sprite, particle
 * jitter). It is deliberately separate from the engine's generator so drawing
 * can never change the game.
 */
export class CosmeticRng {
  private state: RngState;

  constructor(seed: number) {
    this.state = createRng(seed);
  }

  float(): number {
    const [v, next] = nextFloat(this.state);
    this.state = next;
    return v;
  }

  int(n: number): number {
    const [v, next] = nextInt(this.state, n);
    this.state = next;
    return v;
  }

  range(min: number, max: number): number {
    return min + this.float() * (max - min);
  }
}
