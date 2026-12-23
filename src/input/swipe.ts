import type { Dir } from '../engine';

/** Distance in CSS pixels along the main axis before a swipe fires. */
export const SWIPE_THRESHOLD = 24;

export interface SwipeOptions {
  onDir(dir: Dir): void;
  /** A tap without movement. */
  onTap?(): void;
  enabled(): boolean;
}

/**
 * Swipe detection with pointer events. A direction fires as soon as the
 * finger has moved far enough along its main axis; the start point then
 * resets, so one finger can make several turns without lifting.
 */
export function bindSwipe(el: HTMLElement, opts: SwipeOptions): () => void {
  let active: number | null = null;
  let sx = 0;
  let sy = 0;
  let moved = false;
  let lastDir: Dir | null = null;

  const down = (e: PointerEvent) => {
    if (!opts.enabled() || active !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Buttons and form controls handle their own presses.
    if ((e.target as Element | null)?.closest?.('button, input, select, a, label')) return;
    active = e.pointerId;
    sx = e.clientX;
    sy = e.clientY;
    moved = false;
    lastDir = null;
  };

  const move = (e: PointerEvent) => {
    if (e.pointerId !== active) return;
    // Use coalesced events so fast flicks on slow phones are not missed.
    const samples = e.getCoalescedEvents?.() ?? [];
    const list = samples.length > 0 ? samples : [e];
    for (const p of list) {
      const dx = p.clientX - sx;
      const dy = p.clientY - sy;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (Math.max(ax, ay) < SWIPE_THRESHOLD) continue;
      const dir: Dir = ax > ay ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
      moved = true;
      sx = p.clientX;
      sy = p.clientY;
      // Holding a direction should not re-fire it every 24 px.
      if (dir !== lastDir) {
        lastDir = dir;
        opts.onDir(dir);
      }
    }
  };

  const up = (e: PointerEvent) => {
    if (e.pointerId !== active) return;
    active = null;
    if (!moved) opts.onTap?.();
  };

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
  };
}
