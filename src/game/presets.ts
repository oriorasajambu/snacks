import type { PresetId } from '../engine';

export interface Preset {
  readonly id: PresetId;
  readonly label: string;
  readonly blurb: string;
  /** Ticks per second at the start of a run. */
  readonly startTps: number;
  /** Ticks per second added for each food eaten. */
  readonly perFood: number;
  /** Highest ticks per second. */
  readonly capTps: number;
}

export const PRESETS: Readonly<Record<PresetId, Preset>> = {
  chill: {
    id: 'chill',
    label: 'Chill',
    blurb: 'Easy pace, gentle speed-up',
    startTps: 4.5,
    perFood: 0.08,
    capTps: 7,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    blurb: 'The classic. Used by the daily',
    startTps: 6,
    perFood: 0.12,
    capTps: 10,
  },
  frenzy: {
    id: 'frenzy',
    label: 'Frenzy',
    blurb: 'Fast from the first bite',
    startTps: 8.5,
    perFood: 0.2,
    capTps: 15,
  },
};

export const PRESET_ORDER: readonly PresetId[] = ['chill', 'normal', 'frenzy'];

/** Ticks per second for a preset at a given score. Speed lives here, never in the engine. */
export function ticksPerSecond(preset: PresetId, score: number): number {
  const p = PRESETS[preset];
  return Math.min(p.capTps, p.startTps + p.perFood * score);
}

/** Milliseconds per tick for a preset at a given score. */
export function tickMs(preset: PresetId, score: number): number {
  return 1000 / ticksPerSecond(preset, score);
}
