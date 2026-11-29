/**
 * The terrain pack: ground heights and building heights for one area, built by
 * scripts/planner/build_terrain.py and read here. Everything the planner knows
 * about the shape of the city comes from this one file.
 *
 * Layout: the bytes "AGTP1\n", a uint32 (little-endian) header length, the
 * header as JSON, then the ground grid (int16, little-endian) and the building
 * grid (uint8). Both grids run north to south, west to east.
 */

export interface TerrainHeader {
  version: 1;
  name: string;
  /** Date the pack was built, ISO. */
  created: string;
  bbox: { south: number; west: number; north: number; east: number };
  /** Ground heights at grid points; the outer rows and columns lie on the bbox edge. */
  ground: { rows: number; cols: number; scale: number };
  /** Building heights per cell; the cells tile the bbox. 0 means no building. */
  buildings: { rows: number; cols: number; scale: number };
  sources: { name: string; detail: string; licence: string; url: string }[];
  notes?: string[];
}

const MAGIC = 'AGTP1\n';

export class TerrainPack {
  readonly header: TerrainHeader;
  private readonly ground: Int16Array;
  private readonly buildings: Uint8Array;
  private readonly south: number;
  private readonly west: number;
  private readonly north: number;
  private readonly east: number;
  private readonly gRows: number;
  private readonly gCols: number;
  private readonly gScale: number;
  private readonly bRows: number;
  private readonly bCols: number;
  private readonly bScale: number;

  constructor(header: TerrainHeader, ground: Int16Array, buildings: Uint8Array) {
    if (ground.length !== header.ground.rows * header.ground.cols)
      throw new Error('terrain pack: ground grid has the wrong size');
    if (buildings.length !== header.buildings.rows * header.buildings.cols)
      throw new Error('terrain pack: building grid has the wrong size');
    this.header = header;
    this.ground = ground;
    this.buildings = buildings;
    ({ south: this.south, west: this.west, north: this.north, east: this.east } = header.bbox);
    ({ rows: this.gRows, cols: this.gCols, scale: this.gScale } = header.ground);
    ({ rows: this.bRows, cols: this.bCols, scale: this.bScale } = header.buildings);
  }

  /** Reads a pack from its bytes (already unzipped). */
  static parse(buffer: ArrayBuffer): TerrainPack {
    const bytes = new Uint8Array(buffer);
    const magic = new TextDecoder().decode(bytes.subarray(0, MAGIC.length));
    if (magic !== MAGIC) throw new Error('not a terrain pack');
    const view = new DataView(buffer);
    const headerLength = view.getUint32(MAGIC.length, true);
    const headerStart = MAGIC.length + 4;
    const header = JSON.parse(
      new TextDecoder().decode(bytes.subarray(headerStart, headerStart + headerLength)),
    ) as TerrainHeader;
    if (header.version !== 1)
      throw new Error(`terrain pack version ${header.version} not supported`);
    const groundCount = header.ground.rows * header.ground.cols;
    const groundStart = headerStart + headerLength;
    const ground = new Int16Array(groundCount);
    for (let i = 0; i < groundCount; i++) ground[i] = view.getInt16(groundStart + i * 2, true);
    const buildingStart = groundStart + groundCount * 2;
    const buildings = bytes.slice(
      buildingStart,
      buildingStart + header.buildings.rows * header.buildings.cols,
    );
    return new TerrainPack(header, ground, buildings);
  }

  /** Writes the pack back to bytes; used by tests and tools. */
  serialize(): ArrayBuffer {
    const header = new TextEncoder().encode(JSON.stringify(this.header));
    const start = MAGIC.length + 4 + header.length;
    const out = new ArrayBuffer(start + this.ground.length * 2 + this.buildings.length);
    const bytes = new Uint8Array(out);
    const view = new DataView(out);
    bytes.set(new TextEncoder().encode(MAGIC), 0);
    view.setUint32(MAGIC.length, header.length, true);
    bytes.set(header, MAGIC.length + 4);
    for (let i = 0; i < this.ground.length; i++) view.setInt16(start + i * 2, this.ground[i], true);
    bytes.set(this.buildings, start + this.ground.length * 2);
    return out;
  }

  contains(lat: number, lon: number): boolean {
    return lat >= this.south && lat <= this.north && lon >= this.west && lon <= this.east;
  }

  /** Ground height above sea level in metres, interpolated between grid points. */
  groundAt(lat: number, lon: number): number {
    const y = ((this.north - lat) / (this.north - this.south)) * (this.gRows - 1);
    const x = ((lon - this.west) / (this.east - this.west)) * (this.gCols - 1);
    const yc = y < 0 ? 0 : y > this.gRows - 1 ? this.gRows - 1 : y;
    const xc = x < 0 ? 0 : x > this.gCols - 1 ? this.gCols - 1 : x;
    const y0 = Math.min(Math.floor(yc), this.gRows - 2);
    const x0 = Math.min(Math.floor(xc), this.gCols - 2);
    const fy = yc - y0;
    const fx = xc - x0;
    const i = y0 * this.gCols + x0;
    const g = this.ground;
    const top = g[i] * (1 - fx) + g[i + 1] * fx;
    const bottom = g[i + this.gCols] * (1 - fx) + g[i + this.gCols + 1] * fx;
    return (top * (1 - fy) + bottom * fy) * this.gScale;
  }

  /** Height in metres of the building at a point, 0 where there is none. */
  buildingAt(lat: number, lon: number): number {
    const row = Math.floor(((this.north - lat) / (this.north - this.south)) * this.bRows);
    const col = Math.floor(((lon - this.west) / (this.east - this.west)) * this.bCols);
    if (row < 0 || col < 0 || row >= this.bRows || col >= this.bCols) return 0;
    return this.buildings[row * this.bCols + col] * this.bScale;
  }
}

/** Unzips a downloaded pack if it is still gzipped, then reads it. */
export async function loadTerrainPack(data: ArrayBuffer): Promise<TerrainPack> {
  const head = new Uint8Array(data, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return TerrainPack.parse(data);
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return TerrainPack.parse(await new Response(stream).arrayBuffer());
}
