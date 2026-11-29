import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  computeCoverage,
  COVER_GOOD,
  COVER_NO_LINK,
  COVER_NONE,
} from '../src/lib/planner/coverage';
import { contourLines } from '../src/lib/planner/contours';
import { DEM_FADE_M, demTilePixels, displayGround, encodePng } from '../src/lib/planner/dem-tiles';
import { analyzePath, eirpDbm, linkBudget } from '../src/lib/planner/link';
import { analyzePlan } from '../src/lib/planner/plan';
import {
  diffractionNu,
  distanceM,
  earthBulgeM,
  freeSpaceLossDb,
  fresnelRadiusM,
  knifeEdgeLossDb,
  wavelengthM,
} from '../src/lib/planner/radio';
import {
  adviseNode,
  rooftopCandidates,
  streetTargets,
  searchArea,
  suggestGateways,
  suggestNodes,
} from '../src/lib/planner/suggest';
import { loadTerrainPack, TerrainPack, type TerrainHeader } from '../src/lib/planner/terrain';
import { DEFAULT_RADIO, type Site } from '../src/lib/planner/types';

/** A 0.02 x 0.02 degree square (about 2.2 km x 1.8 km) with a ground and building grid. */
function makePack(
  ground: (row: number, col: number) => number,
  building: (row: number, col: number) => number = () => 0,
): TerrainPack {
  const header: TerrainHeader = {
    version: 1,
    name: 'test',
    created: '2026-01-01',
    bbox: { south: 34.4, west: 35.8, north: 34.42, east: 35.82 },
    ground: { rows: 41, cols: 41, scale: 0.1 },
    buildings: { rows: 400, cols: 400, scale: 0.5 },
    sources: [],
  };
  const g = new Int16Array(41 * 41);
  for (let r = 0; r < 41; r++) for (let c = 0; c < 41; c++) g[r * 41 + c] = ground(r, c) * 10;
  const b = new Uint8Array(400 * 400);
  for (let r = 0; r < 400; r++) for (let c = 0; c < 400; c++) b[r * 400 + c] = building(r, c) * 2;
  return new TerrainPack(header, g, b);
}

const west = { lat: 34.41, lon: 35.802, heightM: 3, mount: 'ground' as const };
const east = { lat: 34.41, lon: 35.818, heightM: 3, mount: 'ground' as const };

describe('radio formulas', () => {
  it('gives the textbook free-space loss', () => {
    // 1 km at 868 MHz: 32.44 + 20 log10(868) + 0 = 91.2 dB
    expect(freeSpaceLossDb(1000, 868)).toBeCloseTo(91.21, 1);
    expect(freeSpaceLossDb(10_000, 868)).toBeCloseTo(111.21, 1);
  });

  it('gives the first Fresnel radius at the middle of a path', () => {
    // 17.32 * sqrt(d_km / (4 f_GHz)) = 13.1 m for 2 km at 868 MHz
    expect(fresnelRadiusM(1000, 1000, wavelengthM(868))).toBeCloseTo(13.14, 1);
  });

  it('charges 6 dB for an edge that just touches the line and nothing well below it', () => {
    expect(knifeEdgeLossDb(0)).toBeCloseTo(6.03, 1);
    expect(knifeEdgeLossDb(-1)).toBe(0);
    // ITU-R P.526 figure 9: about 13 dB at nu = 1, about 19 dB at nu = 2.4
    expect(knifeEdgeLossDb(1)).toBeCloseTo(13.5, 0);
    expect(knifeEdgeLossDb(2.4)).toBeGreaterThan(19);
  });

  it('works out the diffraction parameter and the Earth bulge', () => {
    const lambda = wavelengthM(868);
    // h * sqrt(2 d / (lambda d1 d2)): 10 m above a 2 km path at its middle
    expect(diffractionNu(10, 1000, 1000, lambda)).toBeCloseTo(1.076, 2);
    // 10 km path, middle: 5000 * 5000 / (2 * 4/3 * 6371 km) = 1.47 m
    expect(earthBulgeM(5000, 5000)).toBeCloseTo(1.47, 2);
  });

  it('measures distance', () => {
    expect(distanceM(34.41, 35.802, 34.41, 35.818)).toBeCloseTo(1468, -1);
  });
});

