/**
 * A screen height that does not follow the browser's bars.
 *
 * On a phone the address bar (and Chrome's bottom bar) hide when the page scrolls
 * down and return when it scrolls up. Anything sized from the live viewport height
 * grows and shrinks with them, which reads as the page resizing under the finger.
 * CSS has `svh` for this, but not every mobile browser keeps it still.
 *
 * So the height is measured once and published as `--stable-vh` (one hundredth of
 * it, in px), to be used as `calc(var(--stable-vh, 1svh) * 100)`. It is measured
 * again only when the width changes (rotation, a resized desktop window), or, with
 * a mouse, on any resize. On touch screens it otherwise only ever settles down to
 * the smallest height seen at that width, which is the screen with the bars showing.
 */
const KEYBOARD_SHRINK = 0.75; // a drop below this share of the height is the on-screen keyboard

export function installStableViewport(): void {
  if (typeof window === 'undefined') return;
  const root = document.documentElement;
  const touch = window.matchMedia('(pointer: coarse)');
  let width = window.innerWidth;
  let height = window.innerHeight;

  const publish = (): void => root.style.setProperty('--stable-vh', `${height / 100}px`);

  const measure = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w !== width || !touch.matches) {
      width = w;
      height = h;
    } else if (h < height && h > height * KEYBOARD_SHRINK) {
      height = h; // the bars came back: keep the smaller, always-visible height
    } else {
      return; // the bars hid, or the keyboard opened: nothing to change
    }
    publish();
  };

  publish();
  window.addEventListener('resize', measure, { passive: true });
  window.addEventListener('orientationchange', measure, { passive: true });
}
