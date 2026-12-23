import { describe, expect, it } from 'vitest';
import { THEMES, getTheme, validateTheme } from '../src/themes';

describe('theme packs', () => {
  it.each(THEMES.map((t) => [t.id, t] as const))('%s has every required sprite', (_id, theme) => {
    expect(validateTheme(theme)).toEqual([]);
  });

  it('ids are unique', () => {
    const ids = THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('falls back to classic for an unknown id', () => {
    expect(getTheme('nope').id).toBe('classic');
  });
});
