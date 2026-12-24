import { describe, expect, it } from 'vitest';
import { agents } from '../src/ai/baselines';
import { AgentRegistry } from '../src/ai/registry';
import {
  boardReport,
  compare,
  comparisons,
  jobsFor,
  runJob,
  stringifyReport,
  summarize,
} from '../src/bench/core';
import type { GameRow } from '../src/bench/core';
import { resultsMarkdown } from '../src/bench/markdown';
import {
  benchSeed,
  BENCH_VERSION,
  heldOutSeeds,
  isHeldOutSeed,
  seedList,
  SETS,
  trainingSeed,
} from '../src/bench/seeds';
import {
  bootstrapMean,
  bootstrapUnpaired,
  mean,
  quantile,
  Sampler,
  verdictOf,
  wilson,
} from '../src/bench/stats';

describe('seed lists', () => {
  it('are frozen', () => {
    expect(BENCH_VERSION).toBe(1);
    expect(SETS.dev.map((b) => [b.width, b.games])).toEqual([
      [20, 200],
      [10, 100],
      [30, 20],
    ]);
    expect(SETS.test.map((b) => [b.width, b.games])).toEqual([
      [20, 1000],
      [10, 500],
      [30, 200],
    ]);
    // First seeds pinned: a change here changes every result.
    expect(benchSeed('test', 20, 20, 0)).toBe(benchSeed('test', 20, 20, 0));
    expect(seedList('dev', { width: 20, height: 20, games: 3 })).toEqual([
      1471269521, 1099162139, 3618942614,
    ]);
  });

  it('never share a seed between dev and test', () => {
    const dev = new Set(SETS.dev.flatMap((b) => seedList('dev', b)));
    const test = SETS.test.flatMap((b) => seedList('test', b));
    expect(test.filter((s) => dev.has(s))).toEqual([]);
    expect(heldOutSeeds().size).toBe(new Set(test).size);
  });

  it('keep test seeds out of training', () => {
    const test = seedList('test', SETS.test[0]!);
    expect(test.every(isHeldOutSeed)).toBe(true);
    for (let i = 0; i < 2000; i++) expect(isHeldOutSeed(trainingSeed(i))).toBe(false);
    expect(trainingSeed(5)).toBe(trainingSeed(5));
  });
});

describe('statistics', () => {
  it('repeat for the same resample seed', () => {
    const xs = Array.from({ length: 300 }, (_, i) => (i * 37) % 101);
    expect(bootstrapMean(xs, 9)).toEqual(bootstrapMean(xs, 9));
    expect(bootstrapMean(xs, 9)).not.toEqual(bootstrapMean(xs, 10));
    const ci = bootstrapMean(xs, 9);
    expect(ci.mean).toBeCloseTo(mean(xs), 12);
    expect(ci.lo).toBeLessThan(ci.mean);
    expect(ci.hi).toBeGreaterThan(ci.mean);
  });

  it('give a zero-width interval when every value is the same', () => {
    expect(bootstrapMean([1, 1, 1, 1], 3)).toEqual({ mean: 1, lo: 1, hi: 1 });
  });

  it('match known Wilson intervals', () => {
    const w = wilson(81, 263);
    expect(w.lo).toBeCloseTo(0.2553, 3);
    expect(w.hi).toBeCloseTo(0.3662, 3);
    const all = wilson(200, 200);
    expect(all.hi).toBe(1);
    expect(all.lo).toBeCloseTo(0.98116, 4);
  });

  it('call beats, ties and loses', () => {
    expect(verdictOf({ mean: 0.1, lo: 0.01, hi: 0.2 })).toBe('beats');
    expect(verdictOf({ mean: 0, lo: -0.01, hi: 0.02 })).toBe('ties');
    expect(verdictOf({ mean: -0.1, lo: -0.2, hi: -0.01 })).toBe('loses');
    expect(verdictOf({ mean: 0, lo: 0, hi: 0 })).toBe('ties');
    const lead = bootstrapUnpaired([5, 6, 7, 6, 5, 6], [1, 2, 1, 2, 1, 2], 4);
    expect(verdictOf(lead)).toBe('beats');
  });

  it('sample indices in range', () => {
    const s = new Sampler(1);
    for (let k = 0; k < 10_000; k++) {
      const v = s.index(7);
      expect(v >= 0 && v < 7).toBe(true);
    }
    expect(quantile([5, 1, 3, 2, 4], 0.5)).toBe(3);
  });
});

