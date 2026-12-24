import type { ItemKind } from '../engine';
import type { PixelSprite, ThemeManifest } from '../themes/types';
import { HEAD_SIZE, SPRITE_SIZE } from '../themes/types';
import { ITEM_PALETTE, ITEM_SPRITES } from './items';

export type Canvas2D = HTMLCanvasElement;

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Rotates a square pixel sprite clockwise by `quarterTurns` * 90 degrees. */
export function rotateSprite(sprite: PixelSprite, quarterTurns: number): string[] {
  let rows = sprite.map((r) => r.split(''));
  const turns = ((quarterTurns % 4) + 4) % 4;
  for (let t = 0; t < turns; t++) {
    const n = rows.length;
    const next: string[][] = [];
    for (let y = 0; y < n; y++) {
      const row: string[] = [];
      for (let x = 0; x < n; x++) row.push(rows[n - 1 - x]?.[y] ?? '.');
      next.push(row);
    }
    rows = next;
  }
  return rows.map((r) => r.join(''));
}

/** Draws a pixel sprite into a fresh canvas of its own size. */
export function bakeSprite(
  sprite: PixelSprite,
  palette: Readonly<Record<string, string>>,
): Canvas2D {
  const c = makeCanvas(sprite[0]?.length ?? SPRITE_SIZE, sprite.length);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  sprite.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x] as string;
      if (ch === '.') continue;
      ctx.fillStyle = palette[ch] ?? '#ff00ff';
      ctx.fillRect(x, y, 1, 1);
    }
  });
  return c;
}

/** Every sprite of a theme, baked once so nothing is decoded during play. */
export interface SpriteAtlas {
  /** Indexed by direction: up, right, down, left. */
  readonly head: readonly Canvas2D[];
  readonly headDead: readonly Canvas2D[];
  readonly headOpen: readonly Canvas2D[];
  readonly headBlink: readonly Canvas2D[];
  readonly wall: Canvas2D;
  readonly food: readonly Canvas2D[];
  /** Arcade power-ups. */
  readonly items: Readonly<Record<ItemKind, Canvas2D>>;
}

function bakeItems(theme: ThemeManifest): Record<ItemKind, Canvas2D> {
  const own = theme.sprites.items ?? {};
  const kinds = Object.keys(ITEM_SPRITES) as ItemKind[];
  const out = {} as Record<ItemKind, Canvas2D>;
  for (const k of kinds) {
    const sprite = own[k];
    // A theme's own sprite uses the theme's palette (falling back to the built-in colours).
    out[k] = sprite
      ? bakeSprite(sprite, { ...ITEM_PALETTE, ...theme.palette })
      : bakeSprite(ITEM_SPRITES[k], ITEM_PALETTE);
  }
  return out;
}

export function buildAtlas(theme: ThemeManifest): SpriteAtlas {
  const p = theme.palette;
  const dirs = [0, 1, 2, 3];
  return {
    head: dirs.map((d) => bakeSprite(rotateSprite(theme.sprites.head, d), p)),
    headDead: dirs.map((d) => bakeSprite(rotateSprite(theme.sprites.headDead, d), p)),
    headOpen: dirs.map((d) =>
      bakeSprite(rotateSprite(theme.sprites.headOpen ?? theme.sprites.head, d), p),
    ),
    headBlink: dirs.map((d) =>
      bakeSprite(rotateSprite(theme.sprites.headBlink ?? theme.sprites.head, d), p),
    ),
    wall: bakeSprite(theme.sprites.wall, p),
    food: theme.sprites.food.map((f) => bakeSprite(f, p)),
    items: bakeItems(theme),
  };
}

/**
 * A small title-screen picture from the theme's own sprites: a snake heading
 * for a piece of food. Returned at native size; scale it up with CSS.
 */
export function drawLogoSnake(theme: ThemeManifest): Canvas2D {
  const atlas = buildAtlas(theme);
  // 8 cells wide, one head (12 px) tall; the cell row sits 2 px down.
  const c = makeCanvas(SPRITE_SIZE * 8, HEAD_SIZE);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const col = theme.colors;
  const y = (HEAD_SIZE - SPRITE_SIZE) / 2;
  // Body: the same lit tube as the game (shadow, highlight, body).
  ctx.fillStyle = col.snakeOutline;
  ctx.fillRect(2, y + 2, 32, 6);
  ctx.fillStyle = col.snakeHighlight;
  ctx.fillRect(1, y + 1, 32, 6);
  ctx.fillStyle = col.snakeBody;
  ctx.fillRect(2, y + 2, 31, 5);
  const head = atlas.headOpen[1];
  if (head) ctx.drawImage(head, 30, 0);
  const food = atlas.food[0];
  if (food) ctx.drawImage(food, 50, y);
  return c;
}
