import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BASELINE_IDS } from '../src/ai/baselines';
import { REPORT_SCHEMA } from '../src/bench/core';
import type { BoardReport } from '../src/bench/core';
import { BENCH_VERSION, boardKey, heldOutSeeds, seedList, SETS } from '../src/bench/seeds';
import { ENGINE_VERSION } from '../src/engine';

const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')) as T;

describe('committed benchmark files', () => {
  it('list exactly the held-out test seeds', () => {
    const file = read<{ schema: string; bench: number; seeds: number[] }>(
      'bench/heldout-seeds.json',
    );
    expect(file.schema).toBe('snacks-heldout-seeds/v1');
    expect(file.bench).toBe(BENCH_VERSION);
    expect(file.seeds).toEqual([...heldOutSeeds()]);
  });

  for (const set of ['dev', 'test'] as const) {
    it(`have ${set} results for every board and baseline, from this engine`, () => {
      for (const b of SETS[set]) {
        const key = boardKey(b.width, b.height);
        const path = `bench/results/${set}/${key}.json`;
        expect(existsSync(new URL(`../${path}`, import.meta.url))).toBe(true);
        const r = read<BoardReport>(path);
        expect([r.schema, r.bench, r.engine, r.set]).toEqual([
          REPORT_SCHEMA,
          BENCH_VERSION,
          ENGINE_VERSION,
          set,
        ]);
        expect(r.agents.map((a) => a.id)).toEqual([...BASELINE_IDS]);
        const seeds = seedList(set, b);
        for (const a of r.agents) {
          if (!a.applicable) continue;
          expect(a.games.map((g) => g.seed)).toEqual(seeds);
        }
      }
    });
  }
});
