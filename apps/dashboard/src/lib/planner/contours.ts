/**
 * Contour lines of the ground, for the map. Drawing only: the calculation
 * reads the terrain pack itself and never these lines.
 *
 * The grid is smoothed a little first. The pack's ground has small steps where
 * building heights were taken off it, and unsmoothed lines would wobble around
 * every block.
 */

import type { TerrainPack } from './terrain.ts';

export interface ContourLine {
  /** Height above sea level, metres. */
  level: number;
  /** 2 for every 100 m, 1 for every 50 m, 0 for the rest. */
  rank: number;
  /** Points as [lon, lat]. */
  points: [number, number][];
}

export interface ContourOptions {
  /** Metres between lines. */
  interval?: number;
  /** Lines shorter than this many points are dropped as noise. */
  minPoints?: number;
}

/** A 3 x 3 box blur, applied `passes` times. */
function smooth(grid: Float32Array, rows: number, cols: number, passes: number): Float32Array {
  let from = grid;
  for (let pass = 0; pass < passes; pass++) {
    const to = new Float32Array(from.length);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        let count = 0;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = r + dr;
          if (rr < 0 || rr >= rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            const cc = c + dc;
            if (cc < 0 || cc >= cols) continue;
            sum += from[rr * cols + cc];
            count++;
          }
        }
        to[r * cols + c] = sum / count;
      }
    }
    from = to;
  }
  return from;
}

export function contourLines(pack: TerrainPack, options: ContourOptions = {}): ContourLine[] {
  const interval = options.interval ?? 10;
  const minPoints = options.minPoints ?? 8;
  const { rows, cols } = pack.header.ground;
  const { south, west, north, east } = pack.header.bbox;
  const lat = (r: number): number => north - (r / (rows - 1)) * (north - south);
  const lon = (c: number): number => west + (c / (cols - 1)) * (east - west);

  const raw = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) raw[r * cols + c] = pack.groundAt(lat(r), lon(c));
  const grid = smooth(raw, rows, cols, 2);

  let low = Infinity;
  let high = -Infinity;
  for (const v of grid) {
    if (v < low) low = v;
    if (v > high) high = v;
  }

  // Every crossing sits on one edge of the grid. Edges are numbered so that the
  // two cells sharing an edge name it the same way, which is what joins the pieces.
  const horizontal = (r: number, c: number): number => (r * cols + c) * 2;
  const vertical = (r: number, c: number): number => (r * cols + c) * 2 + 1;

  const out: ContourLine[] = [];
  for (let level = Math.ceil((low + 0.01) / interval) * interval; level < high; level += interval) {
    if (level <= 0) continue; // the shoreline is on the map already
    const where = new Map<number, [number, number]>();
    const next = new Map<number, number[]>();
    const link = (a: number, b: number): void => {
      (next.get(a) ?? next.set(a, []).get(a))?.push(b);
      (next.get(b) ?? next.set(b, []).get(b))?.push(a);
    };
    const cross = (edge: number, r0: number, c0: number, r1: number, c1: number): number => {
      if (!where.has(edge)) {
        const a = grid[r0 * cols + c0];
        const b = grid[r1 * cols + c1];
        const t = (level - a) / (b - a);
        where.set(edge, [lon(c0 + (c1 - c0) * t), lat(r0 + (r1 - r0) * t)]);
      }
      return edge;
    };

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const tl = grid[r * cols + c] >= level;
        const tr = grid[r * cols + c + 1] >= level;
        const br = grid[(r + 1) * cols + c + 1] >= level;
        const bl = grid[(r + 1) * cols + c] >= level;
        const code = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
        if (code === 0 || code === 15) continue;
        const top = (): number => cross(horizontal(r, c), r, c, r, c + 1);
        const bottom = (): number => cross(horizontal(r + 1, c), r + 1, c, r + 1, c + 1);
        const left = (): number => cross(vertical(r, c), r, c, r + 1, c);
        const right = (): number => cross(vertical(r, c + 1), r, c + 1, r + 1, c + 1);
        switch (code) {
          case 1:
          case 14:
            link(left(), bottom());
            break;
          case 2:
          case 13:
            link(bottom(), right());
            break;
          case 3:
          case 12:
            link(left(), right());
            break;
          case 4:
          case 11:
            link(top(), right());
            break;
          case 6:
          case 9:
            link(top(), bottom());
            break;
          case 7:
          case 8:
            link(top(), left());
            break;
          case 5: // a saddle: two pieces
            link(top(), left());
            link(bottom(), right());
            break;
          case 10:
            link(top(), right());
            link(bottom(), left());
            break;
        }
      }
    }

    // Walk the joined pieces into lines, starting from loose ends so open lines come out whole.
    const used = new Set<number>();
    const walk = (start: number): number[] => {
      const line = [start];
      used.add(start);
      let at = start;
      for (;;) {
        const onward = next.get(at)?.find((e) => !used.has(e));
        if (onward === undefined) break;
        used.add(onward);
        line.push(onward);
        at = onward;
      }
      return line;
    };
    const rank = level % 100 === 0 ? 2 : level % 50 === 0 ? 1 : 0;
    const emit = (edges: number[], closed: boolean): void => {
      if (edges.length < minPoints) return;
      const points = edges.map((e) => where.get(e) as [number, number]);
      if (closed) points.push(points[0]);
      out.push({ level, rank, points });
    };
    for (const [edge, others] of next)
      if (others.length === 1 && !used.has(edge)) emit(walk(edge), false);
    for (const edge of next.keys()) if (!used.has(edge)) emit(walk(edge), true);
  }
  return out;
}
