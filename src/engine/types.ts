import type { RngState } from '../rng';

/** Absolute direction: 0 up, 1 right, 2 down, 3 left. */
export type Dir = 0 | 1 | 2 | 3;

export const UP: Dir = 0;
export const RIGHT: Dir = 1;
export const DOWN: Dir = 2;
export const LEFT: Dir = 3;

export interface Cell {
  readonly x: number;
  readonly y: number;
}

/** Speed preset ids. Speed is not part of the rules; it is recorded so scores can be kept apart. */
export type PresetId = 'chill' | 'normal' | 'frenzy';

/**
 * Arcade's switches. A config without `mods` is Classic and runs Classic's
 * rules, untouched. `v` is the Arcade rules version (ARCADE_RULES).
 */
export interface Mods {
  readonly v: number;
  readonly powerups: boolean;
  readonly dash: boolean;
  readonly maze: boolean;
  readonly fog: boolean;
  readonly portals: boolean;
}

export interface GameConfig {
  readonly width: number;
  readonly height: number;
  readonly preset: PresetId;
  /** Unsigned 32-bit seed. */
  readonly seed: number;
  /** Arcade only. Absent for Classic and the daily. */
  readonly mods?: Mods;
}

export type GameStatus = 'ready' | 'playing' | 'dead' | 'won';

/** `maze` is a maze wall inside the board (Arcade only). */
export type DeathCause = 'wall' | 'self' | 'maze';

export interface GameState {
  readonly config: GameConfig;
  /** Ticks played since the run started. Stays 0 while ready. */
  readonly tick: number;
  /** Snake cells from head to tail. */
  readonly snake: readonly Cell[];
  readonly dir: Dir;
  readonly food: Cell | null;
  readonly score: number;
  readonly status: GameStatus;
  readonly rng: RngState;
  /** Set when status is 'dead'. */
  readonly deathCause: DeathCause | null;
  /** Arcade's extra state. Absent for Classic. */
  readonly arcade?: ArcadeState;
}

/**
 * Arcade's extra state. Every time is a whole number of microseconds on the
 * game clock, so replays and a Python copy of the rules match exactly.
 */
export interface ArcadeState {
  /** Game time since the run started. Stays 0 while ready. */
  readonly clockUs: number;
  /** Length of the last move, for screen timing and replay seeking. */
  readonly lastMoveUs: number;
  /**
   * Maze wall cells, row-major, 1 for a wall; null without the maze. Made
   * once from the seed when the run is created and never changed.
   */
  readonly walls: Uint8Array | null;
  /** The portals' own random stream (timing is fixed; cells are drawn). */
  readonly portalRng: RngState;
  /** The open pair, or null. */
  readonly portals: PortalPair | null;
  /** When the next pair may open, on the game clock. */
  readonly nextPortalUs: number;
  /** The power-ups' own random stream: timing, type, cell, steak's extras. */
  readonly itemRng: RngState;
  /** The power-up on the board, or null. */
  readonly item: BoardItem | null;
  /** When the next power-up may appear. */
  readonly nextItemUs: number;
  /** Steak's extra foods. */
  readonly extras: readonly TimedCell[];
  /** When each timed effect ends; 0 when off. */
  readonly effects: Effects;
  /** True while the cloak's time is up but the head is still on the body. */
  readonly cloakHeld: boolean;
  readonly dash: DashState;
}

/**
 * Dash: `ready`, `on` (until `untilUs` or the button is let go) or `cool`
 * (until `untilUs`). `held` is the button as last seen, so a dash needs a
 * fresh press.
 */
export interface DashState {
  readonly phase: 'ready' | 'on' | 'cool';
  readonly untilUs: number;
  readonly held: boolean;
}

export type ItemKind = 'coffee' | 'ice' | 'mushroom' | 'cloak' | 'steak';
/** Power-ups with a timer on the snake (steak acts at once). */
export type EffectKind = 'coffee' | 'ice' | 'mushroom' | 'cloak';

export interface Effects {
  readonly coffee: number;
  readonly ice: number;
  readonly mushroom: number;
  readonly cloak: number;
}

export interface TimedCell {
  readonly cell: Cell;
  readonly endsUs: number;
}

export interface BoardItem extends TimedCell {
  readonly kind: ItemKind;
}

/** Two linked portal cells. Entering either puts the head on the other. */
export interface PortalPair {
  readonly a: Cell;
  readonly b: Cell;
  readonly openedUs: number;
  /** After this the pair closes, as soon as no part of the body is between them. */
  readonly closesUs: number;
}

export type GameEvent =
  | { readonly type: 'started' }
  | { readonly type: 'turned'; readonly dir: Dir }
  | { readonly type: 'ate'; readonly cell: Cell; readonly score: number }
  | { readonly type: 'spawned'; readonly cell: Cell }
  | { readonly type: 'died'; readonly cause: DeathCause; readonly cell: Cell }
  | { readonly type: 'won' }
  /** Arcade: the head went into one portal and came out of the other. */
  | { readonly type: 'teleported'; readonly from: Cell; readonly to: Cell }
  | { readonly type: 'portalsOpened'; readonly a: Cell; readonly b: Cell }
  | { readonly type: 'portalsClosed' }
  /** Arcade power-ups. */
  | { readonly type: 'itemSpawned'; readonly kind: ItemKind; readonly cell: Cell }
  | { readonly type: 'itemExpired'; readonly kind: ItemKind }
  | { readonly type: 'powerup'; readonly kind: ItemKind; readonly cell: Cell }
  | { readonly type: 'effectEnded'; readonly kind: EffectKind }
  | { readonly type: 'extrasSpawned'; readonly cells: readonly Cell[] }
  | { readonly type: 'extraEaten'; readonly cell: Cell; readonly score: number }
  | { readonly type: 'extraExpired'; readonly cell: Cell }
  /** Arcade dash. */
  | { readonly type: 'dashStarted' }
  | { readonly type: 'dashEnded' }
  | { readonly type: 'dashReady' };

export interface StepResult {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
}
