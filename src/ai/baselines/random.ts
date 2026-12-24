import type { Dir } from '../../engine';
import { createRng, nextInt } from '../../rng';
import type { RngState } from '../../rng';
import type { Action, Agent, Observation, RunContext } from '..';
import { candidates, safeMoves } from './grid';

/**
 * Picks uniformly at random. `random@1` picks any of the 3 non-reverse moves
 * and sets the true floor. `random-safe@1` picks only among moves that don't
 * end the run next tick, falling back to any move when none is safe.
 */
export class RandomAgent implements Agent {
  private rng: RngState = createRng(0);

  constructor(private readonly safe: boolean) {}

  reset(ctx: RunContext): void {
    this.rng = createRng(ctx.agentSeed);
  }

  act(obs: Observation): Action {
    let pool: readonly Dir[] = this.safe ? safeMoves(obs) : [];
    if (pool.length === 0) pool = candidates(obs);
    const [i, next] = nextInt(this.rng, pool.length);
    this.rng = next;
    return pool[i] as Dir;
  }
}
