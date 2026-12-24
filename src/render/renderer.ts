import type { Cell, Dir, GameState, PortalPair } from '../engine';
import { EXTRA_BLINK_US, ITEM_BLINK_US, PORTAL_BLINK_US } from '../engine/arcade/rules';
import { effectOn } from '../engine/arcade/arcade';
import { fogView } from '../engine/arcade/fog';
import type { ThemeManifest } from '../themes/types';
import { HEAD_SIZE } from '../themes/types';
import { Effects } from './effects';
import { buildAtlas, makeCanvas } from './sprites';
import type { SpriteAtlas } from './sprites';

/** How far a head sprite reaches past its cell on each side. */
const HEAD_MARGIN = (HEAD_SIZE - 8) / 2;

/** Board pixels per cell in sprite mode. */
export const CELL = 8;

export interface RenderFrame {
  /** State before the last tick; equal to `cur` when nothing moved. */
  readonly prev: GameState;
  readonly cur: GameState;
  /** 0..1 progress from `prev` to `cur`. */
  readonly alpha: number;
  /** Milliseconds since the page loaded; drives idle animation. */
  readonly time: number;
  /** Food sprite index (cosmetic). */
  readonly foodLook: number;
  /** Milliseconds since the current food appeared. */
  readonly foodAge: number;
  /** 0..1 progress of the crash animation, or null. */
  readonly crash: { readonly cell: Cell; readonly t: number } | null;
}

/**
 * Draws the board. The board is drawn to an offscreen canvas at its native
 * pixel size (8 px per cell, walls around it), then copied to the screen,
 * scaled by a whole number with smoothing off, so every pixel stays crisp.
 * Boards too big for 8 px cells on the screen fall back to small plain blocks.
 */
