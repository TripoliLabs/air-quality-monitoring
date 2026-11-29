/// <reference lib="webworker" />
/**
 * Coverage maps walk hundreds of thousands of paths, so they run here, off
 * the page's own thread, and the map stays responsive meanwhile.
 */

import { type CoverageGrid, type CoverageOptions, computeCoverage } from './coverage.ts';
import { TerrainPack } from './terrain.ts';
import type { RadioSettings, Site } from './types.ts';

export type CoverageRequest =
  | { type: 'pack'; bytes: ArrayBuffer }
  | { type: 'run'; id: number; gateway: Site; radio: RadioSettings; options: CoverageOptions };

export type CoverageReply =
  | { type: 'progress'; id: number; done: number }
  | { type: 'done'; id: number; grid: CoverageGrid }
  | { type: 'error'; id: number; message: string };

let pack: TerrainPack | null = null;

self.onmessage = (event: MessageEvent<CoverageRequest>) => {
  const message = event.data;
  if (message.type === 'pack') {
    pack = TerrainPack.parse(message.bytes);
    return;
  }
  const { id } = message;
  try {
    if (!pack) throw new Error('terrain not loaded');
    const grid = computeCoverage(pack, message.gateway, message.radio, message.options, (done) =>
      self.postMessage({ type: 'progress', id, done } satisfies CoverageReply),
    );
    self.postMessage({ type: 'done', id, grid } satisfies CoverageReply, [grid.cells.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', id, message: String(error) } satisfies CoverageReply);
  }
};
