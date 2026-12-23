import { isOver } from '../engine';
import type { Cell, Dir, GameConfig, GameEvent, GameState } from '../engine';
import { tickMs } from '../game/presets';
import { DirectionQueue } from '../input/directionQueue';
import { FixedLoop } from '../loop/fixedLoop';
import type { BoardRenderer } from '../render/renderer';
import { CELL } from '../render/renderer';
import { Recorder } from '../replay';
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

/**
 * One run: the engine (through a Recorder), the input queue, the fixed-tick
 * loop and what the renderer needs to animate. The app calls `frame` from
 * requestAnimationFrame.
 */
export class GameSession {
  readonly recorder: Recorder;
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
  private readonly crashMs: number;

  constructor(
    readonly config: GameConfig,
    private readonly renderer: BoardRenderer,
    private readonly hooks: SessionHooks = {},
    options: { reducedMotion?: boolean } = {},
  ) {
    this.recorder = new Recorder(config);
    this.prev = this.recorder.state;
    this.crashMs = options.reducedMotion ? CRASH_MS_REDUCED : CRASH_MS;
    this.pickFoodLook();
    this.loop = new FixedLoop({
      tickMs: () => tickMs(config.preset, this.recorder.state.score),
      tick: () => this.tick(),
      render: (alpha) => {
        this.alpha = alpha;
      },
    });
  }

  get state(): GameState {
    return this.recorder.state;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isRunning(): boolean {
    return this.state.status === 'playing' && !this.paused;
  }

  /** A direction from any input source. */
  input(dir: Dir): void {
    const s = this.state;
    if (this.paused || isOver(s)) return;
    if (s.status === 'ready') {
      // The first input starts the run at once, so the first move feels instant.
      const before = s;
      const result = this.recorder.step(dir);
      if (result.state === before) return;
      this.afterStep(before, result.events);
      this.loop.start();
      return;
    }
    this.queue.push(dir, s.dir);
  }

  pause(): void {
    if (this.state.status !== 'playing' || this.paused) return;
    this.paused = true;
    this.loop.stop();
    this.alpha = 1;
    this.prev = this.state;
  }

  resume(): void {
    if (!this.paused) return;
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
    const result = this.recorder.step(this.queue.take());
    this.afterStep(before, result.events);
    return !isOver(result.state);
  }

  private afterStep(before: GameState, events: readonly GameEvent[]): void {
    this.prev = before;
    const s = this.state;
    const fx = this.renderer.effects;
    for (const e of events) {
      if (e.type === 'ate') {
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
        fx.burst(this.renderer.metrics.boardW / 2, this.renderer.metrics.boardH / 2, 80, 4, 90);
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
    if (this.overSent) return;
    this.overSent = true;
    this.hooks.onOver?.(this.state, this.recorder.toReplay());
  }
}
