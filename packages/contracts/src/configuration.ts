import { DOWNLINK_LIMITS, type DownlinkCommand, DownlinkOpcode } from '@aq/telemetry-codec';
import { z } from 'zod';

const limits = DOWNLINK_LIMITS;
const representable = (value: number, scale: number): boolean => {
  const scaled = value * scale;
  return (
    Math.abs(scaled - Math.round(scaled)) <= Number.EPSILON * Math.max(1, Math.abs(scaled)) * 8
  );
};

export const ConfigurationCommandSchema = z.discriminatedUnion('command', [
  z.strictObject({
    command: z.literal('setInterval'),
    seconds: z.number().int().min(limits.intervalMinS).max(limits.intervalMaxS),
  }),
  z.strictObject({
    command: z.literal('setPmOffset'),
    pmOffset: z
      .number()
      .min(-limits.pmOffsetMaxX10 / 10)
      .max(limits.pmOffsetMaxX10 / 10)
      .refine((n) => representable(n, 10), 'Must be representable in tenths'),
  }),
  z.strictObject({
    command: z.literal('setTempOffset'),
    temperatureOffset: z
      .number()
      .min(-limits.tempOffsetMaxX100 / 100)
      .max(limits.tempOffsetMaxX100 / 100)
      .refine((n) => representable(n, 100), 'Must be representable in hundredths'),
  }),
]);
export type ConfigurationCommand = z.infer<typeof ConfigurationCommandSchema>;

export function configurationWireCommand(command: ConfigurationCommand): DownlinkCommand {
  switch (command.command) {
    case 'setInterval':
      return command;
    case 'setPmOffset':
      return { command: command.command, offsetX10: Math.round(command.pmOffset * 10) };
    case 'setTempOffset':
      return { command: command.command, offsetX100: Math.round(command.temperatureOffset * 100) };
  }
}

export type ConfigurationCommandName = ConfigurationCommand['command'];
export const CONFIGURATION_COMMAND_NAMES = ['setInterval', 'setPmOffset', 'setTempOffset'] as const;

/** Rebuild the API-facing command from its stored name and wire value. */
export function configurationCommandFromWire(
  command: ConfigurationCommandName,
  wireValue: number,
): ConfigurationCommand {
  switch (command) {
    case 'setInterval':
      return { command, seconds: wireValue };
    case 'setPmOffset':
      return { command, pmOffset: wireValue / 10 };
    case 'setTempOffset':
      return { command, temperatureOffset: wireValue / 100 };
  }
}

export function configurationTarget(command: ConfigurationCommand): {
  opcode: number;
  value: number;
} {
  const wire = configurationWireCommand(command);
  switch (wire.command) {
    case 'setInterval':
      return { opcode: DownlinkOpcode.SetInterval, value: wire.seconds };
    case 'setPmOffset':
      return { opcode: DownlinkOpcode.SetPmOffset, value: wire.offsetX10 };
    case 'setTempOffset':
      return { opcode: DownlinkOpcode.SetTempOffset, value: wire.offsetX100 };
  }
}

export const ConfigDeviceIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

/** What the node last reported (fPort 11): the settings it runs and how its last command went. */
export const ReportedConfigurationSchema = z.strictObject({
  deviceId: ConfigDeviceIdSchema,
  // Wire bounds deliberately differ from outbound hardware guard rails.
  intervalS: z.number().int().min(0).max(65535),
  pmOffset: z
    .number()
    .min(-3276.8)
    .max(3276.7)
    .refine((n) => representable(n, 10)),
  temperatureOffset: z
    .number()
    .min(-327.68)
    .max(327.67)
    .refine((n) => representable(n, 100)),
  lastCommand: z.number().int().min(0).max(255),
  lastResult: z.enum(['none', 'applied', 'out_of_range', 'malformed']),
  reportedAt: z.iso.datetime(),
});
export type ReportedConfiguration = z.infer<typeof ReportedConfigurationSchema>;

/**
 * Where a command stands. `superseded` and `failed` are stored; the rest are
 * worked out from the node's reports each time the command is read:
 * - applied: the first matching report after the command says it was applied, with the value;
 * - rejected: that report says out_of_range or malformed;
 * - timed_out: no matching report within CONFIG_COMMAND_TIMEOUT_MS;
 * - pending: anything else (waiting for the node's next uplink and report).
 */
export const CONFIG_COMMAND_STATUSES = [
  'pending',
  'applied',
  'rejected',
  'timed_out',
  'superseded',
  'failed',
] as const;
export const ConfigCommandStatusSchema = z.enum(CONFIG_COMMAND_STATUSES);
export type ConfigCommandStatus = z.infer<typeof ConfigCommandStatusSchema>;

export const ConfigurationCommandRecordSchema = z.strictObject({
  id: z.uuid(),
  deviceId: ConfigDeviceIdSchema,
  command: ConfigurationCommandSchema,
  wireValue: z.number().int(),
  chirpstackQueueId: z.string().nullable(),
  status: ConfigCommandStatusSchema,
  createdAt: z.iso.datetime(),
});
export type ConfigurationCommandRecord = z.infer<typeof ConfigurationCommandRecordSchema>;

export const ConfigurationStateSchema = z.strictObject({
  reported: ReportedConfigurationSchema.nullable(),
  command: ConfigurationCommandRecordSchema.nullable(),
});
export type ConfigurationState = z.infer<typeof ConfigurationStateSchema>;
