import type {
  ArcadeState,
  Cell,
  Dir,
  GameConfig,
  GameEvent,
  GameState,
  GameStatus,
  Mods,
  StepResult,
} from '../types';
import { createRng, nextInt } from '../../rng';
import { opposite, startCells } from '../engine';
import { ARCADE_RULES } from './rules';
import { makeMaze } from './maze';
import { moveUs } from './clock';
import type { SpeedEffects } from './clock';

const DX: readonly number[] = [0, 1, 0, -1];
const DY: readonly number[] = [-1, 0, 1, 0];

/** Every switch off: Arcade's rules on the game clock, with nothing added. */
export const NO_MODS: Mods = {
  v: ARCADE_RULES,
  powerups: false,
  dash: false,
  maze: false,
  fog: false,
  portals: false,
};

export function validateMods(mods: Mods, width: number, height: number): void {
  if (typeof mods !== 'object' || mods === null) throw new RangeError('mods must be an object');
  if (mods.v !== ARCADE_RULES) {
    throw new RangeError(`Arcade rules v${String(mods.v)} are not v${ARCADE_RULES}`);
  }
  for (const k of ['powerups', 'dash', 'maze', 'fog', 'portals'] as const) {
    if (typeof mods[k] !== 'boolean') throw new RangeError(`mods.${k} must be true or false`);
  }
  if (mods.maze && (width % 2 !== 0 || height % 2 !== 0)) {
    throw new RangeError('the maze needs an even width and height');
  }
}

interface Board {
  readonly width: number;
  readonly height: number;
}

/** Cells nothing may be placed on: maze walls (and, later, portals and items). */
function blockedCells(board: Board, ar: ArcadeState): Uint8Array {
  return ar.walls ? ar.walls.slice() : new Uint8Array(board.width * board.height);
}

/**
 * Open cells for the main food, in row-major order: not the snake or a wall
 * (later also not portals, power-ups or extra food).
 */
function foodCells(board: Board, ar: ArcadeState, snake: readonly Cell[]): Cell[] {
  const taken = blockedCells(board, ar);
  for (const c of snake) taken[c.y * board.width + c.x] = 1;
  const out: Cell[] = [];
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (taken[y * board.width + x] === 0) out.push({ x, y });
    }
  }
  return out;
}

export function createArcade(config: GameConfig): GameState {
  const { width, height } = config;
  const snake = startCells(width, height);
  let rng = createRng(config.seed);
  let food: Cell | null = null;
  const walls = config.mods?.maze ? makeMaze(config.seed, width, height) : null;
  const arcade: ArcadeState = { clockUs: 0, lastMoveUs: 0, walls };
  const open = foodCells(config, arcade, snake);
  if (open.length > 0) {
    const [i, next] = nextInt(rng, open.length);
    rng = next;
    food = open[i] ?? null;
  }
  return {
    config,
    tick: 0,
    snake,
    dir: 1,
    food,
    score: 0,
    status: 'ready',
    rng,
    deathCause: null,
    arcade,
  };
}

function speedOf(state: GameState, dash: boolean): SpeedEffects {
  void state;
  return { coffee: false, ice: false, dash };
}

/**
 * The length of the next move, in microseconds, if the dash button is held
 * as given. The session uses it to time ticks on screen.
 */
export function nextMoveUs(state: GameState, dashHeld = false): number {
  void dashHeld;
  return moveUs(state.config.preset, state.score, speedOf(state, false));
}

/**
 * One Arcade tick. Pure, like Classic's step. The order of a tick is written
 * down in docs/arcade-rules.md and must stay in step with this function.
 */
export function stepArcade(state: GameState, input: Dir | null, dashHeld: boolean): StepResult {
  void dashHeld;
  const ar = state.arcade as ArcadeState;
  if (state.status === 'dead' || state.status === 'won') return { state, events: [] };

  const events: GameEvent[] = [];
  let status: GameStatus = state.status;
  let dir = state.dir;

  // 1. Read the input. A reverse into the neck is ignored.
  const accepted = input !== null && input !== opposite(state.dir);
  if (status === 'ready') {
    if (!accepted) return { state, events: [] };
    status = 'playing';
    events.push({ type: 'started' });
  }
  if (accepted && input !== dir) {
    dir = input;
    events.push({ type: 'turned', dir });
  }

  // 2. The move's length, from the effects active now.
  const len = moveUs(state.config.preset, state.score, speedOf(state, false));
  const clockUs = ar.clockUs + len;
  const tick = state.tick + 1;

  // 3. Move the head.
  const { width, height } = state.config;
  const head = state.snake[0] as Cell;
  const next: Cell = { x: head.x + (DX[dir] ?? 0), y: head.y + (DY[dir] ?? 0) };
  const moved: ArcadeState = { ...ar, clockUs, lastMoveUs: len };

  // 4. Collisions: the board's edge, a maze wall, then the body.
  const outside = next.x < 0 || next.y < 0 || next.x >= width || next.y >= height;
  const maze = !outside && ar.walls !== null && ar.walls[next.y * width + next.x] === 1;
  if (outside || maze) {
    const cause = outside ? 'wall' : 'maze';
    events.push({ type: 'died', cause, cell: next });
    return {
      state: { ...state, tick, dir, status: 'dead', deathCause: cause, arcade: moved },
      events,
    };
  }
  const eats = state.food !== null && state.food.x === next.x && state.food.y === next.y;
  const blockers = eats ? state.snake.length : state.snake.length - 1;
  for (let i = 0; i < blockers; i++) {
    const c = state.snake[i] as Cell;
    if (c.x === next.x && c.y === next.y) {
      events.push({ type: 'died', cause: 'self', cell: next });
      return {
        state: { ...state, tick, dir, status: 'dead', deathCause: 'self', arcade: moved },
        events,
      };
    }
  }

  // 5-6. Eat, then grow or move the tail, then place new food.
  const snake: Cell[] = [next, ...state.snake];
  if (!eats) snake.pop();
  let { score, food, rng } = state;
  if (eats) {
    score += 1;
    events.push({ type: 'ate', cell: next, score });
    food = null;
  }
  if (food === null) {
    const open = foodCells(state.config, moved, snake);
    if (open.length > 0) {
      const [i, nextRng] = nextInt(rng, open.length);
      rng = nextRng;
      food = open[i] ?? null;
      if (food) events.push({ type: 'spawned', cell: food });
    }
  }

  // 10. A win: no open cell is left.
  if (food === null && foodCells(state.config, moved, snake).length === 0) {
    status = 'won';
    events.push({ type: 'won' });
  }

  return {
    state: {
      ...state,
      tick,
      snake,
      dir,
      food,
      score,
      status,
      rng,
      deathCause: null,
      arcade: moved,
    },
    events,
  };
}

/** Extra fingerprint parts for Arcade states (Classic adds nothing). */
export function arcadeFingerprint(ar: ArcadeState): string {
  return [ar.clockUs, ar.lastMoveUs].join('|');
}
