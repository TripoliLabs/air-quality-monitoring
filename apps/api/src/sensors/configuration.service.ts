import {
  type ConfigCommandStatus,
  type ConfigurationCommand,
  type ConfigurationCommandRecord,
  type ConfigurationState,
  configurationCommandFromWire,
  configurationTarget,
  configurationWireCommand,
  type ReportedConfiguration,
} from '@aq/contracts';
import {
  type ConfigCommandRow,
  type ConfigReportRow,
  configCommands,
  configReports,
  type RelationalDb,
  type TelemetryDb,
} from '@aq/db';
import { DOWNLINK_FPORT, encodeDownlink } from '@aq/telemetry-codec';
import { BadGatewayException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, desc, eq, gt, lte, ne, sql } from 'drizzle-orm';
import { RELATIONAL_DB, TELEMETRY_DB } from '../database/database.module';
import { ChirpStackClient } from './chirpstack.client';
import {
  COMMAND_OPCODES,
  commandDeadline,
  commandStatus,
  DEFAULT_CONFIG_COMMAND_TIMEOUT_MS,
} from './config-status';
import { SensorsService } from './sensors.service';

/** Remote node configuration: send a setting through ChirpStack's device queue
 * and work out from the node's reports whether it took effect. */
@Injectable()
export class ConfigurationService {
  private readonly log = new Logger(ConfigurationService.name);
  private readonly timeoutMs: number;

  constructor(
    private readonly sensors: SensorsService,
    private readonly chirpstack: ChirpStackClient,
    @Inject(RELATIONAL_DB) private readonly relational: RelationalDb,
    @Inject(TELEMETRY_DB) private readonly telemetry: TelemetryDb,
    config: ConfigService,
  ) {
    const timeout = Number(config.get<string>('CONFIG_COMMAND_TIMEOUT_MS'));
    this.timeoutMs =
      Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_CONFIG_COMMAND_TIMEOUT_MS;
  }

  /** The node's latest report and the latest command, with its status. */
  async get(deviceId: string): Promise<ConfigurationState> {
    const sensor = await this.sensors.findByDeviceId(deviceId);
    const [[latestReport], [latestCommand]] = await Promise.all([
      this.telemetry
        .select()
        .from(configReports)
        .where(eq(configReports.deviceId, sensor.deviceId))
        .orderBy(desc(configReports.receivedAt))
        .limit(1),
      this.relational
        .select()
        .from(configCommands)
        .where(eq(configCommands.deviceId, sensor.deviceId))
        .orderBy(desc(configCommands.createdAt))
        .limit(1),
    ]);
    return {
      reported: latestReport ? toReported(latestReport) : null,
      command: latestCommand ? await this.toRecord(latestCommand, new Date()) : null,
    };
  }

  /**
   * Record the command, replace whatever is queued for the node in ChirpStack
   * with it (settings are absolute, so the newest wins), and mark any command
   * still waiting as superseded. Commands for one device are serialised, so two
   * concurrent POSTs cannot both end up in the queue.
   */
  async enqueue(
    deviceId: string,
    command: ConfigurationCommand,
  ): Promise<ConfigurationCommandRecord> {
    const sensor = await this.sensors.findByDeviceId(deviceId);
    if (sensor.status === 'retired') throw new ConflictException('Sensor is retired');

    const wireValue = configurationTarget(command).value;
    const payload = encodeDownlink(configurationWireCommand(command));
    let failure: string | undefined;

    const row = await this.relational.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`config:${sensor.deviceId}`}))`);
      const [created] = await tx
        .insert(configCommands)
        .values({ deviceId: sensor.deviceId, command: command.command, wireValue })
        .returning();
      try {
        await this.chirpstack.flushQueue(sensor.deviceId);
        // The queue is now empty: whatever was still waiting will never arrive.
        await this.supersedeWaiting(tx, created);
        const queueId = await this.chirpstack.enqueue(sensor.deviceId, DOWNLINK_FPORT, payload);
        const [updated] = await tx
          .update(configCommands)
          .set({ chirpstackQueueId: queueId })
          .where(eq(configCommands.id, created.id))
          .returning();
        return updated;
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
        const [updated] = await tx
          .update(configCommands)
          .set({ status: 'failed' })
          .where(eq(configCommands.id, created.id))
          .returning();
        return updated;
      }
    });

    if (failure !== undefined) {
      this.log.warn(
        `ChirpStack refused config command ${row.id} for ${sensor.deviceId}: ${failure}`,
      );
      throw new BadGatewayException(
        'ChirpStack did not accept the downlink; the command is kept as failed',
      );
    }
    return this.toRecord(row, new Date());
  }

  /** Mark the device's earlier commands that are still pending as superseded. */
  private async supersedeWaiting(
    tx: Pick<RelationalDb, 'select' | 'update'>,
    current: ConfigCommandRow,
  ): Promise<void> {
    // Older commands are settled (or timed out) by now.
    const since = new Date(current.createdAt.getTime() - this.timeoutMs);
    const earlier = await tx
      .select()
      .from(configCommands)
      .where(
        and(
          eq(configCommands.deviceId, current.deviceId),
          eq(configCommands.status, 'pending'),
          ne(configCommands.id, current.id),
          gt(configCommands.createdAt, since),
        ),
      );
    const now = new Date();
    for (const row of earlier) {
      if ((await this.statusOf(row, now)) !== 'pending') continue;
      await tx
        .update(configCommands)
        .set({ status: 'superseded' })
        .where(eq(configCommands.id, row.id));
    }
  }

  private async statusOf(row: ConfigCommandRow, now: Date): Promise<ConfigCommandStatus> {
    if (row.status !== 'pending') return row.status;
    const reports = await this.telemetry
      .select()
      .from(configReports)
      .where(
        and(
          eq(configReports.deviceId, row.deviceId),
          eq(configReports.lastCmd, COMMAND_OPCODES[row.command]),
          gt(configReports.receivedAt, row.createdAt),
          lte(configReports.receivedAt, commandDeadline(row.createdAt, this.timeoutMs)),
        ),
      )
      .orderBy(asc(configReports.receivedAt))
      .limit(100);
    return commandStatus(row, reports, now, this.timeoutMs);
  }

  private async toRecord(row: ConfigCommandRow, now: Date): Promise<ConfigurationCommandRecord> {
    return {
      id: row.id,
      deviceId: row.deviceId,
      command: configurationCommandFromWire(row.command, row.wireValue),
      wireValue: row.wireValue,
      chirpstackQueueId: row.chirpstackQueueId,
      status: await this.statusOf(row, now),
      createdAt: row.createdAt.toISOString(),
    };
  }
}

function toReported(row: ConfigReportRow): ReportedConfiguration {
  return {
    deviceId: row.deviceId,
    intervalS: row.intervalS,
    pmOffset: row.pmOffsetX10 / 10,
    temperatureOffset: row.tempOffsetX100 / 100,
    lastCommand: row.lastCmd,
    lastResult: row.lastResult,
    reportedAt: row.receivedAt.toISOString(),
  };
}
