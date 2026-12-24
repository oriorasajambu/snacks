import { describe, expect, it } from 'vitest';
import { createGame, isOver, NO_MODS, step } from '../src/engine';
import type { Cell, Dir, GameConfig, GameState } from '../src/engine';
import { hasPortalJump } from '../src/engine/arcade/arcade';
import {
  PLACE_MIN_FROM_HEAD,
  PORTAL_APART,
  PORTAL_FIRST_US,
  PORTAL_GAP_US,
  PORTAL_OPEN_US,
  SECOND,
} from '../src/engine/arcade/rules';
import { Recorder, verify } from '../src/replay';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const c = (x: number, y: number): Cell => ({ x, y });
const dist = (a: Cell, b: Cell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

const config = (seed: number, maze = false): GameConfig => ({
  width: 20,
  height: 20,
  preset: 'normal',
  seed,
  mods: { ...NO_MODS, portals: true, maze },
});

/** A mover that avoids walls, maze walls and its own body when it can. */
function safeMove(s: GameState, salt: number): Dir {
  const h = s.snake[0]!;
  const walls = s.arcade!.walls;
  const body = new Set(s.snake.slice(0, -1).map((p) => `${p.x},${p.y}`));
  const options = [s.dir, (s.dir + 1) % 4, (s.dir + 3) % 4] as Dir[];
  const ok = options.filter((d) => {
    const x = h.x + DX[d]!;
    const y = h.y + DY[d]!;
    if (x < 0 || y < 0 || x >= 20 || y >= 20) return false;
    if (walls && walls[y * 20 + x] === 1) return false;
    return !body.has(`${x},${y}`);
  });
  // Prefer the food, otherwise wander.
  const f = s.food;
  if (f) {
    const toward = ok.find((d) => dist(c(h.x + DX[d]!, h.y + DY[d]!), f) < dist(h, f));
    if (toward !== undefined && (s.tick + salt) % 5 !== 0) return toward;
  }
  return ok[(s.tick * 7 + salt) % Math.max(1, ok.length)] ?? s.dir;
}

describe('portal timing and placement', () => {
  it('opens, closes and spaces pairs as the rules say, and places them fairly', () => {
    let opened = 0;
    for (let seed = 0; seed < 40; seed++) {
      for (const maze of [false, true]) {
        const rec = new Recorder(config(seed, maze));
        rec.step(1);
        let lastClose = -1;
        while (!isOver(rec.state) && rec.state.tick < 1500) {
          const before = rec.state;
          const { state, events } = rec.step(safeMove(before, seed));
          const ar = state.arcade!;
          for (const e of events) {
            if (e.type === 'portalsOpened') {
              opened++;
              const p = ar.portals!;
              expect(ar.clockUs).toBeGreaterThanOrEqual(
                lastClose < 0 ? PORTAL_FIRST_US : lastClose + PORTAL_GAP_US,
              );
              expect(p.closesUs - p.openedUs).toBe(PORTAL_OPEN_US);
              expect(dist(p.a, p.b)).toBeGreaterThanOrEqual(PORTAL_APART);
              for (const q of [p.a, p.b]) {
                expect(dist(q, state.snake[0]!)).toBeGreaterThanOrEqual(PLACE_MIN_FROM_HEAD);
                expect(state.snake.some((b) => b.x === q.x && b.y === q.y)).toBe(false);
                expect(state.food && state.food.x === q.x && state.food.y === q.y).toBeFalsy();
                for (let d = 0; d < 4; d++) {
                  const x = q.x + DX[d]!;
                  const y = q.y + DY[d]!;
                  expect(x >= 0 && y >= 0 && x < 20 && y < 20).toBe(true);
                  if (ar.walls) expect(ar.walls[y * 20 + x]).toBe(0);
                }
              }
            }
            if (e.type === 'portalsClosed') {
              const p = before.arcade!.portals!;
              expect(ar.clockUs).toBeGreaterThanOrEqual(p.closesUs);
              expect(hasPortalJump(state.snake)).toBe(false);
              lastClose = ar.clockUs;
            }
          }
          const p = ar.portals;
          const f = state.food;
          if (p && f) {
            expect(f.x === p.a.x && f.y === p.a.y).toBe(false);
            expect(f.x === p.b.x && f.y === p.b.y).toBe(false);
          }
        }
        expect(verify(rec.toReplay())).toBe(true);
      }
    }
    expect(opened).toBeGreaterThan(40);
  });

  it('never opens portals with the switch off', () => {
    let s = createGame({ ...config(1), mods: { ...NO_MODS } });
    s = step(s, 1).state;
    while (!isOver(s) && s.tick < 300) {
      s = step(s, safeMove(s, 1)).state;
      expect(s.arcade!.portals).toBeNull();
    }
  });
});

/** A playing Arcade state with an open pair, built by hand. */
function withPortals(snake: Cell[], dir: Dir, a: Cell, b: Cell, clockUs = 20 * SECOND): GameState {
  const s = createGame(config(5));
  return {
    ...s,
    status: 'playing',
    tick: 100,
    snake,
    dir,
    food: c(0, 0),
    arcade: {
      ...s.arcade!,
      clockUs,
      portals: { a, b, openedUs: clockUs - SECOND, closesUs: clockUs + 9 * SECOND },
      nextPortalUs: 0,
    },
  };
}

describe('going through a portal', () => {
  const a = c(10, 5);
  const b = c(4, 14);

  it('puts the head on the other portal, heading the same way', () => {
    const s = withPortals([c(9, 5), c(8, 5), c(7, 5)], 1, a, b);
    const r = step(s, null);
    expect(r.state.status).toBe('playing');
    expect(r.state.snake[0]).toEqual(b);
    expect(r.state.dir).toBe(1);
    expect(r.events).toContainEqual({ type: 'teleported', from: a, to: b });
    expect(hasPortalJump(r.state.snake)).toBe(true);
    // Next move leaves the exit portal to the right.
    expect(step(r.state, null).state.snake[0]).toEqual(c(5, 14));
  });

  it('works both ways, from any side', () => {
    const s = withPortals([c(4, 13), c(4, 12), c(4, 11)], 2, a, b);
    expect(step(s, null).state.snake[0]).toEqual(a);
  });

  it('is a self-hit when the body blocks the exit', () => {
    const s = withPortals([c(9, 5), c(8, 5), c(7, 5), c(4, 13), c(4, 14), c(4, 15)], 1, a, b);
    const r = step(s, null);
    expect(r.state.status).toBe('dead');
    expect(r.state.deathCause).toBe('self');
  });

  it('lets the head onto the exit when only the leaving tail is there', () => {
    const s = withPortals([c(9, 5), c(8, 5), c(7, 5), c(4, 13), c(4, 14)], 1, a, b);
    expect(step(s, null).state.status).toBe('playing');
  });

  it('stays open past its time until the tail is through, then closes', () => {
    // Head just came out of b; the neck is still at a's side.
    let s = withPortals([b, c(9, 5), c(8, 5), c(7, 5)], 1, a, b, 40 * SECOND);
    s = {
      ...s,
      arcade: { ...s.arcade!, portals: { ...s.arcade!.portals!, closesUs: 30 * SECOND } },
    };
    let closedAt = -1;
    for (let k = 0; k < 6; k++) {
      const r = step(s, null);
      s = r.state;
      if (r.events.some((e) => e.type === 'portalsClosed')) {
        closedAt = k;
        break;
      }
      expect(s.arcade!.portals).not.toBeNull();
    }
    // Three body cells were behind the portal: it closes on the third move.
    expect(closedAt).toBe(2);
    expect(s.arcade!.nextPortalUs).toBe(s.arcade!.clockUs + PORTAL_GAP_US);
  });
});
