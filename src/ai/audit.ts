import { playAiRun } from './watch';
import { agents } from './baselines';
import { ENGINE_VERSION } from '../engine';

export { AI_AUDIT_VERSION } from './catalog';
import type { Replay } from '../replay';

/**
 * The baseline agent that plays exactly this run, or null. Agents are
 * deterministic, so an AI run is matched move for move by replaying each
 * agent on the run's own board and seed; a player's run never matches.
 */
export function matchingBaseline(replay: Replay): string | null {
  if (replay.engine !== ENGINE_VERSION) return null;
  // A very short run (a crash in the first moves) could be played the same way
  // by a person and by a random agent, so it is never called an AI run.
  if (replay.score < 1 || replay.ticks < MIN_TICKS) return null;
  const { width, height } = replay.config;
  for (const entry of agents.list()) {
    if (!agents.supports(entry.id, width, height, replay.config.mods)) continue;
    const r = playAiRun(entry.id, replay.config).replay;
    if (r.ticks !== replay.ticks || r.score !== replay.score) continue;
    if (r.inputs.length !== replay.inputs.length) continue;
    const same = r.inputs.every(([t, d], i) => {
      const other = replay.inputs[i];
      return other !== undefined && other[0] === t && other[1] === d;
    });
    if (same) return entry.id;
  }
  return null;
}

/** Runs shorter than this are never called AI runs. */
export const MIN_TICKS = 30;

export interface AuditItem {
  readonly id: string;
  readonly replay: Replay;
}

/** The ids of the items that are AI runs. */
export function findAiRuns(items: readonly AuditItem[]): string[] {
  return items.filter((item) => matchingBaseline(item.replay) !== null).map((item) => item.id);
}
