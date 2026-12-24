import type { Cell, Dir } from '../../engine';
import type { Action, Agent, Observation, RunContext } from '..';
import { DX, DY, head, neighbour, safeMoves, staticBlocked } from './grid';
import { mostRoom } from './greedy-bfs';

/** Where a cell first becomes free, in moves from now. 0 = free now. */
type FreeAt = Int32Array;

/**
 * Segment i (head = 0) of a snake of length n leaves its cell after n - i
 * moves when the snake isn't eating, so the cell can be entered on move
 * n - i or later. The tail is free from move 1, which is the engine's tail rule.
 */
export function freeTimes(width: number, height: number, snake: readonly Cell[]): FreeAt {
  const free = new Int32Array(width * height);
  const n = snake.length;
  for (let i = 0; i < n; i++) {
    const c = snake[i] as Cell;
    free[c.y * width + c.x] = n - i;
  }
  return free;
}

export interface TimedSearch {
  /** Earliest move on which each cell can be reached; -1 if never. */
  readonly dist: Int32Array;
  /** The cell each cell was reached from; -1 for the start. */
  readonly parent: Int32Array;
}

/**
 * Breadth-first search that knows the body moves: a cell may be entered on
 * move k only when k >= its free time. It keeps the earliest arrival per
 * cell. The snake can't wait in place, so a cell reachable only by a longer
 * detour later is sometimes missed; `survival@1` accepts that.
 */
export function timedSearch(width: number, height: number, free: FreeAt, from: Cell): TimedSearch {
  const size = width * height;
  const dist = new Int32Array(size).fill(-1);
  const parent = new Int32Array(size).fill(-1);
  const queue = new Int32Array(size);
  let qh = 0;
  let qt = 0;
  const start = from.y * width + from.x;
  dist[start] = 0;
  queue[qt++] = start;
  while (qh < qt) {
    const i = queue[qh++] as number;
    const x = i % width;
    const y = (i - x) / width;
    const nd = (dist[i] as number) + 1;
    for (let d = 0; d < 4; d++) {
      const nx = x + (DX[d] as number);
      const ny = y + (DY[d] as number);
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (dist[j] !== -1 || nd < (free[j] as number)) continue;
      dist[j] = nd;
      parent[j] = i;
      queue[qt++] = j;
    }
  }
  return { dist, parent };
}

function dirBetween(a: Cell, b: Cell): Dir {
  if (b.y < a.y) return 0;
  if (b.x > a.x) return 1;
  if (b.y > a.y) return 2;
  return 3;
}

/** Buffers reused across ticks, so a long game doesn't allocate per search. */
class Scratch {
  readonly size: number;
  readonly free: Int32Array;
  readonly dist: Int32Array;
  readonly parent: Int32Array;
  readonly queue: Int32Array;

  constructor(size: number) {
    this.size = size;
    this.free = new Int32Array(size);
    this.dist = new Int32Array(size);
    this.parent = new Int32Array(size);
    this.queue = new Int32Array(size);
  }

  /** Fills `free` from a snake, as `freeTimes` does. */
  setSnake(width: number, snake: readonly Cell[]): void {
    this.free.fill(0);
    const n = snake.length;
    for (let i = 0; i < n; i++) {
      const c = snake[i] as Cell;
      this.free[c.y * width + c.x] = n - i;
    }
  }

  /**
   * The timed search into `dist` and `parent`, as `timedSearch` does, for a
   * snake `elapsed` moves after the one in `free` (each free time counts down
   * by `elapsed`). Returns the arrival move at `target`, or -1.
   */
  search(width: number, height: number, start: number, elapsed: number, target: number): number {
    const { free, dist, parent, queue } = this;
    dist.fill(-1);
    let qh = 0;
    let qt = 0;
    dist[start] = 0;
    parent[start] = -1;
    queue[qt++] = start;
    while (qh < qt) {
      const i = queue[qh++] as number;
      const nd = (dist[i] as number) + 1;
      const x = i % width;
      const y = (i - x) / width;
      for (let d = 0; d < 4; d++) {
        const nx = x + (DX[d] as number);
        const ny = y + (DY[d] as number);
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (dist[j] !== -1 || nd + elapsed < (free[j] as number)) continue;
        dist[j] = nd;
        parent[j] = i;
        if (j === target) return nd;
        queue[qt++] = j;
      }
    }
    return -1;
  }
}

