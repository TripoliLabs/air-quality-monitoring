/**
 * Placement advice worked out from the terrain alone.
 *
 * Gateways: try the highest rooftops as sites and pick, one at a time, the
 * site that reaches the most places not reached yet.
 * Nodes: look around a node that has a poor link for a spot nearby, or a
 * mounting height, that has a good one. Or propose new node sites: street
 * points with a good link, spread out from the gateways at a set spacing.
 *
 * The same plan and the same area always give the same answer. Areas are
 * lined up on a fixed grid first, so a slightly different view of the map
 * does not shift every candidate.
 *
 * The advice is only as good as the terrain data and the radio model. It
 * narrows down where to go and test; it does not replace the test.
 */

import { analyzePath, linkBudget } from './link.ts';
import { analyzeLink, betterLink } from './plan.ts';
import { metresPerDegree } from './radio.ts';
import type { TerrainPack } from './terrain.ts';
import type { LinkResult, PlanData, RadioSettings, Site, Verdict } from './types.ts';

export interface Area {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Point {
  lat: number;
  lon: number;
}

export interface GatewaySuggestOptions {
  /** How many gateways to propose. */
  count: number;
  /**
   * Where gateways may go and, without nodes in the plan, what to cover.
   * Default: 2.5 km around the plan's nodes, or the terrain's whole extent.
   */
  area?: Area;
  /** Mast height above the roof, metres. */
  mastM?: number;
  /** One candidate roof per square of this size, metres. */
  candidateSpacingM?: number;
  /** Try at most this many roofs; the squares are widened until few enough remain. */
  maxCandidates?: number;
  /** Without nodes in the plan: one street-level target per square of this size, metres. */
  targetSpacingM?: number;
  /** Height of the imagined node at each target, metres. */
  nodeHeightM?: number;
}

export interface GatewaySuggestion {
  lat: number;
  lon: number;
  mount: 'roof';
  heightM: number;
  /** Ground and roof under the site, metres. */
  groundM: number;
  buildingM: number;
  /** Targets this site adds a good link for, beyond the sites picked before it. */
  adds: number;
  /** Targets with a good link once this site is in, and the total. */
  coveredAfter: number;
  targets: number;
}

export interface GatewaySuggestResult {
  /** What was covered: the plan's own nodes, or sample points along the streets. */
  basis: 'nodes' | 'streets';
  targets: number;
  /** Targets the plan's existing gateways already reach. */
  coveredBefore: number;
  candidates: number;
  /** The area that was searched, after lining it up on the grid. */
  area: Area;
  suggestions: GatewaySuggestion[];
}

const boxOf = (pack: TerrainPack, area?: Area): Area => {
  const b = pack.header.bbox;
  if (!area) return b;
  return {
    south: Math.max(b.south, area.south),
    west: Math.max(b.west, area.west),
    north: Math.min(b.north, area.north),
    east: Math.min(b.east, area.east),
  };
};

/** Areas are widened to whole squares of this size, counted from fixed lines, metres. */
const AREA_GRID_M = 600;

/**
 * The area inside the terrain, widened outwards to a fixed grid. Two views of
 * the map that differ by less than a grid square search exactly the same area.
 */
export function searchArea(pack: TerrainPack, area?: Area): Area {
  const b = pack.header.bbox;
  if (!area) return b;
  const per = metresPerDegree((b.south + b.north) / 2);
  const dLat = AREA_GRID_M / per.lat;
  const dLon = AREA_GRID_M / per.lon;
  return boxOf(pack, {
    south: Math.floor(area.south / dLat) * dLat,
    north: Math.ceil(area.north / dLat) * dLat,
    west: Math.floor(area.west / dLon) * dLon,
    east: Math.ceil(area.east / dLon) * dLon,
  });
}

/** The highest rooftop in each square of the area, highest first. */
export function rooftopCandidates(
  pack: TerrainPack,
  area: Area,
  spacingM: number,
  limit: number,
): (Point & { groundM: number; buildingM: number })[] {
  const per = metresPerDegree((area.south + area.north) / 2);
  const rows = Math.max(1, Math.round(((area.north - area.south) * per.lat) / spacingM));
  const cols = Math.max(1, Math.round(((area.east - area.west) * per.lon) / spacingM));
  // Look at a point every 8 m inside each square.
  const sub = Math.max(2, Math.round(spacingM / 8));
  const out: (Point & { groundM: number; buildingM: number; top: number })[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let best: (Point & { groundM: number; buildingM: number; top: number }) | null = null;
      for (let i = 0; i < sub; i++) {
        const lat = area.north - ((r + (i + 0.5) / sub) / rows) * (area.north - area.south);
        for (let j = 0; j < sub; j++) {
          const lon = area.west + ((c + (j + 0.5) / sub) / cols) * (area.east - area.west);
          const buildingM = pack.buildingAt(lat, lon);
          if (buildingM <= 0) continue;
          const groundM = pack.groundAt(lat, lon);
          const top = groundM + buildingM;
          if (!best || top > best.top) best = { lat, lon, groundM, buildingM, top };
        }
      }
      if (best) out.push(best);
    }
  }
  return out.sort((a, b) => b.top - a.top).slice(0, limit);
}

