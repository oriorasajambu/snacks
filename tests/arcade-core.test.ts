import { describe, expect, it } from 'vitest';
import {
  ARCADE_RULES,
  createGame,
  fingerprint,
  isOver,
  moveRate,
  moveUs,
  NO_MODS,
  opposite,
  step,
  validateConfig,
} from '../src/engine';
import type { Dir, GameConfig, GameState } from '../src/engine';
import {
  ARCADE_REPLAY_FORMAT_VERSION,
  DASH_DOWN,
  DASH_UP,
  decodeReplay,
  encodeReplay,
  isPlayable,
  Recorder,
  REPLAY_FORMAT_VERSION,
  ReplayPlayer,
  verify,
} from '../src/replay';
import { decodeShareCode, encodeShareCode, packRun, unpackRun } from '../src/replay/share';
import { screenTickMs } from '../src/app/session';
import { tickMs } from '../src/game/presets';
import { createRng, nextInt } from '../src/rng';

const classic = (seed: number): GameConfig => ({ width: 20, height: 20, preset: 'normal', seed });
const arcade = (seed: number, over: Partial<typeof NO_MODS> = {}): GameConfig => ({
  ...classic(seed),
  mods: { ...NO_MODS, ...over },
});

/** A wandering input stream that avoids walls most of the time. */
function wander(seed: number): (s: GameState) => Dir {
  let rng = createRng(seed);
  return (s) => {
    const [r, next] = nextInt(rng, 6);
    rng = next;
    const h = s.snake[0];
    if (!h) return s.dir;
    let d: Dir = r < 4 ? s.dir : (((s.dir + (r === 4 ? 1 : 3)) % 4) as Dir);
    const nx = h.x + [0, 1, 0, -1][d]!;
    const ny = h.y + [-1, 0, 1, 0][d]!;
    if (nx < 0 || ny < 0 || nx >= s.config.width || ny >= s.config.height) {
      d = ((d + 1) % 4) as Dir;
    }
    return d === opposite(s.dir) ? s.dir : d;
  };
}

describe('game clock', () => {
  it('uses the preset rates in thousandths of a move per second', () => {
    const none = { coffee: false, ice: false, dash: false };
    expect(moveRate('normal', 0, none)).toBe(6000);
    expect(moveRate('normal', 10, none)).toBe(7200);
    expect(moveRate('normal', 1000, none)).toBe(10000);
    expect(moveRate('chill', 0, none)).toBe(4500);
    expect(moveRate('frenzy', 0, none)).toBe(8500);
    expect(moveUs('normal', 0, none)).toBe(166666);
  });

  it('applies coffee, ice and dash as fractions and holds 3..20 moves a second', () => {
    expect(moveRate('normal', 0, { coffee: true, ice: false, dash: false })).toBe(9000);
    expect(moveRate('normal', 0, { coffee: false, ice: true, dash: false })).toBe(3600);
    expect(moveRate('normal', 0, { coffee: false, ice: false, dash: true })).toBe(12000);
    expect(moveRate('frenzy', 999, { coffee: true, ice: false, dash: true })).toBe(20000);
    expect(moveRate('chill', 0, { coffee: false, ice: true, dash: false })).toBe(3000);
    expect(moveUs('frenzy', 999, { coffee: true, ice: false, dash: true })).toBe(50000);
  });

  it('matches the Classic presets to the microsecond', () => {
    for (const preset of ['chill', 'normal', 'frenzy'] as const) {
      for (let score = 0; score < 80; score++) {
        const none = { coffee: false, ice: false, dash: false };
        expect(Math.abs(moveUs(preset, score, none) / 1000 - tickMs(preset, score))).toBeLessThan(
          0.01,
        );
      }
    }
  });

  it('adds each move to the clock in whole microseconds', () => {
    let s = createGame(arcade(5));
    const pick = wander(5);
    let total = 0;
    s = step(s, 1).state;
    total += s.arcade!.lastMoveUs;
    while (!isOver(s) && s.tick < 300) {
      s = step(s, pick(s)).state;
      total += s.arcade!.lastMoveUs;
      expect(Number.isInteger(s.arcade!.clockUs)).toBe(true);
    }
    expect(s.arcade!.clockUs).toBe(total);
  });

  it('times the screen from the engine for Arcade and from the preset for Classic', () => {
    const c = createGame(classic(1));
    expect(screenTickMs(c)).toBe(tickMs('normal', 0));
    const a = createGame(arcade(1));
    expect(screenTickMs(a)).toBe(166.666);
  });
});

describe('Arcade with every switch off', () => {
  it('plays exactly like Classic on the same seed and inputs', () => {
    for (const seed of [1, 2, 3, 77, 1234]) {
      let c = createGame(classic(seed));
      let a = createGame(arcade(seed));
      const pick = wander(seed);
      c = step(c, 1).state;
      a = step(a, 1).state;
      while (!isOver(c) && c.tick < 2000) {
        const d = pick(c);
        c = step(c, d).state;
        a = step(a, d).state;
        expect(a.snake).toEqual(c.snake);
        expect(a.food).toEqual(c.food);
        expect(a.score).toBe(c.score);
        expect(a.status).toBe(c.status);
        expect(a.deathCause).toBe(c.deathCause);
      }
    }
  });
});