/**
 * `survival@1`: goes for the food only when it can still escape afterwards.
 *
 * 1. Find the shortest timed path to the food.
 * 2. Play it on a copy of the snake; on the last step the snake grows.
 * 3. If the copy's head can still reach its tail (or the copy filled the
 *    board), take the path's first move.
 * 4. Otherwise follow the tail: among safe moves that keep the tail
 *    reachable, take the one that puts the head furthest from the tail.
 * 5. Otherwise take the move with the most room, as Greedy does.
 */
export class SurvivalAgent implements Agent {
  private scratch: Scratch | null = null;
  private after: Cell[] = [];

  reset(_ctx: RunContext): void {
    this.scratch = null;
  }

  act(obs: Observation): Action {
    const safe = safeMoves(obs);
    if (safe.length === 0) return obs.dir;
    const { width, height, snake } = obs;
    const size = width * height;
    if (!this.scratch || this.scratch.size !== size) this.scratch = new Scratch(size);
    const sc = this.scratch;
    const h = head(obs);
    const hIdx = h.y * width + h.x;
    const n = snake.length;

    if (obs.food) {
      sc.setSnake(width, snake);
      const foodIdx = obs.food.y * width + obs.food.x;
      if (sc.search(width, height, hIdx, 0, foodIdx) > 0) {
        // Walk back from the food: the snake after the path, newest cell first, one longer.
        const after = this.after;
        after.length = 0;
        let first = foodIdx;
        for (let i = foodIdx; i !== -1 && i !== hIdx; i = sc.parent[i] as number) {
          if (after.length <= n) after.push(cellOf(i, width));
          first = i;
        }
        for (let i = 0; after.length < n + 1 && i < n; i++) after.push(snake[i] as Cell);
        const dir = dirBetween(h, cellOf(first, width));
        if (safe.includes(dir) && this.tailReachable(width, height, after)) return dir;
      }
    }

    // Follow the tail, staying as far from it as possible. After one move the
    // body's free times all drop by one, and the new head's cell is taken for n moves.
    sc.setSnake(width, snake);
    const tail = snake[n - 2] as Cell; // the tail after one move without eating
    const tailIdx = tail.y * width + tail.x;
    let best: Dir | null = null;
    let bestDist = -1;
    for (const d of safe) {
      const next = neighbour(h, d);
      if (obs.food && next.x === obs.food.x && next.y === obs.food.y) continue; // eating was ruled unsafe
      const nIdx = next.y * width + next.x;
      const saved = sc.free[nIdx] as number;
      sc.free[nIdx] = n + 1;
      const v = sc.search(width, height, nIdx, 1, tailIdx);
      sc.free[nIdx] = saved;
      if (v > bestDist) {
        bestDist = v;
        best = d;
      }
    }
    if (best !== null && bestDist > 0) return best;

    return mostRoom(obs, safe, staticBlocked(obs));
  }

  /** True when, on this snake, the head can still reach the tail with the timed search. */
  private tailReachable(width: number, height: number, snake: readonly Cell[]): boolean {
    if (snake.length >= width * height) return true; // the board is full: a win
    const sc = this.scratch as Scratch;
    sc.setSnake(width, snake);
    const h = snake[0] as Cell;
    const tail = snake[snake.length - 1] as Cell;
    return sc.search(width, height, h.y * width + h.x, 0, tail.y * width + tail.x) > 0;
  }
}

function cellOf(i: number, width: number): Cell {
  const x = i % width;
  return { x, y: (i - x) / width };
}
