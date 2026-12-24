import type {
  ArcadeState,
  Cell,
  Dir,
  GameConfig,
  GameEvent,
  GameState,
  GameStatus,
  Mods,
  PortalPair,
  StepResult,
} from '../types';
import type { RngState } from '../../rng';
import { createRng, hashString, mix32, nextInt } from '../../rng';
import { opposite, startCells } from '../engine';
import {
  ARCADE_RULES,
  PLACE_MIN_FROM_HEAD,
  PORTAL_APART,
  PORTAL_FIRST_US,
  PORTAL_GAP_US,
  PORTAL_OPEN_US,
  PORTAL_SALT,
} from './rules';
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

/** The seed of one Arcade random stream: the game seed mixed with the stream's salt. */
export function streamSeed(seed: number, salt: string): number {
  return mix32((seed ^ hashString(salt)) >>> 0);
}

function same(a: Cell | null, b: Cell | null): boolean {
  return a !== null && b !== null && a.x === b.x && a.y === b.y;
}

function manhattan(a: Cell, b: Cell): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** True when two cells next to each other in the body list are not neighbours: a portal crossing. */
export function hasPortalJump(snake: readonly Cell[]): boolean {
  for (let i = 1; i < snake.length; i++) {
    if (manhattan(snake[i - 1] as Cell, snake[i] as Cell) > 1) return true;
  }
  return false;
}

interface Board {
  readonly width: number;
  readonly height: number;
}

/**
 * A map of the board where 1 means something is in the way of placing a new
 * thing: maze walls, open portals, the snake and, if given, the food.
 */
function takenMap(
  board: Board,
  ar: ArcadeState,
  snake: readonly Cell[],
  food: Cell | null,
): Uint8Array {
  const w = board.width;
  const taken = ar.walls ? ar.walls.slice() : new Uint8Array(w * board.height);
  if (ar.portals) {
    taken[ar.portals.a.y * w + ar.portals.a.x] = 1;
    taken[ar.portals.b.y * w + ar.portals.b.x] = 1;
  }
  for (const c of snake) taken[c.y * w + c.x] = 1;
  if (food) taken[food.y * w + food.x] = 1;
  return taken;
}

/** Cells not taken, in row-major order. The order matters: draws pick an index into it. */
function freeCells(board: Board, taken: Uint8Array, keep?: (c: Cell) => boolean): Cell[] {
  const out: Cell[] = [];
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (taken[y * board.width + x] !== 0) continue;
      const c = { x, y };
      if (!keep || keep(c)) out.push(c);
    }
  }
  return out;
}

/** Open cells for the main food: not a wall, a portal or the snake. */
function foodCells(board: Board, ar: ArcadeState, snake: readonly Cell[]): Cell[] {
  return freeCells(board, takenMap(board, ar, snake, null));
}

function draw<T>(rng: RngState, list: readonly T[]): [T, RngState] {
  const [i, next] = nextInt(rng, list.length);
  return [list[i] as T, next];
}

