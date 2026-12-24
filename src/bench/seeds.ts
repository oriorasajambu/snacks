import { hashString } from '../rng';

/**
 * The benchmark's frozen game lists. Changing a set, a count, a seed formula,
 * a limit or a metric bumps BENCH_VERSION.
 */
export const BENCH_VERSION = 1;

export type BenchSet = 'dev' | 'test';

export interface BoardSpec {
  readonly width: number;
  readonly height: number;
  readonly games: number;
}

/** Boards in report order: the 20x20 headline first. */
export const SETS: Readonly<Record<BenchSet, readonly BoardSpec[]>> = {
  dev: [
    { width: 20, height: 20, games: 200 },
    { width: 10, height: 10, games: 100 },
    { width: 30, height: 30, games: 20 },
  ],
  test: [
    { width: 20, height: 20, games: 1000 },
    { width: 10, height: 10, games: 500 },
    { width: 30, height: 30, games: 200 },
  ],
};

export function boardKey(width: number, height: number): string {
  return `${width}x${height}`;
}

/** Seed i of a set on a board: `hashString("snacks-bench-<set>-v1:<w>x<h>:<i>")`. */
export function benchSeed(set: BenchSet, width: number, height: number, i: number): number {
  return hashString(`snacks-bench-${set}-v1:${boardKey(width, height)}:${i}`);
}

/** Every seed of a set on one board, in order. */
export function seedList(set: BenchSet, board: BoardSpec): number[] {
  const out: number[] = [];
  for (let i = 0; i < board.games; i++) out.push(benchSeed(set, board.width, board.height, i));
  return out;
}

let heldOut: ReadonlySet<number> | null = null;

/** Every test seed on every board. Training must never play these. */
export function heldOutSeeds(): ReadonlySet<number> {
  if (!heldOut) {
    const s = new Set<number>();
    for (const board of SETS.test) for (const seed of seedList('test', board)) s.add(seed);
    heldOut = s;
  }
  return heldOut;
}

export function isHeldOutSeed(seed: number): boolean {
  return heldOutSeeds().has(seed);
}

/**
 * Training seed i, from its own list, skipping any that happen to equal a
 * held-out test seed (seeds are 32-bit, so a long training run would hit a
 * few by chance). Python training reads bench/heldout-seeds.json instead.
 */
export function trainingSeed(i: number): number {
  let salt = 0;
  for (;;) {
    const seed = hashString(`snacks-train-v1:${i}${salt ? `:${salt}` : ''}`);
    if (!isHeldOutSeed(seed)) return seed;
    salt++;
  }
}