/** Open ground beside buildings: where a node on a street would stand. */
export function streetTargets(pack: TerrainPack, area: Area, spacingM: number): Point[] {
  const per = metresPerDegree((area.south + area.north) / 2);
  const rows = Math.max(1, Math.round(((area.north - area.south) * per.lat) / spacingM));
  const cols = Math.max(1, Math.round(((area.east - area.west) * per.lon) / spacingM));
  const reach = 30;
  const out: Point[] = [];
  for (let r = 0; r < rows; r++) {
    const lat = area.north - ((r + 0.5) / rows) * (area.north - area.south);
    for (let c = 0; c < cols; c++) {
      const lon = area.west + ((c + 0.5) / cols) * (area.east - area.west);
      if (pack.buildingAt(lat, lon) > 0) continue;
      const dLat = reach / per.lat;
      const dLon = reach / per.lon;
      const built =
        pack.buildingAt(lat + dLat, lon) > 0 ||
        pack.buildingAt(lat - dLat, lon) > 0 ||
        pack.buildingAt(lat, lon + dLon) > 0 ||
        pack.buildingAt(lat, lon - dLon) > 0;
      if (built) out.push({ lat, lon });
    }
  }
  return out;
}

/** The targets' own extent, widened: a gateway is worth trying a few km outside it. */
function around(points: Point[], marginM: number): Area {
  const per = metresPerDegree(points[0].lat);
  return {
    south: Math.min(...points.map((p) => p.lat)) - marginM / per.lat,
    north: Math.max(...points.map((p) => p.lat)) + marginM / per.lat,
    west: Math.min(...points.map((p) => p.lon)) - marginM / per.lon,
    east: Math.max(...points.map((p) => p.lon)) + marginM / per.lon,
  };
}

/** Spare signal counted towards a site's score, per target, dB. More than this is not better. */
const SPARE_CAP_DB = 30;

