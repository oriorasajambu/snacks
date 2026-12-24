import { capFor, runGame, stallLimitFor } from '../ai';
import type { RunOutcome, RunResult } from '../ai';
import { agents, BASELINE_IDS } from '../ai/baselines';
import type { AgentRegistry } from '../ai/registry';
import { ENGINE_VERSION } from '../engine';
import type { GameConfig } from '../engine';
import { hashString } from '../rng';
import { benchSeed, BENCH_VERSION, boardKey } from './seeds';
import type { BenchSet, BoardSpec } from './seeds';
import {
  bootstrapMean,
  bootstrapUnpaired,
  mean,
  quantileSorted,
  round6,
  roundInterval,
  verdictOf,
  wilson,
} from './stats';
import type { Interval, Verdict } from './stats';

export const REPORT_SCHEMA = 'snacks-bench/v1';
export const COMPARISONS_SCHEMA = 'snacks-bench-comparisons/v1';

export type BenchOutcome = RunOutcome | 'n/a';
export const OUTCOMES: readonly BenchOutcome[] = [
  'won',
  'dead-wall',
  'dead-self',
  'stalled',
  'capped',
  'error',
  'n/a',
];

/** One benchmark game. Field names are flat so a dashboard can read rows as a table. */
export interface GameRow {
  readonly i: number;
  readonly seed: number;
  readonly agentSeed: number;
  readonly outcome: BenchOutcome;
  readonly score: number;
  readonly ticks: number;
  /** Set only for outcome `error`. */
  readonly error?: string;
}

export interface BenchJob {
  readonly set: BenchSet;
  readonly width: number;
  readonly height: number;
  readonly i: number;
  readonly agentId: string;
}

export function benchConfig(job: BenchJob): GameConfig {
  return {
    width: job.width,
    height: job.height,
    preset: 'normal',
    seed: benchSeed(job.set, job.width, job.height, job.i),
  };
}

/** Plays one benchmark game with the benchmark's limits. */
export function playJob(job: BenchJob, registry: AgentRegistry = agents): RunResult {
  return runGame(benchConfig(job), registry.create(job.agentId), {
    agentId: job.agentId,
    stallLimit: stallLimitFor(job.width, job.height),
    maxTicks: capFor(job.width, job.height),
  });
}

export function runJob(job: BenchJob, registry: AgentRegistry = agents): GameRow {
  const r = playJob(job, registry);
  const row: GameRow = {
    i: job.i,
    seed: benchConfig(job).seed,
    agentSeed: r.agentSeed,
    outcome: r.outcome,
    score: r.score,
    ticks: r.ticks,
  };
  return r.error ? { ...row, error: `tick ${r.error.tick}: ${r.error.message}` } : row;
}

/** Every job of a set, for the chosen boards and agents, in report order. */
export function jobsFor(
  set: BenchSet,
  boards: readonly BoardSpec[],
  agentIds: readonly string[],
  registry: AgentRegistry = agents,
): BenchJob[] {
  const jobs: BenchJob[] = [];
  for (const b of boards) {
    for (const agentId of agentIds) {
      if (!registry.supports(agentId, b.width, b.height)) continue;
      for (let i = 0; i < b.games; i++) {
        jobs.push({ set, width: b.width, height: b.height, i, agentId });
      }
    }
  }
  return jobs;
}

export function jobKey(job: BenchJob): string {
  return `${boardKey(job.width, job.height)}|${job.agentId}|${job.i}`;
}

export function fillOf(row: GameRow, width: number, height: number): number {
  return row.score / (width * height - 3);
}

export interface AgentSummary {
  readonly games: number;
  readonly fill: Interval;
  readonly score: {
    readonly mean: number;
    readonly median: number;
    readonly p10: number;
    readonly p90: number;
  };
  readonly winRate: Interval;
  /** Total moves over total food; null when nothing was eaten. */
  readonly movesPerFood: number | null;
  readonly outcomes: Readonly<Record<BenchOutcome, number>>;
}

export interface AgentReport {
  readonly id: string;
  readonly label: string;
  /** False when the agent can't play this board (Hamiltonian on an odd number of cells). */
  readonly applicable: boolean;
  readonly summary: AgentSummary | null;
  readonly games: readonly GameRow[];
}

export interface BoardReport {
  readonly schema: typeof REPORT_SCHEMA;
  readonly game: 'snacks';
  readonly bench: number;
  readonly engine: number;
  readonly set: BenchSet;
  readonly board: { readonly width: number; readonly height: number };
  readonly limits: { readonly stall: number; readonly cap: number };
  readonly agents: readonly AgentReport[];
}

function bootSeed(...parts: (string | number)[]): number {
  return hashString(`snacks-bench-boot-v${BENCH_VERSION}:${parts.join(':')}`);
}

export function summarize(
  rows: readonly GameRow[],
  set: BenchSet,
  width: number,
  height: number,
  agentId: string,
): AgentSummary {
  const fills = rows.map((r) => fillOf(r, width, height));
  const scores = rows.map((r) => r.score).sort((a, b) => a - b);
  const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<BenchOutcome, number>;
  let ticks = 0;
  let food = 0;
  for (const r of rows) {
    outcomes[r.outcome]++;
    ticks += r.ticks;
    food += r.score;
  }
  return {
    games: rows.length,
    fill: roundInterval(
      bootstrapMean(fills, bootSeed(set, boardKey(width, height), agentId, 'fill')),
    ),
    score: {
      mean: round6(mean(scores)),
      median: quantileSorted(scores, 0.5),
      p10: quantileSorted(scores, 0.1),
      p90: quantileSorted(scores, 0.9),
    },
    winRate: roundInterval(wilson(outcomes.won, rows.length)),
    movesPerFood: food > 0 ? round6(ticks / food) : null,
    outcomes,
  };
}

