import type { Cell, Dir, GameState } from '../types';

/**
 * Arcade's fog. It never changes the rules: it only decides what a player
 * sees and what an AI is given. The view is 7 cells wide and 9 deep, moving
 * and turning with the head: 3 cells to each side, 3 behind and 5 ahead.
 */
export const FOG_SIDE = 3;
export const FOG_BACK = 3;
export const FOG_AHEAD = 5;

const DX: readonly number[] = [0, 1, 0, -1];
const DY: readonly number[] = [-1, 0, 1, 0];

/** True when a cell is inside the view of a head at `head` facing `dir`. */
export function inView(head: Cell, dir: Dir, cell: Cell): boolean {
  const dx = cell.x - head.x;
  const dy = cell.y - head.y;
  const fx = DX[dir] as number;
  const fy = DY[dir] as number;
  const ahead = dx * fx + dy * fy;
  const side = dx * -fy + dy * fx;
  return Math.abs(side) <= FOG_SIDE && ahead >= -FOG_BACK && ahead <= FOG_AHEAD;
}

/** The visible cells (1) of a state, row-major; null when the fog is off. */
export function fogView(state: GameState): Uint8Array | null {
  if (!state.config.mods?.fog) return null;
  const { width, height } = state.config;
  const head = state.snake[0];
  const view = new Uint8Array(width * height);
  if (!head) return view;
  const r = Math.max(FOG_AHEAD, FOG_SIDE, FOG_BACK);
  for (let y = Math.max(0, head.y - r); y <= Math.min(height - 1, head.y + r); y++) {
    for (let x = Math.max(0, head.x - r); x <= Math.min(width - 1, head.x + r); x++) {
      if (inView(head, state.dir, { x, y })) view[y * width + x] = 1;
    }
  }
  return view;
}

/**
 * Where the food lies from the head, as the arrow on the view's edge shows
 * it: -1, 0 or 1 on each axis. Null when there's no food or it's in view.
 */
export function foodBearing(state: GameState): { dx: number; dy: number } | null {
  const head = state.snake[0];
  const food = state.food;
  if (!head || !food || inView(head, state.dir, food)) return null;
  return { dx: Math.sign(food.x - head.x), dy: Math.sign(food.y - head.y) };
}
