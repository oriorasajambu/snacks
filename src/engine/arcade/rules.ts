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
