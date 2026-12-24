import { createGame, isDir, isOver, moveRate, opposite } from '../engine';
import type {
  Cell,
  Dir,
  EffectKind,
  GameConfig,
  GameState,
  GameStatus,
  ItemKind,
  Mods,
} from '../engine';
import { effectOn } from '../engine/arcade/arcade';
import { fogView, foodBearing } from '../engine/arcade/fog';
import { MAX_RATE } from '../engine/arcade/rules';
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
  /** Arcade only: what the switches add. Absent for Classic. */
  readonly arcade?: ArcadeObservation;
}

/**
 * What an Arcade agent sees beyond Classic's fields. Under fog, things
 * outside the view are left out (the food then shows only as `foodBearing`);
 * remembering what it saw is the agent's own job, as it is the player's.
 */
export interface ArcadeObservation {
  readonly mods: Mods;
  /** Known maze walls, row-major, 1 for a wall (only visible ones under fog); null without the maze. */
  readonly walls: Uint8Array | null;
  /** The open portal pair, when both of its cells can be seen. */
  readonly portals: { readonly a: Cell; readonly b: Cell } | null;
  /** The power-up on the board, if seen. */
  readonly item: { readonly kind: ItemKind; readonly cell: Cell } | null;
  /** Steak's extra foods that can be seen. */
  readonly extras: readonly Cell[];
  /** Microseconds left on each effect (0 when off). A held cloak shows 1. */
  readonly effects: Readonly<Record<EffectKind, number>>;
  readonly dash: { readonly phase: 'ready' | 'on' | 'cool'; readonly leftUs: number };
  /** Cells in view, row-major, 1 when visible; null without fog. */
  readonly visible: Uint8Array | null;
  /** Under fog with the food out of view: its direction from the head. */
  readonly foodBearing: { readonly dx: number; readonly dy: number } | null;
  readonly clockUs: number;
  /** The current move rate as a share of the top rate (20 moves a second). */
  readonly speed: number;
}

/** Absolute direction to move. */
export type Action = Dir;

/**
 * An Arcade answer: a direction with the dash button held or not. Under the
 * mushroom the engine flips the direction, exactly as it flips a player's press.
 */
export interface DashAction {
  readonly dir: Dir;
  readonly dash: boolean;
}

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
/** An agent that may also press dash. `runGame` takes either kind. */
export interface ArcadeAgent {
  act(observation: Observation): Action | DashAction;
  reset?(ctx: RunContext): void;
}

export function agentSeedFor(gameSeed: number, agentId: string): number {
  return mix32((gameSeed ^ hashString(agentId)) >>> 0);
}

export function observe(state: GameState): Observation {
  const base = {
    width: state.config.width,
    height: state.config.height,
    snake: state.snake,
    dir: state.dir,
    food: state.food,
    tick: state.tick,
    score: state.score,
    status: state.status,
  };
  if (!state.arcade) return base;
  const arcade = observeArcade(state);
  const visible = arcade.visible;
  const food =
    state.food && visible && !visible[state.food.y * state.config.width + state.food.x]
      ? null
      : state.food;
  return { ...base, food, arcade };
}

function observeArcade(state: GameState): ArcadeObservation {
  const ar = state.arcade!;
  const w = state.config.width;
  const visible = fogView(state);
  const sees = (c: Cell): boolean => !visible || visible[c.y * w + c.x] === 1;
  let walls = ar.walls;
  if (walls && visible) {
    const known = new Uint8Array(walls.length);
    for (let i = 0; i < walls.length; i++) known[i] = walls[i] === 1 && visible[i] === 1 ? 1 : 0;
    walls = known;
  }
  const p = ar.portals;
  const left = (end: number) => Math.max(0, end - ar.clockUs);
  return {
    mods: state.config.mods!,
    walls,
    portals: p && sees(p.a) && sees(p.b) ? { a: p.a, b: p.b } : null,
    item: ar.item && sees(ar.item.cell) ? { kind: ar.item.kind, cell: ar.item.cell } : null,
    extras: ar.extras.map((e) => e.cell).filter(sees),
    effects: {
      coffee: left(ar.effects.coffee),
      ice: left(ar.effects.ice),
      mushroom: left(ar.effects.mushroom),
      cloak: effectOn(ar, 'cloak') ? Math.max(1, left(ar.effects.cloak)) : 0,
    },
    dash: { phase: ar.dash.phase, leftUs: ar.dash.phase === 'ready' ? 0 : left(ar.dash.untilUs) },
    visible,
    foodBearing: foodBearing(state),
    clockUs: ar.clockUs,
    speed:
      moveRate(state.config.preset, state.score, {
        coffee: effectOn(ar, 'coffee'),
        ice: effectOn(ar, 'ice'),
        dash: ar.dash.phase === 'on',
      }) / MAX_RATE,
  };
}

