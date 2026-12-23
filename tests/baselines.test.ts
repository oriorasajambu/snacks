import { describe, expect, it } from 'vitest';
import { observe, runGame } from '../src/ai';
import type { Agent, Observation } from '../src/ai';
import { agents, BASELINE_IDS, GreedyBfsAgent } from '../src/ai/baselines';
import { isDeadly, safeMoves } from '../src/ai/baselines/grid';
import { buildCycle, hasHamiltonianCycle } from '../src/ai/baselines/hamiltonian';
import { freeTimes, timedSearch } from '../src/ai/baselines/survival';
import { createGame, isOver, step } from '../src/engine';
import type { Cell, Dir, GameConfig } from '../src/engine';
import { verify } from '../src/replay';

const cfg = (seed: number, w = 10, h = w): GameConfig => ({
  width: w,
  height: h,
  preset: 'normal',
  seed,
});

const run = (id: string, config: GameConfig, stallLimit = 2 * config.width * config.height) =>
  runGame(config, agents.create(id), { agentId: id, stallLimit, maxTicks: 1_000_000 });

/** A hand-made observation; the snake is head first. */
function obsOf(
  width: number,
  height: number,
  snake: Cell[],
  dir: Dir,
  food: Cell | null,
): Observation {
  return { width, height, snake, dir, food, tick: 10, score: 0, status: 'playing' };
}

/** Wraps an agent and fails the run if it ever picks a deadly move while a safe one exists. */
function careful(inner: Agent): Agent & { slips: number } {
  const wrapped = {
    slips: 0,
    reset: inner.reset?.bind(inner),
    act(obs: Observation): Dir {
      const d = inner.act(obs);
      if (obs.status === 'playing' && safeMoves(obs).length > 0 && isDeadly(obs, d))
        wrapped.slips++;
      return d;
    },
  };
  return wrapped;
}

describe('registry of baselines', () => {
  it('lists the five frozen ids, strongest first', () => {
    expect(agents.list().map((e) => e.id)).toEqual([...BASELINE_IDS]);
    expect(BASELINE_IDS).toEqual([
      'hamiltonian@1',
      'survival@1',
      'greedy-bfs@1',
      'random-safe@1',
      'random@1',
    ]);
  });

  it('marks boards with an odd number of cells as unsupported by Hamiltonian', () => {
    expect(agents.supports('hamiltonian@1', 15, 15)).toBe(false);
    expect(agents.supports('hamiltonian@1', 20, 20)).toBe(true);
    expect(agents.supports('survival@1', 15, 15)).toBe(true);
  });
});

describe('exact results (any change to an agent must bump its version)', () => {
  // [agent, seed, outcome, score, ticks] on 10x10 with the benchmark's limits.
  const golden: [string, number, string, number, number][] = [
    ['survival@1', 0, 'won', 97, 1741],
    ['survival@1', 1, 'won', 97, 1761],
    ['survival@1', 2, 'won', 97, 1522],
    ['greedy-bfs@1', 0, 'dead-self', 22, 169],
    ['greedy-bfs@1', 1, 'dead-wall', 37, 313],
    ['greedy-bfs@1', 2, 'dead-self', 18, 171],
    ['random-safe@1', 0, 'dead-self', 2, 159],
    ['random-safe@1', 1, 'dead-self', 7, 639],
    ['random-safe@1', 2, 'stalled', 1, 360],
    ['random@1', 0, 'dead-wall', 0, 25],
    ['random@1', 1, 'dead-wall', 0, 36],
    ['random@1', 2, 'dead-wall', 0, 34],
  ];
  it.each(golden)('%s on seed %i', (id, seed, outcome, score, ticks) => {
    const r = runGame(cfg(seed), agents.create(id), {
      agentId: id,
      stallLimit: 200,
      maxTicks: 5_000,
    });
    expect([r.outcome, r.score, r.ticks]).toEqual([outcome, score, ticks]);
    expect(verify(r.replay)).toBe(true);
  });

  it('gives the same results whatever order games are played in, on one agent instance', () => {
    for (const id of BASELINE_IDS) {
      const agent = agents.create(id);
      const seeds = [3, 1, 4, 1, 5];
      const forward = seeds.map((s) => runGame(cfg(s), agent, { agentId: id, maxTicks: 3000 }));
      const backward = [...seeds]
        .reverse()
        .map((s) => runGame(cfg(s), agent, { agentId: id, maxTicks: 3000 }))
        .reverse();
      expect(backward.map((r) => [r.score, r.ticks])).toEqual(
        forward.map((r) => [r.score, r.ticks]),
      );
    }
  });
});