export function createArcade(config: GameConfig): GameState {
  const { width, height } = config;
  const snake = startCells(width, height);
  let rng = createRng(config.seed);
  let food: Cell | null = null;
  const walls = config.mods?.maze ? makeMaze(config.seed, width, height) : null;
  const arcade: ArcadeState = {
    clockUs: 0,
    lastMoveUs: 0,
    walls,
    portalRng: createRng(streamSeed(config.seed, PORTAL_SALT)),
    portals: null,
    nextPortalUs: PORTAL_FIRST_US,
  };
  const open = foodCells(config, arcade, snake);
  if (open.length > 0) [food, rng] = draw(rng, open);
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
 * Tries to open a pair of portals. Each cell must have all 4 neighbours open
 * (inside the board, not a wall), must not be the snake or the food, must be
 * at least PLACE_MIN_FROM_HEAD moves from the head, and the two must be at
 * least PORTAL_APART apart. Returns null (with the stream moved on) when no
 * pair fits; the next tick tries again.
 */
function placePortals(
  board: Board,
  ar: ArcadeState,
  snake: readonly Cell[],
  food: Cell | null,
): [PortalPair | null, RngState] {
  const taken = takenMap(board, ar, snake, food);
  const head = snake[0] as Cell;
  const w = board.width;
  const h = board.height;
  const walls = ar.walls;
  const roomy = (c: Cell): boolean => {
    if (manhattan(c, head) < PLACE_MIN_FROM_HEAD) return false;
    for (let d = 0; d < 4; d++) {
      const x = c.x + (DX[d] as number);
      const y = c.y + (DY[d] as number);
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      if (walls && walls[y * w + x] === 1) return false;
    }
    return true;
  };
  const first = freeCells(board, taken, roomy);
  if (first.length === 0) return [null, ar.portalRng];
  const [a, rng1] = draw(ar.portalRng, first);
  const second = first.filter((c) => manhattan(c, a) >= PORTAL_APART);
  if (second.length === 0) return [null, rng1];
  const [b, rng2] = draw(rng1, second);
  return [{ a, b, openedUs: 0, closesUs: 0 }, rng2];
}

/**
 * One Arcade tick. Pure, like Classic's step. The order of a tick is written
 * down in docs/arcade-rules.md and must stay in step with this function:
 *
 *  1. Read the input (a reverse is ignored).
 *  2. Work out the move's length from the effects active now.
 *  3. Move the head; a head entering a portal is put on the other one.
 *  4. Collisions: the board's edge, a maze wall, then the body.
 *  5. Eat.
 *  6. Grow or move the tail, then place new main food if it's missing.
 *  7. Advance the clock.
 *  8. End timers: portals close once the body is clear of them.
 *  9. Spawn what's due: portals.
 * 10. Check for a win.
 */
export function stepArcade(state: GameState, input: Dir | null, dashHeld: boolean): StepResult {
  void dashHeld;
  const ar = state.arcade as ArcadeState;
  const mods = state.config.mods as Mods;
  if (state.status === 'dead' || state.status === 'won') return { state, events: [] };

  const events: GameEvent[] = [];
  let status: GameStatus = state.status;
  let dir = state.dir;

  // 1. Read the input.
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

  // 2. The move's length.
  const len = moveUs(state.config.preset, state.score, speedOf(state, false));
  const tick = state.tick + 1;
  const { width, height } = state.config;
  const board: Board = state.config;

  // 3. Move the head, through a portal if it enters one.
  const head = state.snake[0] as Cell;
  const step: Cell = { x: head.x + (DX[dir] ?? 0), y: head.y + (DY[dir] ?? 0) };
  let next = step;
  const pair = ar.portals;
  if (pair && same(step, pair.a)) next = pair.b;
  else if (pair && same(step, pair.b)) next = pair.a;

  // 7 (early). The clock moves on even when the run ends this tick.
  const clockUs = ar.clockUs + len;
  let arc: ArcadeState = { ...ar, clockUs, lastMoveUs: len };
  const die = (cause: 'wall' | 'self' | 'maze', cell: Cell): StepResult => {
    events.push({ type: 'died', cause, cell });
    return {
      state: { ...state, tick, dir, status: 'dead', deathCause: cause, arcade: arc },
      events,
    };
  };

  // 4. Collisions: the board's edge, a maze wall, then the body.
  if (step.x < 0 || step.y < 0 || step.x >= width || step.y >= height) return die('wall', step);
  if (ar.walls !== null && ar.walls[step.y * width + step.x] === 1) return die('maze', step);
  if (next !== step) events.push({ type: 'teleported', from: step, to: next });
  const eats = same(next, state.food);
  // The tail leaves its cell this tick unless the snake eats.
  const blockers = eats ? state.snake.length : state.snake.length - 1;
  for (let i = 0; i < blockers; i++) {
    const c = state.snake[i] as Cell;
    if (c.x === next.x && c.y === next.y) return die('self', next);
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
    const open = foodCells(board, arc, snake);
    if (open.length > 0) {
      [food, rng] = draw(rng, open);
      events.push({ type: 'spawned', cell: food });
    }
  }

  // 8. Portals close after their time, once no part of the body is between them.
  if (arc.portals && clockUs >= arc.portals.closesUs && !hasPortalJump(snake)) {
    arc = { ...arc, portals: null, nextPortalUs: clockUs + PORTAL_GAP_US };
    events.push({ type: 'portalsClosed' });
  }

  // 9. Spawn what's due.
  if (mods.portals && arc.portals === null && clockUs >= arc.nextPortalUs) {
    const [placed, portalRng] = placePortals(board, arc, snake, food);
    arc = { ...arc, portalRng };
    if (placed) {
      const portals = { ...placed, openedUs: clockUs, closesUs: clockUs + PORTAL_OPEN_US };
      arc = { ...arc, portals };
      events.push({ type: 'portalsOpened', a: portals.a, b: portals.b });
    }
  }

  // 10. A win: no open cell is left for food.
  if (food === null && foodCells(board, arc, snake).length === 0) {
    status = 'won';
    events.push({ type: 'won' });
  }

  return {
    state: { ...state, tick, snake, dir, food, score, status, rng, deathCause: null, arcade: arc },
    events,
  };
}

function cellText(c: Cell | null): string {
  return c ? `${c.x},${c.y}` : '-';
}

/** Extra fingerprint parts for Arcade states (Classic adds nothing). */
export function arcadeFingerprint(ar: ArcadeState): string {
  const p = ar.portals;
  return [
    ar.clockUs,
    ar.lastMoveUs,
    p ? `${cellText(p.a)}>${cellText(p.b)}@${p.openedUs}-${p.closesUs}` : '-',
    ar.nextPortalUs,
    ar.portalRng.a,
    ar.portalRng.b,
    ar.portalRng.c,
    ar.portalRng.d,
  ].join('|');
}
