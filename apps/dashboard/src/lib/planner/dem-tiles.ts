/**
 * Ground heights from the terrain pack as map tiles, so the map's 3D relief
 * and hillshading show exactly the ground the calculation uses.
 *
 * Tiles are "terrarium" encoded: height = R * 256 + G + B / 256 - 32768.
 */

import type { TerrainPack } from './terrain.ts';

export const DEM_TILE_SIZE = 256;

const tileLon = (x: number, z: number): number => (x / 2 ** z) * 360 - 180;
const tileLat = (y: number, z: number): number => {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
};

/** One tile's pixels (RGBA). Outside the pack the ground is taken as sea level. */
export function demTilePixels(
  pack: TerrainPack,
  z: number,
  x: number,
  y: number,
): Uint8ClampedArray {
  const size = DEM_TILE_SIZE;
  const out = new Uint8ClampedArray(size * size * 4);
  const lons = new Float64Array(size);
  for (let i = 0; i < size; i++) lons[i] = tileLon(x + (i + 0.5) / size, z);
  for (let j = 0; j < size; j++) {
    const lat = tileLat(y + (j + 0.5) / size, z);
    for (let i = 0; i < size; i++) {
      const height = pack.contains(lat, lons[i]) ? pack.groundAt(lat, lons[i]) : 0;
      const v = Math.max(0, Math.min(65535.99, height + 32768));
      const whole = Math.floor(v);
      const o = (j * size + i) * 4;
      out[o] = whole >> 8;
      out[o + 1] = whole & 255;
      out[o + 2] = Math.floor((v - whole) * 256);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** The same tile as a PNG, which is what the map asks for. */
export async function demTilePng(
  pack: TerrainPack,
  z: number,
  x: number,
  y: number,
): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(DEM_TILE_SIZE, DEM_TILE_SIZE);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no 2D canvas');
  const pixels = demTilePixels(pack, z, x, y);
  context.putImageData(
    new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, DEM_TILE_SIZE),
    0,
    0,
  );
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}
