import type { ConfigCommandStatus, ConfigurationCommandName } from '@aq/contracts';
import { DownlinkOpcode } from '@aq/telemetry-codec';

export const DEFAULT_CONFIG_COMMAND_TIMEOUT_MS = 24 * 60 * 60 * 1000;

export const COMMAND_OPCODES: Record<ConfigurationCommandName, number> = {
  setInterval: DownlinkOpcode.SetInterval,
  setPmOffset: DownlinkOpcode.SetPmOffset,
  setTempOffset: DownlinkOpcode.SetTempOffset,
};

export interface StatusCommand {
  command: ConfigurationCommandName;
  wireValue: number;
  /** What is stored: only `superseded` and `failed` are final there. */
  status: 'pending' | 'superseded' | 'failed';
  createdAt: Date;
}

export interface StatusReport {
  receivedAt: Date;
  lastCmd: number;
  lastResult: 'none' | 'applied' | 'out_of_range' | 'malformed';
  intervalS: number;
  pmOffsetX10: number;
  tempOffsetX100: number;
}

function reportedValue(command: ConfigurationCommandName, report: StatusReport): number {
  switch (command) {
    case 'setInterval':
      return report.intervalS;
    case 'setPmOffset':
      return report.pmOffsetX10;
    case 'setTempOffset':
      return report.tempOffsetX100;
  }
}

/** The last moment a report can still settle the command. */
export function commandDeadline(createdAt: Date, timeoutMs: number): Date {
  return new Date(createdAt.getTime() + timeoutMs);
}

/**
 * Where a command stands, from the stored row and the node's reports. No
 * background job: this runs every time the command is read.
 *
 * Only reports received after the command and before its deadline count, and
 * only those naming the command's opcode as the last one the node received. The
 * first of them that says "applied" with the command's value, or "out_of_range"
 * or "malformed", settles it. A report for the same opcode with another value
 * belongs to a different command and is skipped.
 */
export function commandStatus(
  command: StatusCommand,
  reports: readonly StatusReport[],
  now: Date,
  timeoutMs: number,
): ConfigCommandStatus {
  if (command.status === 'superseded' || command.status === 'failed') return command.status;

  const opcode = COMMAND_OPCODES[command.command];
  const created = command.createdAt.getTime();
  const deadline = commandDeadline(command.createdAt, timeoutMs).getTime();
  const candidates = reports
    .filter((r) => {
      const at = r.receivedAt.getTime();
      return at > created && at <= deadline && r.lastCmd === opcode;
    })
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());

  for (const report of candidates) {
    if (report.lastResult === 'out_of_range' || report.lastResult === 'malformed') {
      return 'rejected';
    }
    if (
      report.lastResult === 'applied' &&
      reportedValue(command.command, report) === command.wireValue
    ) {
      return 'applied';
    }
  }
  return now.getTime() > deadline ? 'timed_out' : 'pending';
}