export class BoardRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private theme!: ThemeManifest;
  private atlas!: SpriteAtlas;
  private width = 20;
  private height = 20;
  /** Board pixels per cell: 8 with sprites, smaller in block mode. */
  private cs = CELL;
  private scale = 1;
  private board = makeCanvas(1, 1);
  private bctx = this.board.getContext('2d') as CanvasRenderingContext2D;
  private floor = makeCanvas(1, 1);
  /** Maze walls drawn into the floor; null without the maze. */
  private walls: Uint8Array | null = null;
  /** Fog: cells seen so far this run, and the run they belong to. */
  private seen: Uint8Array | null = null;
  private seenFor: { config: object; tick: number } | null = null;
  /** Reused path buffer: x, y pairs in board pixels. */
  private pts = new Int32Array(2 * (50 * 50 + 4));
  readonly effects = new Effects();
  private particleColors: readonly string[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
  }

  setTheme(theme: ThemeManifest): void {
    this.theme = theme;
    this.atlas = buildAtlas(theme);
    this.particleColors = theme.particles;
    this.rebuildFloor();
  }

  setBoard(width: number, height: number): void {
    if (width === this.width && height === this.height && this.floor.width > 1) return;
    this.width = width;
    this.height = height;
    this.rebuildFloor();
  }

  get spriteMode(): boolean {
    return this.cs === CELL;
  }

  /** Board pixel size of a cell, and the screen scale. */
  get metrics(): { cell: number; scale: number; boardW: number; boardH: number } {
    return {
      cell: this.cs,
      scale: this.scale,
      boardW: this.board.width,
      boardH: this.board.height,
    };
  }

  /**
   * Fits the board into a box of the given CSS size. Picks the largest whole
   * number of device pixels per board pixel that fits.
   */
  resize(cssW: number, cssH: number, dpr: number): void {
    const devW = Math.floor(cssW * dpr);
    const devH = Math.floor(cssH * dpr);
    let cs = CELL;
    let scale = 0;
    for (const size of [CELL, 6, 4, 3, 2]) {
      const bw = (this.width + 2) * size;
      const bh = (this.height + 2) * size;
      scale = Math.floor(Math.min(devW / bw, devH / bh));
      cs = size;
      if (scale >= 1) break;
    }
    scale = Math.max(1, scale);
    const changed = cs !== this.cs;
    this.cs = cs;
    this.scale = scale;
    if (changed || this.board.width !== (this.width + 2) * cs) this.rebuildFloor();
    const w = this.board.width * scale;
    const h = this.board.height * scale;
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = `${w / dpr}px`;
    this.canvas.style.height = `${h / dpr}px`;
    this.ctx.imageSmoothingEnabled = false;
  }

  private rebuildFloor(): void {
    if (!this.theme) return;
    const cs = this.cs;
    const bw = (this.width + 2) * cs;
    const bh = (this.height + 2) * cs;
    this.board = makeCanvas(bw, bh);
    this.bctx = this.board.getContext('2d') as CanvasRenderingContext2D;
    this.bctx.imageSmoothingEnabled = false;
    this.floor = makeCanvas(bw, bh);
    const f = this.floor.getContext('2d') as CanvasRenderingContext2D;
    f.imageSmoothingEnabled = false;
    const c = this.theme.colors;
    for (let y = 0; y < this.height + 2; y++) {
      for (let x = 0; x < this.width + 2; x++) {
        const wall = x === 0 || y === 0 || x === this.width + 1 || y === this.height + 1;
        if (wall) {
          if (cs === CELL) f.drawImage(this.atlas.wall, x * cs, y * cs);
          else {
            f.fillStyle = this.theme.palette.a ?? '#444';
            f.fillRect(x * cs, y * cs, cs, cs);
          }
        } else {
          f.fillStyle = (x + y) % 2 === 0 ? c.floorA : c.floorB;
          f.fillRect(x * cs, y * cs, cs, cs);
        }
      }
    }
    if (this.walls) this.drawMaze(f);
  }

  /**
   * Maze walls: the theme's wall tile with a dark shade over it, so they read
   * apart from the board's edge, plus a 1 px shadow under each wall run.
   */
  private drawMaze(f: CanvasRenderingContext2D): void {
    const walls = this.walls;
    if (!walls) return;
    const cs = this.cs;
    const w = this.width;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < w; x++) {
        if (walls[y * w + x] !== 1) continue;
        const px = (x + 1) * cs;
        const py = (y + 1) * cs;
        if (cs === CELL) f.drawImage(this.atlas.wall, px, py);
        else {
          f.fillStyle = this.theme.palette.a ?? '#444';
          f.fillRect(px, py, cs, cs);
        }
        f.fillStyle = 'rgba(0, 0, 0, 0.28)';
        f.fillRect(px, py, cs, cs);
        const below = y + 1 < this.height && walls[(y + 1) * w + x] === 1;
        if (!below) {
          f.fillStyle = 'rgba(0, 0, 0, 0.35)';
          f.fillRect(px, py + cs, cs, Math.max(1, cs >> 3));
        }
      }
    }
  }

  /** Sets the maze walls to draw (null for none). Rebuilds the floor when they change. */
  setWalls(walls: Uint8Array | null): void {
    if (walls === this.walls) return;
    this.walls = walls;
    this.rebuildFloor();
  }

  draw(frame: RenderFrame, dtMs: number): void {
    this.setWalls(frame.cur.arcade?.walls ?? null);
    this.effects.update(dtMs);
    const ctx = this.bctx;
    ctx.drawImage(this.floor, 0, 0);
    this.drawPortals(frame);
    this.drawItems(frame);
    this.drawFood(frame);
    this.drawFog(frame);
    this.drawSnake(frame);
    this.drawMushroomEdge(frame);
    this.effects.draw(ctx, this.particleColors);

    const flash = this.effects.flashAlpha;
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.55;
      ctx.fillStyle = this.theme.colors.flash;
      ctx.fillRect(0, 0, this.board.width, this.board.height);
      ctx.globalAlpha = 1;
    }

    const s = this.scale;
    this.ctx.fillStyle = this.theme.colors.page;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.drawImage(
      this.board,
      this.effects.shakeX * s,
      this.effects.shakeY * s,
      this.board.width * s,
      this.board.height * s,
    );
  }

  /** Board pixel position (top-left) of a grid cell. */
  cellToBoard(cell: Cell): { x: number; y: number } {
    return { x: (cell.x + 1) * this.cs, y: (cell.y + 1) * this.cs };
  }

  /**
   * Portals: a ring with a dot running round it, both portals in the same
   * colours so the pair reads as one. They blink for their last 2 seconds.
   */
  private drawPortals(frame: RenderFrame): void {
    const ar = frame.cur.arcade;
    const pair: PortalPair | null | undefined = ar?.portals;
    if (!ar || !pair) return;
    const closing = ar.clockUs >= pair.closesUs - PORTAL_BLINK_US;
    if (closing && Math.floor(frame.time / 140) % 2 === 0) return;
    const ctx = this.bctx;
    const cs = this.cs;
    const u = cs / CELL;
    const px = (v: number) => Math.max(1, Math.round(v * u));
    const spin = Math.floor(frame.time / 110) % 4;
    const sq = (x: number, y: number, at: number, size: number, col: string) => {
      ctx.fillStyle = col;
      ctx.fillRect(x + Math.round(at * u), y + Math.round(at * u), px(size), px(size));
    };
    for (const c of [pair.a, pair.b]) {
      const x = (c.x + 1) * cs;
      const y = (c.y + 1) * cs;
      // A round-cornered purple ring, a cyan ring inside it, dark in between.
      ctx.fillStyle = '#c77dff';
      ctx.fillRect(x + px(1), y, cs - px(2), cs);
      ctx.fillRect(x, y + px(1), cs, cs - px(2));
      sq(x, y, 1, 6, '#240046');
      sq(x, y, 2, 4, '#4cc9f0');
      sq(x, y, 3, 2, '#240046');
      // The running dot: one corner of the outer ring at a time, clockwise.
      const corners = [
        [1, 0],
        [7, 1],
        [6, 7],
        [0, 6],
      ] as const;
      const [cx, cy] = corners[spin] as readonly [number, number];
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x + Math.round(cx * u), y + Math.round(cy * u), px(1), px(1));
    }
  }

  /** True on the "off" beats of a blink, for things about to vanish. */
  private blinkOff(time: number): boolean {
    return Math.floor(time / 140) % 2 === 0;
  }

  /** The power-up on the board and steak's extra foods, blinking before they go. */
  private drawItems(frame: RenderFrame): void {
    const ar = frame.cur.arcade;
    if (!ar) return;
    const ctx = this.bctx;
    const cs = this.cs;
    const bob = Math.floor(frame.time / 400) % 2 === 0 ? -1 : 0;
    ar.extras.forEach((e, i) => {
      if (ar.clockUs >= e.endsUs - EXTRA_BLINK_US && this.blinkOff(frame.time)) return;
      const x = (e.cell.x + 1) * cs;
      const y = (e.cell.y + 1) * cs;
      if (cs === CELL) {
        const sprite = this.atlas.food[(frame.foodLook + i + 1) % this.atlas.food.length];
        if (sprite) ctx.drawImage(sprite, x, y + bob);
      } else {
        ctx.fillStyle = this.theme.palette.r ?? '#f44';
        ctx.fillRect(x, y, cs, cs);
      }
    });
    const item = ar.item;
    if (!item) return;
    if (ar.clockUs >= item.endsUs - ITEM_BLINK_US && this.blinkOff(frame.time)) return;
    const x = (item.cell.x + 1) * cs;
    const y = (item.cell.y + 1) * cs;
    if (cs === CELL) ctx.drawImage(this.atlas.items[item.kind], x, y + bob);
    else ctx.drawImage(this.atlas.items[item.kind], x, y, cs, cs);
  }

  /**
   * Fog: everything outside the head's view goes dark, with a lighter band
   * just outside it for a soft edge. Walls seen this run stay faintly drawn,
   * and so do open portals that were seen. The snake is drawn after, so
   * the whole body always shows. The food, when out of view, shows as an
   * arrow on the view's edge.
   */
  private drawFog(frame: RenderFrame): void {
    const cur = frame.cur;
    const view = fogView(cur);
    if (!view) {
      this.seen = null;
      this.seenFor = null;
      return;
    }
    const w = this.width;
    const h = this.height;
    // A new run (or a jump back in a replay) starts a fresh memory.
    const sf = this.seenFor;
    if (!this.seen || !sf || sf.config !== cur.config || cur.tick < sf.tick) {
      this.seen = new Uint8Array(w * h);
    }
    this.seenFor = { config: cur.config, tick: cur.tick };
    const seen = this.seen;
    for (let i = 0; i < view.length; i++) if (view[i] === 1) seen[i] = 1;
    const ctx = this.bctx;
    const cs = this.cs;
    const near = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && view[ny * w + nx] === 1) return true;
        }
      }
      return false;
    };
    const dark = this.theme.colors.page;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (view[y * w + x] === 1) continue;
        ctx.globalAlpha = near(x, y) ? 0.78 : 1;
        ctx.fillStyle = dark;
        ctx.fillRect((x + 1) * cs, (y + 1) * cs, cs, cs);
      }
    }
    // Remembered walls and portals, faint.
    ctx.globalAlpha = 0.3;
    const walls = cur.arcade?.walls;
    if (walls) {
      for (let i = 0; i < walls.length; i++) {
        if (walls[i] !== 1 || view[i] === 1 || seen[i] !== 1) continue;
        const x = i % w;
        const y = (i - x) / w;
        if (cs === CELL) ctx.drawImage(this.atlas.wall, (x + 1) * cs, (y + 1) * cs);
        else {
          ctx.fillStyle = this.theme.palette.a ?? '#444';
          ctx.fillRect((x + 1) * cs, (y + 1) * cs, cs, cs);
        }
      }
    }
    const pair = cur.arcade?.portals;
    if (pair) {
      for (const p of [pair.a, pair.b]) {
        const i = p.y * w + p.x;
        if (view[i] === 1 || seen[i] !== 1) continue;
        ctx.fillStyle = '#c77dff';
        ctx.fillRect((p.x + 1) * cs + 1, (p.y + 1) * cs + 1, cs - 2, cs - 2);
      }
    }
    ctx.globalAlpha = 1;
    this.drawFoodArrow(frame, view);
  }

  /** A small arrow on the edge of the view, pointing at the food. */
  private drawFoodArrow(frame: RenderFrame, view: Uint8Array): void {
    const cur = frame.cur;
    const head = cur.snake[0];
    const food = cur.food;
    const w = this.width;
    if (!head || !food || view[food.y * w + food.x] === 1) return;
    // Walk from the head towards the food and stop at the last visible cell.
    let lastX = head.x;
    let lastY = head.y;
    const steps = Math.max(Math.abs(food.x - head.x), Math.abs(food.y - head.y));
    for (let k = 1; k <= steps; k++) {
      const nx = Math.round(head.x + ((food.x - head.x) * k) / steps);
      const ny = Math.round(head.y + ((food.y - head.y) * k) / steps);
      if (view[ny * w + nx] !== 1) break;
      lastX = nx;
      lastY = ny;
    }
    const dx = food.x - head.x;
    const dy = food.y - head.y;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const dir: Dir = horizontal ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
    if (Math.floor(frame.time / 300) % 3 === 0) return;
    const cs = this.cs;
    const u = cs / CELL;
    const px = (lastX + 1) * cs;
    const py = (lastY + 1) * cs;
    const ctx = this.bctx;
    ctx.fillStyle = this.theme.palette.r ?? '#e8364f';
    // A 5-pixel arrowhead pointing `dir`, drawn as rows of a triangle.
    for (let i = 0; i < 3; i++) {
      const len = (5 - i * 2) * u;
      const off = (1.5 + i) * u;
      const a = Math.round((CELL / 2) * u - len / 2);
      if (dir === 1)
        ctx.fillRect(
          px + Math.round(off + 2 * u),
          py + a,
          Math.max(1, Math.round(u)),
          Math.round(len),
        );
      else if (dir === 3)
        ctx.fillRect(
          px + Math.round(cs - off - 3 * u),
          py + a,
          Math.max(1, Math.round(u)),
          Math.round(len),
        );
      else if (dir === 2)
        ctx.fillRect(
          px + a,
          py + Math.round(off + 2 * u),
          Math.round(len),
          Math.max(1, Math.round(u)),
        );
      else
        ctx.fillRect(
          px + a,
          py + Math.round(cs - off - 3 * u),
          Math.round(len),
          Math.max(1, Math.round(u)),
        );
    }
  }

  /** Under the mushroom, a purple frame round the board says the controls are flipped. */
  private drawMushroomEdge(frame: RenderFrame): void {
    const ar = frame.cur.arcade;
    if (!ar || !effectOn(ar, 'mushroom')) return;
    const ctx = this.bctx;
    const cs = this.cs;
    const t = Math.max(1, Math.round(cs / 4));
    const x0 = cs;
    const y0 = cs;
    const w = this.width * cs;
    const h = this.height * cs;
    ctx.fillStyle = '#c77dff';
    ctx.fillRect(x0, y0, w, t);
    ctx.fillRect(x0, y0 + h - t, w, t);
    ctx.fillRect(x0, y0, t, h);
    ctx.fillRect(x0 + w - t, y0, t, h);
  }

  private drawFood(frame: RenderFrame): void {
    const food = frame.cur.food;
    if (!food) return;
    const cs = this.cs;
    const px = (food.x + 1) * cs;
    const py = (food.y + 1) * cs;
    const ctx = this.bctx;
    if (cs === CELL) {
      // Pop in: rises from 2 px below over the first 150 ms, then bobs 1 px.
      const pop = frame.foodAge < 150 ? Math.round(2 * (1 - frame.foodAge / 150)) : 0;
      const bob = frame.foodAge >= 150 && Math.floor(frame.time / 400) % 2 === 0 ? -1 : 0;
      const sprite = this.atlas.food[frame.foodLook % this.atlas.food.length];
      if (sprite) ctx.drawImage(sprite, px, py + pop + bob);
    } else {
      ctx.fillStyle = this.theme.palette.r ?? '#f44';
      ctx.fillRect(px, py, cs, cs);
      ctx.fillStyle = this.theme.palette.s ?? '#fff';
      ctx.fillRect(px, py, Math.max(1, cs >> 2), Math.max(1, cs >> 2));
    }
  }

  /**
   * The snake is a path: the gliding head, the body cells (which do not move
   * during a tick), and the gliding tail end. Each piece between two points is
   * a filled bar, drawn in three passes (outline, body, highlight), so corners
   * and growth look right with no per-segment sprites. The head sprite goes on
   * top.
   */
  private drawSnake(frame: RenderFrame): void {
    const { prev, cur } = frame;
    const cs = this.cs;
    const a = frame.alpha;
    const snake = cur.snake;
    const n = snake.length;
    const pts = this.pts;
    let k = 0;

    const head = snake[0] as Cell;
    const prevHead = prev.snake[0] ?? head;
    // Through a portal the head jumps; it never glides across the board.
    const jumped = Math.abs(prevHead.x - head.x) + Math.abs(prevHead.y - head.y) > 1;
    let hx = jumped ? head.x : lerp(prevHead.x, head.x, a);
    let hy = jumped ? head.y : lerp(prevHead.y, head.y, a);
    if (frame.crash) {
      // Push the head a little into what it hit, slowly.
      const t = easeOut(frame.crash.t) * 0.45;
      hx = lerp(head.x, frame.crash.cell.x, t);
      hy = lerp(head.y, frame.crash.cell.y, t);
    }
    pts[k++] = Math.round((hx + 1) * cs);
    pts[k++] = Math.round((hy + 1) * cs);
    for (let i = 1; i < n; i++) {
      const c = snake[i] as Cell;
      pts[k++] = (c.x + 1) * cs;
      pts[k++] = (c.y + 1) * cs;
    }
    const tail = snake[n - 1] as Cell;
    const prevTail = prev.snake[prev.snake.length - 1] ?? tail;
    const grew = prev.snake.length < n;
    const tailJumped = Math.abs(prevTail.x - tail.x) + Math.abs(prevTail.y - tail.y) > 1;
    const tx = grew || tailJumped ? tail.x : lerp(prevTail.x, tail.x, a);
    const ty = grew || tailJumped ? tail.y : lerp(prevTail.y, tail.y, a);
    pts[k++] = Math.round((tx + 1) * cs);
    pts[k++] = Math.round((ty + 1) * cs);
    const count = k / 2;

    const ctx = this.bctx;
    const col = this.theme.colors;
    const u = cs / CELL;
    const px = (v: number) => Math.round(v * u);
    // The snake is one tube, lit from the top left. Each path point stands for
    // a square of the cell; a piece between two points is their bounding box,
    // so the union of pieces bends cleanly round corners. Three layers, each
    // drawn whole before the next: shadow (shifted 1 px down-right),
    // highlight, then the body (the highlight square minus its top-left
    // edge). What is left shows a highlight along every top and left edge and
    // a shadow along every bottom and right edge, unbroken through the bends,
    // with the off corners trimmed for a rounded look.
    const lo = px(1);
    const hi = px(7);
    const one = Math.max(1, px(1));
    // Cloaked, the body is see-through, and blinks while the cloak waits for the head to be clear.
    const ar = cur.arcade;
    const cloaked = ar !== undefined && effectOn(ar, 'cloak');
    if (cloaked) {
      const ending = ar.cloakHeld || ar.effects.cloak - ar.clockUs < 600_000;
      ctx.globalAlpha = ending && this.blinkOff(frame.time) ? 0.2 : 0.45;
    }
    ctx.fillStyle = col.snakeOutline;
    tube(ctx, pts, count, lo + one, hi, cs);
    ctx.fillStyle = col.snakeHighlight;
    tube(ctx, pts, count, lo, hi - one, cs);
    ctx.fillStyle = col.snakeBody;
    tube(ctx, pts, count, lo + one, hi - one, cs);
    // Coffee warms the snake, ice frosts it.
    const tint =
      ar && effectOn(ar, 'coffee') ? '#ff9f1c' : ar && effectOn(ar, 'ice') ? '#bde0fe' : '';
    if (tint) {
      ctx.globalAlpha = cloaked ? 0.15 : 0.35;
      ctx.fillStyle = tint;
      tube(ctx, pts, count, lo + one, hi - one, cs);
    }
    ctx.globalAlpha = 1;

    // Head sprite on top.
    const dir: Dir = cur.dir;
    const dead = cur.status === 'dead';
    const x0 = pts[0] as number;
    const y0 = pts[1] as number;
    if (cs === CELL) {
      let set = this.atlas.head;
      if (dead && (!frame.crash || frame.crash.t > 0.5)) set = this.atlas.headDead;
      else if (!dead && foodAhead(cur)) set = this.atlas.headOpen;
      else if (isBlinking(frame.time)) set = this.atlas.headBlink;
      const sprite = set[dir];
      // Heads are bigger than a cell and centred on it.
      if (sprite) ctx.drawImage(sprite, x0 - HEAD_MARGIN, y0 - HEAD_MARGIN);
    } else {
      ctx.fillStyle = col.snakeHighlight;
      ctx.fillRect(x0 + px(1), y0 + px(1), cs - px(2), cs - px(2));
    }
  }
}

