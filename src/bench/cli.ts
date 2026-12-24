/**
 * The benchmark runner: `npm run bench -- [options]`.
 *
 *   --set dev|test        which frozen set to play (default dev)
 *   --board 20x20,10x10   only these boards (no files are written)
 *   --agents a@1,b@1      only these agents (no files are written)
 *   --workers N           worker threads (default: one per CPU core)
 *   --check               compare with bench/results/<set>/; exit 1 on any change
 *   --update              write bench/results/<set>/ (and, for test, RESULTS.md and held-out seeds)
 *
 * A full run (no --board or --agents) also writes its fresh results to bench/out/<set>/.
 *   --timing              also time each agent's decisions (50 games of 20x20)
 *
 * bench/out is ignored by git.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus } from 'node:os';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { runGame } from '../ai';
import type { Agent, Observation } from '../ai';
import { agents, BASELINE_IDS } from '../ai/baselines';
import { encodeShareCode, shareUrl } from '../replay/share';
import {
  boardReport,
  comparisons,
  fillOf,
  jobKey,
  jobsFor,
  playJob,
  runJob,
  stringifyReport,
} from './core';
import type { BenchJob, BoardReport, GameRow } from './core';
import { resultsMarkdown } from './markdown';
import type { RunLinks } from './markdown';
import { BENCH_VERSION, boardKey, heldOutSeeds, seedList, SETS } from './seeds';
import type { BenchSet, BoardSpec } from './seeds';
import { quantile } from './stats';

/** The live game, for share links in RESULTS.md. */
export const GAME_URL = 'https://oriorasajambu.me/snacks/';

/** Decisions slower than one move at Frenzy's top speed (15 a second) are flagged. */
const FRENZY_MOVE_MS = 1000 / 15;

interface Args {
  set: BenchSet;
  boards: string[] | null;
  agentIds: string[] | null;
  workers: number;
  check: boolean;
  update: boolean;
  timing: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    set: 'dev',
    boards: null,
    agentIds: null,
    workers: availableParallelism(),
    check: false,
    update: false,
    timing: false,
  };
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k] as string;
    const value = (): string => {
      const v = argv[++k];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--set') {
      const v = value();
      if (v !== 'dev' && v !== 'test') throw new Error(`--set must be dev or test, got ${v}`);
      args.set = v;
    } else if (a === '--board') args.boards = value().split(',');
    else if (a === '--agents') args.agentIds = value().split(',');
    else if (a === '--workers') args.workers = Math.max(1, Number.parseInt(value(), 10) || 1);
    else if (a === '--check') args.check = true;
    else if (a === '--update') args.update = true;
    else if (a === '--timing') args.timing = true;
    else throw new Error(`unknown option ${a}`);
  }
  if (args.check && args.update) throw new Error('use --check or --update, not both');
  if (args.update && (args.boards || args.agentIds)) {
    throw new Error('--update writes whole sets; drop --board and --agents');
  }
  return args;
}

/** Plays every job across worker threads; results come back keyed, so the core count never matters. */
async function playAll(
  jobs: readonly BenchJob[],
  workers: number,
  onDone: (job: BenchJob) => void,
): Promise<Map<string, GameRow>> {
  const results = new Map<string, GameRow>();
  // Slowest first, so the long 30x30 games don't trail at the end.
  const cost = (j: BenchJob): number =>
    j.width *
    j.height *
    (j.agentId.startsWith('survival') ? 10 : j.agentId.startsWith('hamiltonian') ? 3 : 1);
  const queue = [...jobs].sort((x, y) => cost(y) - cost(x));
  const n = Math.min(workers, queue.length);
  if (n <= 1) {
    for (const job of queue) {
      results.set(jobKey(job), runJob(job));
      onDone(job);
    }
    return results;
  }
  await new Promise<void>((resolve, reject) => {
    let running = n;
    for (let w = 0; w < n; w++) {
      const worker = new Worker(new URL(import.meta.url));
      const feed = (): void => {
        const job = queue.shift();
        if (job) worker.postMessage(job);
        else {
          void worker.terminate();
          if (--running === 0) resolve();
        }
      };
      worker.on('message', (msg: { job: BenchJob; row: GameRow }) => {
        results.set(jobKey(msg.job), msg.row);
        onDone(msg.job);
        feed();
      });
      worker.on('error', reject);
      feed();
    }
  });
  return results;
}

function workerLoop(): void {
  parentPort?.on('message', (job: BenchJob) => {
    parentPort?.postMessage({ job, row: runJob(job) });
  });
}

function pickBest(
  rows: readonly GameRow[],
  w: number,
  h: number,
  worst: boolean,
): GameRow | undefined {
  return [...rows].sort((x, y) => {
    const d = fillOf(y, w, h) - fillOf(x, w, h);
    if (d !== 0) return worst ? -d : d;
    return x.ticks - y.ticks || x.i - y.i;
  })[0];
}

