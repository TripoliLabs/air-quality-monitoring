import {
  ChirpStackUplinkSchema,
  type ReadingCreatedEvent,
  SensorReadingSchema,
} from '@aq/contracts';
import {
  configReports,
  createTelemetryDb,
  readings,
  type TelemetryDb,
  updateNodeHealth,
} from '@aq/db';
import { calculateAqi } from '@aq/domain';
import {
  CONFIG_REPORT_FPORT,
  ConfigResult,
  decodeConfigReport,
  decodeHealthReport,
  decodeUplink,
  HEALTH_REPORT_FPORT,
} from '@aq/telemetry-codec';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { connect, type MqttClient } from 'mqtt';
import { createLogger } from '../logger';
import { applyHealthReport, applyUplink } from './node-health';

const UPLINK_TOPIC = 'application/+/device/+/event/up';
const READINGS_CHANNEL = 'readings'; // Redis Pub/Sub channel for realtime fan-out
const LATEST_KEY = (deviceId: string): string => `sensor:latest:${deviceId}`;
const DATA_FPORT = 2; // telemetry uplinks (config downlinks use fPort 10)
// The settings each node last reported (fPort 11). No TTL: it stays true until
// the node reports again.
const CONFIG_KEY = (deviceId: string): string => `sensor:config:${deviceId}`;
const RESULT_NAMES: Record<ConfigResult, 'none' | 'applied' | 'out_of_range' | 'malformed'> = {
  [ConfigResult.None]: 'none',
  [ConfigResult.Applied]: 'applied',
  [ConfigResult.OutOfRange]: 'out_of_range',
  [ConfigResult.Malformed]: 'malformed',
};
// Latest-value cache TTL: refreshed every uplink (~5 min) while a sensor is alive;
// a dead sensor's stale "latest" then expires instead of lingering forever.
const LATEST_TTL_SECONDS = 7200; // 2h

@Injectable()
export class IngestionService implements OnModuleInit, OnModuleDestroy {
  private readonly log = createLogger('ingestion');
  private readonly db: TelemetryDb;
  private readonly redis: Redis;
  private client?: MqttClient;

  constructor(private readonly config: ConfigService) {
    this.db = createTelemetryDb(this.telemetryUrl());
    this.redis = new Redis(this.config.get<string>('REDIS_URL', 'redis://localhost:6379'), {
      lazyConnect: false,
      maxRetriesPerRequest: null,
      commandTimeout: 10_000, // fail a command rather than hang forever on a Redis outage
    });
  }

