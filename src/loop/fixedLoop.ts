/**
 * Fixed-timestep loop. Turns wall-clock time into engine ticks with an
 * accumulator and hands the renderer an interpolation value between ticks.
 *
 * Time is passed in, so the loop is testable without a browser; the browser
 * driver (requestAnimationFrame) lives in `rafDriver`.
 */
export interface LoopHooks {
  /** Current tick length in ms. May change between ticks (speed-up per food). */
  tickMs(): number;
  /** Runs one engine tick. Return false to stop ticking (run over). */
  tick(): boolean;
  /** Draws a frame. `alpha` is in [0, 1]: how far we are from the last tick to the next. */
  render(alpha: number, frameMs: number): void;
  /** Optional: the most ticks one frame may run. Fast replays raise it. Default MAX_TICKS_PER_FRAME. */
  maxTicksPerFrame?(): number;
}

/** A frame longer than this is clamped, so a stall never runs a burst of ticks. */
export const MAX_FRAME_MS = 100;
/** Safety net: never run more than this many ticks in one frame. */
export const MAX_TICKS_PER_FRAME = 4;

export class FixedLoop {
  private last: number | null = null;
  private acc = 0;
  private ticking = false;

  constructor(private readonly hooks: LoopHooks) {}

  /** Starts ticking from now. Rendering continues whether or not ticking is on. */
  start(): void {
    this.ticking = true;
    this.acc = 0;
  }

  stop(): void {
    this.ticking = false;
    this.acc = 0;
  }

  get running(): boolean {
    return this.ticking;
  }

  /** Forget the last timestamp, e.g. after the tab was hidden. */
  resetClock(): void {
    this.last = null;
  }

  /** Call once per animation frame with a monotonic timestamp in ms. */
  frame(now: number): void {
    const dt = this.last === null ? 0 : Math.min(MAX_FRAME_MS, Math.max(0, now - this.last));
    this.last = now;
    let alpha = 1;
    if (this.ticking) {
      this.acc += dt;
      let ticks = 0;
      let len = this.hooks.tickMs();
      const maxTicks = this.hooks.maxTicksPerFrame?.() ?? MAX_TICKS_PER_FRAME;
      while (this.acc >= len && ticks < maxTicks) {
        this.acc -= len;
        ticks++;
        if (!this.hooks.tick()) {
          this.ticking = false;
          this.acc = 0;
          break;
        }
        len = this.hooks.tickMs();
      }
      if (ticks === maxTicks) this.acc = Math.min(this.acc, len);
      alpha = this.ticking ? Math.min(1, this.acc / len) : 1;
    }
    this.hooks.render(alpha, dt);
  }
}

/** Drives a FixedLoop from requestAnimationFrame. Returns a function that stops it. */
export function rafDriver(loop: FixedLoop): () => void {
  let id = 0;
  const onFrame = (t: number) => {
    loop.frame(t);
    id = requestAnimationFrame(onFrame);
  };
  id = requestAnimationFrame(onFrame);
  return () => cancelAnimationFrame(id);
}