describe('terrain pack', () => {
  it('interpolates the ground and reads building cells', () => {
    const pack = makePack(
      (_r, c) => c,
      (r, c) => (r === 0 && c === 0 ? 12 : 0),
    );
    expect(pack.groundAt(34.41, 35.8)).toBeCloseTo(0, 5);
    expect(pack.groundAt(34.41, 35.82)).toBeCloseTo(40, 5);
    expect(pack.groundAt(34.41, 35.81)).toBeCloseTo(20, 5);
    expect(pack.groundAt(34.41, 35.80525)).toBeCloseTo(10.5, 3);
    expect(pack.buildingAt(34.41999, 35.80001)).toBe(12);
    expect(pack.buildingAt(34.41, 35.81)).toBe(0);
    expect(pack.buildingAt(35, 36)).toBe(0);
    expect(pack.contains(34.41, 35.81)).toBe(true);
    expect(pack.contains(34.43, 35.81)).toBe(false);
  });

  it('survives being written, gzipped and read back', async () => {
    const pack = makePack(
      (r, c) => r + c,
      (r, c) => (r + c) % 7,
    );
    const raw = pack.serialize();
    const zipped = await new Response(
      new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer();
    for (const bytes of [raw, zipped]) {
      const back = await loadTerrainPack(bytes);
      expect(back.header).toEqual(pack.header);
      expect(back.groundAt(34.4123, 35.8077)).toBeCloseTo(pack.groundAt(34.4123, 35.8077), 6);
      expect(back.buildingAt(34.4123, 35.8077)).toBe(pack.buildingAt(34.4123, 35.8077));
    }
    expect(() => TerrainPack.parse(new ArrayBuffer(32))).toThrow('not a terrain pack');
  });
});

describe('path analysis', () => {
  it('finds a flat open path with low antennas partly obstructed by the ground itself', () => {
    const path = analyzePath(
      makePack(() => 50),
      west,
      east,
      868,
    );
    expect(path.distanceM).toBeCloseTo(1468, -1);
    // Antennas 3 m up; the Fresnel zone at the middle of 1.47 km is 11 m wide.
    expect(path.sight).toBe('partial');
    expect(path.worstClearance).toBeGreaterThan(0.2);
    expect(path.worstClearance).toBeLessThan(0.35);
    expect(path.freeSpaceDb).toBeCloseTo(94.5, 0);
  });

  it('calls a path clear when both antennas stand high above flat ground', () => {
    const path = analyzePath(
      makePack(() => 50),
      { ...west, heightM: 30 },
      { ...east, heightM: 30 },
      868,
    );
    expect(path.sight).toBe('clear');
    expect(path.diffractionDb).toBe(0);
    expect(path.pathLossDb).toBeCloseTo(path.freeSpaceDb, 6);
  });

  it('is blocked by a ridge and charges for it', () => {
    // A 40 m ridge across the middle columns.
    const ridge = makePack((_r, c) => (c >= 19 && c <= 21 ? 90 : 50));
    const path = analyzePath(ridge, west, east, 868);
    expect(path.sight).toBe('blocked');
    expect(path.worstClearanceM).toBeLessThan(-30);
    expect(path.diffractionDb).toBeGreaterThan(25);
  });

  it('is blocked by a building in the way but not by the one the antenna is fixed to', () => {
    // A 30 m block in the middle of the path, and a 30 m block under the western antenna.
    const pack = makePack(
      () => 50,
      (r, c) => (r >= 195 && r <= 205 && ((c >= 195 && c <= 205) || (c >= 38 && c <= 41)) ? 30 : 0),
    );
    const blocked = analyzePath(pack, west, east, 868);
    expect(blocked.sight).toBe('blocked');
    expect(blocked.worstAtM).toBeGreaterThan(600);
    expect(blocked.worstAtM).toBeLessThan(850);

    const onlyOwn = makePack(
      () => 50,
      (r, c) => (r >= 195 && r <= 205 && c >= 38 && c <= 41 ? 30 : 0),
    );
    expect(analyzePath(onlyOwn, west, east, 868).diffractionDb).toBeLessThan(
      blocked.diffractionDb - 10,
    );
  });

  it('puts a rooftop antenna on top of the building under it', () => {
    const pack = makePack(
      () => 50,
      (r, c) => (r >= 195 && r <= 205 && c >= 38 && c <= 41 ? 30 : 0),
    );
    const ground = analyzePath(pack, west, east, 868);
    const roof = analyzePath(pack, { ...west, mount: 'roof' }, east, 868);
    expect(ground.fromAltM).toBeCloseTo(53, 5);
    expect(roof.fromAltM).toBeCloseTo(83, 5);
  });

  it('sees over a town from a hill', () => {
    // 15 m buildings across the middle of the path.
    const town = (_r: number, c: number): number => (c >= 150 && c <= 250 ? 15 : 0);
    // The western end stands at the edge of a plateau 80 m above the town.
    const hill = makePack((_r, c) => (c < 5 ? 100 : 20), town);
    const flat = makePack(() => 20, town);
    const fromHill = analyzePath(hill, { ...west, heightM: 5 }, east, 868);
    const fromFlat = analyzePath(flat, { ...west, heightM: 5 }, east, 868);
    expect(fromFlat.sight).toBe('blocked');
    expect(fromHill.sight).toBe('clear');
    expect(fromHill.diffractionDb).toBe(0);
    expect(fromFlat.diffractionDb).toBeGreaterThan(15);
  });

  it('flags an end outside the terrain data', () => {
    const path = analyzePath(
      makePack(() => 50),
      west,
      { ...east, lon: 35.9 },
      868,
    );
    expect(path.outside).toBe(true);
  });
});

describe('link budget', () => {
  it('keeps both ends at 14 dBm with the default hardware', () => {
    const eirp = eirpDbm(DEFAULT_RADIO);
    expect(eirp.node).toBeCloseTo(14, 5);
    expect(eirp.gateway).toBeCloseTo(13.5, 5);
  });

  it('judges by the weaker direction and picks the fastest setting with margin', () => {
    // Loss 100 dB: downlink = 11 + 5 - 100.5 = -84.5 dBm, far above SF7 + 10 dB.
    const strong = linkBudget({ pathLossDb: 100, sight: 'clear' }, DEFAULT_RADIO);
    expect(strong.downlinkDbm).toBeCloseTo(-84.5, 5);
    expect(strong.uplinkDbm).toBeCloseTo(-83.5, 5);
    expect(strong.spreadingFactor).toBe(7);
    expect(strong.verdict).toBe('good');

    // Loss 143 dB: -127.5 dBm. SF12 keeps 8.5 dB, short of the 10 dB margin.
    const weak = linkBudget({ pathLossDb: 143, sight: 'clear' }, DEFAULT_RADIO);
    expect(weak.spreadingFactor).toBeNull();
    expect(weak.marginDb).toBeCloseTo(8.5, 5);
    expect(weak.verdict).toBe('weak');

    // Loss 141 dB: -125.5 dBm. SF12 keeps 10.5 dB.
    expect(linkBudget({ pathLossDb: 141, sight: 'clear' }, DEFAULT_RADIO).spreadingFactor).toBe(12);
    expect(linkBudget({ pathLossDb: 155, sight: 'clear' }, DEFAULT_RADIO).verdict).toBe('none');
    // The clutter allowance is charged on a blocked or partly blocked path only.
    const blocked = { pathLossDb: 100, sight: 'blocked' as const };
    expect(linkBudget(blocked, DEFAULT_RADIO).downlinkDbm).toBeCloseTo(-94.5, 5);
    expect(linkBudget(blocked, { ...DEFAULT_RADIO, clutterDb: 20 }).downlinkDbm).toBeCloseTo(
      -104.5,
      5,
    );
    expect(
      linkBudget({ pathLossDb: 100, sight: 'clear' }, { ...DEFAULT_RADIO, clutterDb: 20 })
        .downlinkDbm,
    ).toBeCloseTo(-84.5, 5);
  });
});

describe('plan analysis', () => {
  const site = (id: string, kind: Site['kind'], lon: number, lat = 34.41): Site => ({
    id,
    kind,
    name: id,
    lat,
    lon,
    heightM: kind === 'gateway' ? 10 : 3,
    mount: 'ground',
  });

  it('reports each node against every gateway, best first', () => {
    // A ridge between the western gateway and the nodes; the eastern gateway has a clear run.
    const pack = makePack((_r, c) => (c >= 9 && c <= 11 ? 120 : 50));
    const report = analyzePlan(pack, {
      radio: DEFAULT_RADIO,
      sites: [
        site('gw-west', 'gateway', 35.802),
        site('gw-east', 'gateway', 35.818),
        site('n1', 'node', 35.812),
        site('n2', 'node', 35.814),
      ],
    });
    expect(report.nodes).toHaveLength(2);
    expect(report.nodes[0].links).toHaveLength(2);
    expect(report.nodes[0].best?.gatewayId).toBe('gw-east');
    expect(report.nodes[0].links[1].diffractionDb).toBeGreaterThan(20);
    expect(report.counts.good).toBe(2);
  });

  it('counts nodes with no gateway as unserved', () => {
    const report = analyzePlan(
      makePack(() => 50),
      { radio: DEFAULT_RADIO, sites: [site('n1', 'node', 35.81)] },
    );
    expect(report.nodes[0].best).toBeNull();
    expect(report.counts.unserved).toBe(1);
  });
});

describe('coverage', () => {
  it('shades the far side of a ridge and skips cells under buildings', () => {
    const pack = makePack(
      (_r, c) => (c >= 19 && c <= 21 ? 400 : 50),
      (r, c) => (r >= 100 && r < 110 && c >= 100 && c < 110 ? 10 : 0),
    );
    const gateway: Site = {
      id: 'g',
      kind: 'gateway',
      name: 'g',
      lat: 34.41,
      lon: 35.803,
      heightM: 10,
      mount: 'ground',
    };
    const grid = computeCoverage(pack, gateway, DEFAULT_RADIO, {
      nodeHeightM: 3,
      radiusM: 3000,
      cellM: 50,
    });
    const cell = (lat: number, lon: number): number => {
      const { south, west: w, north, east: e } = grid.bbox;
      const r = Math.floor(((north - lat) / (north - south)) * grid.rows);
      const c = Math.floor(((lon - w) / (e - w)) * grid.cols);
      return grid.cells[r * grid.cols + c];
    };
    expect(cell(34.41, 35.806)).toBe(COVER_GOOD);
    expect(cell(34.41, 35.816)).toBe(COVER_NO_LINK);
    expect(grid.counts.good + grid.counts.weak + grid.counts.none).toBeGreaterThan(500);
    // No cell whose centre lies under the building block was judged.
    let judgedUnderBuilding = 0;
    for (let r = 0; r < grid.rows; r++)
      for (let c = 0; c < grid.cols; c++) {
        const lat = grid.bbox.north - ((r + 0.5) / grid.rows) * (grid.bbox.north - grid.bbox.south);
        const lon = grid.bbox.west + ((c + 0.5) / grid.cols) * (grid.bbox.east - grid.bbox.west);
        if (pack.buildingAt(lat, lon) > 0 && grid.cells[r * grid.cols + c] !== COVER_NONE)
          judgedUnderBuilding++;
      }
    expect(judgedUnderBuilding).toBe(0);
  });
});

describe('suggestions', () => {
  // A plateau in the west, 80 m above a town of 12 m blocks with streets every 40 cells.
  const town = (r: number, c: number): number => (r % 40 < 28 && c % 40 < 28 ? 12 : 0);
  const pack = makePack((_r, c) => (c < 8 ? 100 : 20), town);
  const area = pack.header.bbox;

  it('lists the highest roofs first and street points beside buildings', () => {
    const roofs = rooftopCandidates(pack, area, 200, 20);
    expect(roofs.length).toBe(20);
    expect(roofs[0].groundM + roofs[0].buildingM).toBeGreaterThan(100);
    expect(roofs[0].lon).toBeLessThan(35.805);
    for (const p of streetTargets(pack, area, 100)) expect(pack.buildingAt(p.lat, p.lon)).toBe(0);
    expect(streetTargets(pack, area, 100).length).toBeGreaterThan(20);
  });

  it('puts the first gateway on the high ground and reports what it covers', () => {
    const result = suggestGateways(pack, { sites: [], radio: DEFAULT_RADIO }, { count: 2 });
    expect(result.basis).toBe('streets');
    expect(result.coveredBefore).toBe(0);
    const [first] = result.suggestions;
    expect(first.groundM).toBeGreaterThan(60);
    expect(first.adds).toBeGreaterThan(result.targets * 0.5);
    expect(first.coveredAfter).toBe(first.adds);
    if (result.suggestions[1])
      expect(result.suggestions[1].coveredAfter).toBe(first.adds + result.suggestions[1].adds);
  });

  it('gives the same answer for views of the map that differ a little', () => {
    const view = { south: 34.404, west: 35.803, north: 34.416, east: 35.817 };
    const nudged = { south: 34.4041, west: 35.8032, north: 34.4159, east: 35.8169 };
    expect(searchArea(pack, nudged)).toEqual(searchArea(pack, view));
    // The searched area is never smaller than what was asked for, and stays inside the pack.
    const searched = searchArea(pack, view);
    expect(searched.south).toBeLessThanOrEqual(view.south);
    expect(searched.north).toBeGreaterThanOrEqual(view.north);
    expect(searched.west).toBeGreaterThanOrEqual(area.west);
    const plan = { sites: [], radio: DEFAULT_RADIO };
    const first = suggestGateways(pack, plan, { count: 2, area: view });
    expect(suggestGateways(pack, plan, { count: 2, area: nudged })).toEqual(first);
    expect(suggestGateways(pack, plan, { count: 2, area: view })).toEqual(first);
    expect(first.area).toEqual(searched);
  });

  it('proposes node sites with a good link, spaced apart, away from buildings', () => {
    const gateway: Site = {
      id: 'g',
      kind: 'gateway',
      name: 'g',
      lat: 34.41,
      lon: 35.803,
      heightM: 3,
      mount: 'roof',
    };
    const placed: Site = {
      id: 'n',
      kind: 'node',
      name: 'n',
      lat: 34.41825,
      lon: 35.81175,
      heightM: 3,
      mount: 'ground',
    };
    const plan = { radio: DEFAULT_RADIO, sites: [gateway, placed] };
    const result = suggestNodes(pack, plan, { count: 4, spacingM: 300 });
    expect(result.suggestions.length).toBeGreaterThan(1);
    expect(result.reachable).toBeLessThanOrEqual(result.candidates);
    const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
      Math.hypot((a.lat - b.lat) * 110_540, (a.lon - b.lon) * 111_320 * Math.cos(0.6));
    const all = [placed, ...result.suggestions];
    for (const s of result.suggestions) {
      expect(s.link.verdict).toBe('good');
      expect(pack.buildingAt(s.lat, s.lon)).toBe(0);
      expect(metres(s, gateway)).toBeGreaterThan(95);
      // Each one keeps its distance from the node already placed and from the others.
      for (const other of all) if (other !== s) expect(metres(s, other)).toBeGreaterThan(290);
    }
    // The same plan gives the same sites every time.
    expect(suggestNodes(pack, plan, { count: 4, spacingM: 300 })).toEqual(result);
    // Without a gateway there is nothing to judge a site by.
    expect(
      suggestNodes(pack, { radio: DEFAULT_RADIO, sites: [placed] }, { count: 3 }).suggestions,
    ).toEqual([]);
  });

  it("covers the plan's own nodes when it has some, and counts what is already covered", () => {
    const node = (id: string, lat: number, lon: number): Site => ({
      id,
      kind: 'node',
      name: id,
      lat,
      lon,
      heightM: 3,
      mount: 'ground',
    });
    // Street points: row and column offsets of 30-39 within a 40-cell block are open.
    const plan = {
      radio: DEFAULT_RADIO,
      sites: [node('a', 34.41825, 35.81175), node('b', 34.40825, 35.81575)],
    };
    const result = suggestGateways(pack, plan, { count: 1 });
    expect(result.basis).toBe('nodes');
    expect(result.targets).toBe(2);
    expect(result.suggestions[0].coveredAfter).toBe(2);

    const withGateway = {
      ...plan,
      sites: [
        ...plan.sites,
        { ...result.suggestions[0], id: 'g', kind: 'gateway' as const, name: 'g' },
      ],
    };
    const again = suggestGateways(pack, withGateway, { count: 1 });
    expect(again.coveredBefore).toBe(2);
    expect(again.suggestions).toHaveLength(0);
  });

  it('finds a better spot or height for a node hidden behind a ridge', () => {
    // A wall of ground, open only north of the middle.
    const ridge = makePack((r, c) => (c >= 19 && c <= 21 && r >= 18 ? 120 : 50));
    const plan = {
      radio: DEFAULT_RADIO,
      sites: [
        {
          id: 'g',
          kind: 'gateway' as const,
          name: 'g',
          lat: 34.4112,
          lon: 35.803,
          heightM: 10,
          mount: 'ground' as const,
        },
        {
          id: 'n',
          kind: 'node' as const,
          name: 'n',
          lat: 34.4105,
          lon: 35.8125,
          heightM: 3,
          mount: 'ground' as const,
        },
      ],
    };
    const advice = adviseNode(ridge, plan, 'n', 150, 25);
    expect(advice.current?.verdict).not.toBe('good');
    expect(advice.moves.length).toBeGreaterThan(0);
    expect(advice.moves[0].link.verdict).toBe('good');
    expect(advice.moves[0].lat).toBeGreaterThan(34.4105);
    expect(() => adviseNode(ridge, plan, 'missing')).toThrow('no node');
  });
});

describe('terrain tiles for the map', () => {
  it('encodes the ground height of each pixel, and sea level far outside the pack', () => {
    const pack = makePack(() => 123.5);
    // Zoom 13 tile over the middle of the test square (lat 34.41, lon 35.81).
    const z = 13;
    const x = Math.floor(((35.81 + 180) / 360) * 2 ** z);
    const latRad = (34.41 * Math.PI) / 180;
    const y = Math.floor(
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * 2 ** z,
    );
    const pixels = demTilePixels(pack, z, x, y);
    const height = (o: number): number =>
      pixels[o] * 256 + pixels[o + 1] + pixels[o + 2] / 256 - 32768;
    const heights = new Set<number>();
    for (let o = 0; o < pixels.length; o += 4) heights.add(Math.round(height(o) * 10) / 10);
    // Inside the pack every pixel is the ground; past its edge the height eases down.
    expect(Math.max(...heights)).toBe(123.5);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
    expect(pixels[3]).toBe(255);
    // A tile far away is all sea level.
    const far = demTilePixels(pack, z, x + 50, y);
    expect(far[0] * 256 + far[1] + far[2] / 256 - 32768).toBe(0);
  });

  it('eases the drawn ground down past the edge of the pack, with no wall', () => {
    const pack = makePack(() => 400);
    const { north, east } = pack.header.bbox;
    const lat = north - 0.001;
    const metresPerDegree = 111_320 * Math.cos((lat * Math.PI) / 180);
    const at = (metres: number): number =>
      displayGround(pack, lat, east + metres / metresPerDegree);
    expect(at(-50)).toBeCloseTo(400, 5);
    // Just outside is almost the edge height, not a drop to zero.
    expect(at(20)).toBeGreaterThan(399);
    expect(at(DEM_FADE_M / 2)).toBeCloseTo(200, 0);
    expect(at(DEM_FADE_M)).toBe(0);
    expect(at(DEM_FADE_M * 3)).toBe(0);
    // Never steeper than a hillside: at most 1 m down per 4 m out.
    for (let m = 0; m < DEM_FADE_M; m += 50) expect(at(m) - at(m + 50)).toBeLessThan(12.5);
  });

  it('writes the tile as a PNG that holds every pixel exactly', async () => {
    // Heights must survive untouched: one step in the red channel is 256 m.
    const width = 5;
    const height = 3;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37 + 11) % 256;
    const png = new Uint8Array(await encodePng(pixels, width, height));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(png.buffer);
    expect(String.fromCharCode(...png.subarray(12, 16))).toBe('IHDR');
    expect([view.getUint32(16), view.getUint32(20), png[24], png[25]]).toEqual([
      width,
      height,
      8,
      6,
    ]);
    const dataLength = view.getUint32(33);
    expect(String.fromCharCode(...png.subarray(37, 41))).toBe('IDAT');
    const rows = inflateSync(png.subarray(41, 41 + dataLength));
    const back: number[] = [];
    for (let y = 0; y < height; y++) {
      const start = y * (width * 4 + 1);
      expect(rows[start]).toBe(0);
      back.push(...rows.subarray(start + 1, start + 1 + width * 4));
    }
    expect(back).toEqual([...pixels]);
    expect(String.fromCharCode(...png.subarray(png.length - 8, png.length - 4))).toBe('IEND');
  });
});

