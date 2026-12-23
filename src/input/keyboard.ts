import type { Dir } from '../engine';

export interface KeyboardHandlers {
  onDir(dir: Dir): void;
  onPause(): void;
  onRestart(): void;
  onBack?(): void;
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

/** Arrows and WASD move, Space or P pauses, R or Enter restarts, Escape goes back. */
export function bindKeyboard(target: Window, handlers: KeyboardHandlers): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Let form controls (settings) keep their keys.
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA'))
      return;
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
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}
