import { config } from '../lib/config';
import { HttpSensorService } from './http-sensor-service';
import type { SensorService } from './sensor-service';

export type { RealtimeHandlers, SensorService } from './sensor-service';

/**
 * Builds the data source chosen in lib/config.ts.
 *
 * The mock is loaded with a dynamic import, so it is a separate chunk that is
 * only downloaded in development or when a visitor asks for the demo.
 */
export async function createSensorService(): Promise<SensorService> {
  if (config.source === 'mock') {
    const { MockSensorService } = await import('../mock/mock-sensor-service');
    return new MockSensorService();
  }
  return new HttpSensorService(config.apiBase, config.socketUrl);
}
