import type { GameConfig, PresetId } from '../engine';
import type { DailyInfo } from '../daily/daily';

/**
 * A classic run normally gets a fresh random seed. A fixed `seed` replays a
 * shared run's board ("Play this seed"), and Retry keeps it.
 */
export type Mode =
  { kind: 'classic'; preset: PresetId; seed?: number } | { kind: 'daily'; daily: DailyInfo };

export const CLASSIC_SIZE = 20;

export function randomSeed(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] as number;
}

export function configFor(mode: Mode): GameConfig {
  if (mode.kind === 'daily') return mode.daily.config;
  return {
    width: CLASSIC_SIZE,
    height: CLASSIC_SIZE,
    preset: mode.preset,
    seed: mode.seed ?? randomSeed(),
  };
}
