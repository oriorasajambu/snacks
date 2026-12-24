import type {
  ArcadeState,
  BoardItem,
  Cell,
  DashState,
  Dir,
  EffectKind,
  Effects,
  GameConfig,
  GameEvent,
  GameState,
  GameStatus,
  ItemKind,
  Mods,
  PortalPair,
  StepResult,
  TimedCell,
} from '../types';
import type { RngState } from '../../rng';
import { createRng, hashString, mix32, nextInt } from '../../rng';
import { opposite, startCells } from '../engine';
import {
  ARCADE_RULES,
  DASH_COOLDOWN_US,
  DASH_MAX_US,
  EFFECT_US,
  EXTRA_MAX,
  EXTRA_US,
  ITEM_KINDS,
  ITEM_ON_BOARD_US,
  ITEM_SALT,
  ITEM_WAIT_MAX_MS,
  ITEM_WAIT_MIN_MS,
  MS,
  PLACE_MIN_FROM_HEAD,
  PORTAL_APART,
  PORTAL_FIRST_US,
  PORTAL_GAP_US,
  PORTAL_OPEN_US,
  PORTAL_SALT,
  STEAK_EXTRAS,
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
 * thing: maze walls, open portals, the power-up, extra foods, the snake and,
 * if given, the food. With `forWin`, the power-up and extra foods don't
 * count: they lie on cells the snake still has to fill.
 */
function takenMap(
  board: Board,
  ar: ArcadeState,
  snake: readonly Cell[],
  food: Cell | null,
  forWin = false,
): Uint8Array {
  const w = board.width;
  const taken = ar.walls ? ar.walls.slice() : new Uint8Array(w * board.height);
  if (ar.portals) {
    taken[ar.portals.a.y * w + ar.portals.a.x] = 1;
    taken[ar.portals.b.y * w + ar.portals.b.x] = 1;
  }
  if (!forWin) {
    if (ar.item) taken[ar.item.cell.y * w + ar.item.cell.x] = 1;
    for (const e of ar.extras) taken[e.cell.y * w + e.cell.x] = 1;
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

/** Open cells for the main food: not a wall, a portal, a power-up, an extra food or the snake. */
function foodCells(board: Board, ar: ArcadeState, snake: readonly Cell[]): Cell[] {
  return freeCells(board, takenMap(board, ar, snake, null));
}

function draw<T>(rng: RngState, list: readonly T[]): [T, RngState] {
  const [i, next] = nextInt(rng, list.length);
  return [list[i] as T, next];
}

/** A wait of 6 to 10 s in whole milliseconds, from the power-ups' stream. */
function itemWait(rng: RngState): [number, RngState] {
  const [ms, next] = nextInt(rng, ITEM_WAIT_MAX_MS - ITEM_WAIT_MIN_MS + 1);
  return [(ITEM_WAIT_MIN_MS + ms) * MS, next];
}

export const NO_EFFECTS: Effects = { coffee: 0, ice: 0, mushroom: 0, cloak: 0 };
export const DASH_READY: DashState = { phase: 'ready', untilUs: 0, held: false };

/** True while an effect is on at this clock time. */
export function effectOn(ar: ArcadeState, kind: EffectKind): boolean {
  if (kind === 'cloak' && ar.cloakHeld) return true;
  return ar.effects[kind] > ar.clockUs;
}

export function createArcade(config: GameConfig): GameState {
  const { width, height } = config;
  const snake = startCells(width, height);
  let rng = createRng(config.seed);
  let food: Cell | null = null;
  const walls = config.mods?.maze ? makeMaze(config.seed, width, height) : null;
  let itemRng = createRng(streamSeed(config.seed, ITEM_SALT));
  let nextItemUs = 0;
  if (config.mods?.powerups) [nextItemUs, itemRng] = itemWait(itemRng);
  const arcade: ArcadeState = {
    clockUs: 0,
    lastMoveUs: 0,
    walls,
    portalRng: createRng(streamSeed(config.seed, PORTAL_SALT)),
    portals: null,
    nextPortalUs: PORTAL_FIRST_US,
    itemRng,
    item: null,
    nextItemUs,
    extras: [],
    effects: NO_EFFECTS,
    cloakHeld: false,
    dash: DASH_READY,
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

function speedOf(ar: ArcadeState, dash: boolean): SpeedEffects {
  return { coffee: effectOn(ar, 'coffee'), ice: effectOn(ar, 'ice'), dash };
}

/**
 * The length of the next move, in microseconds, if the dash button is held
 * as given. The session uses it to time ticks on screen.
 */
export function nextMoveUs(state: GameState, dashHeld = false): number {
  const ar = state.arcade as ArcadeState;
  const dash = readDash(state, dashHeld).dash.phase === 'on';
  return moveUs(state.config.preset, state.score, speedOf(ar, dash));
}

/**
 * Step 1's dash part: a fresh press while ready starts a dash (never on the
 * tick that starts the run), letting go ends one and starts the cooldown.
 */
function readDash(
  state: GameState,
  dashHeld: boolean,
): { dash: DashState; event: GameEvent | null } {
  const ar = state.arcade as ArcadeState;
  const d = ar.dash;
  if (!state.config.mods?.dash) return { dash: d, event: null };
  const held = dashHeld;
  if (d.phase === 'ready' && held && !d.held && state.status === 'playing') {
    return {
      dash: { phase: 'on', untilUs: ar.clockUs + DASH_MAX_US, held },
      event: { type: 'dashStarted' },
    };
  }
  if (d.phase === 'on' && !held) {
    return {
      dash: { phase: 'cool', untilUs: ar.clockUs + DASH_COOLDOWN_US, held },
      event: { type: 'dashEnded' },
    };
  }
  return { dash: held === d.held ? d : { ...d, held }, event: null };
}

/**
 * Places a new power-up: any free cell at least PLACE_MIN_FROM_HEAD moves
 * from the head, then an even draw of its type. Null when nothing fits.
 */
function placeItem(
  board: Board,
  ar: ArcadeState,
  snake: readonly Cell[],
  food: Cell | null,
): [BoardItem | null, RngState] {
  const head = snake[0] as Cell;
  const free = freeCells(board, takenMap(board, ar, snake, food), (c) => {
    return manhattan(c, head) >= PLACE_MIN_FROM_HEAD;
  });
  if (free.length === 0) return [null, ar.itemRng];
  const [cell, rng1] = draw(ar.itemRng, free);
  const [kind, rng2] = draw(rng1, ITEM_KINDS);
  return [{ kind, cell, endsUs: ar.clockUs + ITEM_ON_BOARD_US }, rng2];
}

/**
 * Steak's extra foods: up to STEAK_EXTRAS on free cells (never past EXTRA_MAX
 * on the board), always leaving a cell for the main food if it's missing.
 */
function placeExtras(
  board: Board,
  ar: ArcadeState,
  snake: readonly Cell[],
  food: Cell | null,
): [TimedCell[], RngState] {
  let rng = ar.itemRng;
  const taken = takenMap(board, ar, snake, food);
  const out: TimedCell[] = [];
  const room = Math.min(STEAK_EXTRAS, EXTRA_MAX - ar.extras.length);
  for (let k = 0; k < room; k++) {
    const free = freeCells(board, taken);
    if (free.length <= (food === null ? 1 : 0)) break;
    let cell: Cell;
    [cell, rng] = draw(rng, free);
    taken[cell.y * board.width + cell.x] = 1;
    out.push({ cell, endsUs: ar.clockUs + EXTRA_US });
  }
  return [out, rng];
}

/** Applies a power-up eaten at the current clock time. */
function applyItem(
  board: Board,
  ar: ArcadeState,
  kind: ItemKind,
  snake: readonly Cell[],
  food: Cell | null,
  events: GameEvent[],
): ArcadeState {
  const now = ar.clockUs;
  const fx = ar.effects;
  switch (kind) {
    case 'coffee':
      return { ...ar, effects: { ...fx, coffee: now + EFFECT_US.coffee, ice: 0 } };
    case 'ice':
      return { ...ar, effects: { ...fx, ice: now + EFFECT_US.ice, coffee: 0 } };
    case 'mushroom':
      return { ...ar, effects: { ...fx, mushroom: now + EFFECT_US.mushroom } };
    case 'cloak':
      return { ...ar, effects: { ...fx, cloak: now + EFFECT_US.cloak }, cloakHeld: false };
    case 'steak': {
      const [added, itemRng] = placeExtras(board, ar, snake, food);
      if (added.length > 0) events.push({ type: 'extrasSpawned', cells: added.map((e) => e.cell) });
      return { ...ar, itemRng, extras: [...ar.extras, ...added] };
    }
  }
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
 *  1. Read the input (mushroom flip, a reverse is ignored), then dash.
 *  2. Work out the move's length from the effects active now.
 *  3. Move the head; a head entering a portal is put on the other one.
 *  4. Advance the clock (also on a tick that ends the run).
 *  5. Collisions: the board's edge, a maze wall, then the body.
 *  6. Eat food, an extra food or a power-up.
 *  7. Grow or move the tail.
 *  8. Place new main food if it's missing.
 *  9. End timers: effects, dash, extras, the power-up, portals, the cloak.
 * 10. Spawn what's due: the power-up, then portals.
 * 11. Check for a win.
 */
export function stepArcade(state: GameState, input: Dir | null, dashHeld: boolean): StepResult {
  let ar = state.arcade as ArcadeState;
  const mods = state.config.mods as Mods;
  if (state.status === 'dead' || state.status === 'won') return { state, events: [] };

  const events: GameEvent[] = [];
  let status: GameStatus = state.status;
  let dir = state.dir;

  // 1. Read the input. Under the mushroom the direction is flipped half a turn.
  const want = input !== null && effectOn(ar, 'mushroom') ? opposite(input) : input;
  const accepted = want !== null && want !== opposite(state.dir);
  if (status === 'ready') {
    if (!accepted) return { state, events: [] };
    status = 'playing';
    events.push({ type: 'started' });
  }
  if (accepted && want !== dir) {
    dir = want;
    events.push({ type: 'turned', dir });
  }
  const dashRead = readDash(state, dashHeld);
  if (dashRead.event) events.push(dashRead.event);
  ar = { ...ar, dash: dashRead.dash };

  // 2. The move's length.
  const len = moveUs(state.config.preset, state.score, speedOf(ar, ar.dash.phase === 'on'));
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
  const extraIndex = ar.extras.findIndex((e) => same(e.cell, next));
  const eatsFood = same(next, state.food);
  const eats = eatsFood || extraIndex >= 0;
  // The tail leaves its cell this tick unless the snake eats. Cloaked, the
  // head passes through the body.
  if (!effectOn(ar, 'cloak')) {
    const blockers = eats ? state.snake.length : state.snake.length - 1;
    for (let i = 0; i < blockers; i++) {
      const c = state.snake[i] as Cell;
      if (c.x === next.x && c.y === next.y) return die('self', next);
    }
  }

  // 5-6. Eat, then grow or move the tail, then place new food.
  const snake: Cell[] = [next, ...state.snake];
  if (!eats) snake.pop();
  let { score, food, rng } = state;
  if (eatsFood) {
    score += 1;
    events.push({ type: 'ate', cell: next, score });
    food = null;
  } else if (extraIndex >= 0) {
    score += 1;
    events.push({ type: 'extraEaten', cell: next, score });
    arc = { ...arc, extras: arc.extras.filter((_, i) => i !== extraIndex) };
  }
  if (arc.item && same(next, arc.item.cell)) {
    const kind = arc.item.kind;
    events.push({ type: 'powerup', kind, cell: next });
    const [wait, itemRng] = itemWait(arc.itemRng);
    arc = { ...arc, item: null, itemRng, nextItemUs: clockUs + wait };
    arc = applyItem(board, arc, kind, snake, food, events);
  }
  if (food === null) {
    const open = foodCells(board, arc, snake);
    if (open.length > 0) {
      [food, rng] = draw(rng, open);
      events.push({ type: 'spawned', cell: food });
    }
  }

  // 8. End timers, in a fixed order: effects, extra foods, the power-up on
  // the board, portals (once the body is clear), then the cloak (once the
  // head is clear).
  let effects = arc.effects;
  for (const kind of ['coffee', 'ice', 'mushroom'] as const) {
    if (effects[kind] !== 0 && effects[kind] <= clockUs) {
      effects = { ...effects, [kind]: 0 };
      events.push({ type: 'effectEnded', kind });
    }
  }
  arc = { ...arc, effects };
  if (arc.dash.phase === 'on' && clockUs >= arc.dash.untilUs) {
    arc = { ...arc, dash: { ...arc.dash, phase: 'cool', untilUs: clockUs + DASH_COOLDOWN_US } };
    events.push({ type: 'dashEnded' });
  } else if (arc.dash.phase === 'cool' && clockUs >= arc.dash.untilUs) {
    arc = { ...arc, dash: { ...arc.dash, phase: 'ready', untilUs: 0 } };
    events.push({ type: 'dashReady' });
  }
  if (arc.extras.some((e) => e.endsUs <= clockUs)) {
    for (const e of arc.extras) {
      if (e.endsUs <= clockUs) events.push({ type: 'extraExpired', cell: e.cell });
    }
    arc = { ...arc, extras: arc.extras.filter((e) => e.endsUs > clockUs) };
  }
  if (arc.item && arc.item.endsUs <= clockUs) {
    events.push({ type: 'itemExpired', kind: arc.item.kind });
    const [wait, itemRng] = itemWait(arc.itemRng);
    arc = { ...arc, item: null, itemRng, nextItemUs: clockUs + wait };
  }
  if (arc.portals && clockUs >= arc.portals.closesUs && !hasPortalJump(snake)) {
    arc = { ...arc, portals: null, nextPortalUs: clockUs + PORTAL_GAP_US };
    events.push({ type: 'portalsClosed' });
  }
  if (arc.effects.cloak !== 0 && arc.effects.cloak <= clockUs) {
    const onBody = snake.some((c, i) => i > 0 && same(c, next));
    if (onBody) arc = { ...arc, cloakHeld: true };
    else {
      arc = { ...arc, effects: { ...arc.effects, cloak: 0 }, cloakHeld: false };
      events.push({ type: 'effectEnded', kind: 'cloak' });
    }
  }

  // 9. Spawn what's due: the power-up, then portals.
  if (mods.powerups && arc.item === null && clockUs >= arc.nextItemUs) {
    const [item, itemRng] = placeItem(board, arc, snake, food);
    arc = { ...arc, itemRng };
    if (item) {
      arc = { ...arc, item };
      events.push({ type: 'itemSpawned', kind: item.kind, cell: item.cell });
    }
  }
  if (mods.portals && arc.portals === null && clockUs >= arc.nextPortalUs) {
    const [placed, portalRng] = placePortals(board, arc, snake, food);
    arc = { ...arc, portalRng };
    if (placed) {
      const portals = { ...placed, openedUs: clockUs, closesUs: clockUs + PORTAL_OPEN_US };
      arc = { ...arc, portals };
      events.push({ type: 'portalsOpened', a: portals.a, b: portals.b });
    }
  }

  // 10. A win: every cell that isn't a wall or portal holds the snake.
  if (food === null && freeCells(board, takenMap(board, arc, snake, null, true)).length === 0) {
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
  const fx = ar.effects;
  return [
    ar.clockUs,
    ar.lastMoveUs,
    p ? `${cellText(p.a)}>${cellText(p.b)}@${p.openedUs}-${p.closesUs}` : '-',
    ar.nextPortalUs,
    ar.portalRng.a,
    ar.portalRng.b,
    ar.portalRng.c,
    ar.portalRng.d,
    ar.item ? `${ar.item.kind}@${cellText(ar.item.cell)}-${ar.item.endsUs}` : '-',
    ar.nextItemUs,
    ar.extras.map((e) => `${cellText(e.cell)}-${e.endsUs}`).join(',') || '-',
    `${fx.coffee},${fx.ice},${fx.mushroom},${fx.cloak}${ar.cloakHeld ? 'h' : ''}`,
    `${ar.dash.phase}:${ar.dash.untilUs}${ar.dash.held ? 'h' : ''}`,
    ar.itemRng.a,
    ar.itemRng.b,
    ar.itemRng.c,
    ar.itemRng.d,
  ].join('|');
}
