import type { Cell, Dir } from '../../engine';
import type { Action, Agent, Observation } from '..';

/**
 * Follows a fixed Hamiltonian cycle, so it always fills the board. Needs an
 * even height. Used in tests to prove a full board ends as a win. Route: right
 * along row 0, then snake left and right through columns 1.., then back up
 * column 0.
 */
export class HamiltonianAgent implements Agent {
  private next: Int32Array | null = null;
  private w = 0;

  act(obs: Observation): Action {
    if (!this.next || this.w !== obs.width) this.build(obs.width, obs.height);
    const head = obs.snake[0] as Cell;
    const nextIdx = (this.next as Int32Array)[head.y * obs.width + head.x] as number;
    const nx = nextIdx % obs.width;
    const ny = (nextIdx - nx) / obs.width;
    if (ny < head.y) return 0;
    if (nx > head.x) return 1;
    if (ny > head.y) return 2;
    return 3 as Dir;
  }

  private build(w: number, h: number): void {
    if (h % 2 !== 0) throw new Error('HamiltonianAgent needs an even height');
    const order: number[] = [];
    for (let y = 0; y < h; y++) {
      const xs = [];
      for (let x = 1; x < w; x++) xs.push(x);
      if (y % 2 === 1) xs.reverse();
      if (y === 0) order.push(0);
      for (const x of xs) order.push(y * w + x);
    }
    for (let y = h - 1; y >= 1; y--) order.push(y * w);
    const next = new Int32Array(w * h);
    for (let i = 0; i < order.length; i++) {
      next[order[i] as number] = order[(i + 1) % order.length] as number;
    }
    this.next = next;
    this.w = w;
  }
}
