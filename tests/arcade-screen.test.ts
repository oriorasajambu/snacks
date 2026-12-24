import { describe, expect, it } from 'vitest';
import { isOver, NO_MODS } from '../src/engine';
import type { GameConfig } from '../src/engine';
import { Recorder } from '../src/replay';
import type { Replay } from '../src/replay';
import { FEATURES, MIXES, mixFor, mixLabel, modsFor } from '../src/app/mixes';
import { configFor } from '../src/app/modes';
import { arcadeBestKey, Store } from '../src/storage/store';

class MemoryKV {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}

function runTo(config: GameConfig, score: number): Replay {
  const rec = new Recorder(config);
  rec.step(1);
  // Walk straight into the food when it's on the head's row, else just go.
  while (!isOver(rec.state) && rec.state.score < score && rec.state.tick < 5000) {
    const h = rec.state.snake[0]!;
    const f = rec.state.food!;
    const d = f.x > h.x ? 1 : f.x < h.x ? 3 : f.y > h.y ? 2 : 0;
    rec.step(d === (rec.state.dir + 2) % 4 ? (((rec.state.dir + 1) % 4) as 0 | 1 | 2 | 3) : d);
  }
  return rec.toReplay();
}

describe('mixes', () => {
  it('names a mix only for its exact switches', () => {
    expect(mixFor(modsFor(['maze', 'fog']))).toBe('labyrinth');
    expect(mixFor(modsFor(['fog', 'maze']))).toBe('labyrinth');
    expect(mixFor(modsFor(['maze']))).toBe('custom');
    expect(mixFor(modsFor(FEATURES.map((f) => f.id)))).toBe('party');
    expect(mixFor(NO_MODS)).toBe('custom');
    expect(mixLabel('warp')).toBe('Warp');
    expect(mixLabel('nope')).toBe('Custom');
  });

  it('gives every named mix a distinct set of switches', () => {
    const sets = MIXES.map((m) => [...m.features].sort().join(','));
    expect(new Set(sets).size).toBe(MIXES.length);
  });

  it('builds a 20x20 Arcade config with the mods', () => {
    const mods = modsFor(['dash']);
    const c = configFor({ kind: 'arcade', preset: 'frenzy', mods, seed: 9 });
    expect(c).toEqual({ width: 20, height: 20, preset: 'frenzy', seed: 9, mods });
  });
});

describe('Arcade bests', () => {
  const arcade = (seed: number): GameConfig => ({
    width: 20,
    height: 20,
    preset: 'normal',
    seed,
    mods: modsFor(['dash']),
  });

  it('keeps a best per mix and speed, apart from Classic', () => {
    const kv = new MemoryKV();
    const store = new Store(kv);
    const r = runTo(arcade(3), 4);
    expect(r.score).toBeGreaterThan(0);
    expect(store.recordArcadeRun('rush', r, new Date())).toBe(true);
    expect(store.arcadeBest('rush', 'normal')).toBe(r.score);
    expect(store.arcadeBest('rush', 'chill')).toBe(0);
    expect(store.arcadeBest('party', 'normal')).toBe(0);
    expect(store.best('normal', 20, 20)).toBe(0);
    expect(new Store(kv).arcadeBestReplay('rush', 'normal')?.score).toBe(r.score);
    expect(arcadeBestKey('rush', 'normal', 20, 20)).toBe('arcade:rush:normal:20x20');
  });

  it('never saves an Arcade run as a Classic best, or a Classic run as an Arcade best', () => {
    const store = new Store(new MemoryKV());
    expect(store.recordRun(runTo(arcade(4), 3), new Date())).toBe(false);
    expect(store.best('normal', 20, 20)).toBe(0);
    const classic = runTo({ width: 20, height: 20, preset: 'normal', seed: 4 }, 3);
    expect(store.recordArcadeRun('rush', classic, new Date())).toBe(false);
  });
});
