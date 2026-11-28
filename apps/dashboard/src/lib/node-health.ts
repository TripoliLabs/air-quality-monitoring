import type { NodeHealth, ResetReason } from '../types';

/** Below these the link is close to dropping packets. */
export const WEAK_RSSI_DBM = -115;
export const WEAK_SNR_DB = -10;
/** More than this share of uplinks lost over the last day or two. */
export const LOSSY_PERCENT = 10;
/** This many boots over the last day or two is not a one-off. */
export const RESTARTS_OFTEN = 3;
/** A crash this recent is worth a look even if it has not happened again. */
export const RECENT_CRASH_MS = 48 * 60 * 60 * 1000;

/** Boots the firmware did not choose: a crash, a hang, or the supply sagging. */
export const UNPLANNED_RESETS: readonly ResetReason[] = ['panic', 'watchdog', 'brownout'];

export type NodeIssue =
  | { kind: 'signal'; rssi?: number; snr?: number }
  | { kind: 'loss'; percent: number }
  | { kind: 'restarts'; boots: number }
  | { kind: 'crash'; reason: ResetReason; at: number };

/**
 * What is wrong with a node's link or firmware, most urgent first. `rssi` falls
 * back to the latest reading's signal for nodes that have no health row yet.
 */
export function nodeIssues(
  health: NodeHealth | undefined,
  fallbackRssi: number | undefined,
  now: number,
): NodeIssue[] {
  const issues: NodeIssue[] = [];
  if (health?.boots !== undefined && health.boots >= RESTARTS_OFTEN) {
    issues.push({ kind: 'restarts', boots: health.boots });
  } else if (
    health?.resetReason &&
    health.bootedAt !== undefined &&
    UNPLANNED_RESETS.includes(health.resetReason) &&
    now - health.bootedAt < RECENT_CRASH_MS
  ) {
    issues.push({ kind: 'crash', reason: health.resetReason, at: health.bootedAt });
  }
  if (health?.lossPercent !== undefined && health.lossPercent > LOSSY_PERCENT) {
    issues.push({ kind: 'loss', percent: health.lossPercent });
  }
  const rssi = health?.rssi ?? fallbackRssi;
  const snr = health?.snr;
  if ((rssi !== undefined && rssi < WEAK_RSSI_DBM) || (snr !== undefined && snr < WEAK_SNR_DB)) {
    issues.push({ kind: 'signal', rssi, snr });
  }
  return issues;
}

/** The last characters of a gateway EUI: enough to tell a handful of gateways apart. */
export function shortGateway(id: string | undefined): string | undefined {
  return id ? id.slice(-4).toUpperCase() : undefined;
}
