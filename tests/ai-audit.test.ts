import { describe, expect, it } from 'vitest';
import { runGame } from '../src/ai';
import { findAiRuns, matchingBaseline } from '../src/ai/audit';
import { BASELINE_IDS } from '../src/ai/baselines';
import { AI_AUDIT_VERSION } from '../src/ai/catalog';
import { GreedyAgent } from '../src/ai/examples/greedy';
import { playAiRun } from '../src/ai/watch';
import type { GameConfig } from '../src/engine';
import { migrate, Store } from '../src/storage/store';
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

const cfg = (seed: number, size = 10): GameConfig => ({
  width: size,
  height: size,
  preset: 'normal',
  seed,
});

/** A run that plays like a person: the test-only greedy agent, which no baseline matches. */
const playerRun = (seed: number) => runGame(cfg(seed), new GreedyAgent()).replay;

describe('spotting AI runs', () => {
  it('matches every baseline on its own run', () => {
    for (const id of BASELINE_IDS) {
      // A seed where every agent eats and lasts long enough to be checked.
      const run = playAiRun(id, cfg(id.startsWith('random') ? 11 : 5)).replay;
      if (run.score >= 1 && run.ticks >= 30) expect(matchingBaseline(run)).toBe(id);
    }
  });

  it('never matches a player run', () => {
    for (let seed = 0; seed < 10; seed++) expect(matchingBaseline(playerRun(seed))).toBeNull();
  });

  it('never calls a very short run an AI run, even if a random agent played it', () => {
    for (let seed = 0; seed < 40; seed++) {
      const run = playAiRun('random@1', cfg(seed)).replay;
      if (run.ticks < 30 || run.score < 1) expect(matchingBaseline(run)).toBeNull();
    }
    // A player who crashes straight into the wall.
    const crash = runGame(cfg(1), { act: () => 0 }).replay;
    expect(matchingBaseline(crash)).toBeNull();
  });

  it('needs the same moves, not just the same score', () => {
    const ai = playAiRun('greedy-bfs@1', cfg(8)).replay;
    const changed = { ...ai, inputs: ai.inputs.slice(0, -1) };
    expect(matchingBaseline(changed)).toBeNull();
    expect(matchingBaseline({ ...ai, engine: 999 })).toBeNull();
  });

  it('picks out the AI runs from a list', () => {
    const items = [
      { id: 'best:normal:10x10', replay: playAiRun('survival@1', cfg(2)).replay },
      { id: 'best:normal:20x20', replay: playerRun(3) },
      { id: 'daily:2', replay: playAiRun('greedy-bfs@1', cfg(4)).replay },
    ];
    expect(findAiRuns(items)).toEqual(['best:normal:10x10', 'daily:2']);
  });
});

describe('removing AI runs from saved data', () => {
  it('removes AI bests, keeps the player bests, and only checks once', () => {
    const kv = new MemoryKV();
    const store = new Store(kv);
    expect(store.aiAudit).toBe(0);
    const ai = playAiRun('greedy-bfs@1', cfg(4)).replay;
    const mine = runGame({ ...cfg(6), width: 20, height: 20 }, new GreedyAgent()).replay;
    store.recordRun(ai, new Date());
    store.recordRun(mine, new Date());
    const items = store.auditItems();
    expect(items.map((i) => i.id).sort()).toEqual(['best:normal:10x10', 'best:normal:20x20']);
    const removed = store.removeAiRuns(findAiRuns(items), AI_AUDIT_VERSION);
    expect(removed).toBe(1);
    const again = new Store(kv);
    expect(again.best('normal', 10, 10)).toBe(0);
    expect(again.best('normal', 20, 20)).toBe(mine.score);
    expect(again.aiAudit).toBe(AI_AUDIT_VERSION);
  });

  it('drops a daily the AI alone played, and falls back to the first try otherwise', () => {
    const store = new Store(new MemoryKV());
    const ai = playAiRun('survival@1', cfg(9)).replay;
    store.recordDaily(1, '2026-12-23', ai);
    const mine = playerRun(1);
    store.recordDaily(2, '2026-12-24', { ...mine, score: 3 });
    store.recordDaily(2, '2026-12-24', ai); // the AI run beat the first try
    expect(store.daily(2)?.best).toBe(ai.score);
    store.removeAiRuns(['daily:1', 'daily:2'], AI_AUDIT_VERSION);
    expect(store.daily(1)).toBeNull();
    expect(store.daily(2)).toMatchObject({ best: 3, first: 3, attempts: 1 });
    expect(store.dailyReplay(2)).toBeNull();
  });

  it('keeps the check across saves and starts at 0 for older data', () => {
    expect(migrate({ schema: 1 }).aiAudit).toBe(0);
    expect(migrate({ schema: 1, aiAudit: 1 }).aiAudit).toBe(1);
  });
});
