import { classic } from './classic/theme';
import type { ThemeManifest } from './types';
import { SPRITE_SIZE } from './types';

export type { ThemeManifest } from './types';

/** Every theme pack the game knows. Add new packs here. */
export const THEMES: readonly ThemeManifest[] = [classic];

export const DEFAULT_THEME_ID = 'classic';

export function getTheme(id: string): ThemeManifest {
  return THEMES.find((t) => t.id === id) ?? classic;
}

/** Problems with a theme pack (missing sprites, wrong sizes, unknown palette keys). */
export function validateTheme(theme: ThemeManifest): string[] {
  const problems: string[] = [];
  const check = (name: string, sprite: readonly string[] | undefined) => {
    if (!sprite) {
      problems.push(`${name}: missing`);
      return;
    }
    if (sprite.length !== SPRITE_SIZE) problems.push(`${name}: ${sprite.length} rows`);
    sprite.forEach((row, y) => {
      if (row.length !== SPRITE_SIZE) problems.push(`${name} row ${y}: ${row.length} columns`);
      for (const ch of row) {
        if (ch !== '.' && !(ch in theme.palette)) problems.push(`${name}: unknown colour '${ch}'`);
      }
    });
  };
  check('head', theme.sprites.head);
  check('headDead', theme.sprites.headDead);
  check('wall', theme.sprites.wall);
  if (theme.sprites.headOpen) check('headOpen', theme.sprites.headOpen);
  if (theme.sprites.headBlink) check('headBlink', theme.sprites.headBlink);
  if (theme.sprites.food.length === 0) problems.push('food: none');
  theme.sprites.food.forEach((f, i) => check(`food[${i}]`, f));
  if (theme.particles.length === 0) problems.push('particles: none');
  return problems;
}