/** The direction and dash of an answer, or null when it isn't a valid action. */
export function readAction(action: unknown): { dir: Dir; dash: boolean } | null {
  if (isDir(action)) return { dir: action, dash: false };
  if (typeof action === 'object' && action !== null && isDir((action as { dir?: unknown }).dir)) {
    const dash = (action as { dash?: unknown }).dash;
    return { dir: (action as { dir: Dir }).dir, dash: dash === true };
  }
  return null;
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

/** Version of what an Arcade model's input looks like (`toArcadeChannels` and `arcadeScalars`). */
export const ARCADE_OBS_SPEC = 2;

/** Channel order in Arcade grid tensors. */
export const ARCADE_CHANNELS = [
  'head',
  'body',
  'food',
  'wall',
  'portal',
  'coffee',
  'ice',
  'mushroom',
  'cloak',
  'steak',
  'visible',
] as const;

/** Numbers beside the Arcade grid, in order. Times are shares of their full length. */
export const ARCADE_SCALARS = [
  'coffee',
  'ice',
  'mushroom',
  'cloak',
  'dashReady',
  'dashOn',
  'dashCool',
  'dashLeft',
  'speed',
  'bearingX',
  'bearingY',
] as const;

/**
 * An Arcade observation as a [channel][y][x] float32 tensor in
 * ARCADE_CHANNELS order: Classic's head, body (fading) and food (main and
 * extra), then known walls, portals, one plane per power-up type, and the
 * visible cells (all 1 without fog).
 */
export function toArcadeChannels(obs: Observation, out?: Float32Array): Float32Array {
  const a = obs.arcade;
  const plane = obs.width * obs.height;
  const grid = out ?? new Float32Array(plane * ARCADE_CHANNELS.length);
  grid.fill(0);
  toGridChannels(obs, grid.subarray(0, plane * 3));
  if (!a) {
    grid.fill(1, plane * 10, plane * 11);
    return grid;
  }
  for (const e of a.extras) grid[plane * 2 + e.y * obs.width + e.x] = 1;
  if (a.walls) for (let i = 0; i < plane; i++) grid[plane * 3 + i] = a.walls[i] ?? 0;
  if (a.portals) {
    grid[plane * 4 + a.portals.a.y * obs.width + a.portals.a.x] = 1;
    grid[plane * 4 + a.portals.b.y * obs.width + a.portals.b.x] = 1;
  }
  if (a.item) {
    const k = ['coffee', 'ice', 'mushroom', 'cloak', 'steak'].indexOf(a.item.kind);
    grid[plane * (5 + k) + a.item.cell.y * obs.width + a.item.cell.x] = 1;
  }
  if (a.visible) for (let i = 0; i < plane; i++) grid[plane * 10 + i] = a.visible[i] ?? 0;
  else grid.fill(1, plane * 10, plane * 11);
  return grid;
}

/** The numbers beside the Arcade grid, in ARCADE_SCALARS order. */
export function arcadeScalars(obs: Observation): Float32Array {
  const a = obs.arcade;
  const out = new Float32Array(ARCADE_SCALARS.length);
  if (!a) return out;
  const share = (us: number, full: number) => Math.min(1, us / full);
  out[0] = share(a.effects.coffee, 5e6);
  out[1] = share(a.effects.ice, 5e6);
  out[2] = share(a.effects.mushroom, 5e6);
  out[3] = share(a.effects.cloak, 4e6);
  out[4] = a.dash.phase === 'ready' ? 1 : 0;
  out[5] = a.dash.phase === 'on' ? 1 : 0;
  out[6] = a.dash.phase === 'cool' ? 1 : 0;
  out[7] = share(a.dash.leftUs, a.dash.phase === 'on' ? 2e6 : 6e6);
  out[8] = a.speed;
  out[9] = a.foodBearing?.dx ?? 0;
  out[10] = a.foodBearing?.dy ?? 0;
  return out;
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
  agent: Agent | ArcadeAgent,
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

  const ask = (): { dir: Dir; dash: boolean } | null => {
    try {
      const answer: unknown = agent.act(view(rec.state));
      const action = readAction(answer);
      if (action) return action;
      const shown = typeof answer === 'object' ? JSON.stringify(answer) : String(answer);
      error = {
        tick: rec.state.tick,
        message: `agent answered ${shown}, not a direction`,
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
    if (action !== null) {
      // Under no effect yet at the start, so the reverse check is plain.
      rec.step(action.dir === opposite(rec.state.dir) ? rec.state.dir : action.dir, action.dash);
    }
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
    rec.step(action.dir, action.dash);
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