  onModuleInit(): void {
    const url = this.config.get<string>('MQTT_URL', 'mqtt://localhost:1883');
    const clientId = this.config.get<string>('MQTT_CLIENT_ID', 'aq-ingestion');
    const shareGroup = this.config.get<string>('MQTT_SHARED_GROUP', '');
    // clean:false + a STABLE per-instance clientId keeps a persistent session, so
    // uplinks published while THIS instance restarts are queued (QoS 1), not lost.
    // To scale horizontally, set MQTT_SHARED_GROUP (and a unique MQTT_CLIENT_ID per
    // replica): a $share/ subscription load-balances uplinks across the group.
    // Shared subs only distribute among ONLINE members, so single-instance stays on
    // the plain topic to keep the queue-on-restart guarantee.
    const topic = shareGroup ? `$share/${shareGroup}/${UPLINK_TOPIC}` : UPLINK_TOPIC;
    // The broker URL can contain production credentials; never put it in logs.
    this.log.info('connecting to MQTT broker', { clientId, topic });
    this.client = connect(url, { clientId, clean: false });
    this.client.on('connect', () => {
      this.client?.subscribe(topic, { qos: 1 }, (err) => {
        if (err) this.log.error('subscribe failed', { error: String(err) });
        else this.log.info('subscribed', { topic });
      });
    });
    // Without an 'error' listener, mqtt.js re-emits broker errors as an unhandled
    // exception that crashes the process instead of using its built-in reconnect.
    this.client.on('error', (err) => this.log.error('mqtt error', { error: String(err) }));
    this.client.on('message', (topic, payload) => {
      void this.handleUplink(topic, payload);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.endAsync();
    this.redis.disconnect();
  }

  private async handleUplink(topic: string, raw: Buffer): Promise<void> {
    try {
      // 1) Parse + validate the ChirpStack application-uplink envelope.
      const uplink = ChirpStackUplinkSchema.parse(JSON.parse(raw.toString('utf8')));
      const deviceId = uplink.deviceInfo.devEui;

      // Normalise ChirpStack's RFC3339 time (nanosecond precision) to strict ISO.
      const parsed = uplink.time ? new Date(uplink.time) : new Date();
      const receivedAt = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

      // Every uplink, whatever it carries, says something about the radio link.
      await this.recordLink(deviceId, uplink, receivedAt);

      if (uplink.fPort === CONFIG_REPORT_FPORT) {
        await this.handleConfigReport(deviceId, uplink.data, uplink.time);
        return;
      }
      if (uplink.fPort === HEALTH_REPORT_FPORT) {
        await this.handleHealthReport(deviceId, uplink.data, receivedAt);
        return;
      }

      // Only telemetry uplinks (fPort 2) decode as readings — config downlinks use
      // fPort 10, and other ports aren't our payload layout.
      if (uplink.fPort !== DATA_FPORT) {
        this.log.debug('ignoring non-telemetry uplink', { deviceId, fPort: uplink.fPort });
        return;
      }

      // 2) Decode the base64 frmPayload with the shared codec (same layout as firmware).
      const bytes = new Uint8Array(Buffer.from(uplink.data, 'base64'));
      const decoded = decodeUplink(bytes);

      // A node with a dead sensor clears its presence bit and zero-fills the field.
      // Until per-field nullable persistence lands, persisting pm25=0 as a real
      // reading would broadcast "AQI 0 / good" for a node with no working PM sensor
      // — worse than the honest data gap. So drop partial readings (and count them,
      // so the missing sensor is visible in metrics rather than silently absent).
      if (!decoded.sensorsPresent?.pm && !decoded.sensorsPresent?.env) {
        // Every sensor failed: the node still sends its battery as a heartbeat.
        this.log.warn('heartbeat without sensor data', { deviceId, batteryMv: decoded.batteryMv });
        return;
      }
      if (!decoded.sensorsPresent?.pm || !decoded.sensorsPresent?.env) {
        this.log.warn('dropping incomplete reading', { deviceId, present: decoded.sensorsPresent });
        return;
      }

      const rssi = uplink.rxInfo?.[0]?.rssi;
      const timestamp = receivedAt.toISOString();

      // 3) Compute AQI and validate against the shared contract.
      const aqi = calculateAqi(decoded.pm25, decoded.pm10);
      const reading = SensorReadingSchema.parse({
        deviceId,
        timestamp,
        pm25: decoded.pm25,
        pm10: decoded.pm10,
        temperature: decoded.temperature,
        humidity: decoded.humidity,
        pressure: decoded.pressure,
        batteryMv: decoded.batteryMv,
        signalStrength: rssi !== undefined ? Math.round(rssi) : undefined,
      });

      // 4) Persist to TimescaleDB. A re-delivered uplink (same sensor_id + time)
      //    is a harmless no-op rather than a thrown duplicate-key error.
      await this.db
        .insert(readings)
        .values({
          time: new Date(reading.timestamp),
          sensorId: reading.deviceId,
          pm25: reading.pm25,
          pm10: reading.pm10,
          temperature: reading.temperature,
          humidity: reading.humidity,
          pressure: reading.pressure,
          aqi: aqi.aqi,
          aqiCategory: aqi.category,
          batteryMv: reading.batteryMv,
          signalStrength: reading.signalStrength,
        })
        .onConflictDoNothing();

      // 5) Update the latest-value cache and broadcast on Pub/Sub.
      const event: ReadingCreatedEvent = {
        type: 'reading.created',
        payload: {
          ...reading,
          id: `${reading.deviceId}:${reading.timestamp}`,
          sensorId: reading.deviceId,
          aqi: aqi.aqi,
          aqiCategory: aqi.category,
        },
      };
      await this.redis.set(
        LATEST_KEY(deviceId),
        JSON.stringify(event.payload),
        'EX',
        LATEST_TTL_SECONDS,
      );
      await this.redis.publish(READINGS_CHANNEL, JSON.stringify(event));

      this.log.info('reading ingested', { deviceId, aqi: aqi.aqi, category: aqi.category });
    } catch (err) {
      this.log.error('failed to ingest uplink', { topic, error: String(err) });
    }
  }

  /** Store the settings a node reports it is running (after a config downlink or
   * a cold boot): a row in config_reports, which the API compares with the
   * commands it sent, plus the latest one in Redis. Never throws: a bad report is
   * logged and dropped, and cannot affect readings. */
  private async handleConfigReport(deviceId: string, data: string, time?: string): Promise<void> {
    try {
      const report = decodeConfigReport(new Uint8Array(Buffer.from(data, 'base64')));
      const reportedAt = time && !Number.isNaN(Date.parse(time)) ? new Date(time) : new Date();
      const lastResult = RESULT_NAMES[report.lastResult];
      // A re-delivered uplink (same device + time) is a harmless no-op.
      await this.db
        .insert(configReports)
        .values({
          receivedAt: reportedAt,
          deviceId,
          version: report.version,
          lastResult,
          lastCmd: report.lastCommand,
          intervalS: report.intervalS,
          pmOffsetX10: report.pmOffsetX10,
          tempOffsetX100: report.tempOffsetX100,
        })
        .onConflictDoNothing();
      const config = {
        deviceId,
        intervalS: report.intervalS,
        pmOffset: report.pmOffsetX10 / 10,
        temperatureOffset: report.tempOffsetX100 / 100,
        lastCommand: report.lastCommand,
        lastResult,
        reportedAt: reportedAt.toISOString(),
      };
      await this.redis.set(CONFIG_KEY(deviceId), JSON.stringify(config));
      this.log.info('config report', config);
    } catch (err) {
      this.log.error('dropping config report', { deviceId, error: String(err) });
    }
  }

  /** Signal, gateway and lost uplinks (frame-counter gaps). A failure here is
   * logged and never stops the uplink itself from being ingested. */
  private async recordLink(
    deviceId: string,
    uplink: { fCnt?: number; rxInfo?: Array<{ gatewayId?: string; rssi?: number; snr?: number }> },
    at: Date,
  ): Promise<void> {
    try {
      await updateNodeHealth(this.db, deviceId, (prev) =>
        applyUplink(prev, { at, fCnt: uplink.fCnt, rxInfo: uplink.rxInfo }),
      );
    } catch (err) {
      this.log.error('failed to record link quality', { deviceId, error: String(err) });
    }
  }

  /** Store what the node says about itself (fPort 12): firmware, last boot, error counts. */
  private async handleHealthReport(deviceId: string, data: string, at: Date): Promise<void> {
    const report = decodeHealthReport(new Uint8Array(Buffer.from(data, 'base64')));
    await updateNodeHealth(this.db, deviceId, (prev) => applyHealthReport(prev, report, at));
    this.log.info('health report', { deviceId, ...report });
  }

  private telemetryUrl(): string {
    const host = this.config.get<string>('TSDB_HOST', 'timescaledb');
    const port = this.config.get<string>('TSDB_PORT', '5432');
    const user = this.config.get<string>('TSDB_USERNAME', 'airquality');
    const pass = this.config.get<string>('TSDB_PASSWORD', 'airquality');
    const name = this.config.get<string>('TSDB_NAME', 'telemetry');
    // Encode credentials so a password with URL-reserved chars (@ : / #) is safe.
    return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${name}`;
  }
}
