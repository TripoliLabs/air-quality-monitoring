/** A plan: gateways and nodes placed on the map, and the radio figures to judge them by. */

export type SiteKind = 'gateway' | 'node';

/**
 * Where the antenna's height is measured from: the ground (a pole, a wall, a
 * balcony), or the top of the building under the point (a rooftop mast).
 */
export type Mount = 'ground' | 'roof';

export interface Site {
  id: string;
  kind: SiteKind;
  name: string;
  lat: number;
  lon: number;
  /** Antenna height in metres above the ground or the roof, per `mount`. */
  heightM: number;
  mount: Mount;
  note?: string;
}

export interface RadioSettings {
  freqMHz: number;
  /** Power at the node's radio, dBm, before its antenna. */
  nodeTxDbm: number;
  nodeGainDbi: number;
  /** Power at the gateway's radio, dBm, before cable and antenna. */
  gatewayTxDbm: number;
  gatewayGainDbi: number;
  /** Loss in the cable between gateway and antenna, dB. */
  cableLossDb: number;
  /** Signal kept in reserve for fading, rain and whatever the map does not show, dB. */
  fadeMarginDb: number;
  /**
   * Loss added to every link whose path is not clear, dB: what the map does not
   * show. The model alone comes out about 13 dB more hopeful than the
   * Okumura-Hata urban formula for a 50 m gateway and a 3 m node at 2 km, so
   * the default takes most of that back until field tests say otherwise.
   */
  clutterDb: number;
}

export interface PlanData {
  sites: Site[];
  radio: RadioSettings;
}

/** Defaults follow the hardware we have and Lebanon's 14 dBm e.i.r.p. limit. */
export const DEFAULT_RADIO: RadioSettings = {
  freqMHz: 868,
  nodeTxDbm: 12,
  nodeGainDbi: 2,
  gatewayTxDbm: 11,
  gatewayGainDbi: 3,
  cableLossDb: 0.5,
  fadeMarginDb: 10,
  clutterDb: 10,
};

export const DEFAULT_HEIGHT: Record<SiteKind, { heightM: number; mount: Mount }> = {
  gateway: { heightM: 3, mount: 'roof' },
  node: { heightM: 3, mount: 'ground' },
};

/** Is the straight path open? Judged on the first Fresnel zone. */
export type Sight = 'clear' | 'partial' | 'blocked';

/** Will the link work? */
export type Verdict = 'good' | 'weak' | 'none';

export interface LinkProfile {
  /** Distance from the gateway, metres. */
  d: Float32Array;
  /** Ground height above sea level, metres. */
  ground: Float32Array;
  /** Top of whatever stands there (ground plus building), metres above sea level. */
  top: Float32Array;
  /** Height of the straight line between the antennas, with the Earth's curve taken off. */
  line: Float32Array;
  /** Radius of the first Fresnel zone, metres. */
  fresnel: Float32Array;
}

export interface LinkResult {
  gatewayId: string;
  nodeId: string;
  distanceM: number;
  /** Antenna heights above sea level. */
  gatewayAltM: number;
  nodeAltM: number;
  sight: Sight;
  /** Smallest clearance along the path as a share of the Fresnel radius. Negative: blocked. */
  worstClearance: number;
  /** Where that is, metres from the gateway, and how far the line passes above (+) or below (-). */
  worstAtM: number;
  worstClearanceM: number;
  freeSpaceDb: number;
  diffractionDb: number;
  pathLossDb: number;
  /** Predicted signal at the gateway (uplink) and at the node (downlink), dBm. */
  uplinkDbm: number;
  downlinkDbm: number;
  /** Spare signal on the weaker direction at the slowest setting (SF12), dB. */
  marginDb: number;
  /** Fastest spreading factor that keeps the fade margin, or null if none does. */
  spreadingFactor: number | null;
  verdict: Verdict;
  /** Either end lies outside the terrain data. */
  outside: boolean;
}
