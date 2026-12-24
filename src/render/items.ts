import type { ItemKind } from '../engine';
import type { PixelSprite } from '../themes/types';

/**
 * Power-up sprites, 8x8. Each has its own shape as well as colour, so they
 * read for colour-blind players too. A theme may draw its own through
 * `sprites.items`; these are used for any it leaves out.
 */
export const ITEM_PALETTE: Readonly<Record<string, string>> = {
  w: '#f1f1f1',
  b: '#6f4e37',
  s: '#cfd8dc',
  c: '#4cc9f0',
  I: '#bde0fe',
  W: '#ffffff',
  k: '#1b1b2f',
  p: '#c77dff',
  g: '#e0fbfc',
  K: '#0a0d14',
  r: '#7f2a1d',
  R: '#c1440e',
  f: '#f6e7cb',
};

export const ITEM_SPRITES: Readonly<Record<ItemKind, PixelSprite>> = {
  coffee: [
    '.s..s...',
    '..s..s..',
    'wwwwww..',
    'wbbbbwww',
    'wbbbbw.w',
    'wbbbbwww',
    'wwwwww..',
    '.wwww...',
  ],
  ice: [
    '........',
    '.cccccc.',
    '.cIIIIc.',
    '.cIWIIc.',
    '.cIIIIc.',
    '.cIIIIc.',
    '.cccccc.',
    '........',
  ],
  mushroom: [
    '..pppp..',
    '.pkkkkp.',
    'pkkWkkkp',
    'pkkkkkkp',
    '.pppppp.',
    '...ww...',
    '..wwww..',
    '........',
  ],
  cloak: [
    '..gggg..',
    '.gggggg.',
    '.gKggKg.',
    '.gggggg.',
    '.gggggg.',
    '.gggggg.',
    '.g.gg.g.',
    '........',
  ],
  steak: [
    '........',
    '..rrrr..',
    '.rRRRRr.',
    'rRRfRRRr',
    'rRRRRRr.',
    '.rRRRr..',
    '..rr....',
    '........',
  ],
};

/** Effect colours for the HUD chips and the board's tints. */
export const EFFECT_COLORS: Readonly<Record<ItemKind, string>> = {
  coffee: '#ff9f1c',
  ice: '#4cc9f0',
  mushroom: '#c77dff',
  cloak: '#e0fbfc',
  steak: '#e8364f',
};

export const ITEM_LABELS: Readonly<Record<ItemKind, string>> = {
  coffee: 'Coffee',
  ice: 'Ice',
  mushroom: 'Mushroom',
  cloak: 'Cloak',
  steak: 'Steak',
};
