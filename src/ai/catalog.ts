/**
 * Names and one-line descriptions of the baseline agents, with no agent code,
 * so menus can list them without loading the agents. The agents themselves
 * register in src/ai/baselines.
 */
export interface AgentInfo {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
}

/** Strongest first. Ids are frozen: a behaviour change bumps the version. */
export const BASELINE_INFO: readonly AgentInfo[] = [
  {
    id: 'hamiltonian@1',
    label: 'Hamiltonian',
    summary: 'Follows one cycle through every cell. Always wins on even boards, slowly.',
  },
  {
    id: 'survival@1',
    label: 'Survival',
    summary: 'Eats only when it can still reach its tail afterwards; otherwise follows its tail.',
  },
  {
    id: 'greedy-bfs@1',
    label: 'Greedy',
    summary: 'Takes the shortest path to the food, with its body as fixed walls.',
  },
  {
    id: 'random-safe@1',
    label: 'Random safe',
    summary: 'Picks at random among moves that do not crash next tick.',
  },
  {
    id: 'random@1',
    label: 'Random',
    summary: 'Picks any non-reverse move at random. The floor.',
  },
];

export function agentInfo(id: string): AgentInfo | undefined {
  return BASELINE_INFO.find((a) => a.id === id);
}

/**
 * Whether an agent can play a board, without loading agent code (menus use
 * this; the registry gives the same answers). Hamiltonian needs an even
 * number of cells, and in Arcade no fog or portals.
 */
export function agentPlays(
  id: string,
  width: number,
  height: number,
  mods?: { readonly fog: boolean; readonly portals: boolean },
): boolean {
  if (id !== 'hamiltonian@1') return true;
  if ((width * height) % 2 !== 0) return false;
  return !mods || (!mods.fog && !mods.portals);
}

/** Boards offered on the Watch AI screen. 30x30 is left out until it reads well on a phone. */
export const WATCH_BOARDS = [20, 10] as const;

/** The agent the Watch AI screen starts on. */
export const DEFAULT_WATCH_AGENT = 'survival@1';

/**
 * Bump to make every device check its saved runs for AI runs again (see
 * src/ai/audit.ts). 1: AI runs saved as bests by the Watch AI bug in 1.1.0.
 */
export const AI_AUDIT_VERSION = 1;
