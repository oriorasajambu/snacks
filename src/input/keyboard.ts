import type { Dir } from '../engine';

export interface KeyboardHandlers {
  onDir(dir: Dir): void;
  onPause(): void;
  onRestart(): void;
  onBack?(): void;
  /** Arcade's dash: true while Shift (or Space) is held. */
  onDash?(held: boolean): void;
  /** True when dash keys should dash; Space then dashes instead of pausing (P still pauses). */
  dashActive?(): boolean;
}

const KEY_DIRS: Readonly<Record<string, Dir>> = {
  ArrowUp: 0,
  KeyW: 0,
  ArrowRight: 1,
  KeyD: 1,
  ArrowDown: 2,
  KeyS: 2,
  ArrowLeft: 3,
  KeyA: 3,
};

/**
 * Arrows and WASD move, Space or P pauses, R or Enter restarts, Escape goes
 * back. In an Arcade run with dash, Shift and Space dash while held.
 */
export function bindKeyboard(target: Window, handlers: KeyboardHandlers): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Let form controls (settings) keep their keys.
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA'))
      return;
    const dashKey = e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space';
    if (dashKey && handlers.dashActive?.()) {
      e.preventDefault();
      if (!e.repeat) handlers.onDash?.(true);
      return;
    }
    const dir = KEY_DIRS[e.code];
    if (dir !== undefined) {
      e.preventDefault();
      if (!e.repeat) handlers.onDir(dir);
      return;
    }
    if (e.repeat) return;
    if (e.code === 'Space' || e.code === 'KeyP') {
      e.preventDefault();
      handlers.onPause();
    } else if (e.code === 'KeyR' || e.code === 'Enter') {
      // Enter on a focused button should press the button, not restart.
      if (e.code === 'Enter' && el?.tagName === 'BUTTON') return;
      e.preventDefault();
      handlers.onRestart();
    } else if (e.code === 'Escape') {
      handlers.onBack?.();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const dashKey = e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space';
    if (dashKey) handlers.onDash?.(false);
  };
  target.addEventListener('keydown', onKey);
  target.addEventListener('keyup', onKeyUp);
  return () => {
    target.removeEventListener('keydown', onKey);
    target.removeEventListener('keyup', onKeyUp);
  };
}
