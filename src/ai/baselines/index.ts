import { AgentRegistry } from '../registry';
import { GreedyBfsAgent } from './greedy-bfs';
import { HamiltonianBaseline, hasHamiltonianCycle } from './hamiltonian';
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

export function registerBaselines(registry: AgentRegistry): AgentRegistry {
  return registry
    .register({
      id: 'hamiltonian@1',
      label: 'Hamiltonian',
      summary: 'Follows one cycle through every cell. Always wins on even boards, slowly.',
      create: () => new HamiltonianBaseline(),
      supports: hasHamiltonianCycle,
    })
    .register({
      id: 'survival@1',
      label: 'Survival',
      summary: 'Eats only when it can still reach its tail afterwards; otherwise follows its tail.',
      create: () => new SurvivalAgent(),
    })
    .register({
      id: 'greedy-bfs@1',
      label: 'Greedy',
      summary: 'Takes the shortest path to the food, with its body as fixed walls.',
      create: () => new GreedyBfsAgent(),
    })
    .register({
      id: 'random-safe@1',
      label: 'Random safe',
      summary: 'Picks at random among moves that do not crash next tick.',
      create: () => new RandomAgent(true),
    })
    .register({
      id: 'random@1',
      label: 'Random',
      summary: 'Picks any non-reverse move at random. The floor.',
      create: () => new RandomAgent(false),
    });
}

/** Every agent the game and the benchmark know about. */
export const agents = registerBaselines(new AgentRegistry());
