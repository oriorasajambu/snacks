import { describe, expect, it } from 'vitest';
import { runGame } from '../src/ai';
import { GreedyAgent } from '../src/ai/examples/greedy';
import {
  dailyConfig,
  dailyFor,
  dayKey,
  dayNumber,
  msUntilNextDay,
  shareText,
  LAUNCH_DAY,
} from '../src/daily/daily';
import { createGame } from '../src/engine';
import { migrate, Store, STORAGE_KEY } from '../src/storage/store';
import type { KeyValue } from '../src/storage/store';

class MemoryKV implements KeyValue {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

class BrokenKV implements KeyValue {
  getItem(): string | null {
    throw new Error('denied');
  }
  setItem(): void {
    throw new Error('quota');
  }
}

describe('daily', () => {
  it('changes exactly at midnight UTC', () => {
    expect(dayKey(new Date('2027-01-05T23:59:59.999Z'))).toBe('2027-01-05');
    expect(dayKey(new Date('2027-01-06T00:00:00.000Z'))).toBe('2027-01-06');
    const a = dailyFor(new Date('2027-01-05T23:59:59Z'));
    const b = dailyFor(new Date('2027-01-06T00:00:01Z'));
    expect(a.config.seed).not.toBe(b.config.seed);
    expect(b.number).toBe(a.number + 1);
  });

  it('uses the UTC day for Jakarta players near their midnight', () => {
    // 06:30 on Jan 6 in Jakarta (UTC+7) is still Jan 5 in UTC.
    expect(dayKey(new Date('2027-01-06T06:30:00+07:00'))).toBe('2027-01-05');
    // 07:00 in Jakarta is midnight UTC: the new daily.
    expect(dayKey(new Date('2027-01-06T07:00:00+07:00'))).toBe('2027-01-06');
    // Midnight in Jakarta is 17:00 UTC the day before.
    expect(dayKey(new Date('2027-01-06T00:00:00+07:00'))).toBe('2027-01-05');
  });

  it('numbers days from launch', () => {
    expect(dayNumber(LAUNCH_DAY)).toBe(1);
    const next = new Date(Date.parse(LAUNCH_DAY) + 86_400_000);
    expect(dayNumber(dayKey(next))).toBe(2);
  });

  it('gives everyone the same board and first food', () => {
    const a = createGame(dailyConfig('2027-02-01'));
    const b = createGame(dailyConfig('2027-02-01'));
    expect(a.food).toEqual(b.food);
    expect(a.config).toEqual({ width: 20, height: 20, preset: 'normal', seed: a.config.seed });
  });

  it('counts down to the next day', () => {
    expect(msUntilNextDay(new Date('2027-01-05T23:00:00Z'))).toBe(3_600_000);
  });

  it('formats the share line', () => {
    expect(shareText(12, 47)).toBe('Snacks Daily #12 · 47');
  });
});

describe('storage', () => {
  const replayWith = (score: number) => {
    const r = runGame({ width: 20, height: 20, preset: 'normal', seed: 4 }, new GreedyAgent(), 200);
    return { ...r.replay, score };
  };

  it('keeps best scores per preset and board size', () => {
    const kv = new MemoryKV();
    const s = new Store(kv);
    expect(s.recordRun(replayWith(10), new Date())).toBe(true);
    expect(s.recordRun(replayWith(8), new Date())).toBe(false);
    expect(s.best('normal', 20, 20)).toBe(10);
    expect(s.best('chill', 20, 20)).toBe(0);
    expect(s.best('normal', 30, 30)).toBe(0);
    // Survives a reload.
    expect(new Store(kv).best('normal', 20, 20)).toBe(10);
    expect(new Store(kv).bestReplay('normal', 20, 20)?.score).toBe(10);
  });

  it('records daily attempts: first, best and count', () => {
    const s = new Store(new MemoryKV());
    expect(s.recordDaily(5, '2027-01-01', replayWith(12))).toBe(true);
    expect(s.recordDaily(5, '2027-01-01', replayWith(7))).toBe(false);
    expect(s.recordDaily(5, '2027-01-01', replayWith(20))).toBe(true);
    expect(s.daily(5)).toMatchObject({ first: 12, best: 20, attempts: 3 });
  });

  it('trims old daily results', () => {
    const s = new Store(new MemoryKV());
    s.recordDaily(1, 'a', replayWith(1));
    s.recordDaily(40, 'b', replayWith(1));
    expect(s.daily(1)).toBeNull();
    expect(s.daily(40)).not.toBeNull();
  });

  it('keeps playing when storage is unavailable', () => {
    const s = new Store(new BrokenKV());
    expect(s.recordRun(replayWith(3), new Date())).toBe(true);
    expect(s.best('normal', 20, 20)).toBe(3);
    s.updateSettings({ muted: true });
    expect(s.settings.muted).toBe(true);
  });

  it('re-keys saved dailies by their date', () => {
    const kv = new MemoryKV();
    kv.setItem(
      STORAGE_KEY,
      JSON.stringify({
        schema: 1,
        daily: { '0': { dayKey: LAUNCH_DAY, first: 4, best: 9, attempts: 2 } },
      }),
    );
    expect(new Store(kv).daily(1)).toMatchObject({ best: 9, attempts: 2 });
  });

  it('repairs corrupt data', () => {
    const kv = new MemoryKV();
    kv.setItem(STORAGE_KEY, '{not json');
    expect(new Store(kv).settings.controls).toBe('swipe');
    expect(
      migrate({ schema: 1, settings: { controls: 'weird', muted: 'yes' } }).settings,
    ).toMatchObject({
      controls: 'swipe',
      muted: false,
    });
    expect(migrate({ schema: 99 }).best).toEqual({});
  });
});
