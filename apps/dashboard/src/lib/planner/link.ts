/**
 * Judges one radio path between two antennas over the terrain pack: is the
 * straight line open, how much does the ground and the buildings in the way
 * cost, and is enough signal left.
 *
 * The model: free-space loss, plus diffraction over up to three edges (the
 * Deygout method on ITU-R P.526 knife edges), over ground plus building
 * heights, with the Earth's curve included. It knows nothing of reflections,
 * trees, walls or the inside of buildings, so it leans optimistic in dense
 * streets. Field measurements decide; see docs/planner.md.
 */

import {
  diffractionNu,
  distanceM,
  earthBulgeM,
  freeSpaceLossDb,
  fresnelRadiusM,
  knifeEdgeLossDb,
  SENSITIVITY_DBM,
  SPREADING_FACTORS,
  wavelengthM,
} from './radio.ts';
import type { TerrainPack } from './terrain.ts';
import type { LinkProfile, Mount, RadioSettings, Sight, Verdict } from './types.ts';

export interface Antenna {
  lat: number;
  lon: number;
  heightM: number;
  mount: Mount;
}

export interface PathOptions {
  /** Distance between samples along the path, metres. */
  stepM?: number;
  /**
   * Buildings this close to either antenna are left out: the antenna is fixed
   * to one of them, and a few metres of position error would otherwise put it
   * inside a wall.
   */
  clearRadiusM?: number;
}

export interface PathResult {
  distanceM: number;
  fromAltM: number;
  toAltM: number;
  sight: Sight;
  worstClearance: number;
  worstAtM: number;
  worstClearanceM: number;
  freeSpaceDb: number;
  diffractionDb: number;
  pathLossDb: number;
  outside: boolean;
}

const DEFAULT_STEP_M = 5;
const DEFAULT_CLEAR_RADIUS_M = 12;
/** A path is called clear when 60% of the first Fresnel zone is free. */
const FRESNEL_CLEAR = 0.6;
const MAX_SAMPLES = 8192;

/** Height of an antenna above sea level. */
export function antennaAltitude(pack: TerrainPack, a: Antenna): number {
  const base = pack.groundAt(a.lat, a.lon);
  return base + (a.mount === 'roof' ? pack.buildingAt(a.lat, a.lon) : 0) + a.heightM;
}

/** Reused between calls: a coverage map walks hundreds of thousands of paths. */
const scratch = {
  d: new Float32Array(MAX_SAMPLES),
  top: new Float32Array(MAX_SAMPLES),
};

/** Strongest edge between samples a and b, measured against the line from a to b. */
function strongestEdge(
  a: number,
  b: number,
  heightA: number,
  heightB: number,
  lambda: number,
): { index: number; nu: number } {
  const { d, top } = scratch;
  const span = d[b] - d[a];
  let best = -1;
  let bestNu = Number.NEGATIVE_INFINITY;
  for (let i = a + 1; i < b; i++) {
    const d1 = d[i] - d[a];
    const line = heightA + ((heightB - heightA) * d1) / span;
    const nu = diffractionNu(top[i] - line, d1, span - d1, lambda);
    if (nu > bestNu) {
      bestNu = nu;
      best = i;
    }
  }
  return { index: best, nu: bestNu };
}

/**
 * Walks the path from one antenna to the other. With `profile`, also returns
 * the arrays a cross-section chart needs.
 */
