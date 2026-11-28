import { z } from 'zod';

/** Why a node last booted, as its health report says (see @aq/telemetry-codec). */
export const RESET_REASON_NAMES = [
  'unknown',
  'power_on',
  'external',
  'software',
  'panic',
  'watchdog',
  'brownout',
  'deep_sleep',
  'other',
] as const;
export const ResetReasonSchema = z.enum(RESET_REASON_NAMES);
export type ResetReasonName = z.infer<typeof ResetReasonSchema>;

/** What the node said about itself in its last health report (sent after a boot, then daily). */
export const NodeHealthReportSchema = z.object({
  reportedAt: z.string(),
  firmwareVersion: z.string(),
  resetReason: ResetReasonSchema,
  /** When the node last booted: the report's time minus its uptime. */
  bootedAt: z.string(),
  uptimeMinutes: z.number().int(),
  /** Error counts since that boot. */
  pmFailures: z.number().int(),
  envFailures: z.number().int(),
  joins: z.number().int(),
  uplinkFailures: z.number().int(),
});
export type NodeHealthReport = z.infer<typeof NodeHealthReportSchema>;

/**
 * How a node is doing: its radio link (from every uplink) and its own health
 * report. "Recent" covers the last 24 to 48 hours.
 */
export const NodeHealthSchema = z.object({
  deviceId: z.string(),
  lastUplinkAt: z.string().optional(),
  /** From the gateway that heard the latest uplink best. */
  rssi: z.number().int().optional(),
  snr: z.number().optional(),
  gatewayId: z.string().optional(),
  recent: z.object({
    uplinksReceived: z.number().int(),
    /** Gaps in the frame counter. */
    uplinksLost: z.number().int(),
    /** Lost / (received + lost), in percent; absent until there are enough uplinks to tell. */
    lossPercent: z.number().optional(),
    boots: z.number().int(),
  }),
  report: NodeHealthReportSchema.optional(),
});
export type NodeHealth = z.infer<typeof NodeHealthSchema>;
