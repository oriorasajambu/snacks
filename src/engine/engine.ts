import { createRng, nextInt } from '../rng';
import { arcadeFingerprint, createArcade, stepArcade, validateMods } from './arcade/arcade';
import type { Cell, Dir, GameConfig, GameEvent, GameState, GameStatus, StepResult } from './types';

/**
 * Bump whenever a Classic rule changes in a way that could change the outcome
 * of a replay. Every replay is stamped with it. Arcade's rules have their own
 * version (ARCADE_RULES, in config.mods.v), so Arcade changes never bump this.
 */
export const ENGINE_VERSION = 1;

/** Engine limits. The game's menus allow 10..50; tests use smaller boards. */
export const MIN_SIZE = 3;
export const MAX_SIZE = 50;
export const START_LENGTH = 3;

const DX: readonly number[] = [0, 1, 0, -1];
const DY: readonly number[] = [-1, 0, 1, 0];

export function opposite(dir: Dir): Dir {
  return ((dir + 2) % 4) as Dir;
}

export function isDir(value: unknown): value is Dir {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function cellIndex(cell: Cell, width: number): number {
  return cell.y * width + cell.x;
}

export function sameCell(a: Cell | null, b: Cell | null): boolean {
  return a !== null && b !== null && a.x === b.x && a.y === b.y;
}

export function validateConfig(config: GameConfig): void {
  const { width, height, seed } = config;
  for (const [name, v] of [
    ['width', width],
    ['height', height],
  ] as const) {
    if (!Number.isInteger(v) || v < MIN_SIZE || v > MAX_SIZE) {
      throw new RangeError(`${name} must be an integer in ${MIN_SIZE}..${MAX_SIZE}, got ${v}`);
    }
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError(`seed must be an unsigned 32-bit integer, got ${seed}`);
  }
  if (config.preset !== 'chill' && config.preset !== 'normal' && config.preset !== 'frenzy') {
    throw new RangeError(`unknown preset ${String(config.preset)}`);
  }
  if (config.mods !== undefined) validateMods(config.mods, width, height);
}

/** The cell where the head starts: middle of the board, leaving room for the body behind it. */
export function startCells(width: number, height: number): Cell[] {
  const hx = Math.max(START_LENGTH - 1, Math.floor(width / 2));
  const hy = Math.floor(height / 2);
  const cells: Cell[] = [];
  for (let i = 0; i < START_LENGTH; i++) cells.push({ x: hx - i, y: hy });
  return cells;
}

/** Empty cells in row-major order. Order matters: food picks an index into this list. */
export function emptyCells(width: number, height: number, snake: readonly Cell[]): Cell[] {
  const taken = new Uint8Array(width * height);
  for (const c of snake) taken[cellIndex(c, width)] = 1;
  const out: Cell[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (taken[y * width + x] === 0) out.push({ x, y });
    }
  }
  return out;
}

export function createGame(config: GameConfig): GameState {
  validateConfig(config);
  if (config.mods) return createArcade(config);
  const snake = startCells(config.width, config.height);
  const empty = emptyCells(config.width, config.height, snake);
  let rng = createRng(config.seed);
  let food: Cell | null = null;
  if (empty.length > 0) {
    const [i, next] = nextInt(rng, empty.length);
    rng = next;
    food = empty[i] ?? null;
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
  };
}

/**
 * Advances the game by one tick. Pure: the same state and input always give
 * the same result, and the input state is never modified.
 *
 * - While 'ready', nothing happens until a direction other than the reverse of
 *   the starting direction arrives; that input starts the run and moves.
 * - A reverse into the neck is ignored, never fatal.
 * - Tail rule: the tail moves before the collision check, so the head may
 *   enter the cell the tail is leaving. When the snake eats on that tick, the
 *   tail stays, and its cell counts as occupied.
 *
 * `dashHeld` is Arcade's dash button; Classic ignores it.
 */
export function step(state: GameState, input: Dir | null, dashHeld = false): StepResult {
  // Arcade runs its own rules; Classic's below are never touched by it.
  if (state.arcade) return stepArcade(state, input, dashHeld);
  if (state.status === 'dead' || state.status === 'won') {
    return { state, events: [] };
  }

  const events: GameEvent[] = [];
  let status: GameStatus = state.status;
  let dir = state.dir;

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

  const { width, height } = state.config;
  const head = state.snake[0];
  if (head === undefined) throw new Error('snake has no head');
  const next: Cell = { x: head.x + (DX[dir] ?? 0), y: head.y + (DY[dir] ?? 0) };
  const tick = state.tick + 1;

  if (next.x < 0 || next.y < 0 || next.x >= width || next.y >= height) {
    events.push({ type: 'died', cause: 'wall', cell: next });
    return {
      state: { ...state, tick, dir, status: 'dead', deathCause: 'wall' },
      events,
    };
  }

  const eats = sameCell(next, state.food);
  // When not eating, the tail leaves its cell this tick, so it is free.
  const blockers = eats ? state.snake.length : state.snake.length - 1;
  for (let i = 0; i < blockers; i++) {
    const c = state.snake[i];
    if (c !== undefined && c.x === next.x && c.y === next.y) {
      events.push({ type: 'died', cause: 'self', cell: next });
      return {
        state: { ...state, tick, dir, status: 'dead', deathCause: 'self' },
        events,
      };
    }
  }

  const snake: Cell[] = [next, ...state.snake];
  if (!eats) snake.pop();

  let { score, food, rng } = state;
  if (eats) {
    score += 1;
    events.push({ type: 'ate', cell: next, score });
    const empty = emptyCells(width, height, snake);
    if (empty.length === 0) {
      food = null;
      status = 'won';
      events.push({ type: 'won' });
    } else {
      const [i, nextRng] = nextInt(rng, empty.length);
      rng = nextRng;
      food = empty[i] ?? null;
      if (food) events.push({ type: 'spawned', cell: food });
    }
  }

  return {
    state: { ...state, tick, snake, dir, food, score, status, rng, deathCause: null },
    events,
  };
}

/** True when the run has ended, by death or by filling the board. */
export function isOver(state: GameState): boolean {
  return state.status === 'dead' || state.status === 'won';
}

/** A short stable fingerprint of a state, for determinism tests. */
export function fingerprint(state: GameState): string {
  const parts = [
    state.tick,
    state.score,
    state.status,
    state.dir,
    state.food ? `${state.food.x},${state.food.y}` : '-',
    state.snake.map((c) => `${c.x},${c.y}`).join(';'),
    state.rng.a,
    state.rng.b,
    state.rng.c,
    state.rng.d,
  ];
  if (state.arcade) parts.push(arcadeFingerprint(state.arcade));
  return parts.join('|');
}
