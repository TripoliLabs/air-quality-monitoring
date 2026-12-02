/**
 * Keeps the page's search tags in step with the route: one canonical address per
 * page (without the query, so `?demo` and other switches are never indexed as
 * pages of their own), and `noindex` on pages that are not for search.
 */

function meta(selector: string, create: () => HTMLElement): HTMLElement {
  return document.head.querySelector<HTMLElement>(selector) ?? document.head.appendChild(create());
}

export function canonicalUrl(origin: string, path: string): string {
  const clean = path === '/' ? '/' : path.replace(/\/+$/, '');
  return `${origin}${clean}`;
}

export function applySeo(path: string, indexable: boolean): void {
  if (typeof document === 'undefined') return;
  const url = canonicalUrl(location.origin, path);

  const link = meta('link[rel="canonical"]', () => {
    const el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    return el;
  });
  link.setAttribute('href', url);
  document.head.querySelector('meta[property="og:url"]')?.setAttribute('content', url);

  const robots = document.head.querySelector('meta[name="robots"]');
  if (indexable) robots?.remove();
  else
    meta('meta[name="robots"]', () => {
      const el = document.createElement('meta');
      el.setAttribute('name', 'robots');
      return el;
    }).setAttribute('content', 'noindex');
}
