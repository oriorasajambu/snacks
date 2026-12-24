import { describe, expect, it } from 'vitest';
import {
  ARCADE_CHANNELS,
  ARCADE_SCALARS,
  arcadeScalars,
  observe,
  runGame,
  toArcadeChannels,
} from '../src/ai';
import type { Observation } from '../src/ai';
import { agents, BASELINE_IDS } from '../src/ai/baselines';
import { isDeadly } from '../src/ai/baselines/grid';
import { playAiRun } from '../src/ai/watch';
import { createGame, isOver, NO_MODS, opposite, step } from '../src/engine';
import type { Dir, GameConfig, GameState, Mods } from '../src/engine';
import { verify } from '../src/replay';
import { createRng, nextInt } from '../src/rng';

const mods = (over: Partial<Mods>): Mods => ({ ...NO_MODS, ...over });
const cfg = (seed: number, m: Mods): GameConfig => ({
  width: 20,
  height: 20,
  preset: 'normal',
  seed,
  mods: m,
});

describe('isDeadly in Arcade', () => {
  it(
    'matches the engine on thousands of states with walls, portals and power-ups',
    { timeout: 60_000 },
    () => {
      let checked = 0;
      for (let seed = 0; seed < 40; seed++) {
        let s: GameState = createGame(
          cfg(seed, mods({ maze: true, portals: true, powerups: true })),
        );
        s = step(s, 1).state;
        let rng = createRng(seed);
        const agent = agents.create('survival@1');
        agent.reset?.({ width: 20, height: 20, agentId: 'survival@1', agentSeed: seed });
        while (!isOver(s) && s.tick < 600) {
          const obs = observe(s);
          const flip = (obs.arcade?.effects.mushroom ?? 0) > 0;
          for (const d of [s.dir, (s.dir + 1) % 4, (s.dir + 3) % 4] as Dir[]) {
            const pressed = flip ? opposite(d) : d;
            const dead = step(s, pressed).state.status === 'dead';
            expect(isDeadly(obs, d)).toBe(dead);
            checked++;
          }
          // Mostly follow Survival, sometimes wander, so states vary.
          const [r, next] = nextInt(rng, 10);
          rng = next;
          const d = r === 0 ? (((s.dir + 1) % 4) as Dir) : agent.act(obs);
          s = step(s, d).state;
        }
      }
      expect(checked).toBeGreaterThan(5000);
    },
  );
});

describe('baselines in Arcade', () => {
  it(
    'play every named mix without errors, and their runs replay exactly',
    { timeout: 60_000 },
    () => {
      const mixes = [
        mods({ powerups: true, dash: true, maze: true, fog: true, portals: true }),
        mods({ maze: true, fog: true }),
        mods({ portals: true, powerups: true, dash: true }),
        mods({ powerups: true, dash: true }),
      ];
      for (const m of mixes) {
        for (const id of BASELINE_IDS) {
          if (!agents.supports(id, 20, 20, m)) continue;
          for (const seed of [1, 2]) {
            const r = playAiRun(id, cfg(seed, m));
            expect(r.outcome).not.toBe('error');
            expect(verify(r.replay)).toBe(true);
          }
        }
      }
    },
  );

  it(
    'Survival beats Greedy on average in the maze, and Greedy eats in fog',
    { timeout: 60_000 },
    () => {
      const fill = (id: string, m: Mods) => {
        let total = 0;
        for (let seed = 0; seed < 8; seed++) total += playAiRun(id, cfg(seed, m)).score;
        return total / 8;
      };
      const maze = mods({ maze: true });
      expect(fill('survival@1', maze)).toBeGreaterThan(fill('greedy-bfs@1', maze));
      expect(fill('greedy-bfs@1', mods({ fog: true }))).toBeGreaterThan(5);
    },
  );

  it('Hamiltonian fills maze boards, and says no to fog and portals', { timeout: 60_000 }, () => {
    for (const seed of [3, 4]) {
      const r = playAiRun('hamiltonian@1', cfg(seed, mods({ maze: true })));
      expect(r.outcome).toBe('won');
    }
    const r = playAiRun('hamiltonian@1', cfg(5, mods({ powerups: true, dash: true })));
    expect(r.outcome).toBe('won');
    expect(agents.supports('hamiltonian@1', 20, 20, mods({ fog: true }))).toBe(false);
    expect(agents.supports('hamiltonian@1', 20, 20, mods({ portals: true }))).toBe(false);
    expect(agents.supports('hamiltonian@1', 20, 20, mods({ maze: true }))).toBe(true);
  });
});

describe('the Arcade view', () => {
  it('hides what fog hides', () => {
    let s = createGame(cfg(7, mods({ fog: true, maze: true })));
    s = step(s, 1).state;
    s = { ...s, food: { x: 0, y: 19 } };
    const obs = observe(s);
    expect(obs.food).toBeNull();
    expect(obs.arcade!.foodBearing).toEqual({ dx: -1, dy: 1 });
    const visible = obs.arcade!.visible!;
    const known = obs.arcade!.walls!;
    for (let i = 0; i < known.length; i++) if (known[i] === 1) expect(visible[i]).toBe(1);
  });

  it('encodes as spec 2 channels and scalars', () => {
    let s = createGame(cfg(2, mods({ maze: true, powerups: true })));
    s = step(s, 1).state;
    const obs: Observation = observe(s);
    const grid = toArcadeChannels(obs);
    expect(grid.length).toBe(400 * ARCADE_CHANNELS.length);
    const plane = (k: string) =>
      grid.subarray(
        400 * ARCADE_CHANNELS.indexOf(k as never),
        400 * (ARCADE_CHANNELS.indexOf(k as never) + 1),
      );
    expect(plane('head').reduce((a, b) => a + b, 0)).toBe(1);
    expect(plane('wall').reduce((a, b) => a + b, 0)).toBe(
      s.arcade!.walls!.reduce((a, b) => a + b, 0),
    );
    expect(plane('visible').every((v) => v === 1)).toBe(true);
    expect(arcadeScalars(obs).length).toBe(ARCADE_SCALARS.length);
  });

  it('lets an agent dash', () => {
    const r = runGame(cfg(4, mods({ dash: true })), {
      act: (o: Observation) => ({ dir: o.dir, dash: o.tick % 20 < 3 }),
    });
    expect(r.replay.inputs.some(([, c]) => c === 4)).toBe(true);
    expect(verify(r.replay)).toBe(true);
  });
});

describe('the Watch AI menu', () => {
  it('knows which agents play which mixes without loading them', async () => {
    const { agentPlays } = await import('../src/ai/catalog');
    for (const id of BASELINE_IDS) {
      for (const m of [
        mods({ fog: true }),
        mods({ portals: true }),
        mods({ maze: true }),
        NO_MODS,
      ]) {
        expect(agentPlays(id, 20, 20, m)).toBe(agents.supports(id, 20, 20, m));
      }
      expect(agentPlays(id, 15, 15)).toBe(agents.supports(id, 15, 15));
    }
  });
});
