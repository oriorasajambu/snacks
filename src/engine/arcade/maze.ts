import type { RngState } from '../../rng';
import { createRng, hashString, mix32, nextInt } from '../../rng';

/**
 * Arcade's maze. The board is a grid of 2x2 blocks and walls are whole
 * blocks, which gives two guarantees:
 *
 * - every corridor is at least 2 cells wide, so a long snake can always turn
 *   round, and there are no 1-wide dead ends;
 * - while the open blocks stay connected, a loop through every open cell
 *   exists (the walk around a spanning tree of the open blocks), so filling
 *   the board stays winnable. `mazeCycle` builds that loop.
 */

/** Wall cells, row-major, 1 for a wall. */
export type Walls = Uint8Array;

export const MAZE_SALT = 'snacks-maze-v1';
export const MAZE_TRIES = 200;

/** Wall pieces in block offsets, before turning: a bar of 1, 2 or 3 blocks, or an L of 3. */
const PIECES: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 0]],
  [
    [0, 0],
    [1, 0],
  ],
  [
    [0, 0],
    [1, 0],
    [2, 0],
  ],
  [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
];

export function mazeSeed(seed: number): number {
  return mix32((seed ^ hashString(MAZE_SALT)) >>> 0);
}

/** Blocks that are never walls: under the snake's start, a row above it and 3 blocks ahead. */
function clearZone(bw: number, bh: number, width: number, height: number): Uint8Array {
  const hx = Math.max(2, Math.floor(width / 2));
  const hy = Math.floor(height / 2);
  const zone = new Uint8Array(bw * bh);
  const x0 = Math.floor((hx - 2) / 2) - 1;
  const x1 = Math.floor(hx / 2) + 3;
  const y1 = Math.floor(hy / 2);
  for (let by = y1 - 1; by <= y1; by++) {
    for (let bx = x0; bx <= x1; bx++) {
      if (bx >= 0 && by >= 0 && bx < bw && by < bh) zone[by * bw + bx] = 1;
    }
  }
  return zone;
}

/** True when every open block can reach every other. */
function openConnected(blocks: Uint8Array, bw: number, bh: number): boolean {
  const total = bw * bh;
  let start = -1;
  let open = 0;
  for (let i = 0; i < total; i++) {
    if (blocks[i] === 0) {
      open++;
      if (start < 0) start = i;
    }
  }
  if (start < 0) return false;
  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  seen[start] = 1;
  let reached = 0;
  while (head < tail) {
    const b = queue[head++] as number;
    reached++;
    const bx = b % bw;
    const by = (b - bx) / bw;
    const near = [
      bx > 0 ? b - 1 : -1,
      bx < bw - 1 ? b + 1 : -1,
      by > 0 ? b - bw : -1,
      by < bh - 1 ? b + bw : -1,
    ];
    for (const n of near) {
      if (n >= 0 && seen[n] === 0 && blocks[n] === 0) {
        seen[n] = 1;
        queue[tail++] = n;
      }
    }
  }
  return reached === open;
}

/** The wall blocks for a board (1 = wall), drawn from the maze stream. */
export function makeMazeBlocks(seed: number, width: number, height: number): Uint8Array {
  const bw = width / 2;
  const bh = height / 2;
  if (!Number.isInteger(bw) || !Number.isInteger(bh)) {
    throw new RangeError('the maze needs an even width and height');
  }
  const total = bw * bh;
  const minWalls = Math.round(total * 0.1);
  const maxWalls = Math.round(total * 0.15);
  const zone = clearZone(bw, bh, width, height);
  const blocks = new Uint8Array(total);
  let rng: RngState = createRng(mazeSeed(seed));
  const draw = (n: number): number => {
    const [v, next] = nextInt(rng, n);
    rng = next;
    return v;
  };
  const target = minWalls + draw(maxWalls - minWalls + 1);
  let count = 0;
  for (let tries = 0; tries < MAZE_TRIES && count < target; tries++) {
    const shape = PIECES[draw(PIECES.length)] as (typeof PIECES)[number];
    const turn = draw(4);
    const ox = draw(bw);
    const oy = draw(bh);
    if (count + shape.length > maxWalls) continue;
    const cells: number[] = [];
    let ok = true;
    for (const [px, py] of shape) {
      // Turn a quarter at a time: (x, y) -> (-y, x).
      let x = px;
      let y = py;
      for (let t = 0; t < turn; t++) [x, y] = [-y, x];
      const bx = ox + x;
      const by = oy + y;
      if (bx < 0 || by < 0 || bx >= bw || by >= bh) {
        ok = false;
        break;
      }
      const b = by * bw + bx;
      if (zone[b] === 1 || blocks[b] === 1) {
        ok = false;
        break;
      }
      // Keep pieces apart, so walls read as separate pieces with corridors between.
      const near = [
        bx > 0 ? b - 1 : -1,
        bx < bw - 1 ? b + 1 : -1,
        by > 0 ? b - bw : -1,
        by < bh - 1 ? b + bw : -1,
      ];
      if (near.some((n) => n >= 0 && blocks[n] === 1)) {
        ok = false;
        break;
      }
      cells.push(b);
    }
    if (!ok) continue;
    for (const b of cells) blocks[b] = 1;
    if (!openConnected(blocks, bw, bh)) {
      for (const b of cells) blocks[b] = 0;
      continue;
    }
    count += cells.length;
  }
  return blocks;
}

