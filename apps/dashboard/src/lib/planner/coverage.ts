/**
 * Coverage map for one gateway: for every cell around it, would a node placed
 * there, in the open at street level, have a link? Cells under a building are
 * left empty; a node on a roof or a balcony has to be placed and judged on its own.
 */

import { analyzePath, linkBudget } from './link.ts';
import { metresPerDegree } from './radio.ts';
import type { TerrainPack } from './terrain.ts';
import type { RadioSettings, Site } from './types.ts';

/** Cell values: 0 not judged, 1 good, 2 weak, 3 no link. */
export const COVER_NONE = 0;
export const COVER_GOOD = 1;
export const COVER_WEAK = 2;
export const COVER_NO_LINK = 3;

export interface CoverageOptions {
  /** Height of the imagined node above the ground, metres. */
  nodeHeightM: number;
  /** How far from the gateway to look, metres. */
  radiusM: number;
  /** Size of one cell, metres. */
  cellM: number;
}

export interface CoverageGrid {
  rows: number;
  cols: number;
  /** Corners of the grid; row 0 is the north edge. */
  bbox: { south: number; west: number; north: number; east: number };
  cells: Uint8Array;
  counts: { good: number; weak: number; none: number };
}

export function computeCoverage(
  pack: TerrainPack,
  gateway: Site,
  radio: RadioSettings,
  options: CoverageOptions,
  onProgress?: (done: number) => void,
): CoverageGrid {
  const per = metresPerDegree(gateway.lat);
  const box = pack.header.bbox;
  const south = Math.max(box.south, gateway.lat - options.radiusM / per.lat);
  const north = Math.min(box.north, gateway.lat + options.radiusM / per.lat);
  const west = Math.max(box.west, gateway.lon - options.radiusM / per.lon);
  const east = Math.min(box.east, gateway.lon + options.radiusM / per.lon);
  const rows = Math.max(1, Math.round(((north - south) * per.lat) / options.cellM));
  const cols = Math.max(1, Math.round(((east - west) * per.lon) / options.cellM));
  const cells = new Uint8Array(rows * cols);
  const counts = { good: 0, weak: 0, none: 0 };
  const node = { lat: 0, lon: 0, heightM: options.nodeHeightM, mount: 'ground' as const };
  // Coarser steps than a single link uses: buildings are far wider than 10 m.
  const path = { stepM: 10, clearRadiusM: 12 };

  for (let r = 0; r < rows; r++) {
    node.lat = north - ((r + 0.5) / rows) * (north - south);
    const dy = (node.lat - gateway.lat) * per.lat;
    for (let c = 0; c < cols; c++) {
      node.lon = west + ((c + 0.5) / cols) * (east - west);
      const dx = (node.lon - gateway.lon) * per.lon;
      if (dx * dx + dy * dy > options.radiusM * options.radiusM) continue;
      if (pack.buildingAt(node.lat, node.lon) > 0) continue;
      const result = analyzePath(pack, gateway, node, radio.freqMHz, path);
      const verdict = linkBudget(result, radio).verdict;
      cells[r * cols + c] =
        verdict === 'good' ? COVER_GOOD : verdict === 'weak' ? COVER_WEAK : COVER_NO_LINK;
      counts[verdict]++;
    }
    if (onProgress && r % 8 === 0) onProgress((r + 1) / rows);
  }
  return { rows, cols, bbox: { south, west, north, east }, cells, counts };
}
