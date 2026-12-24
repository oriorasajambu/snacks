import { describe, expect, it } from 'vitest';
import { createGame, isOver, NO_MODS, step } from '../src/engine';
import type { Dir, GameState } from '../src/engine';
import {
  FOG_AHEAD,
  FOG_BACK,
  FOG_SIDE,
  fogView,
  foodBearing,
  inView,
} from '../src/engine/arcade/fog';

const at = (s: GameState, x: number, y: number, dir: Dir): GameState => ({
  ...s,
  status: 'playing',
  dir,
  snake: [
    { x, y },
    { x: x - [0, 1, 0, -1][dir]!, y: y - [-1, 0, 1, 0][dir]! },
  ],
});

const fogged = () =>
  createGame({ width: 20, height: 20, preset: 'normal', seed: 2, mods: { ...NO_MODS, fog: true } });

describe('fog view', () => {
  it('is 7 wide and 9 deep, 5 ahead and 3 behind, turning with the head', () => {
    expect([FOG_SIDE, FOG_BACK, FOG_AHEAD]).toEqual([3, 3, 5]);
    for (const dir of [0, 1, 2, 3] as Dir[]) {
      const view = fogView(at(fogged(), 10, 10, dir))!;
      expect(view.reduce((a, b) => a + b, 0)).toBe(7 * 9);
    }
    const head = { x: 10, y: 10 };
    // Facing up: 5 above, 3 below, 3 to each side.
    expect(inView(head, 0, { x: 10, y: 5 })).toBe(true);
    expect(inView(head, 0, { x: 10, y: 4 })).toBe(false);
    expect(inView(head, 0, { x: 10, y: 13 })).toBe(true);
    expect(inView(head, 0, { x: 10, y: 14 })).toBe(false);
    expect(inView(head, 0, { x: 13, y: 10 })).toBe(true);
    expect(inView(head, 0, { x: 14, y: 10 })).toBe(false);
    // Facing right: 5 to the right.
    expect(inView(head, 1, { x: 15, y: 10 })).toBe(true);
    expect(inView(head, 1, { x: 16, y: 10 })).toBe(false);
    expect(inView(head, 1, { x: 7, y: 10 })).toBe(true);
    expect(inView(head, 1, { x: 6, y: 10 })).toBe(false);
  });

  it('is cut by the board edge, and is off without the switch', () => {
    const view = fogView(at(fogged(), 0, 0, 1))!;
    // Facing right from the corner: x 0..5 (3 behind are off the board), y 0..3.
    expect(view.reduce((a, b) => a + b, 0)).toBe(6 * 4);
    const plain = createGame({ width: 20, height: 20, preset: 'normal', seed: 2, mods: NO_MODS });
    expect(fogView(plain)).toBeNull();
  });

  it('gives the food direction only when the food is out of view', () => {
    const s = { ...at(fogged(), 10, 10, 1), food: { x: 2, y: 18 } };
    expect(foodBearing(s)).toEqual({ dx: -1, dy: 1 });
    expect(foodBearing({ ...s, food: { x: 12, y: 11 } })).toBeNull();
  });

  it('never changes the rules', () => {
    for (const seed of [1, 5, 9]) {
      let a = createGame({ width: 20, height: 20, preset: 'normal', seed, mods: NO_MODS });
      let b = createGame({
        width: 20,
        height: 20,
        preset: 'normal',
        seed,
        mods: { ...NO_MODS, fog: true },
      });
      a = step(a, 1).state;
      b = step(b, 1).state;
      let k = 0;
      while (!isOver(a) && a.tick < 500) {
        const d = ((a.dir + (k++ % 9 === 0 ? 1 : 0)) % 4) as Dir;
        a = step(a, d).state;
        b = step(b, d).state;
        expect(b.snake).toEqual(a.snake);
        expect(b.food).toEqual(a.food);
        expect(b.status).toBe(a.status);
      }
    }
  });
});
