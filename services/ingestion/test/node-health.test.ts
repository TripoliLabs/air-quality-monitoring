import type { NodeHealthRow } from '@aq/db';
import type { HealthReport } from '@aq/telemetry-codec';
import { describe, expect, it } from 'vitest';
import {
  applyHealthReport,
  applyUplink,
  bestGateway,
  lostBetween,
  MAX_GAP,
  rollWindow,
  WINDOW_MS,
} from '../src/ingestion/node-health';

const T0 = new Date('2026-11-01T00:00:00Z');
const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** A row as the database would hold it after `update`s were applied in turn. */
function row(...updates: Array<Partial<NodeHealthRow>>): NodeHealthRow {
  const base: NodeHealthRow = {
    sensorId: 'aa',
    updatedAt: T0,
    lastUplinkAt: null,
    rssi: null,
    snr: null,
    gatewayId: null,
    fCnt: null,
    windowStartedAt: null,
    uplinksReceived: 0,
    uplinksLost: 0,
    boots: 0,
    prevUplinksReceived: 0,
    prevUplinksLost: 0,
    prevBoots: 0,
    reportedAt: null,
    firmwareVersion: null,
    resetReason: null,
    bootedAt: null,
    uptimeMinutes: null,
    pmFailures: null,
    envFailures: null,
    joins: null,
    uplinkFailures: null,
  };
  return Object.assign(base, ...updates);
}

const report = (uptimeMinutes: number): HealthReport => ({
  version: 1,
  firmwareVersion: '0.2.0',
  resetReason: 'power_on',
  uptimeMinutes,
  pmFailures: 0,
  envFailures: 0,
  joins: 1,
  uplinkFailures: 0,
});

describe('lostBetween', () => {
  it('counts the gap in the frame counter', () => {
    expect(lostBetween(undefined, 5)).toBe(0);
    expect(lostBetween(4, 5)).toBe(0);
    expect(lostBetween(4, 8)).toBe(3);
  });

  it('treats a repeat or a counter that went back down (re-join) as no loss', () => {
    expect(lostBetween(8, 8)).toBe(0);
    expect(lostBetween(500, 1)).toBe(0);
  });

  it('ignores an implausibly large gap', () => {
    expect(lostBetween(1, MAX_GAP + 10)).toBe(0);
  });
});

describe('bestGateway', () => {
  it('picks the strongest gateway', () => {
    expect(
      bestGateway([
        { gatewayId: 'a', rssi: -110, snr: -3 },
        { gatewayId: 'b', rssi: -80, snr: 7 },
      ]),
    ).toEqual({ gatewayId: 'b', rssi: -80, snr: 7 });
    expect(bestGateway([])).toBeUndefined();
  });
});

describe('applyUplink', () => {
  it('counts received and lost uplinks and keeps the link quality', () => {
    let r = row(
      applyUplink(undefined, { at: T0, fCnt: 1, rxInfo: [{ gatewayId: 'g', rssi: -90.4, snr: 5 }] }),
    );
    r = row(r, applyUplink(r, { at: at(60_000), fCnt: 4 }));
    expect(r.uplinksReceived).toBe(2);
    expect(r.uplinksLost).toBe(2);
    expect(r.fCnt).toBe(4);
    expect(r.rssi).toBe(-90); // kept from the uplink that carried rxInfo
    expect(r.gatewayId).toBe('g');
  });

  it('does not count a repeated frame twice', () => {
    const r = row(applyUplink(undefined, { at: T0, fCnt: 7 }));
    expect(row(r, applyUplink(r, { at: at(1000), fCnt: 7 })).uplinksReceived).toBe(1);
  });
});

describe('rollWindow', () => {
  it('moves the counts to the previous window after 24 h', () => {
    const r = row({ windowStartedAt: T0, uplinksReceived: 10, uplinksLost: 2, boots: 1 });
    expect(rollWindow(r, at(WINDOW_MS - 1)).uplinksReceived).toBe(10);
    const next = rollWindow(r, at(WINDOW_MS));
    expect(next).toMatchObject({
      uplinksReceived: 0,
      prevUplinksReceived: 10,
      prevUplinksLost: 2,
      prevBoots: 1,
    });
  });

  it('empties both windows after two silent days', () => {
    const r = row({ windowStartedAt: T0, uplinksReceived: 10, prevUplinksReceived: 5 });
    expect(rollWindow(r, at(2 * WINDOW_MS))).toMatchObject({
      uplinksReceived: 0,
      prevUplinksReceived: 0,
    });
  });
});

describe('applyHealthReport', () => {
  it('counts a boot when uptime goes down, not on the daily report', () => {
    let r = row(applyHealthReport(undefined, report(4), T0));
    expect(r.boots).toBe(1);
    expect(r.bootedAt).toEqual(at(-4 * 60_000));
    r = row(r, applyHealthReport(r, report(1444), at(WINDOW_MS - 60_000)));
    expect(r.boots).toBe(1);
    r = row(r, applyHealthReport(r, report(2), at(WINDOW_MS - 30_000)));
    expect(r.boots).toBe(2);
  });

  it('does not count a repeated report as a boot', () => {
    const r = row(applyHealthReport(undefined, report(30), T0));
    expect(row(r, applyHealthReport(r, report(30), at(1000))).boots).toBe(1);
  });
});
