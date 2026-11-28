/**
 * Remote configuration integration test. Runs against the live API
 * (`docker compose up -d api ingestion`) with a small fake ChirpStack REST server
 * started here, because the slim stack has no ChirpStack. The API must be pointed
 * at it: start the stack with
 *   API_CHIRPSTACK_URL=http://host.docker.internal:18090 docker compose up -d api ingestion
 * (CI does this), then
 *   pnpm --filter @aq/api test:integration
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { configCommands, createRelationalDb } from '@aq/db';
import { encodeDownlink } from '@aq/telemetry-codec';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL ?? 'http://localhost:3000';
const APP_DB_URL =
  process.env.APP_DB_URL ?? 'postgres://airquality:airquality@localhost:5432/airquality';
const FAKE_PORT = Number(process.env.FAKE_CHIRPSTACK_PORT ?? 18090);
const headers = {
  'Content-Type': 'application/json',
  'X-API-Key': process.env.ADMIN_API_KEY ?? 'ci-test-admin-key',
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** A stand-in for chirpstack-rest-api's device queue endpoints. */
class FakeChirpStack {
  calls: Call[] = [];
  down = false;
  lastQueueId?: string;
  private server?: Server;

  async start(port: number): Promise<void> {
    this.server = createServer((req, res) => {
      void readBody(req).then((raw) => {
        const path = req.url ?? '';
        this.calls.push({ method: req.method ?? '', path, body: raw ? JSON.parse(raw) : null });
        res.setHeader('content-type', 'application/json');
        if (this.down) {
          res.statusCode = 503;
          res.end(JSON.stringify({ code: 14, message: 'unavailable' }));
          return;
        }
        if (!/^\/api\/devices\/[0-9a-f]{16}\/queue$/.test(path)) {
          res.statusCode = 404;
          res.end('{}');
          return;
        }
        if (req.method === 'POST') {
          this.lastQueueId = randomUUID();
          res.end(JSON.stringify({ id: this.lastQueueId }));
          return;
        }
        res.end('{}');
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject);
      // All interfaces: the API reaches it from its container via the Docker host.
      this.server?.listen(port, '0.0.0.0', resolve);
    });
  }

  port(): number {
    return (this.server?.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server?.close(resolve));
  }

  for(device: string): Call[] {
    return this.calls.filter((c) => c.path.includes(device));
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
    });
    req.on('end', () => resolve(data));
  });
}

const fake = new FakeChirpStack();
const db = createRelationalDb(APP_DB_URL);
const device = randomBytes(8).toString('hex');
const retired = randomBytes(8).toString('hex');

const post = (id: string, body: unknown, auth: Record<string, string> = headers) =>
  fetch(`${API}/sensors/${id}/config`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

async function register(id: string, status: string): Promise<void> {
  const res = await fetch(`${API}/sensors`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      deviceId: id,
      name: 'Configuration integration',
      latitude: 34.45,
      longitude: 35.82,
      status,
      isSimulated: true,
    }),
  });
  expect(res.status).toBe(201);
}

describe('remote configuration API', () => {
  beforeAll(async () => {
    await fake.start(FAKE_PORT);
    await register(device, 'active');
    await register(retired, 'retired');
  });

  afterAll(async () => {
    for (const id of [device, retired]) {
      await fetch(`${API}/sensors/${id}`, { method: 'DELETE', headers });
    }
    await fake.stop();
    await db.$client.end();
  });

  it('returns empty state for a registered device', async () => {
    const res = await fetch(`${API}/sensors/${device}/config`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reported: null, command: null });
  });

  it('requires the admin API key, a valid command and a registered, active sensor', async () => {
    const command = { command: 'setInterval', seconds: 600 };
    expect((await post(device, command, { 'Content-Type': 'application/json' })).status).toBe(401);
    expect((await post(device, { command: 'setInterval', seconds: 30 })).status).toBe(400);
    expect((await post(device, { ...command, extra: true })).status).toBe(400);
    expect((await post(randomBytes(8).toString('hex'), command)).status).toBe(404);
    expect((await post(retired, command)).status).toBe(409);
    expect(fake.for(device)).toEqual([]);
  });

  let first: { id: string; chirpstackQueueId: string };

  it('records the command and replaces the device queue in ChirpStack', async () => {
    const res = await post(device, { command: 'setInterval', seconds: 600 });
    const calls = fake.for(device);
    expect(
      calls.length,
      `the API never called the fake ChirpStack on port ${fake.port()}: start the stack with ` +
        `API_CHIRPSTACK_URL=http://host.docker.internal:${fake.port()}`,
    ).toBeGreaterThan(0);
    expect(res.status).toBe(202);
    first = (await res.json()) as typeof first;
    expect(first).toMatchObject({
      deviceId: device,
      command: { command: 'setInterval', seconds: 600 },
      wireValue: 600,
      status: 'pending',
      chirpstackQueueId: fake.lastQueueId,
    });

    // Clear first (settings are absolute: newest wins), then the downlink on fPort 10.
    const bytes = Buffer.from(encodeDownlink({ command: 'setInterval', seconds: 600 }));
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'POST']);
    expect(calls[1]).toMatchObject({
      path: `/api/devices/${device}/queue`,
      body: { queueItem: { devEui: device, fPort: 10, data: bytes.toString('base64') } },
    });

    const [row] = await db.select().from(configCommands).where(eq(configCommands.id, first.id));
    expect(row).toMatchObject({
      deviceId: device,
      command: 'setInterval',
      wireValue: 600,
      status: 'pending',
      chirpstackQueueId: first.chirpstackQueueId,
    });

    const state = await (await fetch(`${API}/sensors/${device}/config`)).json();
    expect(state.command).toMatchObject({ id: first.id, status: 'pending' });
  });

  it('marks the waiting command superseded when a new one is posted', async () => {
    fake.calls = [];
    const res = await post(device, { command: 'setPmOffset', pmOffset: -3.5 });
    expect(res.status).toBe(202);
    const second = (await res.json()) as { id: string };
    expect(second).toMatchObject({ wireValue: -35, status: 'pending' });
    expect(fake.for(device).map((c) => c.method)).toEqual(['DELETE', 'POST']);

    const [old] = await db.select().from(configCommands).where(eq(configCommands.id, first.id));
    expect(old.status).toBe('superseded');

    const state = await (await fetch(`${API}/sensors/${device}/config`)).json();
    expect(state.command).toMatchObject({
      id: second.id,
      command: { command: 'setPmOffset', pmOffset: -3.5 },
      status: 'pending',
    });
  });

  it('returns 502 and keeps a failed row when ChirpStack is down', async () => {
    fake.down = true;
    try {
      const res = await post(device, { command: 'setTempOffset', temperatureOffset: 1.5 });
      expect(res.status).toBe(502);
    } finally {
      fake.down = false;
    }
    const [latest] = (
      await db.select().from(configCommands).where(eq(configCommands.deviceId, device))
    ).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    expect(latest).toMatchObject({
      command: 'setTempOffset',
      wireValue: 150,
      status: 'failed',
      chirpstackQueueId: null,
    });

    const state = await (await fetch(`${API}/sensors/${device}/config`)).json();
    expect(state.command).toMatchObject({ id: latest.id, status: 'failed' });
  });
});
