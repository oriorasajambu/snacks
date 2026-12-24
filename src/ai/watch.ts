import { capFor, runGame, stallLimitFor } from '.';
import type { RunResult } from '.';
import { agents } from './baselines';
import type { GameConfig } from '../engine';

/**
 * Plays one AI run with the benchmark's limits, so what the Watch AI screen
 * shows is exactly what the benchmark scores for the same agent and seed.
 */
export function playAiRun(agentId: string, config: GameConfig): RunResult {
  return runGame(config, agents.create(agentId), {
    agentId,
    stallLimit: stallLimitFor(config.width, config.height),
    maxTicks: capFor(config.width, config.height),
  });
}
