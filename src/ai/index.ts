import { createGame, isOver, opposite } from '../engine';
import type { Cell, Dir, GameConfig, GameState, GameStatus } from '../engine';
import { Recorder } from '../replay';
import type { Replay } from '../replay';

/** What an agent sees each tick. Plain data, safe to send to a Web Worker. */
export interface Observation {
  readonly width: number;
  readonly height: number;
  /** Head first. */
  readonly snake: readonly Cell[];
  readonly dir: Dir;
  readonly food: Cell | null;
  readonly tick: number;
  readonly score: number;
  readonly status: GameStatus;
}

/** Absolute direction to move. */
export type Action = Dir;

/** Relative action for agents that think in turns: -1 left, 0 straight, 1 right. */
export type RelativeAction = -1 | 0 | 1;

export interface Agent {
  /** Called once per tick before the engine steps. */
  act(observation: Observation): Action;
  /** Optional: called when a new run starts. */
  reset?(): void;
}

export function observe(state: GameState): Observation {
  return {
    width: state.config.width,
    height: state.config.height,
    snake: state.snake,
    dir: state.dir,
    food: state.food,
    tick: state.tick,
    score: state.score,
    status: state.status,
  };
}

export function relativeToAbsolute(dir: Dir, action: RelativeAction): Dir {
  return ((dir + action + 4) % 4) as Dir;
}

export function absoluteToRelative(dir: Dir, action: Dir): RelativeAction | null {
  if (action === opposite(dir)) return null;
  if (action === dir) return 0;
  return action === (((dir + 1) % 4) as Dir) ? 1 : -1;
}

/** Channel order in grid tensors. */
export const CHANNELS = ['head', 'body', 'food'] as const;

/**
 * Turns an observation into a [channel][y][x] tensor of 0s and 1s for neural
 * networks. Body cells carry a value that fades towards the tail (1 at the
 * neck, approaching 0 at the tail), which tells a network where space frees
 * up soonest.
 */
export function toGridChannels(obs: Observation, out?: Float32Array): Float32Array {
  const plane = obs.width * obs.height;
  const grid = out ?? new Float32Array(plane * CHANNELS.length);
  grid.fill(0);
  const n = obs.snake.length;
  obs.snake.forEach((c, i) => {
    const idx = c.y * obs.width + c.x;
    if (i === 0) grid[idx] = 1;
    else grid[plane + idx] = (n - i) / n;
  });
  if (obs.food) grid[plane * 2 + obs.food.y * obs.width + obs.food.x] = 1;
  return grid;
}

export interface RunResult {
  readonly score: number;
  readonly ticks: number;
  readonly status: GameStatus;
  readonly replay: Replay;
}

/**
 * Plays one game headless with an agent, as fast as it can. Runs in Node, a
 * Web Worker or the browser. Stops at death, a win, or `maxTicks`.
 */
export function runGame(config: GameConfig, agent: Agent, maxTicks = 100_000): RunResult {
  agent.reset?.();
  const rec = new Recorder(config);
  // Starting needs a non-reverse direction; ask the agent and fall back to its current heading.
  let guard = 0;
  while (rec.state.status === 'ready') {
    const action = agent.act(observe(rec.state));
    rec.step(action === opposite(rec.state.dir) ? rec.state.dir : action);
    if (++guard > 1) throw new Error('agent could not start the run');
  }
  while (!isOver(rec.state) && rec.state.tick < maxTicks) {
    rec.step(agent.act(observe(rec.state)));
  }
  const s = rec.state;
  return { score: s.score, ticks: s.tick, status: s.status, replay: rec.toReplay() };
}

export { createGame };