describe('contour lines for the map', () => {
  // A round hill, 200 m at the middle of the test square, falling 10 m per grid step.
  const hill = makePack((row, col) => Math.max(0, 200 - 10 * Math.hypot(row - 20, col - 20)));

  it('draws one closed ring per level around a round hill', () => {
    const lines = contourLines(hill, { interval: 50, minPoints: 4 });
    expect(lines.map((l) => l.level)).toEqual([50, 100, 150]);
    expect(lines.map((l) => l.rank)).toEqual([1, 2, 1]);
    for (const line of lines) {
      expect(line.points[0]).toEqual(line.points[line.points.length - 1]);
      // Every point of a ring stands at the ring's height, give or take the smoothing.
      for (const [lon, lat] of line.points)
        expect(Math.abs(hill.groundAt(lat, lon) - line.level)).toBeLessThan(6);
    }
    // Higher rings are smaller.
    const span = (points: [number, number][]): number =>
      Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0]));
    expect(span(lines[0].points)).toBeGreaterThan(span(lines[1].points));
    expect(span(lines[1].points)).toBeGreaterThan(span(lines[2].points));
  });

  it('draws nothing on flat ground and skips sea level', () => {
    expect(contourLines(makePack(() => 37))).toEqual([]);
    const shore = makePack((_row, col) => col - 20);
    expect(contourLines(shore, { minPoints: 2 }).every((l) => l.level > 0)).toBe(true);
  });
});