export function suggestGateways(
  pack: TerrainPack,
  plan: PlanData,
  options: GatewaySuggestOptions,
): GatewaySuggestResult {
  const mastM = options.mastM ?? 3;
  const nodeHeightM = options.nodeHeightM ?? 3;
  const maxCandidates = options.maxCandidates ?? 500;
  const nodes = plan.sites.filter((s) => s.kind === 'node');
  const basis = nodes.length > 0 ? 'nodes' : 'streets';
  // With nodes, look for sites around them; otherwise over the area asked for.
  const area = searchArea(
    pack,
    options.area ?? (basis === 'nodes' ? around(nodes, 2500) : undefined),
  );
  const targets =
    basis === 'nodes'
      ? nodes.map((n) => ({ lat: n.lat, lon: n.lon, heightM: n.heightM, mount: n.mount }))
      : streetTargets(pack, area, options.targetSpacingM ?? 150).map((p) => ({
          ...p,
          heightM: nodeHeightM,
          mount: 'ground' as const,
        }));
  // Spread the candidates over the whole area: widen the squares until few enough remain.
  let spacing = options.candidateSpacingM ?? 150;
  let candidates = rooftopCandidates(pack, area, spacing, Number.POSITIVE_INFINITY);
  while (candidates.length > maxCandidates) {
    spacing *= 1.25;
    candidates = rooftopCandidates(pack, area, spacing, Number.POSITIVE_INFINITY);
  }
  // A plan's own nodes are judged exactly as the plan judges them; a sweep of street
  // points uses coarser steps, as the coverage map does.
  const path = { stepM: basis === 'nodes' ? 5 : 10 };
  /** For each target: 0 if no good link from this site, else 1 + its spare signal. */
  const reachFrom = (from: Site | (Point & { heightM: number; mount: 'roof' })): Float32Array => {
    const reached = new Float32Array(targets.length);
    targets.forEach((t, i) => {
      const budget = linkBudget(analyzePath(pack, from, t, plan.radio.freqMHz, path), plan.radio);
      if (budget.verdict === 'good') reached[i] = 1 + Math.min(budget.marginDb, SPARE_CAP_DB);
    });
    return reached;
  };

  const covered = new Uint8Array(targets.length);
  for (const g of plan.sites.filter((s) => s.kind === 'gateway')) {
    reachFrom(g).forEach((v, i) => {
      if (v) covered[i] = 1;
    });
  }
  const coveredBefore = covered.reduce((a, v) => a + v, 0);

  const reach = candidates.map((c) => reachFrom({ ...c, heightM: mastM, mount: 'roof' }));
  const taken = new Set<number>();
  const suggestions: GatewaySuggestion[] = [];
  let total = coveredBefore;
  for (let k = 0; k < options.count; k++) {
    let best = -1;
    let bestAdds = 0;
    let bestSpare = 0;
    reach.forEach((r, ci) => {
      if (taken.has(ci)) return;
      let adds = 0;
      let spare = 0;
      for (let i = 0; i < r.length; i++) {
        if (r[i] && !covered[i]) {
          adds++;
          spare += r[i];
        }
      }
      // Most new targets first; between equals, the stronger links.
      if (adds > bestAdds || (adds === bestAdds && adds > 0 && spare > bestSpare)) {
        bestAdds = adds;
        bestSpare = spare;
        best = ci;
      }
    });
    if (best < 0) break;
    taken.add(best);
    reach[best].forEach((v, i) => {
      if (v) covered[i] = 1;
    });
    total += bestAdds;
    const c = candidates[best];
    suggestions.push({
      lat: c.lat,
      lon: c.lon,
      mount: 'roof',
      heightM: mastM,
      groundM: c.groundM,
      buildingM: c.buildingM,
      adds: bestAdds,
      coveredAfter: total,
      targets: targets.length,
    });
  }
  return {
    basis,
    targets: targets.length,
    coveredBefore,
    candidates: candidates.length,
    area,
    suggestions,
  };
}

/** Node sites closer to a gateway than this are not proposed, metres. */
const NEAR_GATEWAY_M = 100;

export interface NodeSuggestOptions {
  /** How many node sites to propose. */
  count: number;
  /** Where to look. Default: 2.5 km around the plan's gateways. */
  area?: Area;
  /** Least distance between nodes, new and existing, metres. */
  spacingM?: number;
  /** Mounting height of the imagined node above the street, metres. */
  heightM?: number;
  /** One street point tried per square of this size, metres. */
  candidateSpacingM?: number;
}

export interface NodeSuggestion {
  lat: number;
  lon: number;
  mount: 'ground';
  heightM: number;
  /** Its best link to the plan's gateways. Always a good one. */
  link: LinkResult;
  /** Distance to the nearest other node, new or existing; null if it is the only one. */
  nearestNodeM: number | null;
}

export interface NodeSuggestResult {
  /** Street points tried, and how many of them have a good link. */
  candidates: number;
  reachable: number;
  spacingM: number;
  area: Area;
  suggestions: NodeSuggestion[];
}

/**
 * New node sites: street points with a good link to a gateway, at least
 * `spacingM` from every other node, picked outwards from the gateways.
 *
 * This spreads nodes evenly over what the gateways reach. It knows nothing of
 * traffic, industry or where people live; which streets matter is for people
 * to decide.
 */
