import { describe, expect, it } from 'vitest';
import { agentSeedFor, capFor, OBS_SPEC, observe, runGame, stallLimitFor } from '../src/ai';
import type { Agent, Observation, RunContext } from '../src/ai';
import { AgentRegistry } from '../src/ai/registry';
import {
  bfsDistances,
  candidates,
  floodCount,
  isDeadly,
  safeMoves,
  staticBlocked,
} from '../src/ai/baselines/grid';
import { GreedyAgent } from '../src/ai/examples/greedy';
import { createGame, isOver, opposite, step } from '../src/engine';
import type { Dir, GameConfig, GameState } from '../src/engine';
import { createRng, nextInt } from '../src/rng';
import type { RngState } from '../src/rng';

const cfg = (seed: number, size = 20): GameConfig => ({
  width: size,
  height: size,
  preset: 'normal',
  seed,
});

/** Turns right, right, right... forever: a 2x2 loop that never eats on a big board. */
class CircleAgent implements Agent {
  act(obs: Observation): Dir {
    return ((obs.dir + 1) % 4) as Dir;
  }
}

describe('agent seeds and reset', () => {
  it('derives a stable seed per game and agent', () => {
    expect(agentSeedFor(7, 'random@1')).toBe(agentSeedFor(7, 'random@1'));
    expect(agentSeedFor(7, 'random@1')).not.toBe(agentSeedFor(7, 'random-safe@1'));
    expect(agentSeedFor(7, 'random@1')).not.toBe(agentSeedFor(8, 'random@1'));
    const s = agentSeedFor(0xffffffff, 'x@1');
    expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
  });

  it('hands the agent its context at reset', () => {
    let seen: RunContext | null = null;
    const agent: Agent = {
      reset(ctx) {
        seen = ctx;
      },
      act: () => 1,
    };
    const r = runGame(cfg(5, 12), agent, { agentId: 'probe@1', maxTicks: 3 });
    expect(seen).toEqual({
      width: 12,
      height: 12,
      agentId: 'probe@1',
      agentSeed: agentSeedFor(5, 'probe@1'),
    });
    expect(r.agentSeed).toBe(agentSeedFor(5, 'probe@1'));
  });

  it('keeps the old number argument as maxTicks', () => {
    const r = runGame(cfg(1), new CircleAgent(), 50);
    expect(r.ticks).toBe(50);
    expect(r.outcome).toBe('capped');
    expect(r.status).toBe('playing');
  });

  it('pins the observation spec', () => {
    expect(OBS_SPEC).toBe(1);
  });
});

describe('run limits and outcomes', () => {
  it('ends a run that stops eating as stalled, after exactly the limit', () => {
    const limit = stallLimitFor(20, 20);
    expect(limit).toBe(800);
    const r = runGame(cfg(2), new CircleAgent(), { stallLimit: limit, maxTicks: capFor(20, 20) });
    expect(r.outcome).toBe('stalled');
    expect(r.ticks).toBe(limit);
    expect(r.error).toBeNull();
  });

  it('counts the stall from the last food, not the start', () => {
    // Greedy eats steadily; a generous stall limit never fires.
    const r = runGame(cfg(4), new GreedyAgent(), { stallLimit: 800, maxTicks: 80_000 });
    expect(['dead-self', 'dead-wall', 'won']).toContain(r.outcome);
  });

  it('grows the cap with the board', () => {
    expect(capFor(10, 10)).toBe(5_000);
    expect(capFor(20, 20)).toBe(80_000);
    expect(capFor(30, 30)).toBe(405_000);
  });

  it('names the cause of death', () => {
    const wall = runGame(cfg(1), { act: () => 1 });
    expect(wall.outcome).toBe('dead-wall');
    const outcomes = new Set<string>();
    for (let seed = 0; seed < 40; seed++)
      outcomes.add(runGame(cfg(seed), new GreedyAgent()).outcome);
    expect(outcomes.has('dead-self')).toBe(true);
  });

  it('records an answer that is not a direction as an error', () => {
    const r = runGame(cfg(1), { act: (o) => (o.tick > 4 ? (7 as Dir) : 1) });
    expect(r.outcome).toBe('error');
    expect(r.error).toEqual({ tick: 5, message: 'agent answered 7, not a direction' });
    expect(r.ticks).toBe(5);
  });

  it('records a throw as an error instead of throwing', () => {
    const r = runGame(cfg(1), {
      act: (o) => {
        if (o.tick === 2) throw new Error('boom');
        return 1;
      },
    });
    expect(r.outcome).toBe('error');
    expect(r.error).toEqual({ tick: 2, message: 'boom' });
  });

  it('records a failing reset as an error at tick 0', () => {
    const r = runGame(cfg(1), {
      reset: () => {
        throw new Error('no model');
      },
      act: () => 1,
    });
    expect(r.outcome).toBe('error');
    expect(r.error).toEqual({ tick: 0, message: 'no model' });
    expect(r.ticks).toBe(0);
  });

  it('can freeze observations so an agent cannot change the game', () => {
    const vandal: Agent = {
      act(o) {
        (o.snake as { x: number; y: number }[]).pop();
        return 1;
      },
    };
    const r = runGame(cfg(1), vandal, { freezeObservations: true });
    expect(r.outcome).toBe('error');
    expect(r.error?.message).toMatch(/read.only|frozen|not extensible|Cannot delete/i);
    const plain = runGame(cfg(1), new GreedyAgent(), { freezeObservations: true, maxTicks: 300 });
    expect(plain.error).toBeNull();
  });
});

