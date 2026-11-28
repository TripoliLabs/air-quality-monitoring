import { type NodeHealth, RESET_REASON_NAMES, type ResetReasonName } from '@aq/contracts';
import type { NodeHealthRow } from '@aq/db';

/** Below this many expected uplinks a loss rate says more about luck than the link. */
export const MIN_UPLINKS_FOR_LOSS = 10;

const isResetReason = (v: string): v is ResetReasonName =>
  (RESET_REASON_NAMES as readonly string[]).includes(v);

/** Shape a node_health row for the API: both counting windows together as "recent". */
export function toNodeHealth(r: NodeHealthRow): NodeHealth {
  const received = r.uplinksReceived + r.prevUplinksReceived;
  const lost = r.uplinksLost + r.prevUplinksLost;
  const expected = received + lost;
  const report =
    r.reportedAt && r.firmwareVersion && r.bootedAt && r.uptimeMinutes !== null
      ? {
          reportedAt: r.reportedAt.toISOString(),
          firmwareVersion: r.firmwareVersion,
          resetReason: r.resetReason && isResetReason(r.resetReason) ? r.resetReason : 'unknown',
          bootedAt: r.bootedAt.toISOString(),
          uptimeMinutes: r.uptimeMinutes,
          pmFailures: r.pmFailures ?? 0,
          envFailures: r.envFailures ?? 0,
          joins: r.joins ?? 0,
          uplinkFailures: r.uplinkFailures ?? 0,
        }
      : undefined;
  return {
    deviceId: r.sensorId,
    lastUplinkAt: r.lastUplinkAt?.toISOString(),
    rssi: r.rssi ?? undefined,
    snr: r.snr ?? undefined,
    gatewayId: r.gatewayId ?? undefined,
    recent: {
      uplinksReceived: received,
      uplinksLost: lost,
      lossPercent:
        expected >= MIN_UPLINKS_FOR_LOSS ? Math.round((lost / expected) * 1000) / 10 : undefined,
      boots: r.boots + r.prevBoots,
    },
    report,
  };
}
