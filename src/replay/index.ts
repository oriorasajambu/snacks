import {
  ARCADE_RULES,
  createGame,
  ENGINE_VERSION,
  isDir,
  isOver,
  step,
  validateConfig,
} from '../engine';
import type { Dir, GameConfig, GameEvent, GameState, Mods, PresetId } from '../engine';

/** Classic replays. Their bytes never change. */
export const REPLAY_FORMAT_VERSION = 1;
/** Arcade replays: `config.mods` and dash inputs. */
export const ARCADE_REPLAY_FORMAT_VERSION = 2;

/** Input codes 0..3 are directions as pressed; Arcade adds dash down and up. */
export const DASH_DOWN = 4;
export const DASH_UP = 5;
export type InputCode = Dir | typeof DASH_DOWN | typeof DASH_UP;

/**
 * A tick and the input fed to the engine on that tick. Classic replays hold
 * directions only. In Arcade a tick may hold a dash change and a direction.
 */
export type ReplayInput = readonly [tick: number, code: InputCode];

export function isInputCode(v: unknown, arcade: boolean): v is InputCode {
  return isDir(v) || (arcade && (v === DASH_DOWN || v === DASH_UP));
}

/** The replay format a config is written in. */
export function formatFor(config: GameConfig): number {
  return config.mods ? ARCADE_REPLAY_FORMAT_VERSION : REPLAY_FORMAT_VERSION;
}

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
  private held = false;

  constructor(config: GameConfig) {
    this.current = createGame(config);
  }

  get state(): GameState {
    return this.current;
  }

  /**
   * `dashHeld` is Arcade's dash button (ignored by Classic). Every change of
   * it is kept, even when it does nothing, so a replay feeds the engine the
   * same button state on every tick.
   */
  step(input: Dir | null, dashHeld = false): { state: GameState; events: readonly GameEvent[] } {
    const before = this.current;
    // Only an Arcade run with the dash switch on records the button.
    const held = before.config.mods?.dash === true && dashHeld;
    if (held !== this.held) {
      this.inputs.push([before.tick, held ? DASH_DOWN : DASH_UP]);
      this.held = held;
    }
    const result = step(before, input, held);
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
      v: formatFor(s.config),
      engine: ENGINE_VERSION,
      config: s.config,
      inputs: this.inputs.slice(),
      ticks: s.tick,
      score: s.score,
      status: s.status === 'ready' ? 'playing' : s.status,
    };
  }
}

/** True when this replay can be played by the current engine and Arcade rules. */
export function isPlayable(replay: Replay): boolean {
  if (replay.engine !== ENGINE_VERSION) return false;
  const mods = replay.config.mods;
  if (!mods) return replay.v === REPLAY_FORMAT_VERSION;
  return replay.v === ARCADE_REPLAY_FORMAT_VERSION && mods.v === ARCADE_RULES;
}

/**
 * Steps through a replay one tick at a time. `next()` returns null once the
 * recorded run is over.
 */
export class ReplayPlayer {
  private state: GameState;
  private cursor = 0;
  private started = false;
  private held = false;

  constructor(readonly replay: Replay) {
    if (!isPlayable(replay)) {
      const mods = replay.config.mods;
      throw new Error(
        mods && mods.v !== ARCADE_RULES
          ? `replay needs Arcade rules v${mods.v}; this is v${ARCADE_RULES}`
          : `replay needs engine v${replay.engine}; this is v${ENGINE_VERSION}`,
      );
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
    for (;;) {
      const pending = this.replay.inputs[this.cursor];
      if (!pending || pending[0] !== this.state.tick) break;
      const code = pending[1];
      if (code === DASH_DOWN) this.held = true;
      else if (code === DASH_UP) this.held = false;
      else input = code;
      this.cursor++;
    }
    const result = step(this.state, input, this.held);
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

function decodeMods(raw: unknown): Mods | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null) throw new Error('replay: bad mods');
  const m = raw as Record<string, unknown>;
  return {
    v: Number(m.v),
    powerups: m.powerups === true,
    dash: m.dash === true,
    maze: m.maze === true,
    fog: m.fog === true,
    portals: m.portals === true,
  };
}

/**
 * Checks a replay's inputs. Classic: one direction per tick, ticks rising.
 * Arcade: ticks never go back, and a tick holds at most one direction and
 * one dash change.
 */
export function checkInputs(raw: readonly unknown[], arcade: boolean): ReplayInput[] {
  let lastTick = -1;
  let dirAt = -1;
  let dashAt = -1;
  return raw.map((pair: unknown) => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error('replay: bad input');
    const [t, code] = pair as [unknown, unknown];
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 0 || !isInputCode(code, arcade)) {
      throw new Error('replay: bad input');
    }
    if (arcade ? t < lastTick : t <= lastTick) throw new Error('replay: bad input');
    if (isDir(code)) {
      if (t === dirAt) throw new Error('replay: bad input');
      dirAt = t;
    } else {
      if (t === dashAt) throw new Error('replay: bad input');
      dashAt = t;
    }
    lastTick = t;
    return [t, code] as const;
  });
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
  const mods = decodeMods(cfg.mods);
  const config: GameConfig = {
    width: Number(cfg.width),
    height: Number(cfg.height),
    preset: cfg.preset as PresetId,
    seed: Number(cfg.seed),
    ...(mods ? { mods } : {}),
  };
  if (!PRESETS.includes(config.preset)) throw new Error('replay: bad preset');
  validateConfig(config);
  if (!Array.isArray(r.inputs)) throw new Error('replay: missing inputs');
  const inputs = checkInputs(r.inputs as unknown[], mods !== undefined);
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
