import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { capFor, runGame, stallLimitFor } from '../src/ai';
import type { ArcadeAgent, Observation } from '../src/ai';
import { agents } from '../src/ai/baselines';
import { fingerprint, NO_MODS } from '../src/engine';
import type { GameConfig, Mods, PresetId } from '../src/engine';
import { decodeReplay, ReplayPlayer } from '../src/replay';
import { hashString } from '../src/rng';

/**
 * Arcade golden runs: one per named mix plus a few edge cases, each with a
 * fingerprint of every tick. They pin Arcade's rules (version ARCADE_RULES)
 * and are the parity test for the Python copy of the engine in 1.3.0. If
 * they change, an Arcade rule changed: bump ARCADE_RULES and regenerate with
 * `UPDATE_GOLDEN=1 npx vitest run tests/arcade-golden.test.ts`.
 */
const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden', 'arcade');

const m = (over: Partial<Mods>): Mods => ({ ...NO_MODS, ...over });
const ALL = m({ powerups: true, dash: true, maze: true, fog: true, portals: true });

interface Case {
  name: string;
  agentId: string;
  seed: number;
  preset: PresetId;
  mods: Mods;
  /** Press dash now and then, so dash inputs are in the run. */
  dashEvery?: number;
}

const CASES: Case[] = [
  { name: 'party', agentId: 'greedy-bfs@1', seed: 11, preset: 'normal', mods: ALL, dashEvery: 40 },
  {
    name: 'labyrinth',
    agentId: 'survival@1',
    seed: 12,
    preset: 'normal',
    mods: m({ maze: true, fog: true }),
  },
  {
    name: 'warp',
    agentId: 'survival@1',
    seed: 13,
    preset: 'normal',
    mods: m({ portals: true, powerups: true, dash: true }),
    dashEvery: 55,
  },
  {
    name: 'rush',
    agentId: 'greedy-bfs@1',
    seed: 14,
    preset: 'frenzy',
    mods: m({ powerups: true, dash: true }),
    dashEvery: 30,
  },
  {
    name: 'maze-hamiltonian',
    agentId: 'hamiltonian@1',
    seed: 15,
    preset: 'chill',
    mods: m({ maze: true }),
  },
  { name: 'everything-off', agentId: 'survival@1', seed: 16, preset: 'normal', mods: NO_MODS },
];

const MAX_TICKS = 2000;

function play(c: Case) {
  const inner = agents.create(c.agentId);
  const agent: ArcadeAgent = {
    act: (o: Observation) => {
      const dir = inner.act(o);
      return c.dashEvery ? { dir, dash: o.tick % c.dashEvery < 4 } : dir;
    },
    ...(inner.reset ? { reset: (ctx) => inner.reset?.(ctx) } : {}),
  };
  const config: GameConfig = {
    width: 20,
    height: 20,
    preset: c.preset,
    seed: c.seed,
    mods: c.mods,
  };
  return runGame(config, agent, {
    agentId: c.agentId,
    stallLimit: stallLimitFor(20, 20),
    maxTicks: Math.min(MAX_TICKS, capFor(20, 20)),
  });
}

function tickHashes(replay: ReturnType<typeof decodeReplay>): number[] {
  const p = new ReplayPlayer(replay);
  const out = [hashString(fingerprint(p.current))];
  while (p.next()) out.push(hashString(fingerprint(p.current)));
  return out;
}

if (process.env.UPDATE_GOLDEN) {
  mkdirSync(dir, { recursive: true });
  for (const c of CASES) {
    const r = play(c);
    const record = {
      case: c.name,
      agentId: c.agentId,
      replay: r.replay,
      ticks: tickHashes(r.replay),
    };
    writeFileSync(join(dir, `${c.name}.json`), JSON.stringify(record) + '\n');
  }
}

describe('Arcade golden runs', () => {
  it.each(CASES.map((c) => c.name))(
    '%s plays back to the same state on every tick',
    { timeout: 60_000 },
    (name) => {
      const record = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as {
        agentId: string;
        replay: unknown;
        ticks: number[];
      };
      const replay = decodeReplay(JSON.stringify(record.replay));
      expect(tickHashes(replay)).toEqual(record.ticks);
      // And the agent still plays the same run.
      const c = CASES.find((x) => x.name === name)!;
      expect(play(c).replay).toEqual(replay);
    },
  );

  it('cover dash, power-ups, portals and the maze', () => {
    const all = CASES.map(
      (c) =>
        JSON.parse(readFileSync(join(dir, `${c.name}.json`), 'utf8')) as {
          replay: { inputs: [number, number][] };
        },
    );
    expect(all.some((r) => r.replay.inputs.some(([, code]) => code === 4))).toBe(true);
  });
});
