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

export interface GameConfig {
  readonly width: number;
  readonly height: number;
  readonly preset: PresetId;
  /** Unsigned 32-bit seed. */
  readonly seed: number;
}

export type GameStatus = 'ready' | 'playing' | 'dead' | 'won';

export type DeathCause = 'wall' | 'self';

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
}

export type GameEvent =
  | { readonly type: 'started' }
  | { readonly type: 'turned'; readonly dir: Dir }
  | { readonly type: 'ate'; readonly cell: Cell; readonly score: number }
  | { readonly type: 'spawned'; readonly cell: Cell }
  | { readonly type: 'died'; readonly cause: DeathCause; readonly cell: Cell }
  | { readonly type: 'won' };

export interface StepResult {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
}
