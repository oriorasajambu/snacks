import { describe, expect, it } from 'vitest';
import { ticksPerSecond, tickMs, PRESETS } from '../src/game/presets';
import { DirectionQueue, QUEUE_LIMIT } from '../src/input/directionQueue';
import { FixedLoop, MAX_TICKS_PER_FRAME } from '../src/loop/fixedLoop';

describe('presets', () => {
  it('speed up per food and stop at the cap', () => {
    expect(ticksPerSecond('normal', 0)).toBe(6);
    expect(ticksPerSecond('normal', 25)).toBe(9);
    expect(ticksPerSecond('normal', 1000)).toBe(10);
    expect(tickMs('chill', 0)).toBeCloseTo(1000 / 4.5);
  });

  it('are distinct and ordered', () => {
    expect(PRESETS.chill.startTps).toBeLessThan(PRESETS.normal.startTps);
    expect(PRESETS.normal.startTps).toBeLessThan(PRESETS.frenzy.startTps);
    expect(PRESETS.chill.capTps).toBeLessThan(PRESETS.frenzy.capTps);
  });
});

describe('direction queue', () => {
  it('keeps two quick turns inside one tick', () => {
    const q = new DirectionQueue();
    expect(q.push(0, 1)).toBe(true); // up while moving right
    expect(q.push(3, 1)).toBe(true); // then left: valid after up
    expect(q.take()).toBe(0);
    expect(q.take()).toBe(3);
    expect(q.take()).toBeNull();
  });

  it('drops the reverse and the same direction', () => {
    const q = new DirectionQueue();
    expect(q.push(3, 1)).toBe(false);
    expect(q.push(1, 1)).toBe(false);
    q.push(0, 1);
    expect(q.push(0, 1)).toBe(false);
    expect(q.push(2, 1)).toBe(false); // reverse of last queued
    expect(q.size).toBe(1);
  });

  it('holds at most the limit', () => {
    const q = new DirectionQueue();
    const seq = [0, 3, 2, 1, 0] as const;
    let added = 0;
    for (const d of seq) if (q.push(d, 1)) added++;
    expect(added).toBe(QUEUE_LIMIT);
  });
});

describe('fixed loop', () => {
  function harness(len = 100) {
    const log = { ticks: 0, alphas: [] as number[] };
    const loop = new FixedLoop({
      tickMs: () => len,
      tick: () => {
        log.ticks++;
        return true;
      },
      render: (a) => log.alphas.push(a),
    });
    return { loop, log };
  }

  it('ticks at the fixed rate whatever the frame rate', () => {
    const { loop, log } = harness(100);
    loop.start();
    for (let t = 0; t <= 1000; t += 16) loop.frame(t);
    expect(log.ticks).toBe(9); // 992 ms elapsed
  });

  it('gives an interpolation value between ticks', () => {
    const { loop, log } = harness(100);
    loop.start();
    loop.frame(0);
    loop.frame(50);
    expect(log.alphas.at(-1)).toBeCloseTo(0.5);
  });

  it('clamps a long stall instead of running a burst', () => {
    const { loop, log } = harness(10);
    loop.start();
    loop.frame(0);
    loop.frame(5000);
    expect(log.ticks).toBeLessThanOrEqual(MAX_TICKS_PER_FRAME);
  });

  it('stops ticking when the run ends', () => {
    let n = 0;
    const loop = new FixedLoop({ tickMs: () => 10, tick: () => ++n < 3, render: () => {} });
    loop.start();
    for (let t = 0; t < 500; t += 10) loop.frame(t);
    expect(n).toBe(3);
    expect(loop.running).toBe(false);
  });
});