describe('Arcade settings', () => {
  it('refuses another rules version and an odd board with the maze', () => {
    expect(() => validateConfig(arcade(1, { v: ARCADE_RULES + 1 }))).toThrow(/Arcade rules/);
    expect(() => validateConfig({ ...arcade(1, { maze: true }), width: 21, height: 20 })).toThrow(
      /even/,
    );
    expect(() => validateConfig({ ...arcade(1), width: 21, height: 21 })).not.toThrow();
  });

  it('keeps the Classic fingerprint unchanged', () => {
    const s = createGame(classic(9));
    expect(fingerprint(s).split('|')).toHaveLength(10);
    expect(fingerprint(createGame(arcade(9))).split('|').length).toBeGreaterThan(10);
  });
});

function playArcade(config: GameConfig, ticks: number): Recorder {
  const rec = new Recorder(config);
  const pick = wander(config.seed);
  rec.step(1);
  let held = false;
  while (!isOver(rec.state) && rec.state.tick < ticks) {
    // Press and release the dash button now and then.
    if (rec.state.tick % 17 === 0) held = !held;
    rec.step(pick(rec.state), held);
  }
  return rec;
}

describe('Arcade replays', () => {
  it('records dash changes and plays back to the same states', () => {
    const rec = playArcade(arcade(42, { dash: true }), 400);
    const replay = rec.toReplay();
    expect(replay.v).toBe(ARCADE_REPLAY_FORMAT_VERSION);
    expect(replay.inputs.some(([, c]) => c === DASH_DOWN)).toBe(true);
    expect(replay.inputs.some(([, c]) => c === DASH_UP)).toBe(true);
    expect(isPlayable(replay)).toBe(true);
    expect(verify(replay)).toBe(true);
    const back = decodeReplay(encodeReplay(replay));
    expect(back).toEqual(replay);
    const player = new ReplayPlayer(back);
    while (player.next()) {
      /* play */
    }
    expect(fingerprint(player.current)).toBe(fingerprint(rec.state));
  });

  it('records no dash inputs when the dash switch is off', () => {
    const replay = playArcade(arcade(42), 200).toReplay();
    expect(replay.inputs.every(([, c]) => c < 4)).toBe(true);
  });

  it('keeps Classic replays in format 1 with no dash inputs', () => {
    const rec = new Recorder(classic(3));
    rec.step(1);
    rec.step(2, true);
    const r = rec.toReplay();
    expect(r.v).toBe(REPLAY_FORMAT_VERSION);
    expect(r.inputs.every(([, c]) => c < 4)).toBe(true);
    expect('mods' in r.config).toBe(false);
  });

  it('refuses a replay with two turns on one tick', () => {
    const replay = playArcade(arcade(1), 50).toReplay();
    const bad = { ...replay, inputs: [...replay.inputs, [60, 1], [60, 2]] };
    expect(() => decodeReplay(JSON.stringify(bad))).toThrow(/bad input/);
  });

  it('will not play a replay from other Arcade rules', () => {
    const replay = playArcade(arcade(1), 50).toReplay();
    const other = { ...replay, config: { ...replay.config, mods: { ...NO_MODS, v: 99 } } };
    expect(isPlayable(other)).toBe(false);
  });
});

describe('share links', () => {
  it('round-trips an Arcade run as link version 2', async () => {
    const replay = playArcade(arcade(7, { dash: true, fog: true }), 300).toReplay();
    const run = { replay, mode: { kind: 'arcade' as const, mix: 'party' } };
    const code = await encodeShareCode(run);
    const back = await decodeShareCode(code);
    expect(back).toEqual(run);
    expect(verify(back.replay)).toBe(true);
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    expect(bytes[0]).toBe(2);
  });

  it('round-trips an Arcade AI run', () => {
    const replay = playArcade(arcade(8, { portals: true }), 120).toReplay();
    const run = { replay, mode: { kind: 'ai' as const, agentId: 'survival@1' } };
    expect(unpackRun(packRun(run), 2)).toEqual(run);
  });

  it('keeps Classic links on version 1', async () => {
    const rec = new Recorder(classic(5));
    rec.step(1);
    for (let i = 0; i < 5; i++) rec.step(i % 2 === 0 ? 2 : 1);
    const code = await encodeShareCode({ replay: rec.toReplay(), mode: { kind: 'classic' } });
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    expect(bytes[0]).toBe(1);
  });

  it('refuses an Arcade mode without mods and a daily with mods', () => {
    const c = new Recorder(classic(5));
    c.step(1);
    expect(() =>
      packRun({ replay: c.toReplay(), mode: { kind: 'arcade', mix: 'party' } }),
    ).toThrow();
    const a = playArcade(arcade(5), 10);
    expect(() =>
      packRun({ replay: a.toReplay(), mode: { kind: 'daily', dayKey: '2026-12-24' } }),
    ).toThrow();
  });
});
