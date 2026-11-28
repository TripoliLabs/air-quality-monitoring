import type { NodeHealthRow } from '@aq/db';
import { describe, expect, it } from 'vitest';
import { toNodeHealth } from '../src/sensors/node-health';

const T = new Date('2026-11-01T12:00:00Z');

const base: NodeHealthRow = {
  sensorId: '2cbcbbfffea945c4',
  updatedAt: T,
  lastUplinkAt: T,
  rssi: -97,
  snr: 4.5,
  gatewayId: 'ac1f09fffe000101',
  fCnt: 40,
  windowStartedAt: T,
  uplinksReceived: 36,
  uplinksLost: 2,
  boots: 1,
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

describe('toNodeHealth', () => {
  it('adds up both windows and works out the loss rate', () => {
    const h = toNodeHealth({ ...base, prevUplinksReceived: 52, prevUplinksLost: 10, prevBoots: 2 });
    expect(h.recent).toEqual({ uplinksReceived: 88, uplinksLost: 12, lossPercent: 12, boots: 3 });
    expect(h.report).toBeUndefined();
    expect(h).toMatchObject({ rssi: -97, snr: 4.5, gatewayId: 'ac1f09fffe000101' });
  });

  it('leaves the loss rate out until there are enough uplinks', () => {
    const h = toNodeHealth({ ...base, uplinksReceived: 5, uplinksLost: 1 });
    expect(h.recent.lossPercent).toBeUndefined();
  });

  it('includes the health report once one has arrived', () => {
    const h = toNodeHealth({
      ...base,
      reportedAt: T,
      firmwareVersion: '0.2.0',
      resetReason: 'panic',
      bootedAt: new Date('2026-11-01T11:00:00Z'),
      uptimeMinutes: 60,
      pmFailures: 1,
      envFailures: 0,
      joins: 1,
      uplinkFailures: 0,
    });
    expect(h.report).toEqual({
      reportedAt: T.toISOString(),
      firmwareVersion: '0.2.0',
      resetReason: 'panic',
      bootedAt: '2026-11-01T11:00:00.000Z',
      uptimeMinutes: 60,
      pmFailures: 1,
      envFailures: 0,
      joins: 1,
      uplinkFailures: 0,
    });
  });

  it('reads a reset reason it does not know as unknown', () => {
    const h = toNodeHealth({
      ...base,
      reportedAt: T,
      firmwareVersion: '0.2.0',
      resetReason: 'cosmic_ray',
      bootedAt: T,
      uptimeMinutes: 0,
    });
    expect(h.report?.resetReason).toBe('unknown');
  });
});
