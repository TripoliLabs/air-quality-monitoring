/**
 * The colours the map gives to ground height, low to high. One list, so the
 * map and the legend next to it cannot drift apart.
 */

export interface ReliefStop {
  /** Height above sea level, metres. */
  m: number;
  color: string;
}

/** Pale green by the sea, through sand, to brown on the high ground. */
export const RELIEF_LIGHT: ReliefStop[] = [
  { m: 2, color: '#d9ead9' },
  { m: 25, color: '#e5edcc' },
  { m: 60, color: '#f1e8b8' },
  { m: 110, color: '#edd59f' },
  { m: 200, color: '#dfb686' },
  { m: 350, color: '#c99873' },
  { m: 620, color: '#a67c6b' },
];

export const RELIEF_DARK: ReliefStop[] = [
  { m: 2, color: '#14353b' },
  { m: 25, color: '#1d4641' },
  { m: 60, color: '#34553f' },
  { m: 110, color: '#57623e' },
  { m: 200, color: '#796a40' },
  { m: 350, color: '#96744a' },
  { m: 620, color: '#b58f6a' },
];

/** The same colours as a CSS gradient, for the legend. Evenly spaced, not to scale. */
export function reliefGradient(stops: ReliefStop[], direction = 'to right'): string {
  return `linear-gradient(${direction}, ${stops.map((s) => s.color).join(', ')})`;
}
