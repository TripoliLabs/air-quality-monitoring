/** Judges a whole plan: every node against every gateway. */

import { analyzePath, linkBudget, type PathOptions } from './link.ts';
import type { TerrainPack } from './terrain.ts';
import type { LinkProfile, LinkResult, PlanData, RadioSettings, Site, Verdict } from './types.ts';

const RANK: Record<Verdict, number> = { good: 2, weak: 1, none: 0 };

export function analyzeLink(
  pack: TerrainPack,
  gateway: Site,
  node: Site,
  radio: RadioSettings,
  options?: PathOptions,
  profile?: { out?: LinkProfile },
): LinkResult {
  const path = analyzePath(pack, gateway, node, radio.freqMHz, options, profile);
  const budget = linkBudget(path, radio);
  return {
    gatewayId: gateway.id,
    nodeId: node.id,
    distanceM: path.distanceM,
    gatewayAltM: path.fromAltM,
    nodeAltM: path.toAltM,
    sight: path.sight,
    worstClearance: path.worstClearance,
    worstAtM: path.worstAtM,
    worstClearanceM: path.worstClearanceM,
    freeSpaceDb: path.freeSpaceDb,
    diffractionDb: path.diffractionDb,
    pathLossDb: path.pathLossDb,
    ...budget,
    outside: path.outside,
  };
}

/** The better of two links to the same node: verdict first, then spare signal. */
export function betterLink(a: LinkResult, b: LinkResult): LinkResult {
  if (RANK[a.verdict] !== RANK[b.verdict]) return RANK[a.verdict] > RANK[b.verdict] ? a : b;
  return a.marginDb >= b.marginDb ? a : b;
}

export interface NodeReport {
  node: Site;
  /** One entry per gateway, best first. Empty when the plan has no gateway. */
  links: LinkResult[];
  best: LinkResult | null;
  /** How many gateways reach the node with the fade margin kept. */
  goodGateways: number;
}

export interface PlanReport {
  nodes: NodeReport[];
  counts: Record<Verdict, number> & { unserved: number };
}

export function analyzePlan(pack: TerrainPack, plan: PlanData, options?: PathOptions): PlanReport {
  const gateways = plan.sites.filter((s) => s.kind === 'gateway');
  const counts = { good: 0, weak: 0, none: 0, unserved: 0 };
  const nodes = plan.sites
    .filter((s) => s.kind === 'node')
    .map((node): NodeReport => {
      const links = gateways
        .map((g) => analyzeLink(pack, g, node, plan.radio, options))
        .sort((a, b) => (betterLink(a, b) === a ? -1 : 1));
      const best = links[0] ?? null;
      if (best) counts[best.verdict]++;
      else counts.unserved++;
      return {
        node,
        links,
        best,
        goodGateways: links.filter((l) => l.verdict === 'good').length,
      };
    });
  return { nodes, counts };
}