async function shareLinks(set: BenchSet, reports: readonly BoardReport[]): Promise<RunLinks> {
  const links: Record<string, Record<string, { best: string; worst: string }>> = {};
  for (const r of reports) {
    const { width, height } = r.board;
    const key = boardKey(width, height);
    links[key] = {};
    for (const a of r.agents) {
      if (!a.applicable || a.games.length === 0) continue;
      const make = async (row: GameRow | undefined): Promise<string> => {
        if (!row) return '';
        const run = playJob({ set, width, height, i: row.i, agentId: a.id });
        return shareUrl(
          GAME_URL,
          await encodeShareCode({ replay: run.replay, mode: { kind: 'ai', agentId: a.id } }),
        );
      };
      links[key][a.id] = {
        best: await make(pickBest(a.games, width, height, false)),
        worst: await make(pickBest(a.games, width, height, true)),
      };
    }
  }
  return links;
}

interface TimingRow {
  readonly id: string;
  readonly decisions: number;
  readonly p50ms: number;
  readonly p99ms: number;
  readonly maxMs: number;
  readonly tooSlowForFrenzy: boolean;
}

/** Times each agent's decisions on 50 games of 20x20, one thread, after the scored games. */
function timeAgents(set: BenchSet, agentIds: readonly string[]): TimingRow[] {
  const board: BoardSpec = { width: 20, height: 20, games: 50 };
  const seeds = seedList(set, board);
  return agentIds.map((id) => {
    const times: number[] = [];
    for (const seed of seeds) {
      const inner = agents.create(id);
      const timed: Agent = {
        reset: inner.reset?.bind(inner),
        act(obs: Observation) {
          const t0 = performance.now();
          const d = inner.act(obs);
          times.push(performance.now() - t0);
          return d;
        },
      };
      runGame({ width: 20, height: 20, preset: 'normal', seed }, timed, {
        agentId: id,
        stallLimit: 800,
        maxTicks: 80_000,
      });
    }
    const p99 = quantile(times, 0.99);
    let max = 0;
    for (const t of times) if (t > max) max = t;
    return {
      id,
      decisions: times.length,
      p50ms: Math.round(quantile(times, 0.5) * 1000) / 1000,
      p99ms: Math.round(p99 * 1000) / 1000,
      maxMs: Math.round(max * 1000) / 1000,
      tooSlowForFrenzy: p99 > FRENZY_MOVE_MS,
    };
  });
}

function gitCommit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

/** Lists games whose result differs from the committed file. Empty when they match. */
function diffReport(
  fresh: BoardReport,
  committed: BoardReport | null,
  agentIds: readonly string[],
): string[] {
  const key = boardKey(fresh.board.width, fresh.board.height);
  if (!committed) return [`${key}: no committed results`];
  const problems: string[] = [];
  if (committed.engine !== fresh.engine)
    problems.push(
      `${key}: committed results are from engine v${committed.engine}, this is v${fresh.engine}`,
    );
  if (committed.bench !== fresh.bench)
    problems.push(
      `${key}: committed results are bench v${committed.bench}, this is v${fresh.bench}`,
    );
  for (const id of agentIds) {
    const a = fresh.agents.find((x) => x.id === id);
    const b = committed.agents.find((x) => x.id === id);
    if (!a) continue;
    if (!b) {
      problems.push(`${key} ${id}: not in the committed results`);
      continue;
    }
    const old = new Map(b.games.map((g) => [g.i, g]));
    for (const g of a.games) {
      const o = old.get(g.i);
      const same =
        o &&
        o.seed === g.seed &&
        o.outcome === g.outcome &&
        o.score === g.score &&
        o.ticks === g.ticks;
      if (!same) {
        problems.push(
          `${key} ${id} game ${g.i}: ${o ? `${o.outcome} ${o.score} food in ${o.ticks}` : 'missing'} -> ${g.outcome} ${g.score} food in ${g.ticks}`,
        );
      }
    }
    if (b.games.length !== a.games.length && a.games.length > 0 && problems.length === 0) {
      problems.push(`${key} ${id}: ${b.games.length} committed games, ${a.games.length} now`);
    }
  }
  return problems;
}

