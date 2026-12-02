/**
 * Demo mode: sample data from the in-browser model instead of the live API, so
 * a visitor can see what the dashboard looks like before the network reports.
 *
 * It is only ever on when asked for: `?demo` in the address turns it on and
 * `?demo=0` turns it off. The choice lasts for the browser tab (sessionStorage),
 * so it survives moving between pages, whose links drop the query. While it is
 * on, the page says so in a banner that cannot be dismissed (App.vue).
 */

const KEY = 'atrigrid.demo';

interface FlagStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Reads the address first, then what this tab chose before. Records the result. */
export function readDemoFlag(search: string, store: FlagStore | null): boolean {
  const param = new URLSearchParams(search).get('demo');
  if (param !== null) {
    const on = param !== '0' && param !== 'false';
    try {
      if (on) store?.setItem(KEY, '1');
      else store?.removeItem(KEY);
    } catch {
      // Storage can be blocked; the address alone still decides this page.
    }
    return on;
  }
  try {
    return store?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

function browserStore(): FlagStore | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Whether this page load is a demo. */
export function demoFromBrowser(): boolean {
  return typeof location === 'undefined' ? false : readDemoFlag(location.search, browserStore());
}

/** Reloads the current page with the demo on or off. */
export function setDemo(on: boolean): void {
  const url = new URL(location.href);
  url.searchParams.set('demo', on ? '1' : '0');
  location.assign(url.toString());
}
