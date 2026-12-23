import { createGame, ENGINE_VERSION, isDir, isOver, step, validateConfig } from '../engine';
import type { Dir, GameConfig, GameEvent, GameState, PresetId } from '../engine';

export const REPLAY_FORMAT_VERSION = 1;

/** A tick and the direction fed to the engine on that tick. */
export type ReplayInput = readonly [tick: number, dir: Dir];

/**
 * A run, stored as its seed and the inputs that changed something. Re-running
 * the engine from the seed with these inputs reproduces the run exactly.
 */
export interface Replay {
  readonly v: number;
  readonly engine: number;
  readonly config: GameConfig;
  readonly inputs: readonly ReplayInput[];
  /** Ticks played when the run ended. */
  readonly ticks: number;
  readonly score: number;
  readonly status: 'dead' | 'won' | 'playing';
}

/**
 * Wraps the engine and keeps the inputs that mattered: the one that started
 * the run and every one that changed direction. Ignored inputs (same
 * direction, reverse) are dropped since they change nothing.
 */
export class Recorder {
  private readonly inputs: ReplayInput[] = [];
  private current: GameState;

  constructor(config: GameConfig) {
    this.current = createGame(config);
  }

  get state(): GameState {
    return this.current;
  }

  step(input: Dir | null): { state: GameState; events: readonly GameEvent[] } {
    const before = this.current;
    const result = step(before, input);
    if (input !== null) {
      const started = before.status === 'ready' && result.state.status !== 'ready';
      const turned = result.state.dir !== before.dir;
      // A replay input is keyed by the tick on which it is applied.
      if (started || turned) this.inputs.push([before.tick, input]);
    }
    this.current = result.state;
    return result;
  }

  toReplay(): Replay {
    const s = this.current;
    return {
      v: REPLAY_FORMAT_VERSION,
      engine: ENGINE_VERSION,
      config: s.config,
      inputs: this.inputs.slice(),
      ticks: s.tick,
      score: s.score,
      status: s.status === 'ready' ? 'playing' : s.status,
    };
  }
}

/** True when this replay can be played by the current engine. */
export function isPlayable(replay: Replay): boolean {
  return replay.engine === ENGINE_VERSION && replay.v === REPLAY_FORMAT_VERSION;
}

/**
 * Steps through a replay one tick at a time. `next()` returns null once the
 * recorded run is over.
 */
export class ReplayPlayer {
  private state: GameState;
  private cursor = 0;
  private started = false;

  constructor(readonly replay: Replay) {
    if (!isPlayable(replay)) {
      throw new Error(`replay needs engine v${replay.engine}; this is v${ENGINE_VERSION}`);
    }
    this.state = createGame(replay.config);
  }

  get current(): GameState {
    return this.state;
  }

  get done(): boolean {
    return isOver(this.state) || (this.started && this.state.tick >= this.replay.ticks);
  }

  next(): { state: GameState; events: readonly GameEvent[] } | null {
    if (this.done) return null;
    let input: Dir | null = null;
    const pending = this.replay.inputs[this.cursor];
    if (pending && pending[0] === this.state.tick) {
      input = pending[1];
      this.cursor++;
    }
    const result = step(this.state, input);
    if (result.state.status !== 'ready') this.started = true;
    else if (result.state === this.state) {
      // A replay that never starts would loop forever.
      throw new Error('replay does not start the run');
    }
    this.state = result.state;
    return result;
  }

  /** Runs forward until the given tick (or the end). */
  seek(tick: number): GameState {
    while (!this.done && (this.state.tick < tick || this.state.status === 'ready')) {
      this.next();
    }
    return this.state;
  }
}

/** Plays a whole replay and returns the final state. */
export function playToEnd(replay: Replay): GameState {
  const player = new ReplayPlayer(replay);
  while (player.next()) {
    /* keep going */
  }
  return player.current;
}

/** Checks that a replay reproduces its recorded score and tick count. */
export function verify(replay: Replay): boolean {
  const end = playToEnd(replay);
  return end.score === replay.score && end.tick === replay.ticks;
}

export function encodeReplay(replay: Replay): string {
  return JSON.stringify(replay);
}

const PRESETS: readonly PresetId[] = ['chill', 'normal', 'frenzy'];

/** Parses and validates a replay. Throws on anything malformed. */
export function decodeReplay(text: string): Replay {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null) throw new Error('replay: not an object');
  const r = raw as Record<string, unknown>;
  const cfg = r.config as Record<string, unknown> | undefined;
  if (!cfg || typeof cfg !== 'object') throw new Error('replay: missing config');
  const config: GameConfig = {
    width: Number(cfg.width),
    height: Number(cfg.height),
    preset: cfg.preset as PresetId,
    seed: Number(cfg.seed),
  };
  if (!PRESETS.includes(config.preset)) throw new Error('replay: bad preset');
  validateConfig(config);
  if (!Array.isArray(r.inputs)) throw new Error('replay: missing inputs');
  let lastTick = -1;
  const inputs: ReplayInput[] = r.inputs.map((pair: unknown) => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error('replay: bad input');
    const [t, d] = pair as [unknown, unknown];
    if (typeof t !== 'number' || !Number.isInteger(t) || t <= lastTick || !isDir(d)) {
      throw new Error('replay: bad input');
    }
    lastTick = t;
    return [t, d] as const;
  });
  const status = r.status === 'won' || r.status === 'playing' ? r.status : 'dead';
  return {
    v: Number(r.v),
    engine: Number(r.engine),
    config,
    inputs,
    ticks: Number(r.ticks),
    score: Number(r.score),
    status,
  };
}
