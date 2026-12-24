import type { Cell, Dir } from '../../engine';
import type { Action, Agent, Observation, RunContext } from '..';
import { head } from './grid';

/** A Hamiltonian cycle needs an even number of cells (the grid is bipartite). */
export function hasHamiltonianCycle(width: number, height: number): boolean {
  return (width * height) % 2 === 0 && width >= 2 && height >= 2;
}

/**
 * The cycle as `next[cell]`. With an even height it runs right along row 0,
 * then back and forth through columns 1.. on each row, then up column 0. With
 * an odd height and an even width, the same route is built on its side.
 */
export function buildCycle(width: number, height: number): Int32Array {
  if (!hasHamiltonianCycle(width, height)) {
    throw new Error(`no Hamiltonian cycle on a ${width}x${height} board`);
  }
  const transpose = height % 2 !== 0;
  const w = transpose ? height : width;
  const h = transpose ? width : height;
  const order: number[] = [];
  const at = (x: number, y: number): number => (transpose ? x * width + y : y * width + x);
  for (let y = 0; y < h; y++) {
    const xs: number[] = [];
    for (let x = 1; x < w; x++) xs.push(x);
    if (y % 2 === 1) xs.reverse();
    if (y === 0) order.push(at(0, 0));
    for (const x of xs) order.push(at(x, y));
  }
  for (let y = h - 1; y >= 1; y--) order.push(at(0, y));
  const next = new Int32Array(width * height);
  for (let i = 0; i < order.length; i++) {
    next[order[i] as number] = order[(i + 1) % order.length] as number;
  }
  return next;
}

function reverseCycle(next: Int32Array): Int32Array {
  const prev = new Int32Array(next.length);
  for (let i = 0; i < next.length; i++) prev[next[i] as number] = i;
  return prev;
}

/**
 * `hamiltonian@1`: follows one fixed cycle through every cell, so it always
 * fills an even board. The cycle's direction is picked at the start so the
 * first move is never into the neck. (The test-only example agent skips this
 * and dies on boards like 10x10 and 30x30, where the middle row runs left.)
 */
export class HamiltonianBaseline implements Agent {
  private next: Int32Array | null = null;

  reset(_ctx: RunContext): void {
    this.next = null;
  }

  act(obs: Observation): Action {
    const { width } = obs;
    const h = head(obs);
    if (!this.next) {
      let next = buildCycle(width, obs.height);
      const neck = obs.snake[1] as Cell | undefined;
      if (neck && next[h.y * width + h.x] === neck.y * width + neck.x) next = reverseCycle(next);
      this.next = next;
    }
    const to = this.next[h.y * width + h.x] as number;
    const tx = to % width;
    const ty = (to - tx) / width;
    if (ty < h.y) return 0;
    if (tx > h.x) return 1;
    if (ty > h.y) return 2;
    return 3 as Dir;
  }
}