/**
 * Fills the tube through a path. Each point covers the square [a, b) of its
 * cell (in board pixels, both axes); each piece is the bounding box of two
 * neighbouring squares.
 */
function tube(
  ctx: CanvasRenderingContext2D,
  pts: Int32Array,
  count: number,
  a: number,
  b: number,
  cs: number,
): void {
  // Points further apart than a cell are a portal crossing: no piece between them.
  const cell = cs * 1.5;
  for (let i = 0; i < count - 1; i++) {
    const ax = pts[i * 2] as number;
    const ay = pts[i * 2 + 1] as number;
    const bx = pts[i * 2 + 2] as number;
    const by = pts[i * 2 + 3] as number;
    if (Math.abs(ax - bx) + Math.abs(ay - by) > cell) continue;
    const x0 = Math.min(ax, bx) + a;
    const y0 = Math.min(ay, by) + a;
    const x1 = Math.max(ax, bx) + b;
    const y1 = Math.max(ay, by) + b;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
}

/**
 * Blinks every 2.8 s for 180 ms, with a quick double blink every third time,
 * long enough to see at game speed.
 */
function isBlinking(time: number): boolean {
  const cycle = time % 8400;
  const t = cycle % 2800;
  if (t < 180) return true;
  return cycle >= 5600 && t >= 300 && t < 450;
}

const AHEAD_X = [0, 1, 0, -1];
const AHEAD_Y = [-1, 0, 1, 0];

/** True when the food is in the cell straight ahead of the head. */
function foodAhead(state: GameState): boolean {
  const head = state.snake[0];
  const food = state.food;
  if (!head || !food) return false;
  return (
    head.x + (AHEAD_X[state.dir] ?? 0) === food.x && head.y + (AHEAD_Y[state.dir] ?? 0) === food.y
  );
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOut(t: number): number {
  return 1 - (1 - t) * (1 - t);
}
