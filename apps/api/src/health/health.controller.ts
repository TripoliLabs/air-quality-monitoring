import { existsSync } from 'node:fs';
import type { RelationalDb, TelemetryDb } from '@aq/db';
import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { RELATIONAL_DB, TELEMETRY_DB } from '../database/database.module';
import { REDIS } from '../redis/redis.module';

const PROBE_TIMEOUT_MS = 2000;

/**
 * Created by deploy/scripts/deploy.sh inside the old blue/green slot. /health/ready then
 * answers 503, Caddy stops sending this slot requests, and it is stopped soon after.
 */
const DRAIN_FILE = process.env.DRAIN_FILE ?? '/tmp/drain';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

interface HealthResult {
  status: 'ok' | 'degraded';
  timestamp: string;
  checks: Record<string, string>;
}

// Caddy checks this every second to choose a live API slot; a 429 here would take the API offline.
@SkipThrottle()
@Controller(['health', 'healthz'])
export class HealthController {
  constructor(
    @Inject(RELATIONAL_DB) private readonly relational: RelationalDb,
    @Inject(TELEMETRY_DB) private readonly telemetry: TelemetryDb,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Liveness + readiness: probes both DBs and Redis; 503 if any is unreachable. */
  @Get()
  async check(): Promise<HealthResult> {
    const checks: Record<string, string> = {};
    const probe = async (name: string, fn: () => Promise<unknown>): Promise<boolean> => {
      try {
        await withTimeout(fn(), PROBE_TIMEOUT_MS);
        checks[name] = 'ok';
        return true;
      } catch (err) {
        checks[name] = `error: ${String(err)}`;
        return false;
      }
    };

    const results = await Promise.all([
      probe('relationalDb', () => this.relational.execute(sql`select 1`)),
      probe('telemetryDb', () => this.telemetry.execute(sql`select 1`)),
      probe('redis', () => this.redis.ping()),
    ]);

    const body: HealthResult = {
      status: results.every(Boolean) ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      checks,
    };
    if (body.status === 'degraded') throw new ServiceUnavailableException(body);
    return body;
  }

  /**
   * Whether Caddy should send this slot requests: healthy, and not draining. A draining
   * slot still serves what reaches it, so plain /health keeps answering 200 meanwhile.
   */
  @Get('ready')
  async ready(): Promise<HealthResult> {
    if (existsSync(DRAIN_FILE)) {
      throw new ServiceUnavailableException({
        status: 'draining',
        timestamp: new Date().toISOString(),
        checks: {},
      });
    }
    return this.check();
  }
}
