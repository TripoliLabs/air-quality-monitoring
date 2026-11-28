import { describe, expect, it } from 'vitest';
import {
  commandStatus,
  type StatusCommand,
  type StatusReport,
} from '../src/sensors/config-status';

const HOUR = 60 * 60 * 1000;
const TIMEOUT = 24 * HOUR;
const created = new Date('2026-11-01T10:00:00Z');
const at = (ms: number): Date => new Date(created.getTime() + ms);

// setInterval 600: opcode 0x01, wire value 600 seconds.
const command: StatusCommand = {
  command: 'setInterval',
  wireValue: 600,
  status: 'pending',
  createdAt: created,
};

const report = (change: Partial<StatusReport> = {}): StatusReport => ({
  receivedAt: at(2 * 60 * 1000),
  lastCmd: 0x01,
  lastResult: 'applied',
  intervalS: 600,
  pmOffsetX10: 0,
  tempOffsetX100: 0,
  ...change,
});

describe('config command status', () => {
  it('is pending with no report yet', () => {
    expect(commandStatus(command, [], at(HOUR), TIMEOUT)).toBe('pending');
  });

  it('is applied when the first report after it names its opcode and value', () => {
    expect(commandStatus(command, [report()], at(HOUR), TIMEOUT)).toBe('applied');
  });

  it('matches offsets by their wire value', () => {
    const pm: StatusCommand = { ...command, command: 'setPmOffset', wireValue: -35 };
    const temp: StatusCommand = { ...command, command: 'setTempOffset', wireValue: 150 };
    expect(commandStatus(pm, [report({ lastCmd: 0x02, pmOffsetX10: -35 })], at(HOUR), TIMEOUT)).toBe(
      'applied',
    );
    expect(
      commandStatus(temp, [report({ lastCmd: 0x03, tempOffsetX100: 150 })], at(HOUR), TIMEOUT),
    ).toBe('applied');
  });

  it.each(['out_of_range', 'malformed'] as const)('is rejected when the report says %s', (result) => {
    // A rejecting node keeps (and reports) its previous value.
    const rejected = report({ lastResult: result, intervalS: 300 });
    expect(commandStatus(command, [rejected], at(HOUR), TIMEOUT)).toBe('rejected');
  });

  it('takes the first report after the command, not a later one', () => {
    const rejected = report({ lastResult: 'out_of_range', receivedAt: at(60_000) });
    const applied = report({ receivedAt: at(120_000) });
    expect(commandStatus(command, [applied, rejected], at(HOUR), TIMEOUT)).toBe('rejected');
  });

  it('is not applied by a report with the same opcode but another value', () => {
    const other = report({ intervalS: 900 });
    expect(commandStatus(command, [other], at(HOUR), TIMEOUT)).toBe('pending');
  });

  it('ignores a report for another opcode, or a boot report', () => {
    const otherOpcode = report({ lastCmd: 0x02 });
    const boot = report({ lastCmd: 0, lastResult: 'none' });
    expect(commandStatus(command, [otherOpcode, boot], at(HOUR), TIMEOUT)).toBe('pending');
  });

  it('ignores reports from before (or at) the command', () => {
    const before = report({ receivedAt: at(-60_000) });
    const same = report({ receivedAt: created });
    expect(commandStatus(command, [before, same], at(HOUR), TIMEOUT)).toBe('pending');
  });

  it('times out with no matching report within the timeout', () => {
    expect(commandStatus(command, [], at(TIMEOUT + 1), TIMEOUT)).toBe('timed_out');
    expect(commandStatus(command, [], at(TIMEOUT), TIMEOUT)).toBe('pending');
    // A report that arrives after the deadline does not settle it.
    const late = report({ receivedAt: at(TIMEOUT + 60_000) });
    expect(commandStatus(command, [late], at(TIMEOUT + HOUR), TIMEOUT)).toBe('timed_out');
  });

  it('times out when only mismatching reports arrived', () => {
    const other = report({ intervalS: 900 });
    expect(commandStatus(command, [other], at(TIMEOUT + 1), TIMEOUT)).toBe('timed_out');
  });

  it('stays superseded or failed whatever the reports say', () => {
    expect(commandStatus({ ...command, status: 'superseded' }, [report()], at(HOUR), TIMEOUT)).toBe(
      'superseded',
    );
    expect(commandStatus({ ...command, status: 'failed' }, [], at(TIMEOUT * 2), TIMEOUT)).toBe(
      'failed',
    );
  });
});
