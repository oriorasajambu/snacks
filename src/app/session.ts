import { isOver, nextMoveUs } from '../engine';
import type { Cell, Dir, GameConfig, GameEvent, GameState } from '../engine';
import { tickMs } from '../game/presets';
import { DirectionQueue } from '../input/directionQueue';
import { FixedLoop, MAX_TICKS_PER_FRAME } from '../loop/fixedLoop';
import type { BoardRenderer } from '../render/renderer';
import { CELL } from '../render/renderer';
import { Recorder, ReplayPlayer } from '../replay';
import type { Replay } from '../replay';
import { mix32 } from '../rng';

/** How long the crash slow motion lasts before the run is reported over. */
export const CRASH_MS = 650;
/** Crash slow motion when reduced motion is on. */
export const CRASH_MS_REDUCED = 250;

export interface SessionHooks {
  /** Engine events for sound and HUD, as they happen. */
  onEvents?(events: readonly GameEvent[], state: GameState): void;
  /** Called once the crash animation has played (or right away on a win). */
  onOver?(state: GameState, replay: Replay): void;
}

export interface ReplayOptions {
  readonly replay: Replay;
  /** Tick to start watching from (the engine runs silently up to it). */
  readonly fromTick?: number;
  /** Playback speed multiplier. */
  readonly speed?: number;
}

/** Where states come from: the player's inputs, or a recorded replay. */
interface Source {
  readonly state: GameState;
  step(
    input: Dir | null,
    dashHeld?: boolean,
  ): { state: GameState; events: readonly GameEvent[] } | null;
  toReplay(): Replay;
}

/**
 * How long the next tick lasts on screen, in ms at 1x. Classic: the preset's
 * speed. Arcade: the engine's own move length, so the game clock and the wall
 * clock agree.
 */
export function screenTickMs(state: GameState, dashHeld = false): number {
  if (state.arcade) return nextMoveUs(state, dashHeld) / 1000;
  return tickMs(state.config.preset, state.score);
}

function replaySource(opts: ReplayOptions): Source {
  const player = new ReplayPlayer(opts.replay);
  if (opts.fromTick && opts.fromTick > 0) player.seek(opts.fromTick);
  return {
    get state() {
      return player.current;
    },
    step: () => player.next(),
    toReplay: () => opts.replay,
  };
}

/**
 * One run on the board: the engine (through a Recorder, or a ReplayPlayer
 * when watching), the input queue, the fixed-tick loop, and what the renderer
 * needs to animate. The app calls `frame` from requestAnimationFrame.
 */
export class GameSession {
  private readonly source: Source;
  private readonly queue = new DirectionQueue();
  private readonly loop: FixedLoop;
  private prev: GameState;
  private alpha = 1;
  private foodLook = 0;
  private foodBorn = 0;
  private now = 0;
  private crash: { cell: Cell; start: number } | null = null;
  private overSent = false;
  private paused = false;
  private stopped = false;
  /** Arcade's dash button: held now, and pressed since the last tick. */
  private dashDown = false;
  private dashTapped = false;
  private readonly crashMs: number;
  readonly watching: boolean;
  speed: number;

  constructor(
    readonly config: GameConfig,
    private readonly renderer: BoardRenderer,
    private readonly hooks: SessionHooks = {},
    options: { reducedMotion?: boolean; replay?: ReplayOptions } = {},
  ) {
    this.watching = options.replay !== undefined;
    this.speed = options.replay?.speed ?? 1;
    this.source = options.replay ? replaySource(options.replay) : new Recorder(config);
    this.prev = this.source.state;
    this.crashMs = options.reducedMotion ? CRASH_MS_REDUCED : CRASH_MS;
    this.pickFoodLook();
    this.loop = new FixedLoop({
      // Read every frame, so a dash press changes the current wait at once.
      tickMs: () => screenTickMs(this.source.state, this.dashForTick()) / this.speed,
      // Fast replays (16x, 64x) need more ticks per frame than live play allows.
      maxTicksPerFrame: () =>
        this.watching
          ? Math.max(MAX_TICKS_PER_FRAME, Math.ceil(MAX_TICKS_PER_FRAME * this.speed))
          : MAX_TICKS_PER_FRAME,
      tick: () => this.tick(),
      render: (alpha) => {
        this.alpha = alpha;
      },
    });
    if (this.watching) {
      // A replay that has not started yet needs its first input applied now.
      if (this.source.state.status === 'ready') this.tick();
      this.loop.start();
    }
  }