function readJson<T>(path: string): T | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const agentIds = args.agentIds ?? [...BASELINE_IDS];
  for (const id of agentIds) agents.get(id); // fails fast on an unknown id
  const boards = SETS[args.set].filter(
    (b) => !args.boards || args.boards.includes(boardKey(b.width, b.height)),
  );
  if (boards.length === 0)
    throw new Error(`no ${args.set} board matches ${args.boards?.join(',')}`);

  const jobs = jobsFor(args.set, boards, agentIds);
  const left = new Map<string, number>();
  const groupKey = (j: BenchJob): string => `${boardKey(j.width, j.height)} ${j.agentId}`;
  for (const j of jobs) left.set(groupKey(j), (left.get(groupKey(j)) ?? 0) + 1);
  const started = performance.now();
  console.log(
    `Snacks bench v${BENCH_VERSION} · ${args.set} · ${jobs.length.toLocaleString('en-US')} games · ${Math.min(args.workers, jobs.length)} workers`,
  );
  const results = await playAll(jobs, args.workers, (job) => {
    const g = groupKey(job);
    const n = (left.get(g) ?? 1) - 1;
    left.set(g, n);
    if (n === 0)
      console.log(`  done ${g.padEnd(24)} ${((performance.now() - started) / 1000).toFixed(1)} s`);
  });

  const reports = boards.map((b) => {
    const byAgent = new Map<string, GameRow[]>();
    for (const id of agentIds) {
      const rows: GameRow[] = [];
      for (let i = 0; i < b.games; i++) {
        const row = results.get(`${boardKey(b.width, b.height)}|${id}|${i}`);
        if (row) rows.push(row);
      }
      byAgent.set(id, rows);
    }
    return boardReport(args.set, b, agentIds, byAgent);
  });
  const comps = comparisons(args.set, reports);

  for (const r of reports) {
    console.log(`\n${boardKey(r.board.width, r.board.height)}`);
    for (const a of r.agents) {
      if (!a.summary) {
        console.log(`  ${a.id.padEnd(16)} n/a`);
        continue;
      }
      const s = a.summary;
      console.log(
        `  ${a.id.padEnd(16)} fill ${(s.fill.mean * 100).toFixed(2).padStart(6)}%  won ${String(s.outcomes.won).padStart(4)}  stalled ${String(s.outcomes.stalled).padStart(4)}  errors ${s.outcomes.error}  moves/food ${s.movesPerFood?.toFixed(1) ?? '-'}`,
      );
    }
  }

  const resultsDir = join(root, 'bench', 'results', args.set);
  if (args.check) {
    const problems = reports.flatMap((r) =>
      diffReport(
        r,
        readJson<BoardReport>(join(resultsDir, `${boardKey(r.board.width, r.board.height)}.json`)),
        agentIds,
      ),
    );
    if (problems.length > 0) {
      console.error(`\nBenchmark results changed (${problems.length}):`);
      for (const p of problems.slice(0, 40)) console.error(`  ${p}`);
      if (problems.length > 40) console.error(`  ... and ${problems.length - 40} more`);
      console.error(
        "If the change is intended, bump the agent's version or run with --update and commit the diff.",
      );
      return 1;
    }
    console.log('\nMATCH: every game equals the committed results.');
  }

  // A full run always writes: to bench/results with --update, otherwise to bench/out (git-ignored),
  // which is what CI uploads.
  const fullRun = !args.boards && !args.agentIds;
  if (fullRun) {
    const dir = args.update ? resultsDir : join(root, 'bench', 'out', args.set);
    mkdirSync(dir, { recursive: true });
    for (const r of reports) {
      writeFileSync(
        join(dir, `${boardKey(r.board.width, r.board.height)}.json`),
        stringifyReport(r),
      );
    }
    writeFileSync(join(dir, 'comparisons.json'), JSON.stringify(comps, null, 2) + '\n');
    if (args.set === 'test') {
      const md = resultsMarkdown(reports, comps, await shareLinks(args.set, reports), gitCommit());
      writeFileSync(join(args.update ? join(root, 'bench') : dir, 'RESULTS.md'), md + '\n');
      if (args.update) {
        writeFileSync(
          join(root, 'bench', 'heldout-seeds.json'),
          JSON.stringify({
            schema: 'snacks-heldout-seeds/v1',
            bench: BENCH_VERSION,
            seeds: [...heldOutSeeds()],
          }) + '\n',
        );
      }
    }
    console.log(`\nWrote ${dir}`);
  }

  if (args.timing) {
    const rows = timeAgents(args.set, agentIds);
    console.log('\nDecision time (20x20, 50 games, one thread):');
    for (const t of rows) {
      console.log(
        `  ${t.id.padEnd(16)} p50 ${t.p50ms.toFixed(3)} ms  p99 ${t.p99ms.toFixed(3)} ms  max ${t.maxMs.toFixed(3)} ms${t.tooSlowForFrenzy ? '  TOO SLOW FOR FRENZY' : ''}`,
      );
    }
    const dir = join(root, 'bench', args.update ? 'timing' : join('out', 'timing'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'latest.json'),
      JSON.stringify(
        {
          schema: 'snacks-bench-timing/v1',
          bench: BENCH_VERSION,
          set: args.set,
          when: new Date().toISOString(),
          node: process.version,
          cpu: cpus()[0]?.model ?? 'unknown',
          commit: gitCommit(),
          agents: rows,
        },
        null,
        2,
      ) + '\n',
    );
  }
  return 0;
}

if (isMainThread) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(2);
    },
  );
} else {
  workerLoop();
}
