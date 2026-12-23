import { describe, expect, it } from 'vitest';
import { createGame, emptyCells, opposite, step } from '../src/engine';
import type { Cell, Dir, GameConfig, GameState } from '../src/engine';
import { createRng } from '../src/rng';

const cfg = (over: Partial<GameConfig> = {}): GameConfig => ({
  width: 20,
  height: 20,
  preset: 'normal',
  seed: 1,
  ...over,
});

/** Builds a state by hand for rule tests. */
function make(
  snake: Cell[],
  dir: Dir,
  food: Cell | null,
  over: Partial<GameConfig> = {},
): GameState {
  return {
    config: cfg(over),
    tick: 10,
    snake,
    dir,
    food,
    score: 0,
    status: 'playing',
    rng: createRng(9),
    deathCause: null,
  };
}

const c = (x: number, y: number): Cell => ({ x, y });

describe('createGame', () => {
  it('starts with length 3 in the middle facing right', () => {
    const s = createGame(cfg());
    expect(s.snake).toEqual([c(10, 10), c(9, 10), c(8, 10)]);
    expect(s.dir).toBe(1);
    expect(s.status).toBe('ready');
    expect(s.tick).toBe(0);
  });

  it('places the first food on an empty cell, same for the same seed', () => {
    const a = createGame(cfg({ seed: 77 }));
    const b = createGame(cfg({ seed: 77 }));
    expect(a.food).toEqual(b.food);
    expect(a.snake.some((p) => p.x === a.food?.x && p.y === a.food?.y)).toBe(false);
  });

  it('validates the config', () => {
    expect(() => createGame(cfg({ width: 2 }))).toThrow();
    expect(() => createGame(cfg({ height: 51 }))).toThrow();
    expect(() => createGame(cfg({ seed: -1 }))).toThrow();
    expect(() => createGame(cfg({ seed: 1.5 }))).toThrow();
    expect(() => createGame(cfg({ width: 50, height: 50 }))).not.toThrow();
  });
});

describe('starting a run', () => {
  it('does nothing until a direction arrives', () => {
    const s = createGame(cfg());
    const r = step(s, null);
    expect(r.state).toBe(s);
    expect(r.events).toEqual([]);
  });

  it('ignores the reverse direction as a start', () => {
    const s = createGame(cfg());
    expect(step(s, 3).state.status).toBe('ready');
  });

  it('starts and moves on the first input', () => {
    const r = step(createGame(cfg()), 0);
    expect(r.state.status).toBe('playing');
    expect(r.state.tick).toBe(1);
    expect(r.state.snake[0]).toEqual(c(10, 9));
    expect(r.events.map((e) => e.type)).toEqual(['started', 'turned']);
  });

  it('starting straight ahead has no turn event', () => {
    const r = step(createGame(cfg()), 1);
    expect(r.events.map((e) => e.type)).toEqual(['started']);
  });
});

describe('movement', () => {
  it('moves one cell per tick in the current direction', () => {
    const s = make([c(5, 5), c(4, 5), c(3, 5)], 1, c(0, 0));
    const r = step(s, null);
    expect(r.state.snake).toEqual([c(6, 5), c(5, 5), c(4, 5)]);
    expect(r.state.tick).toBe(11);
  });

  it('ignores a reverse into the neck', () => {
    const s = make([c(5, 5), c(4, 5), c(3, 5)], 1, c(0, 0));
    const r = step(s, 3);
    expect(r.state.status).toBe('playing');
    expect(r.state.dir).toBe(1);
    expect(r.state.snake[0]).toEqual(c(6, 5));
  });

  it('turns', () => {
    const s = make([c(5, 5), c(4, 5), c(3, 5)], 1, c(0, 0));
    const r = step(s, 2);
    expect(r.state.snake[0]).toEqual(c(5, 6));
    expect(r.events).toEqual([{ type: 'turned', dir: 2 }]);
  });

  it('opposite works for all directions', () => {
    expect([0, 1, 2, 3].map((d) => opposite(d as Dir))).toEqual([2, 3, 0, 1]);
  });

  it('never mutates the input state', () => {
    const s = make([c(5, 5), c(4, 5), c(3, 5)], 1, c(6, 5));
    const snap = JSON.stringify(s);
    step(s, 2);
    step(s, null);
    expect(JSON.stringify(s)).toBe(snap);
  });
});

