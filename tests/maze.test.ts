import { describe, expect, it } from 'vitest';
import { createGame, isOver, NO_MODS, startCells, step } from '../src/engine';
import type { Dir, GameConfig, GameState } from '../src/engine';
import { makeMaze, makeMazeBlocks, mazeCycle, wallCount } from '../src/engine/arcade/maze';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/** Walks the loop from the first open cell; true when it visits every open cell once and closes. */
function isFullLoop(next: Int8Array, walls: Uint8Array | null, w: number, h: number): boolean {
  const open = w * h - wallCount(walls);
  let start = -1;
  for (let i = 0; i < w * h; i++) {
    if (next[i]! >= 0) {
      start = i;
      break;
    }
  }
  if (start < 0) return false;
  const seen = new Uint8Array(w * h);
  let cur = start;
  for (let k = 0; k < open; k++) {
    if (seen[cur] === 1) return false;
    seen[cur] = 1;
    const d = next[cur]!;
    if (d < 0) return false;
    const x = (cur % w) + DX[d]!;
    const y = Math.floor(cur / w) + DY[d]!;
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    cur = y * w + x;
    if (walls && walls[cur] === 1) return false;
  }
  return cur === start;
}

function openConnected(walls: Uint8Array, w: number, h: number): boolean {
  const open = w * h - wallCount(walls);
  const start = walls.indexOf(0);
  const seen = new Uint8Array(w * h);
  const queue = [start];
  seen[start] = 1;
  let n = 0;
  while (queue.length) {
    const c = queue.pop()!;
    n++;
    const x = c % w;
    const y = Math.floor(c / w);
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d]!;
      const ny = y + DY[d]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const k = ny * w + nx;
      if (walls[k] === 0 && seen[k] === 0) {
        seen[k] = 1;
        queue.push(k);
      }
    }
  }
  return n === open;
}

describe('maze layout', () => {
  it('keeps every promise on many seeds', () => {
    for (let seed = 0; seed < 3000; seed++) {
      const walls = makeMaze(seed, 20, 20);
      const blocks = wallCount(walls) / 4;
      expect(blocks).toBeGreaterThanOrEqual(10);
      expect(blocks).toBeLessThanOrEqual(15);
      expect(openConnected(walls, 20, 20)).toBe(true);
      for (const c of startCells(20, 20)) expect(walls[c.y * 20 + c.x]).toBe(0);
      // The 3 blocks ahead of the head stay clear.
      for (let x = 10; x < 18; x++) expect(walls[10 * 20 + x]).toBe(0);
      expect(isFullLoop(mazeCycle(walls, 20, 20), walls, 20, 20)).toBe(true);
    }
  });

  it('is the same for the same seed and differs between seeds', () => {
    expect(makeMaze(42, 20, 20)).toEqual(makeMaze(42, 20, 20));
    expect(makeMaze(42, 20, 20)).not.toEqual(makeMaze(43, 20, 20));
  });

  it('places walls as whole 2x2 blocks', () => {
    const walls = makeMaze(7, 20, 20);
    const blocks = makeMazeBlocks(7, 20, 20);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        expect(walls[y * 20 + x]).toBe(blocks[Math.floor(y / 2) * 10 + Math.floor(x / 2)]);
      }
    }
  });

  it('builds a full loop on open even boards too', () => {
    for (const n of [4, 6, 10, 20, 30]) {
      expect(isFullLoop(mazeCycle(null, n, n), null, n, n)).toBe(true);
    }
    expect(isFullLoop(mazeCycle(null, 8, 4), null, 8, 4)).toBe(true);
  });

  it('refuses an odd board', () => {
    expect(() => makeMaze(1, 21, 20)).toThrow(/even/);
  });
});

describe('maze in play', () => {
  const config = (seed: number): GameConfig => ({
    width: 20,
    height: 20,
    preset: 'normal',
    seed,
    mods: { ...NO_MODS, maze: true },
  });

  it('puts the walls in the state and never food on a wall', () => {
    for (let seed = 0; seed < 60; seed++) {
      let s: GameState = createGame(config(seed));
      const walls = s.arcade!.walls!;
      expect(walls).toEqual(makeMaze(seed, 20, 20));
      s = step(s, 1).state;
      let turns = 0;
      while (!isOver(s) && s.tick < 400) {
        const f = s.food;
        if (f) expect(walls[f.y * 20 + f.x]).toBe(0);
        // Steer away from walls and edges where possible.
        const h = s.snake[0]!;
        const options = [s.dir, (s.dir + 1) % 4, (s.dir + 3) % 4] as Dir[];
        const safe = options.filter((d) => {
          const x = h.x + DX[d]!;
          const y = h.y + DY[d]!;
          return x >= 0 && y >= 0 && x < 20 && y < 20 && walls[y * 20 + x] === 0;
        });
        const d = safe[(s.tick + turns++) % Math.max(1, safe.length)] ?? s.dir;
        s = step(s, d).state;
      }
    }
  });

  it('kills with the maze cause on a maze wall', () => {
    let s = createGame(config(3));
    const walls = s.arcade!.walls!;
    // Find a wall cell and drive the snake's head next to it by hand.
    const idx = walls.indexOf(1);
    const wx = idx % 20;
    const wy = Math.floor(idx / 20);
    const hx = wx - 1 >= 0 && walls[wy * 20 + wx - 1] === 0 ? wx - 1 : wx + 2;
    const dir: Dir = hx < wx ? 1 : 3;
    s = {
      ...s,
      status: 'playing',
      dir,
      snake: [
        { x: hx, y: wy },
        { x: hx - DX[dir]!, y: wy },
        { x: hx - 2 * DX[dir]!, y: wy },
      ],
      food: null,
    };
    const r = step(s, dir);
    expect(r.state.status).toBe('dead');
    expect(r.state.deathCause).toBe('maze');
  });
});
