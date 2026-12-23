import { describe, expect, it } from 'vitest';
import { runGame } from '../src/ai';
import { GreedyAgent } from '../src/ai/examples/greedy';
import { lastSecondsTick } from '../src/app/session';
import { tickMs } from '../src/game/presets';
import { ReplayPlayer } from '../src/replay';

describe('last-seconds clip', () => {
  it('starts about 3 seconds of play before the end', () => {
    const r = runGame({ width: 20, height: 20, preset: 'normal', seed: 21 }, new GreedyAgent());
    const from = lastSecondsTick(r.replay, 3000);
    expect(from).toBeGreaterThan(0);
    expect(from).toBeLessThan(r.ticks);
    // Sum the real tick lengths from there to the end.
    const p = new ReplayPlayer(r.replay);
    p.seek(from);
    let ms = 0;
    while (p.next()) ms += tickMs('normal', p.current.score);
    expect(ms).toBeGreaterThanOrEqual(2800);
    expect(ms).toBeLessThan(3400);
  });

  it('plays the whole run when it is shorter than the clip', () => {
    const r = runGame({ width: 20, height: 20, preset: 'chill', seed: 1 }, { act: () => 0 });
    expect(lastSecondsTick(r.replay, 60_000)).toBe(0);
  });
});
