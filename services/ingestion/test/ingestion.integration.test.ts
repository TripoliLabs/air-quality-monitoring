/**
 * Ingestion integration test. Runs against a LIVE stack (`docker compose up -d`).
 * Publishes a ChirpStack uplink to the broker and asserts the ingestion service
 * decoded the codec payload, computed the AQI, and persisted + cached the reading
 * (observed via the API's Redis-backed latest endpoint), and that a node's config
 * report is stored in config_reports and cached in Redis (read directly), that a
 * bad config report never affects readings, and that a node's link quality and
 * health report reach the API.
 *   pnpm --filter @aq/ingestion test:integration
 */
import { randomBytes } from 'node:crypto';
import {
  CONFIG_REPORT_FPORT,
  ConfigResult,
  DownlinkOpcode,
  encodeConfigReport,
  encodeHealthReport,
  HEALTH_REPORT_FPORT,
  encodeUplink,
  PRESENT_PM,
} from '@aq/telemetry-codec';
import { createTelemetryDb } from '@aq/db';
import { Redis } from 'ioredis';
import { connect, type MqttClient } from 'mqtt';
import { describe, expect, it } from 'vitest';

const MQTT_URL = process.env.MQTT_URL ?? 'mqtt://localhost:1883';
const API = process.env.API_URL ?? 'http://localhost:3000';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const TSDB_URL =
  process.env.TSDB_URL ?? 'postgres://airquality:airquality@localhost:5439/telemetry';
