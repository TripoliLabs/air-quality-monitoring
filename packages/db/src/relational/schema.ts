import { CONFIGURATION_COMMAND_NAMES, SENSOR_STATUSES } from '@aq/contracts';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/** Relational app data — lives on self-hosted PostgreSQL (see deployment-and-strategy.md). */

export const sensors = pgTable('sensors', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceId: text('device_id').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  neighborhood: text('neighborhood'),
  status: text('status', { enum: SENSOR_STATUSES }).notNull().default('active'),
  isActive: boolean('is_active').notNull().default(true),
  installedAt: timestamp('installed_at', { withTimezone: true }),
  isSimulated: boolean('is_simulated').notNull().default(false),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  batteryMv: integer('battery_mv'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Sensor = typeof sensors.$inferSelect;
export type NewSensor = typeof sensors.$inferInsert;

/**
 * Every remote configuration command an admin sent (issue #53), kept for good:
 * together with `config_reports` it says which offset a node applied to a
 * reading at any time. Only `superseded` and `failed` are stored; applied,
 * rejected and timed out are worked out from the node's reports when read.
 */
export const CONFIG_COMMAND_ROW_STATUSES = ['pending', 'superseded', 'failed'] as const;

export const configCommands = pgTable(
  'config_commands',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceId: text('device_id').notNull(),
    command: text('command', { enum: CONFIGURATION_COMMAND_NAMES }).notNull(),
    /** The value as sent on the wire: seconds, µg/m³ ×10 or °C ×100. */
    wireValue: integer('wire_value').notNull(),
    /** ChirpStack's id for the queued downlink, once ChirpStack accepted it. */
    chirpstackQueueId: text('chirpstack_queue_id'),
    status: text('status', { enum: CONFIG_COMMAND_ROW_STATUSES }).notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('config_commands_device_created_idx').on(t.deviceId, t.createdAt)],
);

export type ConfigCommandRow = typeof configCommands.$inferSelect;
export type NewConfigCommandRow = typeof configCommands.$inferInsert;
