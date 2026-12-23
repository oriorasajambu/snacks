import { opposite } from '../engine';
import type { Dir } from '../engine';

export const QUEUE_LIMIT = 3;

/**
 * Buffers turns so two quick swipes inside one tick both count. Each new
 * input is checked against the last queued direction (or the snake's current
 * direction when empty): the same direction and the reverse are dropped. The
 * engine takes one input per tick.
 */
export class DirectionQueue {
  private items: Dir[] = [];

  /** Adds a direction. Returns true if it was queued. */
  push(dir: Dir, current: Dir): boolean {
    const last = this.items.length > 0 ? (this.items[this.items.length - 1] as Dir) : current;
    if (dir === last || dir === opposite(last)) return false;
    if (this.items.length >= QUEUE_LIMIT) return false;
    this.items.push(dir);
    return true;
  }

  /** Takes the next direction for this tick, or null. */
  take(): Dir | null {
    return this.items.shift() ?? null;
  }

  peek(): Dir | null {
    return this.items[0] ?? null;
  }

  clear(): void {
    this.items = [];
  }

  get size(): number {
    return this.items.length;
  }
}