const APP = '00000000-0000-0000-0000-000000000001';
// A device NOT in the fixtures, so the simulator never overwrites our value.
const TEST_EUI = 'eeeeeeee00000001';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('ingestion integration', () => {
  it('decodes an uplink and persists + caches the reading with AQI', async () => {
    const client = await new Promise<MqttClient>((resolve, reject) => {
      const c = connect(MQTT_URL);
      c.on('connect', () => resolve(c));
      c.on('error', reject);
    });

    const payload = encodeUplink({
      pm25: 88.8,
      pm10: 120.5,
      temperature: 27.3,
      humidity: 55,
      pressure: 1011,
      batteryMv: 3800,
    });
    const uplink = {
      deviceInfo: { devEui: TEST_EUI, deviceName: 'integration-test' },
      fPort: 2,
      fCnt: 1,
      data: Buffer.from(payload).toString('base64'),
      time: new Date().toISOString(),
      rxInfo: [{ gatewayId: 'ac1f09fffe0000ff', rssi: -70, snr: 8.0 }],
    };

    client.publish(`application/${APP}/device/${TEST_EUI}/event/up`, JSON.stringify(uplink), { qos: 0 });

    // Poll the API's latest cache until ingestion has processed our uplink.
    let latest: Record<string, number> | null = null;
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${API}/sensors/${TEST_EUI}/latest`);
      if (res.status === 200) {
        const body = (await res.json()) as Record<string, number>;
        if (Math.abs(body.pm25 - 88.8) < 0.2) {
          latest = body;
          break;
        }
      }
      await sleep(400);
    }
    await client.endAsync();

    expect(latest, 'ingestion did not process the uplink in time').toBeTruthy();
    expect(latest?.pm25).toBeCloseTo(88.8, 1);
    expect(latest?.pm10).toBeCloseTo(120.5, 1);
    expect(latest?.temperature).toBeCloseTo(27.3, 1);
    expect(latest?.signalStrength).toBe(-70);
    // PM2.5 88.8 µg/m³ sits in the "unhealthy" band.
    expect(latest?.aqi).toBeGreaterThan(150);
  }, 20_000);

  it('drops a partial reading (a sensor-presence bit cleared)', async () => {
    const client = await new Promise<MqttClient>((resolve, reject) => {
      const c = connect(MQTT_URL);
      c.on('connect', () => resolve(c));
      c.on('error', reject);
    });

    const partialEui = 'eeeeeeee00000002';
    const payload = encodeUplink({
      pm25: 50,
      pm10: 60,
      temperature: 22,
      humidity: 40,
      pressure: 1010,
      batteryMv: 3700,
    });
    payload[12] &= ~PRESENT_PM; // the node reports its PM sensor is absent/failed

    const uplink = {
      deviceInfo: { devEui: partialEui, deviceName: 'partial-test' },
      fPort: 2,
      fCnt: 1,
      data: Buffer.from(payload).toString('base64'),
      time: new Date().toISOString(),
    };
    client.publish(`application/${APP}/device/${partialEui}/event/up`, JSON.stringify(uplink), {
      qos: 0,
    });
    await sleep(2500); // give ingestion time to (not) persist it
    await client.endAsync();

    // Dropped, never persisted → no cached latest (an honest gap, not a fake 0).
    const res = await fetch(`${API}/sensors/${partialEui}/latest`);
    expect(res.status).toBe(404);
  }, 15_000);

  it('drops a heartbeat with no sensor data', async () => {
    const client = await new Promise<MqttClient>((resolve, reject) => {
      const c = connect(MQTT_URL);
      c.on('connect', () => resolve(c));
      c.on('error', reject);
    });

    const heartbeatEui = 'eeeeeeee00000003';
    const payload = encodeUplink({
      pm25: 0,
      pm10: 0,
      temperature: 0,
      humidity: 0,
      pressure: 0,
      batteryMv: 3300,
      sensorsPresent: { pm: false, env: false },
    });
    const uplink = {
      deviceInfo: { devEui: heartbeatEui, deviceName: 'heartbeat-test' },
      fPort: 2,
      fCnt: 1,
      data: Buffer.from(payload).toString('base64'),
      time: new Date().toISOString(),
    };
    client.publish(`application/${APP}/device/${heartbeatEui}/event/up`, JSON.stringify(uplink), {
      qos: 0,
    });
    await sleep(2500);
    await client.endAsync();

    const res = await fetch(`${API}/sensors/${heartbeatEui}/latest`);
    expect(res.status).toBe(404);
  }, 15_000);

  it('stores and caches the settings a node reports on the config port', async () => {
    const client = await new Promise<MqttClient>((resolve, reject) => {
      const c = connect(MQTT_URL);
      c.on('connect', () => resolve(c));
      c.on('error', reject);
    });
    const redis = new Redis(REDIS_URL);

    // A fresh device per run, so config_reports holds only this run's report.
    const configEui = `eeeeee04${randomBytes(4).toString('hex')}`;
    const key = `sensor:config:${configEui}`;
    await redis.del(key);
    // The node applied setInterval 600 and reports its full config back.
    const report = encodeConfigReport({
      lastResult: ConfigResult.Applied,
      lastCommand: DownlinkOpcode.SetInterval,
      intervalS: 600,
      pmOffsetX10: -35,
      tempOffsetX100: 150,
    });
    const time = new Date().toISOString();
    const uplink = {
      deviceInfo: { devEui: configEui, deviceName: 'config-test' },
      fPort: CONFIG_REPORT_FPORT,
      fCnt: 2,
      data: Buffer.from(report).toString('base64'),
      time,
    };
    client.publish(`application/${APP}/device/${configEui}/event/up`, JSON.stringify(uplink), {
      qos: 0,
    });

    let cached: Record<string, unknown> | null = null;
    for (let i = 0; i < 30 && cached === null; i++) {
      const raw = await redis.get(key);
      if (raw) cached = JSON.parse(raw) as Record<string, unknown>;
      else await sleep(300);
    }
    await redis.del(key);
    redis.disconnect();
    await client.endAsync();

    expect(cached, 'ingestion did not cache the config report in time').toMatchObject({
      deviceId: configEui,
      intervalS: 600,
      pmOffset: -3.5,
      temperatureOffset: 1.5,
      lastCommand: DownlinkOpcode.SetInterval,
      lastResult: 'applied',
    });
    // One row in config_reports, with the report's fields.
    const db = createTelemetryDb(TSDB_URL);
    try {
      const rows = await db.$client`
        SELECT received_at, version, last_result, last_cmd, interval_s, pm_offset_x10, temp_offset_x100
        FROM config_reports WHERE device_id = ${configEui}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        version: 1,
        last_result: 'applied',
        last_cmd: DownlinkOpcode.SetInterval,
        interval_s: 600,
        pm_offset_x10: -35,
        temp_offset_x100: 150,
      });
      expect(new Date(rows[0].received_at as string).toISOString()).toBe(time);
    } finally {
      await db.$client.end();
    }

    // A config report is not a reading.
    const res = await fetch(`${API}/sensors/${configEui}/latest`);
    expect(res.status).toBe(404);
  }, 20_000);

  it('never lets a bad config report affect readings', async () => {
    const client = await new Promise<MqttClient>((resolve, reject) => {
      const c = connect(MQTT_URL);
      c.on('connect', () => resolve(c));
      c.on('error', reject);
    });
    const eui = `eeeeee05${randomBytes(4).toString('hex')}`;
    const topic = `application/${APP}/device/${eui}/event/up`;
    const send = (fPort: number, fCnt: number, bytes: Uint8Array): void => {
      const uplink = {
        deviceInfo: { devEui: eui, deviceName: 'bad-config-test' },
        fPort,
        fCnt,
        data: Buffer.from(bytes).toString('base64'),
        time: new Date(Date.now() + fCnt).toISOString(),
      };
      client.publish(topic, JSON.stringify(uplink), { qos: 1 });
    };

    // Too short, an unknown version, then an unknown result code.
    send(CONFIG_REPORT_FPORT, 1, new Uint8Array([1, 1, 1]));
    send(CONFIG_REPORT_FPORT, 2, new Uint8Array([9, 1, 1, 0x58, 0x02, 0, 0, 0, 0]));
    send(CONFIG_REPORT_FPORT, 3, new Uint8Array([1, 7, 1, 0x58, 0x02, 0, 0, 0, 0]));
    send(
      2,
      4,
      encodeUplink({
        pm25: 42.4,
        pm10: 60,
        temperature: 25,
        humidity: 50,
        pressure: 1012,
        batteryMv: 3900,
      }),
    );

    let latest: Record<string, number> | null = null;
    for (let i = 0; i < 30 && latest === null; i++) {
      const res = await fetch(`${API}/sensors/${eui}/latest`);
      if (res.status === 200) latest = (await res.json()) as Record<string, number>;
      else await sleep(400);
    }
    await client.endAsync();
    expect(latest, 'the reading after bad config reports was not ingested').toBeTruthy();
    expect(latest?.pm25).toBeCloseTo(42.4, 1);

    const db = createTelemetryDb(TSDB_URL);
    try {
      const rows = await db.$client`SELECT 1 FROM config_reports WHERE device_id = ${eui}`;
      expect(rows).toHaveLength(0);
    } finally {
      await db.$client.end();
    }
  }, 20_000);

  it('records link quality, lost uplinks and the health report', async () => {
    const client = await new Promise<MqttClient>((resolve, reject) => {
      const c = connect(MQTT_URL);
      c.on('connect', () => resolve(c));
      c.on('error', reject);
    });

    // A fresh device per run, so earlier runs cannot affect the counts.
    const eui = `eeeeeeee${Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0')}`;
    const send = (fPort: number, fCnt: number, bytes: Uint8Array): void => {
      const uplink = {
        deviceInfo: { devEui: eui, deviceName: 'health-test' },
        fPort,
        fCnt,
        data: Buffer.from(bytes).toString('base64'),
        time: new Date().toISOString(),
        rxInfo: [
          { gatewayId: 'ac1f09fffe0000aa', rssi: -118, snr: -12.5 },
          { gatewayId: 'ac1f09fffe0000bb', rssi: -95, snr: 3.25 },
        ],
      };
      client.publish(`application/${APP}/device/${eui}/event/up`, JSON.stringify(uplink), {
        qos: 1,
      });
    };

    send(
      2,
      1,
      encodeUplink({
        pm25: 20,
        pm10: 30,
        temperature: 24,
        humidity: 50,
        pressure: 1012,
        batteryMv: 3900,
      }),
    );
    await sleep(500);
    // fCnt 2 never arrives: one uplink lost.
    send(
      HEALTH_REPORT_FPORT,
      3,
      encodeHealthReport({
        firmwareVersion: '0.2.0',
        resetReason: 'panic',
        uptimeMinutes: 4,
        pmFailures: 1,
        envFailures: 0,
        joins: 1,
        uplinkFailures: 0,
      }),
    );

    type Health = {
      deviceId: string;
      gatewayId?: string;
      snr?: number;
      recent: { uplinksReceived: number; uplinksLost: number; boots: number };
      report?: { firmwareVersion: string; resetReason: string; uptimeMinutes: number };
    };
    let node: Health | undefined;
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${API}/sensors/health`);
      if (res.status === 200) {
        node = ((await res.json()) as Health[]).find((h) => h.deviceId === eui);
        if (node?.report) break;
      }
      await sleep(400);
    }
    await client.endAsync();

    expect(node?.report, 'the health report did not reach the API in time').toBeTruthy();
    expect(node?.gatewayId).toBe('ac1f09fffe0000bb'); // the stronger of the two
    expect(node?.snr).toBe(3.25);
    expect(node?.recent).toEqual({ uplinksReceived: 2, uplinksLost: 1, boots: 1 });
    expect(node?.report).toMatchObject({
      firmwareVersion: '0.2.0',
      resetReason: 'panic',
      uptimeMinutes: 4,
    });
  }, 20_000);
});
