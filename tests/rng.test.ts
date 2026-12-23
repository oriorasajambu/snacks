import { describe, expect, it } from 'vitest';
import { CosmeticRng, createRng, hashString, nextInt, nextU32 } from '../src/rng';

describe('rng', () => {
  it('is deterministic for a seed', () => {
    const run = (seed: number) => {
      let s = createRng(seed);
      const out: number[] = [];
      for (let i = 0; i < 5; i++) {
        const [v, n] = nextU32(s);
        out.push(v);
        s = n;
      }
      return out;
    };
    expect(run(42)).toEqual(run(42));
    expect(run(42)).not.toEqual(run(43));
  });

  it('pins known values so a silent change is caught', () => {
    expect(hashString('snacks')).toMatchInlineSnapshot(`1266784793`);
    expect(nextU32(createRng(1))[0]).toMatchInlineSnapshot(`1828152527`);
  });

  it('never mutates state', () => {
    const s = createRng(7);
    const copy = { ...s };
    nextU32(s);
    nextInt(s, 10);
    expect(s).toEqual(copy);
  });

  it('nextInt stays in range and covers every value', () => {
    let s = createRng(123);
    const counts = new Array(7).fill(0);
    for (let i = 0; i < 7000; i++) {
      const [v, n] = nextInt(s, 7);
      s = n;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
      counts[v]++;
    }
    for (const c of counts) expect(c).toBeGreaterThan(850);
  });

  it('rejects a bad range', () => {
    expect(() => nextInt(createRng(1), 0)).toThrow();
    expect(() => nextInt(createRng(1), 1.5)).toThrow();
  });

  it('cosmetic rng is independent and repeatable', () => {
    const a = new CosmeticRng(5);
    const b = new CosmeticRng(5);
    expect([a.int(10), a.float()]).toEqual([b.int(10), b.float()]);
  });
});
