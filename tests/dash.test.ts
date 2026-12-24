import { describe, expect, it } from 'vitest';
import { createGame, NO_MODS, nextMoveUs, step } from '../src/engine';
import type { GameState } from '../src/engine';
import { DASH_COOLDOWN_US, DASH_MAX_US, SECOND } from '../src/engine/arcade/rules';
import { NO_EFFECTS } from '../src/engine/arcade/arcade';
import { GameSession } from '../src/app/session';

/** A playing Arcade run on an empty stretch of board, heading right from x=1. */
function playing(dash = true): GameState {
  const s = createGame({
    width: 50,
    height: 20,
    preset: 'normal',
    seed: 3,
    mods: { ...NO_MODS, dash },
  });
  return {
    ...s,
    status: 'playing',
    tick: 5,
    snake: [
      { x: 3, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 1 },
    ],
    food: { x: 0, y: 19 },
  };
}

const NORMAL_US = Math.floor(1e9 / 6000);
const DASH_US = Math.floor(1e9 / 12000);

describe('dash', () => {
  it('doubles the speed while held, up to 2 seconds, then cools down 6 seconds', () => {
    let s = playing();
    let r = step(s, null, true);
    expect(r.events).toContainEqual({ type: 'dashStarted' });
    expect(r.state.arcade!.lastMoveUs).toBe(DASH_US);
    const started = r.state.arcade!.clockUs - DASH_US;
    s = r.state;
    let ended = -1;
    for (let k = 0; k < 40 && ended < 0; k++) {
      r = step(s, null, true);
      s = r.state;
      if (r.events.some((e) => e.type === 'dashEnded')) ended = s.arcade!.clockUs;
    }
    expect(ended - started).toBeGreaterThanOrEqual(DASH_MAX_US);
    expect(ended - started).toBeLessThan(DASH_MAX_US + DASH_US);
    expect(s.arcade!.dash.phase).toBe('cool');
    expect(s.arcade!.dash.untilUs).toBe(ended + DASH_COOLDOWN_US);
    // Still held: back to normal speed, and no new dash during the cooldown.
    r = step(s, null, true);
    expect(r.state.arcade!.lastMoveUs).toBe(NORMAL_US);
  });

  it('ends when let go, and a short tap still costs the full cooldown', () => {
    const r1 = step(playing(), null, true);
    const r2 = step(r1.state, null, false);
    expect(r2.events).toContainEqual({ type: 'dashEnded' });
    expect(r2.state.arcade!.dash.phase).toBe('cool');
    expect(r2.state.arcade!.dash.untilUs).toBe(r1.state.arcade!.clockUs + DASH_COOLDOWN_US);
    expect(r2.state.arcade!.lastMoveUs).toBe(NORMAL_US);
  });

  it('needs a fresh press once ready again', () => {
    let s = step(playing(), null, true).state;
    s = step(s, null, false).state;
    // Hold through the cooldown: it becomes ready but does not start.
    let ready = false;
    for (let k = 0; k < 80; k++) {
      const r = step(s, null, true);
      s = r.state;
      if (r.events.some((e) => e.type === 'dashReady')) ready = true;
      if (ready) expect(s.arcade!.dash.phase).toBe('ready');
      if (s.snake[0]!.x > 46) break;
    }
    expect(ready).toBe(true);
    s = step(s, null, false).state;
    expect(step(s, null, true).state.arcade!.dash.phase).toBe('on');
  });

  it('does nothing with the switch off', () => {
    const r = step(playing(false), null, true);
    expect(r.state.arcade!.dash.phase).toBe('ready');
    expect(r.state.arcade!.lastMoveUs).toBe(NORMAL_US);
  });

  it('never starts on the tick that starts the run', () => {
    const s = createGame({
      width: 20,
      height: 20,
      preset: 'normal',
      seed: 1,
      mods: { ...NO_MODS, dash: true },
    });
    const r = step(s, 1, true);
    expect(r.state.arcade!.dash.phase).toBe('ready');
    expect(step(r.state, null, true).state.arcade!.dash.phase).toBe('ready');
  });

  it('works under ice and is held to 20 moves a second with coffee at Frenzy', () => {
    let s = playing();
    s = { ...s, arcade: { ...s.arcade!, effects: { ...NO_EFFECTS, ice: 99 * SECOND } } };
    expect(step(s, null, true).state.arcade!.lastMoveUs).toBe(Math.floor(1e9 / 7200));
    let f = playing();
    f = {
      ...f,
      score: 200,
      config: { ...f.config, preset: 'frenzy' },
      arcade: { ...f.arcade!, effects: { ...NO_EFFECTS, coffee: 99 * SECOND } },
    };
    expect(step(f, null, true).state.arcade!.lastMoveUs).toBe(50000);
  });

  it('tells the screen how long the next move takes', () => {
    const s = playing();
    expect(nextMoveUs(s, false)).toBe(NORMAL_US);
    expect(nextMoveUs(s, true)).toBe(DASH_US);
  });
});

describe('dash in the session', () => {
  it('counts a tap shorter than a tick', () => {
    const renderer = {
      effects: { burst() {}, shake() {}, flash() {}, clear() {} },
      cellToBoard: () => ({ x: 0, y: 0 }),
      metrics: { boardW: 1, boardH: 1, cell: 8, scale: 1 },
      draw() {},
    };
    const config = {
      width: 20,
      height: 20,
      preset: 'normal' as const,
      seed: 4,
      mods: { ...NO_MODS, dash: true },
    };
    const session = new GameSession(config, renderer as never);
    session.input(1);
    // Let a couple of ticks pass so the run is under way.
    session.frame(0, 16);
    session.frame(400, 16);
    session.setDash(true);
    session.setDash(false);
    session.frame(600, 16);
    const d = session.state.arcade!.dash;
    // The tap started a dash; the release on the next tick ends it.
    expect(['on', 'cool']).toContain(d.phase);
  });
});
