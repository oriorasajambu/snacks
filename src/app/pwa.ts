import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the service worker for offline play. When a new version is ready,
 * `onUpdate` is called with a function that switches to it; the app decides
 * when it is safe to show the prompt (never during a run).
 */
export function setupPwa(onUpdate: (apply: () => void) => void): void {
  if (!('serviceWorker' in navigator)) return;
  const update = registerSW({
    onNeedRefresh() {
      onUpdate(() => void update(true));
    },
  });
}