export function suggestNodes(
  pack: TerrainPack,
  plan: PlanData,
  options: NodeSuggestOptions,
): NodeSuggestResult {
  const spacingM = options.spacingM ?? 500;
  const heightM = options.heightM ?? 3;
  const gateways = plan.sites.filter((s) => s.kind === 'gateway');
  const area = searchArea(
    pack,
    options.area ?? (gateways.length ? around(gateways, 2500) : undefined),
  );
  if (gateways.length === 0)
    return { candidates: 0, reachable: 0, spacingM, area, suggestions: [] };

  const per = metresPerDegree((area.south + area.north) / 2);
  const apart = (a: Point, b: Point): number =>
    Math.hypot((a.lat - b.lat) * per.lat, (a.lon - b.lon) * per.lon);
  const points = streetTargets(pack, area, options.candidateSpacingM ?? 50);
  const good: { point: Point; link: LinkResult; fromGateway: number }[] = [];
  for (const point of points) {
    const site = {
      id: 'candidate',
      kind: 'node',
      name: '',
      ...point,
      heightM,
      mount: 'ground',
    } as Site;
    const link = bestLink(pack, gateways, site, plan.radio);
    if (link?.verdict !== 'good') continue;
    const fromGateway = Math.min(...gateways.map((g) => apart(g, point)));
    // A node at the foot of the gateway says little about the link.
    if (fromGateway >= NEAR_GATEWAY_M) good.push({ point, link, fromGateway });
  }
  // Nearest to a gateway first; between equals, the stronger link, then a fixed order.
  good.sort(
    (a, b) =>
      a.fromGateway - b.fromGateway ||
      b.link.marginDb - a.link.marginDb ||
      a.point.lat - b.point.lat ||
      a.point.lon - b.point.lon,
  );

  const placed: Point[] = plan.sites.filter((s) => s.kind === 'node');
  const suggestions: NodeSuggestion[] = [];
  for (const candidate of good) {
    if (suggestions.length >= options.count) break;
    const nearest = placed.length
      ? Math.min(...placed.map((p) => apart(p, candidate.point)))
      : null;
    if (nearest !== null && nearest < spacingM) continue;
    suggestions.push({
      ...candidate.point,
      mount: 'ground',
      heightM,
      link: candidate.link,
      nearestNodeM: nearest,
    });
    placed.push(candidate.point);
  }
  return { candidates: points.length, reachable: good.length, spacingM, area, suggestions };
}

export interface NodeAdvice {
  /** The node's best link as placed. Null if the plan has no gateway. */
  current: LinkResult | null;
  /** Better spots nearby, best first. Empty if none beats the current one. */
  moves: { lat: number; lon: number; movedM: number; link: LinkResult }[];
  /** The lowest mounting height at the current spot that gives a good link, if any up to 15 m. */
  raiseToM: number | null;
}

const RANK: Record<Verdict, number> = { good: 2, weak: 1, none: 0 };

function bestLink(
  pack: TerrainPack,
  gateways: Site[],
  node: Site,
  radio: RadioSettings,
): LinkResult | null {
  let best: LinkResult | null = null;
  for (const g of gateways) {
    const link = analyzeLink(pack, g, node, radio);
    best = best ? betterLink(best, link) : link;
  }
  return best;
}

/** For one node: is there a better spot within `radiusM`, or a height that fixes it? */
export function adviseNode(
  pack: TerrainPack,
  plan: PlanData,
  nodeId: string,
  radiusM = 80,
  stepM = 10,
): NodeAdvice {
  const node = plan.sites.find((s) => s.id === nodeId && s.kind === 'node');
  if (!node) throw new Error(`no node "${nodeId}" in the plan`);
  const gateways = plan.sites.filter((s) => s.kind === 'gateway');
  const current = bestLink(pack, gateways, node, plan.radio);
  if (!current) return { current, moves: [], raiseToM: null };

  const per = metresPerDegree(node.lat);
  const moves: NodeAdvice['moves'] = [];
  const n = Math.floor(radiusM / stepM);
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      if (i === 0 && j === 0) continue;
      const movedM = Math.hypot(i, j) * stepM;
      if (movedM > radiusM) continue;
      const lat = node.lat + (i * stepM) / per.lat;
      const lon = node.lon + (j * stepM) / per.lon;
      // A node fixed at street level cannot stand inside a building.
      if (node.mount === 'ground' && pack.buildingAt(lat, lon) > 0) continue;
      const link = bestLink(pack, gateways, { ...node, lat, lon }, plan.radio);
      if (!link) continue;
      const better =
        RANK[link.verdict] > RANK[current.verdict] ||
        (RANK[link.verdict] === RANK[current.verdict] && link.marginDb > current.marginDb + 3);
      if (better) moves.push({ lat, lon, movedM, link });
    }
  }
  moves.sort((a, b) =>
    RANK[a.link.verdict] !== RANK[b.link.verdict]
      ? RANK[b.link.verdict] - RANK[a.link.verdict]
      : b.link.marginDb - b.movedM / 10 - (a.link.marginDb - a.movedM / 10),
  );

  let raiseToM: number | null = null;
  if (current.verdict !== 'good') {
    for (let h = Math.ceil(node.heightM) + 1; h <= 15; h++) {
      if (bestLink(pack, gateways, { ...node, heightM: h }, plan.radio)?.verdict === 'good') {
        raiseToM = h;
        break;
      }
    }
  }
  return { current, moves: moves.slice(0, 5), raiseToM };
}