describe('random agents', () => {
  it('repeat their moves for the same game and differ between agents', () => {
    const a = run('random-safe@1', cfg(9));
    const b = run('random-safe@1', cfg(9));
    expect(b.replay.inputs).toEqual(a.replay.inputs);
    const c = runGame(cfg(9), agents.create('random-safe@1'), { agentId: 'random-safe@2' });
    expect(c.replay.inputs).not.toEqual(a.replay.inputs);
  });

  it('random-safe never picks a deadly move while a safe one exists', () => {
    for (let seed = 0; seed < 40; seed++) {
      const agent = careful(agents.create('random-safe@1'));
      runGame(cfg(seed, 8), agent, { agentId: 'random-safe@1', stallLimit: 128 });
      expect(agent.slips).toBe(0);
    }
  });

  it('random sets the floor', () => {
    let total = 0;
    for (let seed = 0; seed < 40; seed++) total += run('random@1', cfg(seed, 20)).score;
    expect(total / 40).toBeLessThan(1.5);
  });
});

describe('greedy-bfs@1', () => {
  it('breaks ties straight, then right, then left', () => {
    // Heading up, body straight below; the food is behind the tail, 4 moves away going either side.
    const snake = [
      { x: 3, y: 3 },
      { x: 3, y: 4 },
      { x: 3, y: 5 },
    ];
    const obs = obsOf(7, 7, snake, 0, { x: 3, y: 6 });
    expect(new GreedyBfsAgent().act(obs)).toBe(1); // right beats left
    // Food ahead and to the right, equally far by going straight or right: straight wins.
    const ahead = obsOf(7, 7, snake, 0, { x: 5, y: 1 });
    expect(new GreedyBfsAgent().act(ahead)).toBe(0);
  });

  it('takes the shortest path when there is one', () => {
    const snake = [
      { x: 3, y: 3 },
      { x: 2, y: 3 },
      { x: 1, y: 3 },
    ];
    expect(new GreedyBfsAgent().act(obsOf(7, 7, snake, 1, { x: 3, y: 0 }))).toBe(0);
    expect(new GreedyBfsAgent().act(obsOf(7, 7, snake, 1, { x: 3, y: 6 }))).toBe(2);
  });

  it('goes for room when the food is walled off', () => {
    // 5x3 board: the body walls the food into the top-right corner.
    //  . . . B F
    //  . . . B .      head at (2,2) heading left... the food at (4,0) is cut off by the column at x=3.
    //  . . H B .
    const snake = [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 3, y: 1 },
      { x: 3, y: 0 },
      { x: 2, y: 0 },
    ];
    const obs = obsOf(5, 3, snake, 3, { x: 4, y: 0 });
    const d = new GreedyBfsAgent().act(obs);
    expect(isDeadly(obs, d)).toBe(false);
  });

  it('never picks a deadly move while a safe one exists', () => {
    for (let seed = 0; seed < 30; seed++) {
      const agent = careful(agents.create('greedy-bfs@1'));
      runGame(cfg(seed, 12), agent, { agentId: 'greedy-bfs@1' });
      expect(agent.slips).toBe(0);
    }
  });
});

