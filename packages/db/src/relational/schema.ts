import {
  CONFIGURATION_COMMAND_NAMES,
  PLAN_VISIBILITIES,
  PLANNER_ROLES,
  type PlanData,
  SENSOR_STATUSES,
} from '@aq/contracts';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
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

/**
 * People and tools allowed into the gateway planner. Each has a personal access
 * key; only its SHA-256 is kept, so a copy of the database opens nothing.
 */
export const plannerMembers = pgTable('planner_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  role: text('role', { enum: PLANNER_ROLES }).notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

export type PlannerMemberRow = typeof plannerMembers.$inferSelect;

/** A saved plan. `version` rises with every save and guards against overwriting someone's work. */
export const plannerPlans = pgTable(
  'planner_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    visibility: text('visibility', { enum: PLAN_VISIBILITIES }).notNull().default('team'),
    data: jsonb('data').$type<PlanData>().notNull(),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('planner_plans_updated_idx').on(t.updatedAt)],
);

export type PlannerPlanRow = typeof plannerPlans.$inferSelect;
