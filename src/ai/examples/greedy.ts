import type { Cell, Dir } from '../../engine';
import { opposite } from '../../engine';
import type { Action, Agent, Observation } from '..';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/**
 * A small example agent, used only in tests: it heads for the food, never
 * steps into a wall or its body if it can help it, and prefers the move that
 * leaves it the most room. Not part of the game.
 */
export class GreedyAgent implements Agent {
  act(obs: Observation): Action {
    const head = obs.snake[0] as Cell;
    const { width, height } = obs;
    const blocked = new Uint8Array(width * height);
    // The tail leaves its cell next tick, unless we eat.
    for (let i = 0; i < obs.snake.length - 1; i++) {
      const c = obs.snake[i] as Cell;
      blocked[c.y * width + c.x] = 1;
    }

    let best: Dir = obs.dir;
    let bestScore = -Infinity;
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      if (d === opposite(obs.dir)) continue;
      const x = head.x + (DX[d] ?? 0);
      const y = head.y + (DY[d] ?? 0);
      if (x < 0 || y < 0 || x >= width || y >= height || blocked[y * width + x]) continue;
      const room = floodFill(blocked, width, height, x, y);
      const dist = obs.food ? Math.abs(obs.food.x - x) + Math.abs(obs.food.y - y) : 0;
      const enoughRoom = room >= obs.snake.length;
      const score = (enoughRoom ? 1_000_000 : room * 1000) - dist;
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    return best;
  }
}

function floodFill(blocked: Uint8Array, w: number, h: number, sx: number, sy: number): number {
  const seen = new Uint8Array(w * h);
  const stack = [sy * w + sx];
  seen[sy * w + sx] = 1;
  let count = 0;
  while (stack.length > 0) {
    const i = stack.pop() as number;
    count++;
    const x = i % w;
    const y = (i - x) / w;
    for (let d = 0; d < 4; d++) {
      const nx = x + (DX[d] ?? 0);
      const ny = y + (DY[d] ?? 0);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (seen[j] || blocked[j]) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return count;
}
