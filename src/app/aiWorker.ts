/// <reference lib="webworker" />
// Plays a whole AI run off the main thread, then hands back the replay.
import { playAiRun } from '../ai/watch';
import type { GameConfig } from '../engine';

export interface AiRequest {
  readonly agentId: string;
  readonly config: GameConfig;
}

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const r = playAiRun(e.data.agentId, e.data.config);
  self.postMessage({ replay: r.replay, outcome: r.outcome, error: r.error });
};
