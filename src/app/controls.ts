import type { Dir } from '../engine';
import { createDpad } from '../input/dpad';

/** The D-pad element for the controls area. */
export function bindDpad(onDir: (dir: Dir) => void): HTMLElement {
  return createDpad(onDir);
}