describe('agent registry', () => {
  const noop = (): Agent => ({ act: () => 1 });

  it('registers versioned ids and makes fresh agents', () => {
    const reg = new AgentRegistry();
    reg.register({ id: 'probe@1', label: 'Probe', summary: 'test', create: noop });
    expect(reg.has('probe@1')).toBe(true);
    expect(reg.create('probe@1')).not.toBe(reg.create('probe@1'));
    expect(reg.list().map((e) => e.id)).toEqual(['probe@1']);
    expect(reg.supports('probe@1', 15, 15)).toBe(true);
  });

  it('refuses unversioned, duplicate and unknown ids', () => {
    const reg = new AgentRegistry();
    expect(() => reg.register({ id: 'probe', label: '', summary: '', create: noop })).toThrow();
    reg.register({ id: 'probe@1', label: '', summary: '', create: noop });
    expect(() => reg.register({ id: 'probe@1', label: '', summary: '', create: noop })).toThrow();
    expect(() => reg.get('other@1')).toThrow(/unknown agent "other@1"/);
  });

  it('takes model ids with a short hash', () => {
    const reg = new AgentRegistry();
    reg.register({ id: 'model:cnn-small@0a1b2c3d', label: '', summary: '', create: noop });
    expect(() =>
      reg.register({ id: 'model:cnn-small@xyz', label: '', summary: '', create: noop }),
    ).toThrow();
  });
});

/** Walks many seeded games with random non-reverse moves, calling `visit` on every live state. */
function walkStates(visit: (s: GameState) => void): number {
  let visited = 0;
  for (let seed = 0; seed < 300; seed++) {
    const size = 4 + (seed % 9);
    let state = createGame(cfg(seed * 31 + 1, size));
    let rng: RngState = createRng(seed + 99);
    state = step(state, 1).state;
    for (let t = 0; t < 400 && !isOver(state); t++) {
      visit(state);
      visited++;
      // Mostly safe moves so the snake grows; sometimes any move.
      const obs = observe(state);
      const safe = safeMoves(obs);
      const pool = safe.length > 0 && t % 7 !== 0 ? safe : candidates(obs);
      const [i, next] = nextInt(rng, pool.length);
      rng = next;
      state = step(state, pool[i] as Dir).state;
    }
  }
  return visited;
}

describe('grid helpers', () => {
  it('isDeadly matches the engine on every move of thousands of states', () => {
    let checked = 0;
    const n = walkStates((s) => {
      const obs = observe(s);
      for (const d of candidates(obs)) {
        const dies = step(s, d).state.status === 'dead';
        if (isDeadly(obs, d) !== dies) {
          throw new Error(`mismatch at seed ${s.config.seed} tick ${s.tick} dir ${d}`);
        }
        checked++;
      }
    });
    expect(n).toBeGreaterThan(5_000);
    expect(checked).toBe(n * 3);
  });

  it('lists candidates straight, right, left and never the reverse', () => {
    const obs = observe(createGame(cfg(1)));
    expect(obs.dir).toBe(1);
    expect(candidates(obs)).toEqual([1, 2, 0]);
    expect(candidates(obs)).not.toContain(opposite(obs.dir));
  });

  it('measures distances around walls of body', () => {
    // A 5x5 board, wall of cells down column 2 except the bottom row.
    const blocked = new Uint8Array(25);
    for (let y = 0; y < 4; y++) blocked[y * 5 + 2] = 1;
    const dist = bfsDistances(5, 5, blocked, { x: 0, y: 0 });
    expect(dist[0]).toBe(0);
    expect(dist[2]).toBe(-1);
    expect(dist[4]).toBe(12); // down 4, right 4, up 4
    expect(floodCount(5, 5, blocked, { x: 0, y: 0 })).toBe(21);
    expect(floodCount(5, 5, blocked, { x: 2, y: 0 })).toBe(0);
  });

  it('treats the body as walls but the tail as free', () => {
    const obs = observe(createGame(cfg(1, 10)));
    const blocked = staticBlocked(obs);
    const [h, neck, tail] = obs.snake;
    expect(blocked[h!.y * 10 + h!.x]).toBe(1);
    expect(blocked[neck!.y * 10 + neck!.x]).toBe(1);
    expect(blocked[tail!.y * 10 + tail!.x]).toBe(0);
  });
});
