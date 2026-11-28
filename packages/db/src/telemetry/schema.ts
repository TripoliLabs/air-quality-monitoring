import {
  doublePrecision,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

/**
 * Time-series telemetry — lives on self-hosted TimescaleDB (full TSL edition).
 *
 * `readings` is converted into a hypertable via a `--custom` SQL migration
 * (`SELECT create_hypertable('readings', 'time')`). TimescaleDB requires the
 * partitioning column (`time`) to be part of any primary key, hence the
 * composite PK below.
 */
export const readings = pgTable(
  'readings',
  {
    time: timestamp('time', { withTimezone: true }).notNull(),
    sensorId: text('sensor_id').notNull(),
    pm25: doublePrecision('pm25').notNull(),
    pm10: doublePrecision('pm10').notNull(),
    temperature: doublePrecision('temperature').notNull(),
    humidity: doublePrecision('humidity').notNull(),
    pressure: doublePrecision('pressure'),
    aqi: integer('aqi').notNull(),
    aqiCategory: text('aqi_category'),
    batteryMv: integer('battery_mv'),
    signalStrength: integer('signal_strength'),
  },
  (t) => [primaryKey({ columns: [t.sensorId, t.time] })],
);

export type Reading = typeof readings.$inferSelect;
export type NewReading = typeof readings.$inferInsert;

/**
 * How each node is doing: one row per device, overwritten as uplinks arrive.
 *
 * The link columns come from every uplink's radio metadata (ChirpStack's rxInfo
 * and frame counter). Lost uplinks are the gaps in the frame counter; a counter
 * that goes back down is a re-join, not a loss. Losses and boots are counted in
 * 24-hour windows: the current one and the one before it, so "recent" always
 * covers 24 to 48 hours without keeping a row per uplink.
 *
 * The health columns come from the node's own health report (fPort 12), sent
 * after every boot and then daily.
 */
export const nodeHealth = pgTable('node_health', {
  sensorId: text('sensor_id').primaryKey(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

  // Radio link, from the latest uplink.
  lastUplinkAt: timestamp('last_uplink_at', { withTimezone: true }),
  rssi: integer('rssi'),
  snr: doublePrecision('snr'),
  gatewayId: text('gateway_id'),
  fCnt: integer('f_cnt'),

  // Counting windows (see above).
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }),
  uplinksReceived: integer('uplinks_received').notNull().default(0),
  uplinksLost: integer('uplinks_lost').notNull().default(0),
  boots: integer('boots').notNull().default(0),
  prevUplinksReceived: integer('prev_uplinks_received').notNull().default(0),
  prevUplinksLost: integer('prev_uplinks_lost').notNull().default(0),
  prevBoots: integer('prev_boots').notNull().default(0),

  // The node's own health report.
  reportedAt: timestamp('reported_at', { withTimezone: true }),
  firmwareVersion: text('firmware_version'),
  resetReason: text('reset_reason'),
  bootedAt: timestamp('booted_at', { withTimezone: true }),
  uptimeMinutes: integer('uptime_minutes'),
  pmFailures: integer('pm_failures'),
  envFailures: integer('env_failures'),
  joins: integer('joins'),
  uplinkFailures: integer('uplink_failures'),
});

export type NodeHealthRow = typeof nodeHealth.$inferSelect;

/**
 * Every config report a node sent (fPort 11, 9 bytes): the settings it runs and
 * the result of its last config command. A hypertable on `received_at` (custom
 * migration). The API compares these with `config_commands` to tell whether a
 * command was applied or rejected.
 */
export const CONFIG_REPORT_RESULTS = ['none', 'applied', 'out_of_range', 'malformed'] as const;

export const configReports = pgTable(
  'config_reports',
  {
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    deviceId: text('device_id').notNull(),
    version: smallint('version').notNull(),
    lastResult: text('last_result', { enum: CONFIG_REPORT_RESULTS }).notNull(),
    /** Opcode of the last config downlink the node received; 0 = none since boot. */
    lastCmd: smallint('last_cmd').notNull(),
    intervalS: integer('interval_s').notNull(),
    pmOffsetX10: smallint('pm_offset_x10').notNull(),
    tempOffsetX100: smallint('temp_offset_x100').notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.receivedAt] })],
);

export type ConfigReportRow = typeof configReports.$inferSelect;
export type NewConfigReportRow = typeof configReports.$inferInsert;