  get state(): GameState {
    return this.source.state;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isRunning(): boolean {
    return this.state.status === 'playing' && !this.paused;
  }

  /** A direction from any input source. Ignored while watching. */
  input(dir: Dir): void {
    const s = this.state;
    if (this.watching || this.paused || isOver(s)) return;
    if (s.status === 'ready') {
      // The first input starts the run at once, so the first move feels instant.
      const result = this.source.step(dir);
      if (!result || result.state === s) return;
      this.afterStep(s, result.events);
      this.loop.start();
      return;
    }
    this.queue.push(dir, s.dir);
  }

  /**
   * Arcade's dash button. A press shorter than one tick still counts: the
   * next tick sees it held, and the release on the tick after.
   */
  setDash(held: boolean): void {
    if (this.watching) return;
    if (held && !this.dashDown) this.dashTapped = true;
    this.dashDown = held;
  }

  /** Whether the dash button counts as held for the next tick. */
  private dashForTick(): boolean {
    return this.state.arcade !== undefined && (this.dashDown || this.dashTapped);
  }

  pause(): void {
    if (this.state.status !== 'playing' || this.paused) return;
    this.paused = true;
    this.loop.stop();
    this.alpha = 1;
    this.prev = this.state;
  }

  /**
   * Ends the session for good: no more ticks, sounds or hooks, even if
   * resumed. The last board stays drawn. Used when leaving a replay, so it
   * can't keep playing behind the menus.
   */
  stop(): void {
    this.stopped = true;
    this.paused = true;
    this.loop.stop();
    this.alpha = 1;
    this.prev = this.state;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  resume(): void {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.queue.clear();
    this.loop.resetClock();
    this.loop.start();
  }

  frame(now: number, dtMs: number): void {
    this.now = now;
    this.loop.frame(now);
    const s = this.state;
    let crash: { cell: Cell; t: number } | null = null;
    if (this.crash) {
      const t = Math.min(1, (now - this.crash.start) / this.crashMs);
      crash = { cell: this.crash.cell, t };
      if (t >= 1) this.sendOver();
    }
    // Slow motion: particles and shake run at a third of the speed during a crash.
    const fxDt = crash && crash.t < 1 ? dtMs / 3 : dtMs;
    this.renderer.draw(
      {
        prev: this.prev,
        cur: s,
        alpha: s.status === 'playing' ? this.alpha : 1,
        time: now,
        foodLook: this.foodLook,
        foodAge: now - this.foodBorn,
        crash,
      },
      fxDt,
    );
  }

  private tick(): boolean {
    const before = this.state;
    const held = this.dashForTick();
    this.dashTapped = false;
    const result = this.source.step(this.watching ? null : this.queue.take(), held);
    if (!result) {
      // The replay ran out of ticks without a death (it was cut short).
      this.sendOver();
      return false;
    }
    this.afterStep(before, result.events);
    return !isOver(result.state);
  }

  private afterStep(before: GameState, events: readonly GameEvent[]): void {
    this.prev = before;
    const s = this.state;
    const fx = this.renderer.effects;
    for (const e of events) {
      if (e.type === 'ate' || e.type === 'extraEaten' || e.type === 'powerup') {
        const p = this.renderer.cellToBoard(e.cell);
        fx.burst(p.x + CELL / 2, p.y + CELL / 2, 10, 4);
      } else if (e.type === 'spawned') {
        this.pickFoodLook();
      } else if (e.type === 'died') {
        this.crash = { cell: e.cell, start: this.now };
        this.prev = s;
        fx.shake(3, 350);
        fx.flash(180);
      } else if (e.type === 'won') {
        const m = this.renderer.metrics;
        fx.burst(m.boardW / 2, m.boardH / 2, 80, 4, 90);
      }
    }
    this.hooks.onEvents?.(events, s);
    if (s.status === 'won') this.sendOver();
  }

  private pickFoodLook(): void {
    // Cosmetic only: derived from the seed and score, never from the engine's generator.
    this.foodLook = mix32((this.config.seed ^ Math.imul(this.state.score + 1, 0x9e3779b1)) >>> 0);
    this.foodBorn = this.now;
  }

  private sendOver(): void {
    if (this.overSent || this.stopped) return;
    this.overSent = true;
    this.hooks.onOver?.(this.state, this.source.toReplay());
  }
}

/** The tick to start from so a replay's last `ms` milliseconds play at normal speed. */
export function lastSecondsTick(replay: Replay, ms: number): number {
  const player = new ReplayPlayer(replay);
  // Each tick's length on screen: the preset's for Classic, the game clock's for Arcade.
  const lengths: number[] = [];
  while (player.next()) {
    const s = player.current;
    lengths.push(s.arcade ? s.arcade.lastMoveUs / 1000 : tickMs(replay.config.preset, s.score));
  }
  let remaining = ms;
  let t = lengths.length;
  while (t > 0 && remaining > 0) {
    t--;
    remaining -= lengths[t] ?? 0;
  }
  return t;
}
