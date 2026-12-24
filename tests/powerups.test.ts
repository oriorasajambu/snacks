import { describe, expect, it } from 'vitest';
import { createGame, isOver, NO_MODS, step } from '../src/engine';
import type { Cell, Dir, GameConfig, GameState, ItemKind } from '../src/engine';
import { NO_EFFECTS } from '../src/engine/arcade/arcade';
import {
  EFFECT_US,
  EXTRA_US,
  ITEM_ON_BOARD_US,
  ITEM_WAIT_MAX_MS,
  ITEM_WAIT_MIN_MS,
  PLACE_MIN_FROM_HEAD,
  SECOND,
} from '../src/engine/arcade/rules';
import { Recorder, verify } from '../src/replay';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const c = (x: number, y: number): Cell => ({ x, y });
const dist = (a: Cell, b: Cell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (p: Cell) => `${p.x},${p.y}`;

const config = (seed: number, more: Partial<typeof NO_MODS> = {}): GameConfig => ({
  width: 20,
  height: 20,
  preset: 'normal',
  seed,
  mods: { ...NO_MODS, powerups: true, ...more },
});

/** Heads for the power-up, then the food, avoiding walls and the body. */
function seeker(s: GameState, salt: number): Dir {
  const h = s.snake[0]!;
  const ar = s.arcade!;
  const body = new Set(s.snake.slice(0, -1).map(key));
  const cloaked = ar.effects.cloak > ar.clockUs || ar.cloakHeld;
  const opts = [s.dir, (s.dir + 1) % 4, (s.dir + 3) % 4] as Dir[];
  const ok = opts.filter((d) => {
    const x = h.x + DX[d]!;
    const y = h.y + DY[d]!;
    if (x < 0 || y < 0 || x >= 20 || y >= 20) return false;
    if (ar.walls && ar.walls[y * 20 + x] === 1) return false;
    return cloaked || !body.has(`${x},${y}`);
  });
  const goal = ar.item?.cell ?? ar.extras[0]?.cell ?? s.food;
  // Under the mushroom the engine flips what we press, so press the opposite.
  const flip = ar.effects.mushroom > ar.clockUs;
  let pick: Dir = ok[(s.tick + salt) % Math.max(1, ok.length)] ?? s.dir;
  if (goal) {
    const toward = ok.find((d) => dist(c(h.x + DX[d]!, h.y + DY[d]!), goal) < dist(h, goal));
    if (toward !== undefined && (s.tick + salt) % 7 !== 0) pick = toward;
  }
  return flip ? (((pick + 2) % 4) as Dir) : pick;
}

describe('power-up timing and placement', () => {
  it('follows the rules over many runs with every feature', () => {
    const seen = new Set<ItemKind>();
    let eaten = 0;
    for (let seed = 0; seed < 50; seed++) {
      const all = seed % 2 === 0;
      const rec = new Recorder(config(seed, all ? { maze: true, portals: true } : {}));
      rec.step(1);
      let freeAt = -1;
      let lastWaitFrom = 0;
      while (!isOver(rec.state) && rec.state.tick < 1500) {
        const before = rec.state;
        const { state, events } = rec.step(seeker(before, seed));
        const ar = state.arcade!;
        for (const e of events) {
          if (e.type === 'itemSpawned') {
            seen.add(e.kind);
            expect(ar.clockUs - lastWaitFrom).toBeGreaterThanOrEqual(ITEM_WAIT_MIN_MS * 1000);
            expect(before.arcade!.clockUs - lastWaitFrom).toBeLessThan(ITEM_WAIT_MAX_MS * 1000);
            expect(ar.item!.endsUs - ar.clockUs).toBe(ITEM_ON_BOARD_US);
            expect(dist(e.cell, state.snake[0]!)).toBeGreaterThanOrEqual(PLACE_MIN_FROM_HEAD);
            expect(state.snake.some((b) => b.x === e.cell.x && b.y === e.cell.y)).toBe(false);
            if (ar.walls) expect(ar.walls[e.cell.y * 20 + e.cell.x]).toBe(0);
            const p = ar.portals;
            if (p) expect([key(p.a), key(p.b)]).not.toContain(key(e.cell));
            freeAt = -1;
          }
          if (e.type === 'powerup' || e.type === 'itemExpired') {
            if (e.type === 'powerup') eaten++;
            freeAt = ar.clockUs;
            lastWaitFrom = ar.clockUs;
          }
        }
        // Only one power-up at a time, and food never shares a cell with items.
        const f = state.food;
        if (f && ar.item) expect(key(f)).not.toBe(key(ar.item.cell));
        if (f) for (const x of ar.extras) expect(key(x.cell)).not.toBe(key(f));
        void freeAt;
      }
      expect(verify(rec.toReplay())).toBe(true);
    }
    expect(seen.size).toBe(5);
    expect(eaten).toBeGreaterThan(20);
  });

  it('never places power-ups with the switch off', () => {
    let s = createGame({ ...config(1), mods: { ...NO_MODS } });
    s = step(s, 1).state;
    while (!isOver(s) && s.tick < 400) {
      s = step(s, seeker(s, 1)).state;
      expect(s.arcade!.item).toBeNull();
    }
  });
});

/** A playing Arcade state with a power-up right ahead of the head. */
function ahead(kind: ItemKind, snake: Cell[] = [c(5, 5), c(4, 5), c(3, 5)], dir: Dir = 1) {
  const s = createGame(config(9));
  const h = snake[0]!;
  const cell = c(h.x + DX[dir]!, h.y + DY[dir]!);
  const clockUs = 30 * SECOND;
  return {
    ...s,
    status: 'playing' as const,
    tick: 50,
    snake,
    dir,
    food: c(19, 19),
    arcade: { ...s.arcade!, clockUs, item: { kind, cell, endsUs: clockUs + SECOND } },
  };
}

describe('each power-up', () => {
  it('coffee speeds up the next moves and ends ice', () => {
    let s: GameState = ahead('coffee');
    s = { ...s, arcade: { ...s.arcade!, effects: { ...NO_EFFECTS, ice: 40 * SECOND } } };
    const r = step(s, null);
    expect(r.events.some((e) => e.type === 'powerup' && e.kind === 'coffee')).toBe(true);
    const ar = r.state.arcade!;
    expect(ar.effects.ice).toBe(0);
    expect(ar.effects.coffee).toBe(ar.clockUs + EFFECT_US.coffee);
    expect(r.state.snake).toHaveLength(3);
    expect(r.state.score).toBe(0);
    const next = step(r.state, null).state.arcade!;
    expect(next.lastMoveUs).toBe(Math.floor(1e9 / 9000));
  });

  it('eating the same power-up again restarts its timer', () => {
    let s: GameState = ahead('ice');
    s = { ...s, arcade: { ...s.arcade!, effects: { ...NO_EFFECTS, ice: 31 * SECOND } } };
    const ar = step(s, null).state.arcade!;
    expect(ar.effects.ice).toBe(ar.clockUs + EFFECT_US.ice);
  });

  it('the mushroom flips the controls', () => {
    const s = step(ahead('mushroom'), null).state;
    expect(s.arcade!.effects.mushroom).toBeGreaterThan(s.arcade!.clockUs);
    // Heading right: pressing up turns down.
    expect(step(s, 0).state.dir).toBe(2);
    // Pressing right (where it's heading) is a flipped reverse: ignored.
    expect(step(s, 1).state.dir).toBe(1);
    expect(step(s, 1).state.status).toBe('playing');
    // Pressing left flips to right: no change.
    expect(step(s, 3).state.dir).toBe(1);
  });

  it('the cloak passes through the body and holds until the head is clear', () => {
    // A loop: head at (5,5) heading up into (5,4), which is body.
    const loop = [c(5, 5), c(6, 5), c(6, 4), c(5, 4), c(4, 4), c(4, 5), c(4, 6), c(4, 7)];
    let s: GameState = { ...ahead('cloak'), snake: loop, dir: 0 };
    s = {
      ...s,
      arcade: { ...s.arcade!, item: null, effects: { ...NO_EFFECTS, cloak: 30 * SECOND + 1 } },
    };
    const r1 = step(s, null);
    expect(r1.state.status).toBe('playing');
    expect(r1.state.snake[0]).toEqual(c(5, 4));
    // The time is up but the head sits on the body: the cloak holds.
    expect(r1.state.arcade!.cloakHeld).toBe(true);
    const r2 = step(r1.state, null);
    expect(r2.state.status).toBe('playing');
    expect(r2.state.arcade!.cloakHeld).toBe(false);
    expect(r2.events).toContainEqual({ type: 'effectEnded', kind: 'cloak' });
  });

  it('without the cloak the same move is a self-hit', () => {
    const loop = [c(5, 5), c(6, 5), c(6, 4), c(5, 4), c(4, 4), c(4, 5), c(4, 6), c(4, 7)];
    const s: GameState = {
      ...ahead('cloak'),
      snake: loop,
      dir: 0,
    };
    const r = step({ ...s, arcade: { ...s.arcade!, item: null } }, null);
    expect(r.state.deathCause).toBe('self');
  });

  it('steak lays 3 extra foods that each grow the snake and vanish after 10 s', () => {
    const r = step(ahead('steak'), null);
    const ar = r.state.arcade!;
    expect(ar.extras).toHaveLength(3);
    for (const e of ar.extras) expect(e.endsUs).toBe(ar.clockUs + EXTRA_US);
    // Eat one by placing the head next to it.
    const target = ar.extras[0]!.cell;
    const from = target.x > 0 ? c(target.x - 1, target.y) : c(target.x + 1, target.y);
    const dir: Dir = from.x < target.x ? 1 : 3;
    const s2: GameState = {
      ...r.state,
      dir,
      snake: [from, c(from.x - DX[dir]!, from.y), c(from.x - 2 * DX[dir]!, from.y)],
    };
    const r2 = step(s2, null);
    expect(r2.state.score).toBe(1);
    expect(r2.state.snake).toHaveLength(4);
    expect(r2.state.arcade!.extras).toHaveLength(2);
    // Jump the clock past their end.
    const late: GameState = {
      ...r2.state,
      arcade: { ...r2.state.arcade!, clockUs: ar.clockUs + EXTRA_US },
    };
    const r3 = step(late, null);
    expect(r3.state.arcade!.extras).toHaveLength(0);
  });

  it('steak keeps a cell for the main food on a nearly full board', () => {
    // A 4x4 board, mostly snake, with no food: only 2 open cells besides the steak.
    const s0 = createGame({ ...config(1), width: 4, height: 4 });
    const snake = [
      c(1, 0),
      c(0, 0),
      c(0, 1),
      c(1, 1),
      c(2, 1),
      c(3, 1),
      c(3, 2),
      c(2, 2),
      c(1, 2),
      c(0, 2),
      c(0, 3),
      c(1, 3),
      c(2, 3),
    ];
    const s: GameState = {
      ...s0,
      status: 'playing',
      snake,
      dir: 1,
      food: null,
      arcade: {
        ...s0.arcade!,
        clockUs: 30 * SECOND,
        item: { kind: 'steak', cell: c(2, 0), endsUs: 40 * SECOND },
        nextItemUs: 0,
      },
    };
    const r = step(s, null);
    // After the bite 3 cells are open, (3,0), (3,3) and the tail's old (2,3):
    // 2 extras, and one cell is kept for the main food.
    expect(r.state.arcade!.extras.length).toBe(2);
    expect(r.state.food).not.toBeNull();
  });
});
