import { describe, expect, it } from 'vitest';
import { agents, BASELINE_IDS } from '../src/ai/baselines';
import { agentInfo, BASELINE_INFO, DEFAULT_WATCH_AGENT, WATCH_BOARDS } from '../src/ai/catalog';
import { playAiRun } from '../src/ai/watch';
import { benchConfig, runJob } from '../src/bench/core';
import { FixedLoop, MAX_TICKS_PER_FRAME } from '../src/loop/fixedLoop';
import { verify } from '../src/replay';
import {
  decodeShareCode,
  encodeShareCode,
  packRun,
  ShareLinkError,
  unpackRun,
} from '../src/replay/share';

describe('agent catalogue', () => {
  it('matches the registered baselines, in order, with no agent code', () => {
    expect(BASELINE_INFO.map((a) => a.id)).toEqual([...BASELINE_IDS]);
    for (const info of BASELINE_INFO) {
      const entry = agents.get(info.id);
      expect([entry.label, entry.summary]).toEqual([info.label, info.summary]);
    }
    expect(agentInfo(DEFAULT_WATCH_AGENT)?.label).toBe('Survival');
    expect(agentInfo('nobody@1')).toBeUndefined();
    expect(WATCH_BOARDS).toEqual([20, 10]);
  });
});

describe('AI runs', () => {
  it('play exactly what the benchmark scores for the same agent and seed', () => {
    for (const agentId of ['survival@1', 'greedy-bfs@1', 'random-safe@1']) {
      const job = { set: 'dev' as const, width: 10, height: 10, i: 3, agentId };
      const row = runJob(job);
      const r = playAiRun(agentId, benchConfig(job));
      expect([r.outcome, r.score, r.ticks]).toEqual([row.outcome, row.score, row.ticks]);
      expect(verify(r.replay)).toBe(true);
    }
  });

  it('report an agent that cannot play the board as an error, not a crash', () => {
    const r = playAiRun('hamiltonian@1', { width: 15, height: 15, preset: 'normal', seed: 1 });
    expect(r.outcome).toBe('error');
  });
});

describe('AI share links', () => {
  const run = playAiRun('survival@1', { width: 10, height: 10, preset: 'normal', seed: 77 });

  it('round-trip with the agent id', async () => {
    const shared = { replay: run.replay, mode: { kind: 'ai' as const, agentId: 'survival@1' } };
    const back = await decodeShareCode(await encodeShareCode(shared));
    expect(back.mode).toEqual({ kind: 'ai', agentId: 'survival@1' });
    expect(back.replay.inputs).toEqual(run.replay.inputs);
    expect(verify(back.replay)).toBe(true);
  });

  it('take future model ids', () => {
    const mode = { kind: 'ai' as const, agentId: 'model:cnn-small@0a1b2c3d' };
    expect(unpackRun(packRun({ replay: run.replay, mode })).mode).toEqual(mode);
  });

  it('refuse odd agent ids', () => {
    expect(() =>
      packRun({ replay: run.replay, mode: { kind: 'ai', agentId: 'no spaces <b>' } }),
    ).toThrow(ShareLinkError);
    expect(() =>
      packRun({ replay: run.replay, mode: { kind: 'ai', agentId: 'x'.repeat(65) } }),
    ).toThrow(ShareLinkError);
  });

  it('leave classic and daily links as they were', () => {
    const classic = packRun({ replay: run.replay, mode: { kind: 'classic' } });
    expect(unpackRun(classic).mode).toEqual({ kind: 'classic' });
    const daily = packRun({ replay: run.replay, mode: { kind: 'daily', dayKey: '2026-12-24' } });
    expect(unpackRun(daily).mode).toEqual({ kind: 'daily', dayKey: '2026-12-24' });
  });
});

describe('fast replays', () => {
  it('let a replay run more ticks per frame than live play', () => {
    let ticks = 0;
    const loop = (max?: number) =>
      new FixedLoop({
        tickMs: () => 1,
        tick: () => {
          ticks++;
          return true;
        },
        render: () => {},
        ...(max ? { maxTicksPerFrame: () => max } : {}),
      });
    const live = loop();
    live.start();
    live.frame(0);
    live.frame(16);
    expect(ticks).toBe(MAX_TICKS_PER_FRAME);
    ticks = 0;
    const fast = loop(MAX_TICKS_PER_FRAME * 64);
    fast.start();
    fast.frame(0);
    fast.frame(16);
    expect(ticks).toBe(16);
  });
});
