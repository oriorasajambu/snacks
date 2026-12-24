import type { Agent } from '.';
import type { Mods } from '../engine';

/**
 * Agent ids carry a version, so a result never sits under changed code:
 * `name@N` for hand-written agents (`greedy-bfs@1`), and later
 * `model:<name>@<hash>` for trained ones.
 */
export const AGENT_ID = /^(?:[a-z][a-z0-9-]*@[1-9][0-9]*|model:[A-Za-z0-9._-]+@[0-9a-f]{8})$/;

export interface AgentEntry {
  readonly id: string;
  /** A short name for menus, like "Survival". */
  readonly label: string;
  /** One line on what the agent does. */
  readonly summary: string;
  /** Makes a fresh agent. Each run gets its own, so no state leaks between runs. */
  readonly create: () => Agent;
  /** Boards the agent can't play, like a Hamiltonian cycle on an odd number of cells. */
  readonly supports?: (width: number, height: number) => boolean;
  /** Arcade switches the agent can't play with (all can, unless this says no). */
  readonly supportsMods?: (mods: Mods) => boolean;
}

/** A list of agents by id. The benchmark and the Watch AI screen both read one. */
export class AgentRegistry {
  private readonly entries = new Map<string, AgentEntry>();

  register(entry: AgentEntry): this {
    if (!AGENT_ID.test(entry.id)) throw new Error(`bad agent id "${entry.id}"`);
    if (this.entries.has(entry.id)) throw new Error(`agent "${entry.id}" is already registered`);
    this.entries.set(entry.id, entry);
    return this;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): AgentEntry {
    const entry = this.entries.get(id);
    if (!entry) {
      const known = [...this.entries.keys()].join(', ') || 'none';
      throw new Error(`unknown agent "${id}" (known: ${known})`);
    }
    return entry;
  }

  create(id: string): Agent {
    return this.get(id).create();
  }

  /** Every entry, in the order registered. */
  list(): readonly AgentEntry[] {
    return [...this.entries.values()];
  }

  supports(id: string, width: number, height: number, mods?: Mods): boolean {
    const entry = this.get(id);
    if (entry.supports && !entry.supports(width, height)) return false;
    if (mods && entry.supportsMods && !entry.supportsMods(mods)) return false;
    return true;
  }
}
