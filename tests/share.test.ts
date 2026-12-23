import { describe, expect, it } from 'vitest';
import { runGame } from '../src/ai';
import { GreedyAgent } from '../src/ai/examples/greedy';
import { HamiltonianAgent } from '../src/ai/examples/hamiltonian';
import { playToEnd, verify } from '../src/replay';
import {
  decodeShareCode,
  encodeShareCode,
  packRun,
  shareCodeFromUrl,
  shareUrl,
  ShareLinkError,
  toBase64Url,
  unpackRun,
} from '../src/replay/share';

const cfg = (seed: number, preset: 'chill' | 'normal' | 'frenzy' = 'normal') => ({
  width: 20,
  height: 20,
  preset,
  seed,
});

describe('share links', () => {
  it('round-trip a run and re-simulate it to the same score', async () => {
    for (let seed = 1; seed <= 15; seed++) {
      const r = runGame(cfg(seed * 7919, seed % 2 ? 'chill' : 'frenzy'), new GreedyAgent());
      const code = await encodeShareCode({ replay: r.replay, mode: { kind: 'classic' } });
      const back = await decodeShareCode(code);
      expect(back.replay).toEqual(r.replay);
      expect(back.mode).toEqual({ kind: 'classic' });
      const end = playToEnd(back.replay);
      expect(end.score).toBe(r.score);
      expect(end.tick).toBe(r.ticks);
    }
  });

  it('keep the daily day', async () => {
    const r = runGame(cfg(42), new GreedyAgent(), 2000);
    const code = await encodeShareCode({
      replay: r.replay,
      mode: { kind: 'daily', dayKey: '2027-03-09' },
    });
    expect((await decodeShareCode(code)).mode).toEqual({ kind: 'daily', dayKey: '2027-03-09' });
  });

  it('stay short enough to share, even for a full-board win', async () => {
    const win = runGame(cfg(5), new HamiltonianAgent(), 1_000_000);
    expect(win.status).toBe('won');
    const code = await encodeShareCode({ replay: win.replay, mode: { kind: 'classic' } });
    const back = await decodeShareCode(code);
    expect(verify(back.replay)).toBe(true);
    // A 397-food winning run (about 2,000 turns) still fits in a few KB.
    expect(code.length).toBeLessThan(4000);
    const typical = runGame(cfg(9), new GreedyAgent());
    const short = await encodeShareCode({ replay: typical.replay, mode: { kind: 'classic' } });
    expect(short.length).toBeLessThan(1500);
  });

  it('read the code from a full URL', async () => {
    const r = runGame(cfg(3), new GreedyAgent(), 500);
    const code = await encodeShareCode({ replay: r.replay, mode: { kind: 'classic' } });
    const url = shareUrl('https://example.test/snacks/', code);
    expect(shareCodeFromUrl(url)).toBe(code);
    expect(shareCodeFromUrl('https://example.test/snacks/')).toBeNull();
  });

  it('reject damaged, cut and foreign links with a reason', async () => {
    const r = runGame(cfg(3), new GreedyAgent(), 500);
    const bytes = packRun({ replay: r.replay, mode: { kind: 'classic' } });
    const flipped = bytes.slice();
    flipped[5] = (flipped[5] as number) ^ 0xff;
    expect(() => unpackRun(flipped)).toThrow(ShareLinkError);
    expect(() => unpackRun(bytes.subarray(0, 10))).toThrow(ShareLinkError);
    await expect(decodeShareCode('!!!')).rejects.toThrow(ShareLinkError);
    await expect(decodeShareCode('')).rejects.toThrow(ShareLinkError);
    const newer = new Uint8Array([99, 0, ...bytes]);
    await expect(decodeShareCode(toBase64Url(newer))).rejects.toThrow(/newer version/);
  });

  it('carry the engine version so old links can be refused', async () => {
    const r = runGame(cfg(3), new GreedyAgent(), 500);
    const code = await encodeShareCode({
      replay: { ...r.replay, engine: 7 },
      mode: { kind: 'classic' },
    });
    expect((await decodeShareCode(code)).replay.engine).toBe(7);
  });
});
