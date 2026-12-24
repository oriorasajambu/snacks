import type { Action, Agent, Observation, RunContext } from '..';
import { opposite } from '../../engine';
import { BASELINE_INFO } from '../catalog';
import { AgentRegistry } from '../registry';
import { GreedyBfsAgent } from './greedy-bfs';
import { HamiltonianBaseline, hasHamiltonianCycle, supportsArcade } from './hamiltonian';
import { RandomAgent } from './random';
import { SurvivalAgent } from './survival';

export { GreedyBfsAgent } from './greedy-bfs';
export { HamiltonianBaseline } from './hamiltonian';
export { RandomAgent } from './random';
export { SurvivalAgent } from './survival';

/** The v1.1.0 baselines, strongest first. Their ids are frozen: a behaviour change bumps the version. */
export const BASELINE_IDS = [
  'hamiltonian@1',
  'survival@1',
  'greedy-bfs@1',
  'random-safe@1',
  'random@1',
] as const;

export type BaselineId = (typeof BASELINE_IDS)[number];

const FACTORIES: Readonly<Record<BaselineId, () => Agent>> = {
  'hamiltonian@1': () => new HamiltonianBaseline(),
  'survival@1': () => new SurvivalAgent(),
  'greedy-bfs@1': () => new GreedyBfsAgent(),
  'random-safe@1': () => new RandomAgent(true),
  'random@1': () => new RandomAgent(false),
};

/**
 * Wraps a baseline for Arcade's black mushroom: the engine flips every
 * direction while it's on, so the agent's choice is flipped back first.
 * Classic observations have no effects, so Classic play is untouched.
 */
export function mushroomAware(inner: Agent): Agent {
  return {
    act(obs: Observation): Action {
      const d = inner.act(obs);
      return (obs.arcade?.effects.mushroom ?? 0) > 0 ? opposite(d) : d;
    },
    ...(inner.reset ? { reset: (ctx: RunContext) => inner.reset?.(ctx) } : {}),
  };
}

export function registerBaselines(registry: AgentRegistry): AgentRegistry {
  for (const info of BASELINE_INFO) {
    const id = info.id as BaselineId;
    const make = FACTORIES[id];
    registry.register({
      ...info,
      create: () => mushroomAware(make()),
      ...(id === 'hamiltonian@1'
        ? { supports: hasHamiltonianCycle, supportsMods: supportsArcade }
        : {}),
    });
  }
  return registry;
}

/** Every agent the game and the benchmark know about. */
export const agents = registerBaselines(new AgentRegistry());
