import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const REQUEST_TIMEOUT_MS = 5000;

export class ChirpStackError extends Error {}

/**
 * The two calls the API makes to ChirpStack's REST API (chirpstack-rest-api):
 * clear a device's downlink queue and add one downlink to it. ChirpStack keeps
 * the queue durably and sends the downlink after the node's next uplink.
 */
@Injectable()
export class ChirpStackClient {
  constructor(private readonly config: ConfigService) {}

  /** Drop every downlink still queued for the device. */
  async flushQueue(devEui: string): Promise<void> {
    await this.request('DELETE', `/api/devices/${devEui}/queue`);
  }

  /** Queue one unconfirmed downlink; returns ChirpStack's queue item id. */
  async enqueue(devEui: string, fPort: number, data: Uint8Array): Promise<string> {
    const body = await this.request('POST', `/api/devices/${devEui}/queue`, {
      queueItem: { devEui, fPort, confirmed: false, data: Buffer.from(data).toString('base64') },
    });
    const id = (body as { id?: unknown }).id;
    if (typeof id !== 'string' || !id) throw new ChirpStackError('ChirpStack returned no queue id');
    return id;
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const base = this.config
      .get<string>('CHIRPSTACK_URL', 'http://chirpstack-rest-api:8090')
      .replace(/\/+$/, '');
    const token = this.config.get<string>('CHIRPSTACK_API_TOKEN', '');
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new ChirpStackError(`${method} ${path}: ${String(err)}`);
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      throw new ChirpStackError(`${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new ChirpStackError(`${method} ${path}: response is not JSON`);
    }
  }
}
