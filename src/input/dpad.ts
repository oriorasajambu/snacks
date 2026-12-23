import type { Dir } from '../engine';

const LABELS: readonly [Dir, string, string][] = [
  [0, 'up', 'Up'],
  [3, 'left', 'Left'],
  [1, 'right', 'Right'],
  [2, 'down', 'Down'],
];

/**
 * Builds the on-screen D-pad. Buttons fire on pointerdown, not click, so a
 * press counts the moment the finger lands.
 */
export function createDpad(onDir: (dir: Dir) => void): HTMLElement {
  const pad = document.createElement('div');
  pad.className = 'dpad';
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'Direction pad');
  for (const [dir, cls, label] of LABELS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `dpad-btn dpad-${cls}`;
    b.setAttribute('aria-label', label);
    b.tabIndex = -1;
    b.innerHTML = '<span class="dpad-arrow" aria-hidden="true"></span>';
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.classList.add('pressed');
      onDir(dir);
    });
    const release = () => b.classList.remove('pressed');
    b.addEventListener('pointerup', release);
    b.addEventListener('pointercancel', release);
    b.addEventListener('pointerleave', release);
    pad.appendChild(b);
  }
  const hub = document.createElement('div');
  hub.className = 'dpad-hub';
  hub.setAttribute('aria-hidden', 'true');
  pad.appendChild(hub);
  return pad;
}
