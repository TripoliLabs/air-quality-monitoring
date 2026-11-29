/** Radio formulas the planner rests on. Distances in metres, losses in dB. */

const LIGHT = 299_792_458;
const EARTH_RADIUS_M = 6_371_000;
/** Radio waves bend slightly towards the ground; a 4/3 Earth radius accounts for it. */
const K_FACTOR = 4 / 3;

/**
 * Weakest signal an SX1276 node radio still decodes at 125 kHz, by spreading
 * factor (Semtech SX1276 datasheet). The gateway's SX1302 hears a few dB
 * weaker, so using these figures for both directions errs on the safe side.
 */
export const SENSITIVITY_DBM: Record<number, number> = {
  7: -123,
  8: -126,
  9: -129,
  10: -132,
  11: -133,
  12: -136,
};
export const SPREADING_FACTORS = [7, 8, 9, 10, 11, 12] as const;

export function wavelengthM(freqMHz: number): number {
  return LIGHT / (freqMHz * 1e6);
}

/** Free-space path loss. */
export function freeSpaceLossDb(distanceM: number, freqMHz: number): number {
  const d = Math.max(distanceM, 1);
  return 20 * Math.log10(d / 1000) + 20 * Math.log10(freqMHz) + 32.44;
}

/** Radius of the first Fresnel zone at a point d1 from one end and d2 from the other. */
export function fresnelRadiusM(d1: number, d2: number, lambda: number): number {
  const d = d1 + d2;
  return d <= 0 ? 0 : Math.sqrt((lambda * d1 * d2) / d);
}

/** How far the Earth's curve rises into a path at a point d1 and d2 from its ends. */
export function earthBulgeM(d1: number, d2: number): number {
  return (d1 * d2) / (2 * K_FACTOR * EARTH_RADIUS_M);
}

/**
 * Fresnel diffraction parameter of an edge that stands `h` metres above the
 * straight line between two points d1 and d2 away (negative h: below the line).
 */
export function diffractionNu(h: number, d1: number, d2: number, lambda: number): number {
  if (d1 <= 0 || d2 <= 0) return Number.NEGATIVE_INFINITY;
  return h * Math.sqrt((2 * (d1 + d2)) / (lambda * d1 * d2));
}

/** Loss over a single knife edge, ITU-R P.526 equation 31. Zero below nu = -0.78. */
export function knifeEdgeLossDb(nu: number): number {
  if (!(nu > -0.78)) return 0;
  const v = nu - 0.1;
  return 6.9 + 20 * Math.log10(Math.sqrt(v * v + 1) + v);
}

const RAD = Math.PI / 180;

/** Great-circle distance in metres. */
export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function metresPerDegree(lat: number): { lat: number; lon: number } {
  const perLat = (Math.PI * EARTH_RADIUS_M) / 180;
  return { lat: perLat, lon: perLat * Math.cos(lat * RAD) };
}