/** A tiny registry and set for fast end-to-end checks. */
function small(): { rows: Map<string, GameRow[]>; ids: string[] } {
  const ids = ['hamiltonian@1', 'survival@1', 'greedy-bfs@1', 'random@1'];
  const board = { width: 10, height: 10, games: 12 };
  const rows = new Map<string, GameRow[]>();
  for (const job of jobsFor('dev', [board], ids)) {
    const list = rows.get(job.agentId) ?? [];
    list.push(runJob(job));
    rows.set(job.agentId, list);
  }
  return { rows, ids };
}

describe('reports', () => {
  const board = { width: 10, height: 10, games: 12 };
  const { rows, ids } = small();
  const report = boardReport('dev', board, ids, rows);

  it('summarise each agent', () => {
    const ham = report.agents[0]!;
    expect(ham.summary?.fill).toEqual({ mean: 1, lo: 1, hi: 1 });
    expect(ham.summary?.outcomes.won).toBe(12);
    const random = report.agents.find((a) => a.id === 'random@1')!;
    expect(random.summary!.fill.mean).toBeLessThan(0.05);
    expect(Object.keys(ham.summary!.outcomes)).toEqual([
      'won',
      'dead-wall',
      'dead-self',
      'stalled',
      'capped',
      'error',
      'n/a',
    ]);
  });

  it('mark Hamiltonian n/a on a board with an odd number of cells', () => {
    const odd = boardReport('dev', { width: 5, height: 5, games: 2 }, ['hamiltonian@1'], new Map());
    expect(odd.agents[0]).toMatchObject({ applicable: false, summary: null, games: [] });
    expect(jobsFor('dev', [{ width: 5, height: 5, games: 2 }], ['hamiltonian@1'])).toEqual([]);
  });

  it('judge the stronger agent the winner, and settle a tie with a perfect agent on speed', () => {
    const get = (id: string) => report.agents.find((a) => a.id === id)!;
    expect(compare(report, get('survival@1'), get('greedy-bfs@1')).verdict).toBe('beats');
    expect(compare(report, get('greedy-bfs@1'), get('survival@1')).verdict).toBe('loses');
    const self = compare(report, get('hamiltonian@1'), get('hamiltonian@1'));
    expect(self.fill.verdict).toBe('ties');
    expect(self.speed?.games).toBe(12);
    expect(self.verdict).toBe('ties');
    const all = comparisons('dev', [report]);
    expect(all.boards[0]!.pairs).toHaveLength(4 * 3);
  });

  it('write the same bytes for the same games', () => {
    const again = boardReport('dev', board, ids, small().rows);
    expect(stringifyReport(again)).toBe(stringifyReport(report));
    const text = stringifyReport(report);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(report)));
    // One line per game row.
    expect(text.split('\n').filter((l) => l.trim().startsWith('{"i":'))).toHaveLength(12 * 4);
  });

  it('render a results page', () => {
    const md = resultsMarkdown([report], comparisons('dev', [report]), {}, 'abc1234');
    expect(md).toContain('## 10x10 (12 games)');
    expect(md).toContain('| Survival (`survival@1`) |');
    expect(md).toContain('Verdicts, row against column');
  });

  it('record a failing agent as an error row, never a crash', () => {
    const reg = new AgentRegistry().register({
      id: 'broken@1',
      label: 'Broken',
      summary: '',
      create: () => ({
        act: () => {
          throw new Error('nope');
        },
      }),
    });
    const row = runJob({ set: 'dev', width: 10, height: 10, i: 0, agentId: 'broken@1' }, reg);
    expect(row.outcome).toBe('error');
    expect(row.error).toBe('tick 0: nope');
    const s = summarize([row], 'dev', 10, 10, 'broken@1');
    expect(s.outcomes.error).toBe(1);
    expect(s.movesPerFood).toBeNull();
  });

  it('uses the registry the game uses', () => {
    expect(agents.list()).toHaveLength(5);
  });
});
