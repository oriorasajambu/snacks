import { describe, expect, it } from 'vitest';
import { runGame } from '../src/ai';
import { GreedyAgent } from '../src/ai/examples/greedy';
import { GameSession, lastSecondsTick } from '../src/app/session';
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

describe('stopping a replay', () => {
  // Just enough of a renderer for a session to run without a canvas.
  const renderer = new Proxy(
    {},
    { get: () => new Proxy(() => {}, { get: () => () => 0, apply: () => 0 }) },
  ) as unknown as ConstructorParameters<typeof GameSession>[1];

  it('ends it for good: no more ticks, sounds or game over, even if resumed', () => {
    const r = runGame({ width: 10, height: 10, preset: 'normal', seed: 3 }, new GreedyAgent());
    let events = 0;
    let over = 0;
    const session = new GameSession(
      r.replay.config,
      renderer,
      { onEvents: () => events++, onOver: () => over++ },
      { reducedMotion: true, replay: { replay: r.replay, speed: 64 } },
    );
    let t = 0;
    for (let i = 0; i < 10; i++) session.frame((t += 16), 16);
    const tickAtStop = session.state.tick;
    const eventsAtStop = events;
    expect(tickAtStop).toBeGreaterThan(0);
    session.stop();
    session.resume();
    for (let i = 0; i < 2000; i++) session.frame((t += 16), 16);
    expect(session.isStopped).toBe(true);
    expect(session.state.tick).toBe(tickAtStop);
    expect(events).toBe(eventsAtStop);
    expect(over).toBe(0);
  });

  it('a replay left running reaches game over (what stop prevents)', () => {
    const r = runGame({ width: 10, height: 10, preset: 'normal', seed: 3 }, new GreedyAgent());
    let over = 0;
    const session = new GameSession(
      r.replay.config,
      renderer,
      { onOver: () => over++ },
      { reducedMotion: true, replay: { replay: r.replay, speed: 64 } },
    );
    let t = 0;
    for (let i = 0; i < 2000 && over === 0; i++) session.frame((t += 16), 16);
    expect(over).toBe(1);
  });
});