/** Wall cells for a board: each wall block becomes 4 cells. */
export function makeMaze(seed: number, width: number, height: number): Walls {
  const blocks = makeMazeBlocks(seed, width, height);
  const bw = width / 2;
  const walls = new Uint8Array(width * height);
  for (let b = 0; b < blocks.length; b++) {
    if (blocks[b] !== 1) continue;
    const bx = b % bw;
    const by = (b - bx) / bw;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) walls[(by * 2 + dy) * width + bx * 2 + dx] = 1;
    }
  }
  return walls;
}

export function wallCount(walls: Walls | null): number {
  if (!walls) return 0;
  let n = 0;
  for (const w of walls) n += w;
  return n;
}

/**
 * A loop through every open cell, as the direction (0 up, 1 right, 2 down,
 * 3 left) to leave each cell; -1 for walls. Each open block starts as a small
 * loop (down its left side, right along its bottom, up its right side, left
 * along its top), and the loops of blocks joined in a spanning tree (found
 * breadth-first from `root`'s block, or the first open block) are merged. Works on any even
 * board whose open blocks are connected, maze or not.
 */
export function mazeCycle(
  walls: Walls | null,
  width: number,
  height: number,
  root?: { x: number; y: number },
): Int8Array {
  const bw = width / 2;
  const bh = height / 2;
  const blocks = new Uint8Array(bw * bh);
  for (let b = 0; b < blocks.length; b++) {
    const bx = b % bw;
    const by = (b - bx) / bw;
    blocks[b] = walls && walls[by * 2 * width + bx * 2] === 1 ? 1 : 0;
  }
  const next = new Int8Array(width * height).fill(-1);
  // Each block's own loop, by position in the block.
  for (let b = 0; b < blocks.length; b++) {
    if (blocks[b] === 1) continue;
    const bx = b % bw;
    const by = (b - bx) / bw;
    const x = bx * 2;
    const y = by * 2;
    next[y * width + x] = 2;
    next[(y + 1) * width + x] = 1;
    next[(y + 1) * width + x + 1] = 0;
    next[y * width + x + 1] = 3;
  }
  // Spanning tree, breadth-first; merge each tree edge's two loops.
  const seen = new Uint8Array(blocks.length);
  // The tree grows from `root`'s block when given (an open one), so blocks
  // next to it are joined first; otherwise from the first open block.
  const rootBlock = root ? Math.floor(root.y / 2) * bw + Math.floor(root.x / 2) : -1;
  const start = rootBlock >= 0 && blocks[rootBlock] === 0 ? rootBlock : blocks.indexOf(0);
  if (start < 0) return next;
  const queue: number[] = [start];
  seen[start] = 1;
  while (queue.length > 0) {
    const a = queue.shift() as number;
    const ax = a % bw;
    const ay = (a - ax) / bw;
    const tryJoin = (b: number, horizontal: boolean, aFirst: boolean) => {
      if (b < 0 || seen[b] === 1 || blocks[b] === 1) return;
      seen[b] = 1;
      queue.push(b);
      const [first, second] = aFirst ? [a, b] : [b, a];
      const fx = (first % bw) * 2;
      const fy = Math.floor(first / bw) * 2;
      const sx = (second % bw) * 2;
      const sy = Math.floor(second / bw) * 2;
      if (horizontal) {
        // first is left of second: first's bottom-right goes right, second's top-left goes left.
        next[(fy + 1) * width + fx + 1] = 1;
        next[sy * width + sx] = 3;
      } else {
        // first is above second: first's bottom-left goes down, second's top-right goes up.
        next[(fy + 1) * width + fx] = 2;
        next[sy * width + sx + 1] = 0;
      }
    };
    tryJoin(ax < bw - 1 ? a + 1 : -1, true, true);
    tryJoin(ay < bh - 1 ? a + bw : -1, false, true);
    tryJoin(ax > 0 ? a - 1 : -1, true, false);
    tryJoin(ay > 0 ? a - bw : -1, false, false);
  }
  return next;
}
