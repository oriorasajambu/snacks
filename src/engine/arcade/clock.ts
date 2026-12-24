import type { PresetId } from '../types';
import type { Factor } from './rules';
import { COFFEE_FACTOR, DASH_FACTOR, ICE_FACTOR, MAX_RATE, MIN_RATE, RATES } from './rules';

/** What changes the speed of the next move. */
export interface SpeedEffects {
  readonly coffee: boolean;
  readonly ice: boolean;
  readonly dash: boolean;
}

export const NO_SPEED_EFFECTS: SpeedEffects = { coffee: false, ice: false, dash: false };

function apply(rate: number, f: Factor): number {
  return Math.floor((rate * f.num) / f.den);
}

/**
 * The move rate in thousandths of a move per second: the preset's rate for
 * this score, times each active effect (coffee, then ice, then dash, each
 * rounded down), held between MIN_RATE and MAX_RATE.
 */
export function moveRate(preset: PresetId, score: number, fx: SpeedEffects): number {
  const t = RATES[preset];
  let rate = Math.min(t.top, t.start + t.perFood * score);
  if (fx.coffee) rate = apply(rate, COFFEE_FACTOR);
  if (fx.ice) rate = apply(rate, ICE_FACTOR);
  if (fx.dash) rate = apply(rate, DASH_FACTOR);
  return Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
}

/** The length of one move in whole microseconds. */
export function moveUs(preset: PresetId, score: number, fx: SpeedEffects): number {
  return Math.floor(1_000_000_000 / moveRate(preset, score, fx));
}
