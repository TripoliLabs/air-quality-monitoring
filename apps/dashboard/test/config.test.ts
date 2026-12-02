import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/lib/config';
import { readDemoFlag } from '../src/lib/demo';
import { canonicalUrl } from '../src/lib/seo';

describe('data source', () => {
  it('a production build uses the API, on its own origin by default', () => {
    const config = resolveConfig({ DEV: false });
    expect(config.source).toBe('api');
    expect(config.apiBase).toBe('/api');
    expect(config.socketUrl).toBeUndefined();
  });

  it('build settings cannot make a production build use the mock', () => {
    const config = resolveConfig({ DEV: false, VITE_DATA_SOURCE: 'mock' });
    expect(config.source).toBe('api');
    expect(config.demo).toBe(false);
  });

  it('a production build shows sample data only when the visitor asks for the demo', () => {
    const config = resolveConfig({ DEV: false }, true);
    expect(config.source).toBe('mock');
    expect(config.demo).toBe(true);
  });

  it('development defaults to the mock when no API is configured', () => {
    expect(resolveConfig({ DEV: true }).source).toBe('mock');
  });

  it('development uses the API once an API URL is set', () => {
    const config = resolveConfig({ DEV: true, VITE_API_URL: 'http://localhost:3000/' });
    expect(config.source).toBe('api');
    expect(config.apiBase).toBe('http://localhost:3000');
    expect(config.socketUrl).toBe('http://localhost:3000');
  });

  it('development can force either source', () => {
    expect(resolveConfig({ DEV: true, VITE_DATA_SOURCE: 'api' }).source).toBe('api');
    expect(
      resolveConfig({ DEV: true, VITE_DATA_SOURCE: 'mock', VITE_API_URL: 'http://x' }).source,
    ).toBe('mock');
  });

  it('accepts a ws:// socket URL', () => {
    expect(resolveConfig({ DEV: false, VITE_WS_URL: 'ws://localhost:3000' }).socketUrl).toBe(
      'http://localhost:3000',
    );
    expect(resolveConfig({ DEV: false, VITE_WS_URL: 'wss://air.example' }).socketUrl).toBe(
      'https://air.example',
    );
  });
});

describe('demo flag', () => {
  function memory(): Storage {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    } as Storage;
  }

  it('is off unless asked for', () => {
    expect(readDemoFlag('', memory())).toBe(false);
    expect(readDemoFlag('?lang=ar', null)).toBe(false);
  });

  it('turns on from the address and stays on for the tab', () => {
    const store = memory();
    expect(readDemoFlag('?demo', store)).toBe(true);
    expect(readDemoFlag('', store)).toBe(true);
  });

  it('turns off with demo=0', () => {
    const store = memory();
    readDemoFlag('?demo=1', store);
    expect(readDemoFlag('?demo=0', store)).toBe(false);
    expect(readDemoFlag('', store)).toBe(false);
  });

  it('still works when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(readDemoFlag('?demo', blocked)).toBe(true);
    expect(readDemoFlag('', blocked)).toBe(false);
  });
});

describe('canonical address', () => {
  it('drops a trailing slash but keeps the root', () => {
    expect(canonicalUrl('https://x.org', '/')).toBe('https://x.org/');
    expect(canonicalUrl('https://x.org', '/air/')).toBe('https://x.org/air');
    expect(canonicalUrl('https://x.org', '/air/live')).toBe('https://x.org/air/live');
  });
});
