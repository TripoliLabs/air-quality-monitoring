/**
 * Full-size renders on a good connection, lighter ones when the reader is on
 * data-saver or a slow (2G/3G) link. Browsers without the Network Information
 * API (Safari, Firefox) get the full set; the images still load lazily.
 */
interface NetworkInformation {
  saveData?: boolean;
  effectiveType?: string;
}

export type ImageQuality = 'high' | 'low';

export function imageQuality(): ImageQuality {
  if (typeof navigator === 'undefined') return 'high';
  const c = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  if (c?.saveData) return 'low';
  if (c?.effectiveType && ['slow-2g', '2g', '3g'].includes(c.effectiveType)) return 'low';
  return 'high';
}

/**
 * Whether a picture shown at `cssWidth` px needs more than `lowWidth` image
 * pixels on this screen, and the connection can afford it.
 */
export function wantsHighRes(cssWidth: number, lowWidth: number): boolean {
  const dpr = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  return imageQuality() === 'high' && cssWidth * dpr > lowWidth * 1.05;
}
