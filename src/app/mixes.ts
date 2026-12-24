import { ARCADE_RULES } from '../engine';
import type { Mods } from '../engine';

/** Arcade's five switches, in the order they are shown. */
export type FeatureId = 'powerups' | 'dash' | 'maze' | 'fog' | 'portals';

export interface Feature {
  readonly id: FeatureId;
  readonly label: string;
  readonly line: string;
}

export const FEATURES: readonly Feature[] = [
  { id: 'powerups', label: 'Power-ups', line: 'Coffee, ice, mushroom, cloak and steak' },
  { id: 'dash', label: 'Dash', line: 'Hold to go twice as fast for 2 seconds' },
  { id: 'maze', label: 'Maze', line: 'Walls inside the board' },
  { id: 'fog', label: 'Fog', line: 'See only around your head' },
  { id: 'portals', label: 'Portals', line: 'A pair of portals now and then' },
];

/**
 * Features that are built and playable. Each feature's pull request adds its
 * id here; until then its switch is greyed out and mixes that need it wait.
 */
export const BUILT: ReadonlySet<FeatureId> = new Set<FeatureId>([
  'maze',
  'portals',
  'powerups',
  'dash',
  'fog',
]);

export type MixId = 'party' | 'labyrinth' | 'warp' | 'rush' | 'custom';
export type NamedMixId = Exclude<MixId, 'custom'>;

export interface Mix {
  readonly id: NamedMixId;
  readonly label: string;
  readonly blurb: string;
  readonly features: readonly FeatureId[];
}

/** Named mixes keep their own bests. Any other set of switches is Custom: practice only. */
export const MIXES: readonly Mix[] = [
  {
    id: 'party',
    label: 'Party',
    blurb: 'Everything at once',
    features: ['powerups', 'dash', 'maze', 'fog', 'portals'],
  },
  {
    id: 'labyrinth',
    label: 'Labyrinth',
    blurb: 'Find your way in the dark',
    features: ['maze', 'fog'],
  },
  {
    id: 'warp',
    label: 'Warp',
    blurb: 'Fast and chaotic',
    features: ['portals', 'powerups', 'dash'],
  },
  { id: 'rush', label: 'Rush', blurb: 'Timers and speed', features: ['powerups', 'dash'] },
];

export function modsFor(features: Iterable<FeatureId>): Mods {
  const on = new Set(features);
  return {
    v: ARCADE_RULES,
    powerups: on.has('powerups'),
    dash: on.has('dash'),
    maze: on.has('maze'),
    fog: on.has('fog'),
    portals: on.has('portals'),
  };
}

export function featuresOf(mods: Mods): FeatureId[] {
  return FEATURES.map((f) => f.id).filter((id) => mods[id]);
}

/** The named mix with exactly these switches, or `custom`. */
export function mixFor(mods: Mods): MixId {
  const on = featuresOf(mods).sort().join(',');
  const hit = MIXES.find((m) => [...m.features].sort().join(',') === on);
  return hit ? hit.id : 'custom';
}

export function mixById(id: string): Mix | undefined {
  return MIXES.find((m) => m.id === id);
}

export function mixLabel(id: string): string {
  return mixById(id)?.label ?? 'Custom';
}

/** True when every feature the mix needs is built. */
export function mixReady(mix: Mix): boolean {
  return mix.features.every((f) => BUILT.has(f));
}
