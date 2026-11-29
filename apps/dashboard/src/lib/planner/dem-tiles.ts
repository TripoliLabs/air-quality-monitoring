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

/** How far past the edge of the pack the drawn ground takes to settle to sea level. */
export const DEM_FADE_M = 3000;

/**
 * Ground height for drawing. Inside the pack it is the real ground. Past the
 * edge there is no data, so the edge height eases down to sea level over
 * DEM_FADE_M; a straight drop would draw a wall around the pack.
 */
export function displayGround(pack: TerrainPack, lat: number, lon: number): number {
  if (pack.contains(lat, lon)) return pack.groundAt(lat, lon);
  const { south, west, north, east } = pack.header.bbox;
  const dLat = Math.max(south - lat, lat - north, 0) * 110_540;
  const dLon = Math.max(west - lon, lon - east, 0) * 111_320 * Math.cos((lat * Math.PI) / 180);
  const t = Math.hypot(dLat, dLon) / DEM_FADE_M;
  if (t >= 1) return 0;
  // groundAt holds the nearest edge value for points outside the pack.
  return pack.groundAt(lat, lon) * (1 - t * t * (3 - 2 * t));
}

/** One tile's pixels (RGBA), from displayGround. */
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
      const height = displayGround(pack, lat, lons[i]);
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

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * RGBA pixels as a PNG, written byte by byte.
 *
 * Not drawn through a canvas on purpose. Some browsers (Brave, Firefox with
 * fingerprinting protection) change a few canvas pixels by one step so a site
 * cannot recognise the device. One step in the red channel is 256 m of height
 * here, which showed up as needles standing on the map.
 */
export async function encodePng(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<ArrayBuffer> {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    // Each row starts with its filter type; 0 means the bytes are stored as they are.
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const packed = new Uint8Array(
    await new Response(
      new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate')),
    ).arrayBuffer(),
  );
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bits per channel
  header[9] = 6; // colour type: RGBA
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', packed),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out.buffer;
}

/** The same tile as a PNG, which is what the map asks for. */
export function demTilePng(
  pack: TerrainPack,
  z: number,
  x: number,
  y: number,
): Promise<ArrayBuffer> {
  return encodePng(demTilePixels(pack, z, x, y), DEM_TILE_SIZE, DEM_TILE_SIZE);
}