describe('deaths', () => {
  it.each([
    [0, [c(5, 0), c(5, 1), c(5, 2)], c(5, -1)],
    [1, [c(19, 5), c(18, 5), c(17, 5)], c(20, 5)],
    [2, [c(5, 19), c(5, 18), c(5, 17)], c(5, 20)],
    [3, [c(0, 5), c(1, 5), c(2, 5)], c(-1, 5)],
  ] as [Dir, Cell[], Cell][])('hits the wall going %i', (dir, snake, cell) => {
    const r = step(make(snake, dir, c(10, 10)), null);
    expect(r.state.status).toBe('dead');
    expect(r.state.deathCause).toBe('wall');
    expect(r.events).toContainEqual({ type: 'died', cause: 'wall', cell });
    expect(r.state.snake).toEqual(snake);
  });

  it('hits its own body', () => {
    // A hook: head at (5,5) moving down into (5,6), which is body.
    const snake = [c(5, 5), c(6, 5), c(6, 6), c(5, 6), c(4, 6)];
    const r = step(make(snake, 3, c(0, 0)), 2);
    expect(r.state.status).toBe('dead');
    expect(r.state.deathCause).toBe('self');
  });

  it('ignores inputs once dead', () => {
    const dead = step(make([c(0, 5), c(1, 5), c(2, 5)], 3, c(9, 9)), null).state;
    expect(step(dead, 0).state).toBe(dead);
  });
});

describe('tail rule', () => {
  // A 2x2 loop: head (5,5) right of tail (5,6)... snake fills a square and chases its tail.
  const square = [c(5, 5), c(6, 5), c(6, 6), c(5, 6)];

  it('lets the head enter the cell the tail is leaving', () => {
    const r = step(make(square, 3, c(0, 0)), 2);
    expect(r.state.status).toBe('playing');
    expect(r.state.snake).toEqual([c(5, 6), c(5, 5), c(6, 5), c(6, 6)]);
  });

  it('counts the tail cell as occupied when eating on that tick', () => {
    // Food sits on the tail cell, so eating keeps the tail there: crash.
    const r = step(make(square, 3, c(5, 6)), 2);
    expect(r.state.status).toBe('dead');
    expect(r.state.deathCause).toBe('self');
  });
});

describe('eating', () => {
  it('grows, scores and spawns food on an empty cell', () => {
    const s = make([c(5, 5), c(4, 5), c(3, 5)], 1, c(6, 5));
    const r = step(s, null);
    expect(r.state.score).toBe(1);
    expect(r.state.snake).toEqual([c(6, 5), c(5, 5), c(4, 5), c(3, 5)]);
    expect(r.events[0]).toEqual({ type: 'ate', cell: c(6, 5), score: 1 });
    expect(r.events[1]?.type).toBe('spawned');
    const food = r.state.food as Cell;
    expect(r.state.snake.some((p) => p.x === food.x && p.y === food.y)).toBe(false);
  });

  it('food never lands on the snake over many seeds', () => {
    for (let seed = 0; seed < 200; seed++) {
      const s = make([c(5, 5), c(4, 5), c(3, 5)], 1, c(6, 5), { seed, width: 10, height: 10 });
      const r = step({ ...s, rng: createRng(seed) }, null);
      const food = r.state.food as Cell;
      expect(r.state.snake.some((p) => p.x === food.x && p.y === food.y)).toBe(false);
    }
  });
});

describe('winning', () => {
  it('wins on a 3x3 board when the last empty cell is eaten', () => {
    // Snake fills 8 cells, heading down at (1,2); turning left eats the ninth at (0,2).
    const s2 = make(
      [c(1, 2), c(1, 1), c(0, 1), c(0, 0), c(1, 0), c(2, 0), c(2, 1), c(2, 2)],
      2,
      c(0, 2),
      { width: 3, height: 3 },
    );
    const w = step(s2, 3);
    expect(w.state.status).toBe('won');
    expect(w.state.food).toBeNull();
    expect(w.state.score).toBe(1);
    expect(w.events.map((e) => e.type)).toEqual(['turned', 'ate', 'won']);
    expect(emptyCells(3, 3, w.state.snake)).toEqual([]);
  });

  it('works on non-square boards', () => {
    const s = createGame(cfg({ width: 12, height: 5 }));
    expect(s.snake[0]).toEqual(c(6, 2));
  });
});
