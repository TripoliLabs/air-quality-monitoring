import { describe, expect, it } from 'vitest';
import { MOCK_SENSORS } from '../src/mock/sensors';
import { healthOf } from '../src/mock/model';
import { nodeIssues, RECENT_CRASH_MS, shortGateway } from '../src/lib/node-health';
import { toNodeHealth } from '../src/services/http-sensor-service';
import type { NodeHealth } from '../src/types';

const NOW = Date.parse('2026-11-01T12:00:00Z');
const healthy: NodeHealth = {
  sensorId: 'ab',
  rssi: -90,
  snr: 6,
  lossPercent: 1,
  boots: 1,
  firmware: '0.2.0',
  resetReason: 'power_on',
  bootedAt: NOW - 10 * 24 * 3_600_000,
};

describe('nodeIssues', () => {
  it('finds nothing wrong with a healthy node', () => {
    expect(nodeIssues(healthy, undefined, NOW)).toEqual([]);
  });

  it('flags weak signal by RSSI or SNR, and falls back to the reading', () => {
    expect(nodeIssues({ ...healthy, rssi: -118 }, undefined, NOW)[0]).toMatchObject({
      kind: 'signal',
    });
    expect(nodeIssues({ ...healthy, snr: -12 }, undefined, NOW)[0]).toMatchObject({
      kind: 'signal',
    });
    expect(nodeIssues(undefined, -120, NOW)).toEqual([{ kind: 'signal', rssi: -120 }]);
  });

  it('flags message loss over 10%', () => {
    expect(nodeIssues({ ...healthy, lossPercent: 10 }, undefined, NOW)).toEqual([]);
    expect(nodeIssues({ ...healthy, lossPercent: 14.5 }, undefined, NOW)).toEqual([
      { kind: 'loss', percent: 14.5 },
    ]);
  });

  it('flags frequent restarts, or a recent unplanned one', () => {
    expect(nodeIssues({ ...healthy, boots: 3 }, undefined, NOW)[0]).toEqual({
      kind: 'restarts',
      boots: 3,
    });
    const crashed = { ...healthy, resetReason: 'watchdog' as const, bootedAt: NOW - 3_600_000 };
    expect(nodeIssues(crashed, undefined, NOW)[0]).toMatchObject({ kind: 'crash' });
    // Long ago, or a normal power-on: nothing to say.
    expect(nodeIssues({ ...crashed, bootedAt: NOW - RECENT_CRASH_MS }, undefined, NOW)).toEqual([]);
    expect(nodeIssues({ ...crashed, resetReason: 'power_on' }, undefined, NOW)).toEqual([]);
  });
});

describe('node health mapping', () => {
  it('maps the API shape, normalising the device ID', () => {
    expect(
      toNodeHealth({
        deviceId: '2CBCBBFFFEA945C4',
        rssi: -97,
        snr: 4.5,
        gatewayId: 'ac1f09fffe000101',
        recent: { uplinksReceived: 88, uplinksLost: 12, lossPercent: 12, boots: 3 },
        report: {
          firmwareVersion: '0.2.0',
          resetReason: 'panic',
          bootedAt: '2026-11-01T11:00:00.000Z',
        },
      }),
    ).toEqual({
      sensorId: '2cbcbbfffea945c4',
      rssi: -97,
      snr: 4.5,
      gatewayId: 'ac1f09fffe000101',
      lossPercent: 12,
      boots: 3,
      firmware: '0.2.0',
      resetReason: 'panic',
      bootedAt: Date.parse('2026-11-01T11:00:00.000Z'),
    });
  });

  it('keeps a node that has not sent a health report yet', () => {
    const h = toNodeHealth({
      deviceId: 'ab',
      recent: { uplinksReceived: 3, uplinksLost: 0, boots: 0 },
    });
    expect(h.firmware).toBeUndefined();
    expect(h.lossPercent).toBeUndefined();
  });

  it('shortens a gateway EUI', () => {
    expect(shortGateway('ac1f09fffe000101')).toBe('0101');
    expect(shortGateway(undefined)).toBeUndefined();
  });
});

describe('mock node health', () => {
  it('gives some nodes something to flag and most nothing', () => {
    const flagged = MOCK_SENSORS.filter(
      (s) => nodeIssues(healthOf(s, NOW), undefined, NOW).length > 0,
    );
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.length).toBeLessThan(MOCK_SENSORS.length / 2);
  });
});