export function analyzePath(
  pack: TerrainPack,
  from: Antenna,
  to: Antenna,
  freqMHz: number,
  options: PathOptions = {},
  profile?: { out?: LinkProfile },
): PathResult {
  const lambda = wavelengthM(freqMHz);
  const clearRadius = options.clearRadiusM ?? DEFAULT_CLEAR_RADIUS_M;
  const total = distanceM(from.lat, from.lon, to.lat, to.lon);
  const hFrom = antennaAltitude(pack, from);
  const hTo = antennaAltitude(pack, to);
  const outside = !pack.contains(from.lat, from.lon) || !pack.contains(to.lat, to.lon);

  const step = options.stepM ?? DEFAULT_STEP_M;
  // A very long path is sampled more coarsely instead of overrunning the buffers.
  const n = Math.min(MAX_SAMPLES - 1, Math.max(2, Math.ceil(total / step)));

  const { d, top } = scratch;
  const want = profile !== undefined;
  const out: LinkProfile | undefined = want
    ? {
        d: new Float32Array(n + 1),
        ground: new Float32Array(n + 1),
        top: new Float32Array(n + 1),
        line: new Float32Array(n + 1),
        fresnel: new Float32Array(n + 1),
      }
    : undefined;

  let worst = Number.POSITIVE_INFINITY;
  let worstAt = 0;
  let worstM = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const d1 = total * t;
    const d2 = total - d1;
    const lat = from.lat + (to.lat - from.lat) * t;
    const lon = from.lon + (to.lon - from.lon) * t;
    const ground = pack.groundAt(lat, lon);
    const near = d1 < clearRadius || d2 < clearRadius;
    const building = near ? 0 : pack.buildingAt(lat, lon);
    // Adding the Earth's bulge to the obstacle is the same as curving the line down.
    const obstacle = ground + building + earthBulgeM(d1, d2);
    d[i] = d1;
    top[i] = i === 0 ? hFrom : i === n ? hTo : obstacle;
    const line = hFrom + (hTo - hFrom) * t;
    const radius = fresnelRadiusM(d1, d2, lambda);
    if (i > 0 && i < n && radius > 0) {
      const clearance = (line - obstacle) / radius;
      if (clearance < worst) {
        worst = clearance;
        worstAt = d1;
        worstM = line - obstacle;
      }
    }
    if (out) {
      out.d[i] = d1;
      out.ground[i] = ground;
      out.top[i] = ground + building;
      out.line[i] = line - earthBulgeM(d1, d2);
      out.fresnel[i] = radius;
    }
  }
  if (profile && out) profile.out = out;
  if (worst === Number.POSITIVE_INFINITY) worst = 10;

  // Deygout: the strongest edge over the whole path, then the strongest on each side of it.
  let diffraction = 0;
  const main = strongestEdge(0, n, hFrom, hTo, lambda);
  if (main.index > 0 && main.nu > -0.78) {
    diffraction = knifeEdgeLossDb(main.nu);
    const peak = top[main.index];
    const left = strongestEdge(0, main.index, hFrom, peak, lambda);
    if (left.index > 0) diffraction += knifeEdgeLossDb(left.nu);
    const right = strongestEdge(main.index, n, peak, hTo, lambda);
    if (right.index > 0) diffraction += knifeEdgeLossDb(right.nu);
  }

  const slant = Math.hypot(total, hTo - hFrom);
  const freeSpace = freeSpaceLossDb(slant, freqMHz);
  const sight: Sight = worst >= FRESNEL_CLEAR ? 'clear' : worst >= 0 ? 'partial' : 'blocked';

  return {
    distanceM: total,
    fromAltM: hFrom,
    toAltM: hTo,
    sight,
    worstClearance: worst,
    worstAtM: worstAt,
    worstClearanceM: worstM,
    freeSpaceDb: freeSpace,
    diffractionDb: diffraction,
    pathLossDb: freeSpace + diffraction,
    outside,
  };
}

export interface Budget {
  uplinkDbm: number;
  downlinkDbm: number;
  marginDb: number;
  spreadingFactor: number | null;
  verdict: Verdict;
}

/**
 * Turns a path into a predicted signal each way and a verdict. The clutter
 * allowance is charged only when the path is not clear: an open line between
 * two high antennas does not pass through street clutter.
 */
export function linkBudget(
  path: Pick<PathResult, 'pathLossDb' | 'sight'>,
  radio: RadioSettings,
): Budget {
  const clutter = path.sight === 'clear' ? 0 : radio.clutterDb;
  const loss = path.pathLossDb + clutter + radio.cableLossDb;
  const gains = radio.nodeGainDbi + radio.gatewayGainDbi;
  const uplink = radio.nodeTxDbm + gains - loss;
  const downlink = radio.gatewayTxDbm + gains - loss;
  // Joining, confirmations and remote settings need the downlink too.
  const weaker = Math.min(uplink, downlink);
  let spreadingFactor: number | null = null;
  for (const sf of SPREADING_FACTORS) {
    if (weaker - SENSITIVITY_DBM[sf] >= radio.fadeMarginDb) {
      spreadingFactor = sf;
      break;
    }
  }
  const margin = weaker - SENSITIVITY_DBM[12];
  const verdict: Verdict = spreadingFactor !== null ? 'good' : margin >= 0 ? 'weak' : 'none';
  return { uplinkDbm: uplink, downlinkDbm: downlink, marginDb: margin, spreadingFactor, verdict };
}

/** Radiated power of each end, antenna included: the figure the 14 dBm limit applies to. */
export function eirpDbm(radio: RadioSettings): { node: number; gateway: number } {
  return {
    node: radio.nodeTxDbm + radio.nodeGainDbi,
    gateway: radio.gatewayTxDbm - radio.cableLossDb + radio.gatewayGainDbi,
  };
}
