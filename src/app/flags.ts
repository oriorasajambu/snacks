/**
 * Arcade stays hidden until the 1.2.0 release, so each merge can be tried on
 * the live site without players seeing it half-built. Open the game with
 * `?arcade=1` to show it for this tab; `?arcade=0` hides it again.
 */
const KEY = 'snacks:arcade';

export function arcadeEnabled(): boolean {
  try {
    const q = new URLSearchParams(location.search).get('arcade');
    if (q === '1') sessionStorage.setItem(KEY, '1');
    else if (q === '0') sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
