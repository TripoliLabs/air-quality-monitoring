import type { NodeHealthRow } from '@aq/db';
import type { HealthReport } from '@aq/telemetry-codec';

/**
 * How a node's health row changes when an uplink or a health report arrives.
 * Pure, so the rules are unit-tested without a database (see node-health.test.ts).
 */

/** Losses and boots are counted per 24 h; the previous window is kept too. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;
/** A gap this large is a counter we cannot make sense of, not real loss. */
export const MAX_GAP = 1000;

export type NodeHealthUpdate = Partial<Omit<NodeHealthRow, 'sensorId'>>;

interface Windowed {
  windowStartedAt: Date;
  uplinksReceived: number;
  uplinksLost: number;
  boots: number;
  prevUplinksReceived: number;
  prevUplinksLost: number;
  prevBoots: number;
}

/** The counting windows as they stand at `at`: rolled over once 24 h have passed. */
export function rollWindow(prev: NodeHealthRow | undefined, at: Date): Windowed {
  const started = prev?.windowStartedAt;
  if (!prev || !started) {
    return {
      windowStartedAt: at,
      uplinksReceived: 0,
      uplinksLost: 0,
      boots: 0,
      prevUplinksReceived: 0,
      prevUplinksLost: 0,
      prevBoots: 0,
    };
  }
  const age = at.getTime() - started.getTime();
  if (age < WINDOW_MS) {
    return {
      windowStartedAt: started,
      uplinksReceived: prev.uplinksReceived,
      uplinksLost: prev.uplinksLost,
      boots: prev.boots,
      prevUplinksReceived: prev.prevUplinksReceived,
      prevUplinksLost: prev.prevUplinksLost,
      prevBoots: prev.prevBoots,
    };
  }
  // One window ago the current counts become the previous ones; two or more and
  // the node was silent for a whole window, so the previous one is empty.
  const oneBack = age < 2 * WINDOW_MS;
  return {
    windowStartedAt: at,
    uplinksReceived: 0,
    uplinksLost: 0,
    boots: 0,
    prevUplinksReceived: oneBack ? prev.uplinksReceived : 0,
    prevUplinksLost: oneBack ? prev.uplinksLost : 0,
    prevBoots: oneBack ? prev.boots : 0,
  };
}

/** Uplinks missed between the previous frame counter and this one. */
export function lostBetween(prevFCnt: number | null | undefined, fCnt: number): number {
  if (prevFCnt === null || prevFCnt === undefined) return 0;
  // Equal: a repeat of the same frame. Lower: the node re-joined and its counter
  // restarted, which loses nothing by itself.
  if (fCnt <= prevFCnt) return 0;
  const gap = fCnt - prevFCnt - 1;
  return gap > MAX_GAP ? 0 : gap;
}

export interface UplinkMeta {
  at: Date;
  fCnt?: number;
  rxInfo?: Array<{ gatewayId?: string; rssi?: number; snr?: number }>;
}

/** The gateway that heard the uplink best (highest RSSI). */
export function bestGateway(
  rxInfo: UplinkMeta['rxInfo'],
): { gatewayId?: string; rssi?: number; snr?: number } | undefined {
  if (!rxInfo || rxInfo.length === 0) return undefined;
  return rxInfo.reduce((best, rx) =>
    (rx.rssi ?? Number.NEGATIVE_INFINITY) > (best.rssi ?? Number.NEGATIVE_INFINITY) ? rx : best,
  );
}

/** Apply one uplink's radio metadata. Every uplink counts, whatever its fPort. */
export function applyUplink(prev: NodeHealthRow | undefined, meta: UplinkMeta): NodeHealthUpdate {
  const repeat = meta.fCnt !== undefined && prev?.fCnt === meta.fCnt;
  const window = rollWindow(prev, meta.at);
  const gateway = bestGateway(meta.rxInfo);
  const update: NodeHealthUpdate = { ...window, lastUplinkAt: meta.at, updatedAt: meta.at };
  if (gateway) {
    update.rssi = gateway.rssi !== undefined ? Math.round(gateway.rssi) : null;
    update.snr = gateway.snr ?? null;
    update.gatewayId = gateway.gatewayId ?? null;
  }
  if (repeat) return update;
  update.uplinksReceived = window.uplinksReceived + 1;
  if (meta.fCnt !== undefined) {
    update.uplinksLost = window.uplinksLost + lostBetween(prev?.fCnt, meta.fCnt);
    update.fCnt = meta.fCnt;
  }
  return update;
}

/** Apply the node's own health report. A report whose uptime went down starts a new boot. */
export function applyHealthReport(
  prev: NodeHealthRow | undefined,
  report: HealthReport,
  at: Date,
): NodeHealthUpdate {
  const window = rollWindow(prev, at);
  const prevUptime = prev?.uptimeMinutes;
  const newBoot =
    prevUptime === null || prevUptime === undefined || report.uptimeMinutes < prevUptime;
  return {
    ...window,
    boots: window.boots + (newBoot ? 1 : 0),
    updatedAt: at,
    reportedAt: at,
    firmwareVersion: report.firmwareVersion,
    resetReason: report.resetReason,
    bootedAt: new Date(at.getTime() - report.uptimeMinutes * 60_000),
    uptimeMinutes: report.uptimeMinutes,
    pmFailures: report.pmFailures,
    envFailures: report.envFailures,
    joins: report.joins,
    uplinkFailures: report.uplinkFailures,
  };
}
