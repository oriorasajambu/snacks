/// <reference lib="webworker" />
// Off the main thread: plays a whole AI run for Watch AI, or checks saved runs
// for ones an AI played.
import { findAiRuns } from '../ai/audit';
import type { AuditItem } from '../ai/audit';
import { playAiRun } from '../ai/watch';
import type { GameConfig } from '../engine';

export type AiRequest =
  | { readonly type: 'play'; readonly agentId: string; readonly config: GameConfig }
  | { readonly type: 'audit'; readonly items: readonly AuditItem[] };

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const msg = e.data;
  if (msg.type === 'audit') {
    self.postMessage({ type: 'audit', ids: findAiRuns(msg.items) });
    return;
  }
  const r = playAiRun(msg.agentId, msg.config);
  self.postMessage({ type: 'play', replay: r.replay, outcome: r.outcome, error: r.error });
};
