import type { Dir } from '../../engine';
import type { Action, Agent, Observation } from '..';
import {
  bfsDistances,
  floodCount,
  head,
  land,
  neighbour,
  portalHops,
  safeMoves,
  staticBlocked,
  target,
} from './grid';

/**
 * `greedy-bfs@1`: heads for the food by the shortest path, treating the body
 * as fixed walls (the tail cell is free, as the engine's tail rule says).
 *
 * 1. One BFS from the food gives every free cell its distance to the food.
 * 2. Among safe moves, take the smallest distance; ties go straight, then
 *    right, then left.
 * 3. With no path, take the safe move that leaves the most reachable cells.
 * 4. With no safe move, go straight.
 *
 * In Arcade it also knows maze walls and open portals it can see, and under
 * fog heads along the food's direction. It ignores power-ups and never dashes.
 */
export class GreedyBfsAgent implements Agent {
  act(obs: Observation): Action {
    const safe = safeMoves(obs);
    if (safe.length === 0) return obs.dir;
    const { width, height } = obs;
    const blocked = staticBlocked(obs);
    const h = head(obs);

    const hops = portalHops(obs);
    const goal = target(obs);
    if (goal && hops) {
      // Portals make paths one-way through a hop, so measure forward from each move's landing cell.
      let best: Dir | null = null;
      let bestDist = Infinity;
      const gi = goal.y * width + goal.x;
      for (const d of safe) {
        const c = land(obs, neighbour(h, d));
        const v = bfsDistances(width, height, blocked, c, hops)[gi] as number;
        if (v >= 0 && v < bestDist) {
          bestDist = v;
          best = d;
        }
      }
      if (best !== null) return best;
    } else if (goal) {
      const dist = bfsDistances(width, height, blocked, goal);
      let best: Dir | null = null;
      let bestDist = Infinity;
      for (const d of safe) {
        const c = neighbour(h, d);
        const v = dist[c.y * width + c.x] as number;
        if (v >= 0 && v < bestDist) {
          bestDist = v;
          best = d;
        }
      }
      if (best !== null) return best;
    }
    return mostRoom(obs, safe, blocked);
  }
}

/** The safe move whose next cell reaches the most cells; ties keep tie-break order. */
export function mostRoom(obs: Observation, safe: readonly Dir[], blocked: Uint8Array): Dir {
  const h = head(obs);
  const hops = portalHops(obs);
  let best = safe[0] as Dir;
  let bestRoom = -1;
  for (const d of safe) {
    const room = floodCount(obs.width, obs.height, blocked, land(obs, neighbour(h, d)), hops);
    if (room > bestRoom) {
      bestRoom = room;
      best = d;
    }
  }
  return best;
}
