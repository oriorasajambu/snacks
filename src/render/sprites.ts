import type { PixelSprite, ThemeManifest } from '../themes/types';
import { SPRITE_SIZE } from '../themes/types';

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

/** Draws a pixel sprite into a fresh 8x8 canvas. */
export function bakeSprite(
  sprite: PixelSprite,
  palette: Readonly<Record<string, string>>,
): Canvas2D {
  const c = makeCanvas(SPRITE_SIZE, SPRITE_SIZE);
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
  readonly wall: Canvas2D;
  readonly food: readonly Canvas2D[];
}

export function buildAtlas(theme: ThemeManifest): SpriteAtlas {
  const p = theme.palette;
  const dirs = [0, 1, 2, 3];
  return {
    head: dirs.map((d) => bakeSprite(rotateSprite(theme.sprites.head, d), p)),
    headDead: dirs.map((d) => bakeSprite(rotateSprite(theme.sprites.headDead, d), p)),
    wall: bakeSprite(theme.sprites.wall, p),
    food: theme.sprites.food.map((f) => bakeSprite(f, p)),
  };
}