export function boardReport(
  set: BenchSet,
  board: BoardSpec,
  agentIds: readonly string[],
  rowsByAgent: ReadonlyMap<string, readonly GameRow[]>,
  registry: AgentRegistry = agents,
): BoardReport {
  const { width, height } = board;
  return {
    schema: REPORT_SCHEMA,
    game: 'snacks',
    bench: BENCH_VERSION,
    engine: ENGINE_VERSION,
    set,
    board: { width, height },
    limits: { stall: stallLimitFor(width, height), cap: capFor(width, height) },
    agents: agentIds.map((id) => {
      const entry = registry.get(id);
      if (!registry.supports(id, width, height)) {
        return { id, label: entry.label, applicable: false, summary: null, games: [] };
      }
      const rows = [...(rowsByAgent.get(id) ?? [])].sort((a, b) => a.i - b.i);
      return {
        id,
        label: entry.label,
        applicable: true,
        summary: summarize(rows, set, width, height, id),
        games: rows,
      };
    }),
  };
}

export interface Comparison {
  /** The challenger. */
  readonly a: string;
  /** The baseline it is measured against. */
  readonly b: string;
  readonly games: number;
  /** a's fill minus b's, paired by seed and unpaired. */
  readonly fill: {
    readonly paired: Interval;
    readonly unpaired: Interval;
    readonly verdict: Verdict;
  };
  /**
   * Present when either agent won every game: b's moves per food minus a's
   * (above zero means a is faster), over the games both won.
   */
  readonly speed: {
    readonly games: number;
    readonly paired: Interval;
    readonly verdict: Verdict;
  } | null;
  /** The fill verdict, or the speed verdict when fill ties and speed was measured. */
  readonly verdict: Verdict;
}

export interface ComparisonsFile {
  readonly schema: typeof COMPARISONS_SCHEMA;
  readonly bench: number;
  readonly engine: number;
  readonly set: BenchSet;
  readonly boards: readonly {
    readonly board: string;
    readonly pairs: readonly Comparison[];
  }[];
}

/** Compares a (challenger) with b (baseline) on one board. */
export function compare(report: BoardReport, a: AgentReport, b: AgentReport): Comparison {
  const { width, height } = report.board;
  const key = boardKey(width, height);
  const byI = new Map(b.games.map((g) => [g.i, g]));
  const pairs = a.games.flatMap((g) => {
    const h = byI.get(g.i);
    return h ? [[g, h] as const] : [];
  });
  const diffs = pairs.map(([x, y]) => fillOf(x, width, height) - fillOf(y, width, height));
  const paired = roundInterval(
    bootstrapMean(diffs, bootSeed(report.set, key, a.id, b.id, 'paired')),
  );
  const unpaired = roundInterval(
    bootstrapUnpaired(
      a.games.map((g) => fillOf(g, width, height)),
      b.games.map((g) => fillOf(g, width, height)),
      bootSeed(report.set, key, a.id, b.id, 'unpaired'),
    ),
  );
  const fillVerdict = verdictOf(paired);

  let speed: Comparison['speed'] = null;
  const perfect = (r: AgentReport): boolean =>
    r.summary !== null && r.summary.games > 0 && r.summary.outcomes.won === r.summary.games;
  if (perfect(a) || perfect(b)) {
    const both = pairs.filter(([x, y]) => x.outcome === 'won' && y.outcome === 'won');
    const sd = both.map(([x, y]) => y.ticks / y.score - x.ticks / x.score);
    const p = roundInterval(bootstrapMean(sd, bootSeed(report.set, key, a.id, b.id, 'speed')));
    speed = { games: both.length, paired: p, verdict: both.length > 0 ? verdictOf(p) : 'ties' };
  }
  const verdict = fillVerdict === 'ties' && speed ? speed.verdict : fillVerdict;
  return {
    a: a.id,
    b: b.id,
    games: pairs.length,
    fill: { paired, unpaired, verdict: fillVerdict },
    speed,
    verdict,
  };
}

/** Every ordered pair of applicable agents on each board. */
export function comparisons(set: BenchSet, reports: readonly BoardReport[]): ComparisonsFile {
  return {
    schema: COMPARISONS_SCHEMA,
    bench: BENCH_VERSION,
    engine: ENGINE_VERSION,
    set,
    boards: reports.map((r) => {
      const live = r.agents.filter((x) => x.applicable);
      const pairs: Comparison[] = [];
      for (const a of live) for (const b of live) if (a !== b) pairs.push(compare(r, a, b));
      return { board: boardKey(r.board.width, r.board.height), pairs };
    }),
  };
}

/**
 * JSON with two-space indents, except each game row on one line, so a file
 * of thousands of games stays readable and diffs show one line per game.
 */
export function stringifyReport(value: unknown): string {
  const rows: string[] = [];
  const text = JSON.stringify(
    value,
    (key, v: unknown) => {
      if (key === 'games' && Array.isArray(v)) {
        rows.push(
          v.length === 0
            ? '[]'
            : `[\n${v.map((g) => `@@INDENT@@${JSON.stringify(g)}`).join(',\n')}\n@@END@@]`,
        );
        return `@@ROWS${rows.length - 1}@@`;
      }
      return v;
    },
    2,
  );
  return (
    text.replace(
      /^( *)("games": )"@@ROWS(\d+)@@"/gm,
      (_m, indent: string, label: string, n: string) => {
        const block = rows[Number(n)] as string;
        return `${indent}${label}${block.replace(/@@INDENT@@/g, `${indent}  `).replace('@@END@@', indent)}`;
      },
    ) + '\n'
  );
}

export { BASELINE_IDS };
