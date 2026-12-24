import { createGame, isDir, isOver, opposite } from '../engine';
import type { Cell, Dir, GameConfig, GameState, GameStatus } from '../engine';
import { Recorder } from '../replay';
import type { Replay } from '../replay';
import { hashString, mix32 } from '../rng';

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

/** What an agent is told when a run starts. */
export interface RunContext {
  readonly width: number;
  readonly height: number;
  /** The agent's id, such as `greedy-bfs@1`. Empty for agents run without one. */
  readonly agentId: string;
  /**
   * The seed for the agent's own random choices in this run. Worked out from
   * the game seed and the agent id, so a rerun gives the same moves and two
   * agents on one game never share random draws.
   */
  readonly agentSeed: number;
}

export interface Agent {
  /** Called once per tick before the engine steps. */
  act(observation: Observation): Action;
  /**
   * Optional: called when a new run starts. Must clear everything kept from
   * an earlier run, so the order runs are played in never changes a result.
   */
  reset?(ctx: RunContext): void;
}

/** The seed an agent gets for one game: `mix32(gameSeed ^ hashString(agentId))`. */
export function agentSeedFor(gameSeed: number, agentId: string): number {
  return mix32((gameSeed ^ hashString(agentId)) >>> 0);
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

/**
 * Version of what a model's input looks like: `toGridChannels`, channels in
 * `CHANNELS` order, [channel][y][x], float32, body fading from the neck to the
 * tail. A model file names the spec it was trained on; bump this on any change.
 */
export const OBS_SPEC = 1;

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

/**
 * How a run ended. `stalled` and `capped` are the runner's limits, not game
 * rules; `error` means the agent threw or answered with something that is not
 * a direction.
 */
export type RunOutcome = 'won' | 'dead-wall' | 'dead-self' | 'stalled' | 'capped' | 'error';

export interface RunOptions {
  /** End the run as `capped` after this many ticks. Default 100,000. */
  readonly maxTicks?: number;
  /** End the run as `stalled` after this many ticks without eating. Off by default. */
  readonly stallLimit?: number;
  /** Passed to the agent in its `RunContext`, and used for its seed. */
  readonly agentId?: string;
  /** Hand the agent frozen observations, so one that changes them fails loudly. For tests. */
  readonly freezeObservations?: boolean;
}

export interface RunError {
  readonly tick: number;
  readonly message: string;
}

export interface RunResult {
  readonly score: number;
  readonly ticks: number;
  readonly status: GameStatus;
  readonly outcome: RunOutcome;
  /** Set when the outcome is `error`. */
  readonly error: RunError | null;
  /** The seed the agent was given. */
  readonly agentSeed: number;
  readonly replay: Replay;
}

/** The benchmark's stall limit: twice the board's cells. */
export function stallLimitFor(width: number, height: number): number {
  return 2 * width * height;
}

/** The benchmark's overall cap: (board cells)^2 / 2, which leaves a full Hamiltonian game room. */
export function capFor(width: number, height: number): number {
  const cells = width * height;
  return Math.floor((cells * cells) / 2);
}

function frozenObservation(state: GameState): Observation {
  const snake = Object.freeze(state.snake.map((c) => Object.freeze({ x: c.x, y: c.y })));
  const food = state.food ? Object.freeze({ x: state.food.x, y: state.food.y }) : null;
  return Object.freeze({ ...observe(state), snake, food });
}

/**
 * Plays one game headless with an agent, as fast as it can. Runs in Node, a
 * Web Worker or the browser. Stops at death, a win, or a limit. An agent that
 * throws or answers with something other than a direction ends the run with
 * the outcome `error`; it never throws out of here.
 *
 * The third argument is either the old `maxTicks` number or `RunOptions`.
 */
export function runGame(
  config: GameConfig,
  agent: Agent,
  options: number | RunOptions = {},
): RunResult {
  const opts: RunOptions = typeof options === 'number' ? { maxTicks: options } : options;
  const maxTicks = opts.maxTicks ?? 100_000;
  const stallLimit = opts.stallLimit ?? Infinity;
  const agentId = opts.agentId ?? '';
  const agentSeed = agentSeedFor(config.seed, agentId);
  const view = opts.freezeObservations ? frozenObservation : observe;

  const rec = new Recorder(config);
  let error: RunError | null = null;
  let outcome: RunOutcome | null = null;

  const ask = (): Dir | null => {
    try {
      const action: unknown = agent.act(view(rec.state));
      if (isDir(action)) return action;
      error = {
        tick: rec.state.tick,
        message: `agent answered ${String(action)}, not a direction`,
      };
    } catch (e) {
      error = { tick: rec.state.tick, message: e instanceof Error ? e.message : String(e) };
    }
    return null;
  };

  try {
    agent.reset?.({ width: config.width, height: config.height, agentId, agentSeed });
  } catch (e) {
    error = { tick: 0, message: e instanceof Error ? e.message : String(e) };
  }

  // Starting needs a non-reverse direction; ask the agent and fall back to its current heading.
  if (!error) {
    const action = ask();
    if (action !== null) rec.step(action === opposite(rec.state.dir) ? rec.state.dir : action);
  }

  let lastAte = 0;
  while (!error && !isOver(rec.state)) {
    if (rec.state.tick >= maxTicks) {
      outcome = 'capped';
      break;
    }
    if (rec.state.tick - lastAte >= stallLimit) {
      outcome = 'stalled';
      break;
    }
    const action = ask();
    if (action === null) break;
    const before = rec.state.score;
    rec.step(action);
    if (rec.state.score !== before) lastAte = rec.state.tick;
  }

  const s = rec.state;
  if (error) outcome = 'error';
  else if (s.status === 'won') outcome = 'won';
  // A maze wall counts as a wall.
  else if (s.status === 'dead') outcome = s.deathCause === 'self' ? 'dead-self' : 'dead-wall';
  return {
    score: s.score,
    ticks: s.tick,
    status: s.status,
    outcome: outcome ?? 'capped',
    error,
    agentSeed,
    replay: rec.toReplay(),
  };
}

export { createGame };
