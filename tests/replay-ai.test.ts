import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hashString } from '../src/rng';
import {
  absoluteToRelative,
  observe,
  relativeToAbsolute,
  runGame,
  toGridChannels,
} from '../src/ai';
import { GreedyAgent } from '../src/ai/examples/greedy';
import { HamiltonianAgent } from '../src/ai/examples/hamiltonian';
import { createGame, fingerprint } from '../src/engine';
import type { GameConfig } from '../src/engine';
import {
  decodeReplay,
  encodeReplay,
  playToEnd,
  Recorder,
  ReplayPlayer,
  verify,
} from '../src/replay';

const cfg = (seed: number, size = 20): GameConfig => ({
  width: size,
  height: size,
  preset: 'normal',
  seed,
});

describe('headless runner', () => {
  it('plays many seeded games without errors', () => {
    let total = 0;
    for (let seed = 0; seed < 60; seed++) {
      const r = runGame(cfg(seed), new GreedyAgent(), 20_000);
      expect(['dead', 'won', 'playing']).toContain(r.status);
      expect(r.ticks).toBeGreaterThan(0);
      total += r.score;
    }
    // The greedy agent should eat a fair amount; guards against a broken engine.
    expect(total / 60).toBeGreaterThan(20);
  });

  it('a Hamiltonian agent fills a 20x20 board and wins', () => {
    const r = runGame(cfg(3), new HamiltonianAgent(), 1_000_000);
    expect(r.status).toBe('won');
    expect(r.score).toBe(20 * 20 - 3);
    expect(verify(r.replay)).toBe(true);
  });

  it('wins on small boards too', () => {
    for (const size of [4, 8]) {
      const r = runGame(cfg(11, size), new HamiltonianAgent());
      expect(r.status).toBe('won');
      expect(r.score).toBe(size * size - 3);
    }
  });

  it('runs on a 50x50 board', () => {
    const r = runGame(cfg(5, 50), new GreedyAgent(), 5_000);
    expect(r.ticks).toBeGreaterThan(0);
  });
});

describe('replays', () => {
  it('reproduce the exact run', () => {
    for (let seed = 100; seed < 120; seed++) {
      const r = runGame(cfg(seed), new GreedyAgent(), 5_000);
      const end = playToEnd(r.replay);
      expect(end.score).toBe(r.score);
      expect(end.tick).toBe(r.ticks);
      expect(verify(r.replay)).toBe(true);
    }
  });

  it('survive encoding', () => {
    const r = runGame(cfg(9), new GreedyAgent(), 5_000);
    const back = decodeReplay(encodeReplay(r.replay));
    expect(back).toEqual(r.replay);
    expect(verify(back)).toBe(true);
  });

  it('stay small', () => {
    const r = runGame(cfg(10), new GreedyAgent(), 20_000);
    expect(encodeReplay(r.replay).length).toBeLessThan(20_000);
  });

  it('only record inputs that matter', () => {
    const rec = new Recorder(cfg(1));
    rec.step(null); // nothing while ready
    rec.step(3); // reverse cannot start
    rec.step(1); // starts, straight ahead
    rec.step(1); // same direction: dropped
    rec.step(3); // reverse: dropped
    rec.step(0); // turn
    expect(rec.toReplay().inputs).toEqual([
      [0, 1],
      [3, 0],
    ]);
  });

  it('seek lands on the requested tick', () => {
    const r = runGame(cfg(12), new GreedyAgent(), 5_000);
    const p = new ReplayPlayer(r.replay);
    const at = p.seek(Math.max(1, r.ticks - 24));
    expect(at.tick).toBe(Math.max(1, r.ticks - 24));
  });

  it('refuse a replay from another engine version', () => {
    const r = runGame(cfg(1), new GreedyAgent(), 100);
    expect(() => new ReplayPlayer({ ...r.replay, engine: 999 })).toThrow();
  });

  it('reject malformed data', () => {
    expect(() => decodeReplay('null')).toThrow();
    expect(() =>
      decodeReplay('{"config":{"width":2,"height":20,"preset":"normal","seed":1},"inputs":[]}'),
    ).toThrow();
    expect(() =>
      decodeReplay(
        '{"config":{"width":20,"height":20,"preset":"normal","seed":1},"inputs":[[5,1],[3,2]]}',
      ),
    ).toThrow();
    expect(() =>
      decodeReplay(
        '{"config":{"width":20,"height":20,"preset":"normal","seed":1},"inputs":[[1,7]]}',
      ),
    ).toThrow();
  });
});

describe('determinism (golden runs)', () => {
  // If these change, the rules changed: bump ENGINE_VERSION and regenerate with
  // `UPDATE_GOLDEN=1 npm test`.
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
  const seeds = [1, 2, 3, 4, 5];

  if (process.env.UPDATE_GOLDEN) {
    mkdirSync(dir, { recursive: true });
    for (const seed of seeds) {
      const r = runGame(cfg(seed), new GreedyAgent(), 20_000);
      const end = playToEnd(r.replay);
      const record = { replay: r.replay, fingerprint: hashString(fingerprint(end)) };
      writeFileSync(join(dir, `greedy-${seed}.json`), JSON.stringify(record) + '\n');
    }
  }

  it.each(seeds)('saved replay %i plays back to the same end state', (seed) => {
    const record = JSON.parse(readFileSync(join(dir, `greedy-${seed}.json`), 'utf8')) as {
      replay: unknown;
      fingerprint: number;
    };
    const replay = decodeReplay(JSON.stringify(record.replay));
    const end = playToEnd(replay);
    expect(end.score).toBe(replay.score);
    expect(end.tick).toBe(replay.ticks);
    expect(hashString(fingerprint(end))).toBe(record.fingerprint);
  });
});

describe('observation helpers', () => {
  it('maps relative and absolute actions', () => {
    expect(relativeToAbsolute(0, -1)).toBe(3);
    expect(relativeToAbsolute(3, 1)).toBe(0);
    expect(relativeToAbsolute(1, 0)).toBe(1);
    expect(absoluteToRelative(1, 2)).toBe(1);
    expect(absoluteToRelative(1, 0)).toBe(-1);
    expect(absoluteToRelative(1, 3)).toBeNull();
  });

  it('builds grid channels', () => {
    const s = createGame(cfg(1, 10));
    const g = toGridChannels(observe(s));
    expect(g.length).toBe(300);
    const head = s.snake[0] as { x: number; y: number };
    expect(g[head.y * 10 + head.x]).toBe(1);
    expect(g.slice(100, 200).filter((v) => v > 0).length).toBe(2);
    expect(g.slice(200).filter((v) => v === 1).length).toBe(1);
  });
});