describe('survival@1', () => {
  it('knows the body frees up as the tail moves', () => {
    // 4x2 board. Snake of 5 (head first): (1,1) (1,0) (2,0) (3,0) (3,1).
    //   . B B B
    //   . H . T
    const snake = [
      { x: 1, y: 1 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 1 },
    ];
    const free = freeTimes(4, 2, snake);
    expect(Array.from(free)).toEqual([0, 4, 3, 2, 0, 5, 0, 1]);
    const { dist } = timedSearch(4, 2, free, snake[0]!);
    expect(dist[1 * 4 + 3]).toBe(2); // into the tail's cell on move 2
    expect(dist[0 * 4 + 3]).toBe(3); // the cell the tail is about to leave next
    expect(dist[0 * 4 + 2]).toBe(4); // reachable only because the body moved on
    expect(dist[0 * 4 + 1]).toBe(5); // the neck's cell, the long way round
    expect(dist[0 * 4 + 0]).toBe(2);
  });

  it('never picks a deadly move while a safe one exists', () => {
    for (let seed = 0; seed < 12; seed++) {
      const agent = careful(agents.create('survival@1'));
      runGame(cfg(seed, 8), agent, { agentId: 'survival@1', stallLimit: 128 });
      expect(agent.slips).toBe(0);
    }
  });

  it('almost never eats its way into a spot where it cannot reach its tail', () => {
    // Counts foods after which the head can no longer reach the tail. Greedy
    // does this often; Survival only through its last-resort fallback.
    const trapRate = (id: string): number => {
      let eats = 0;
      let traps = 0;
      for (let seed = 0; seed < 20; seed++) {
        const agent = agents.create(id);
        agent.reset?.({ width: 8, height: 8, agentId: id, agentSeed: seed });
        let s = createGame(cfg(seed, 8));
        for (let t = 0; t < 5000 && !isOver(s); t++) {
          const next = step(s, agent.act(observe(s))).state;
          if (next.score > s.score && next.status === 'playing') {
            eats++;
            const tail = next.snake[next.snake.length - 1]!;
            const { dist } = timedSearch(8, 8, freeTimes(8, 8, next.snake), next.snake[0]!);
            if (!(dist[tail.y * 8 + tail.x]! > 0)) traps++;
          }
          s = next;
        }
      }
      return traps / eats;
    };
    const survival = trapRate('survival@1');
    expect(survival).toBeLessThan(0.01);
    expect(trapRate('greedy-bfs@1')).toBeGreaterThan(survival * 5);
  });

  it('fills small boards far better than greedy', () => {
    let survival = 0;
    let greedy = 0;
    for (let seed = 0; seed < 10; seed++) {
      survival += run('survival@1', cfg(seed)).score;
      greedy += run('greedy-bfs@1', cfg(seed)).score;
    }
    expect(survival).toBeGreaterThan(greedy * 2);
  });
});

describe('hamiltonian@1', () => {
  it('fills every even square board, including the ones the test agent dies on', () => {
    for (let s = 4; s <= 30; s += 2) {
      const r = run('hamiltonian@1', cfg(7, s));
      expect([s, r.outcome, r.score]).toEqual([s, 'won', s * s - 3]);
    }
  });

  it('fills boards with an odd side by turning the cycle on its side', () => {
    for (const [w, h] of [
      [6, 5],
      [5, 6],
      [8, 3],
      [3, 8],
      [12, 9],
    ] as const) {
      const r = run('hamiltonian@1', cfg(7, w, h));
      expect([w, h, r.outcome]).toEqual([w, h, 'won']);
    }
  });

  it('ends as an error on a board with no cycle', () => {
    expect(hasHamiltonianCycle(5, 5)).toBe(false);
    const r = run('hamiltonian@1', cfg(1, 5));
    expect(r.outcome).toBe('error');
    expect(r.error?.message).toMatch(/no Hamiltonian cycle/);
  });

  it('builds a cycle that visits every cell once', () => {
    for (const [w, h] of [
      [4, 4],
      [10, 7],
      [7, 10],
      [20, 20],
    ] as const) {
      const next = buildCycle(w, h);
      const seen = new Set<number>();
      let i = 0;
      do {
        seen.add(i);
        const j = next[i]!;
        const dx = Math.abs((j % w) - (i % w));
        const dy = Math.abs(Math.floor(j / w) - Math.floor(i / w));
        expect(dx + dy).toBe(1);
        i = j;
      } while (i !== 0);
      expect(seen.size).toBe(w * h);
    }
  });

  it('starts along the snake, never into the neck', () => {
    for (const s of [6, 10, 30]) {
      const obs = observe(createGame(cfg(1, s)));
      const d = agents.create('hamiltonian@1').act(obs);
      expect(d).not.toBe(3);
    }
  });
});
