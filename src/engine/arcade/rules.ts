import type { PresetId } from '../types';

/**
 * Arcade's rules version, stored in every Arcade config as `mods.v`. Bump it
 * whenever an Arcade rule or number changes in a way that could change a
 * replay. Classic never reads it.
 */
export const ARCADE_RULES = 1;

/** Microseconds in one millisecond and one second. */
export const MS = 1000;
export const SECOND = 1_000_000;

/**
 * Move rates in thousandths of a move per second, so every rule stays in
 * whole numbers. They match the Classic presets in src/game/presets.ts.
 */
export interface RateTable {
  readonly start: number;
  readonly perFood: number;
  readonly top: number;
}

export const RATES: Readonly<Record<PresetId, RateTable>> = {
  chill: { start: 4500, perFood: 80, top: 7000 },
  normal: { start: 6000, perFood: 120, top: 10000 },
  frenzy: { start: 8500, perFood: 200, top: 15000 },
};

/** The move rate is always held between 3 and 20 moves a second. */
export const MIN_RATE = 3000;
export const MAX_RATE = 20000;

/** A speed change as a fraction: rate * num / den, rounded down. */
export interface Factor {
  readonly num: number;
  readonly den: number;
}

export const COFFEE_FACTOR: Factor = { num: 3, den: 2 };
export const ICE_FACTOR: Factor = { num: 3, den: 5 };
export const DASH_FACTOR: Factor = { num: 2, den: 1 };

/** Things placed by the game (portals, power-ups) land at least this many moves from the head. */
export const PLACE_MIN_FROM_HEAD = 3;

/** Portals: the first pair opens 8 s in, stays 10 s (blinking the last 2), then 5 s pass before the next. */
export const PORTAL_FIRST_US = 8 * SECOND;
export const PORTAL_OPEN_US = 10 * SECOND;
export const PORTAL_BLINK_US = 2 * SECOND;
export const PORTAL_GAP_US = 5 * SECOND;
/** The two portals of a pair are at least this many cells apart. */
export const PORTAL_APART = 8;

/** Salts for the Arcade random streams; each feature draws from its own. */
export const PORTAL_SALT = 'snacks-portals-v1';

/** Power-ups: the first appears 6 to 10 s in; after one is eaten or gone, the next 6 to 10 s later. */
export const ITEM_WAIT_MIN_MS = 6000;
export const ITEM_WAIT_MAX_MS = 10000;
/** A power-up stays on the board 8 s, blinking for its last 2. */
export const ITEM_ON_BOARD_US = 8 * SECOND;
export const ITEM_BLINK_US = 2 * SECOND;
/** The order types are drawn in (evenly). */
export const ITEM_KINDS = ['coffee', 'ice', 'mushroom', 'cloak', 'steak'] as const;
/** How long each effect lasts. */
export const EFFECT_US = {
  coffee: 5 * SECOND,
  ice: 5 * SECOND,
  mushroom: 5 * SECOND,
  cloak: 4 * SECOND,
} as const;
/** Steak: up to 3 extra foods at once, each lasting 10 s, never more than 6 on the board. */
export const STEAK_EXTRAS = 3;
export const EXTRA_MAX = 6;
export const EXTRA_US = 10 * SECOND;
export const EXTRA_BLINK_US = 2 * SECOND;

export const ITEM_SALT = 'snacks-items-v1';

/** Dash: twice as fast while held, for up to 2 s, then a 6 s cooldown, even after a short tap. */
export const DASH_MAX_US = 2 * SECOND;
export const DASH_COOLDOWN_US = 6 * SECOND;
