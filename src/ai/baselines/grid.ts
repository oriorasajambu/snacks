import type { Cell, Dir } from '../../engine';
import type { Observation } from '..';

/**
 * Grid helpers shared by the baseline agents. Cells are indexed y * width + x.
 * Nothing here allocates per call except the arrays it returns.
 */

export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];

/** Marks a cell nobody can enter in a `blocked` array. */
export const BLOCKED = 1;

export function head(obs: Observation): Cell {
  const h = obs.snake[0];
  if (h === undefined) throw new Error('snake has no head');
  return h;
}

export function inBounds(obs: Observation, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < obs.width && y < obs.height;
}

/** The cell one move from `from` in direction `dir`, which may be off the board. */
export function neighbour(from: Cell, dir: Dir): Cell {
  return { x: from.x + (DX[dir] ?? 0), y: from.y + (DY[dir] ?? 0) };
}

/** Straight, then a right turn, then a left turn: the tie-break order every baseline uses. */
export function candidates(obs: Observation): readonly Dir[] {
  const d = obs.dir;
  return [d, ((d + 1) % 4) as Dir, ((d + 3) % 4) as Dir];
}

/**
 * True when moving in `dir` ends the run on the next tick, by the engine's
 * exact rule: off the board, or into the body. The tail cell is free unless
 * the move eats, because the tail stays on an eating tick. `dir` must not be
 * the reverse of the current direction (the engine ignores a reverse).
 */
export function isDeadly(obs: Observation, dir: Dir): boolean {
  const next = neighbour(head(obs), dir);
  if (!inBounds(obs, next.x, next.y)) return true;
  const eats = obs.food !== null && obs.food.x === next.x && obs.food.y === next.y;
  const blockers = eats ? obs.snake.length : obs.snake.length - 1;
  for (let i = 0; i < blockers; i++) {
    const c = obs.snake[i];
    if (c !== undefined && c.x === next.x && c.y === next.y) return true;
  }
  return false;
}

/** The moves that don't end the run next tick, in tie-break order. */
export function safeMoves(obs: Observation): Dir[] {
  return candidates(obs).filter((d) => !isDeadly(obs, d));
}

/**
 * The body as fixed walls: every segment except the tail, which leaves its
 * cell on the next move. The head's own cell is marked too.
 */
export function staticBlocked(obs: Observation): Uint8Array {
  const blocked = new Uint8Array(obs.width * obs.height);
  for (let i = 0; i < obs.snake.length - 1; i++) {
    const c = obs.snake[i] as Cell;
    blocked[c.y * obs.width + c.x] = BLOCKED;
  }
  return blocked;
}

/**
 * Breadth-first distances from `from` over cells not marked in `blocked`.
 * Unreachable cells hold -1. `from` itself is 0 even if it is blocked.
 */
export function bfsDistances(
  width: number,
  height: number,
  blocked: Uint8Array,
  from: Cell,
): Int32Array {
  const dist = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let headI = 0;
  let tailI = 0;
  const start = from.y * width + from.x;
  dist[start] = 0;
  queue[tailI++] = start;
  while (headI < tailI) {
    const i = queue[headI++] as number;
    const x = i % width;
    const y = (i - x) / width;
    const nd = (dist[i] as number) + 1;
    for (let d = 0; d < 4; d++) {
      const nx = x + (DX[d] as number);
      const ny = y + (DY[d] as number);
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (dist[j] !== -1 || blocked[j] === BLOCKED) continue;
      dist[j] = nd;
      queue[tailI++] = j;
    }
  }
  return dist;
}

/** How many cells are reachable from `from`, counting `from`, over cells not marked in `blocked`. */
export function floodCount(width: number, height: number, blocked: Uint8Array, from: Cell): number {
  if (blocked[from.y * width + from.x] === BLOCKED) return 0;
  const dist = bfsDistances(width, height, blocked, from);
  let n = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] !== -1) n++;
  return n;
}
