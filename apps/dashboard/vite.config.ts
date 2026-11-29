import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { loadEnv, type HtmlTagDescriptor, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const DAY = 24 * 60 * 60;

/**
 * iPhone screens that get a startup picture (points wide, points high, pixel
 * density). iOS shows one only when its media query matches the screen exactly.
 * Keep in step with SCREENS in scripts/make-icons.py, which draws them.
 */
const SPLASH_SCREENS: [number, number, number][] = [
  [440, 956, 3],
  [430, 932, 3],
  [420, 912, 3],
  [428, 926, 3],
  [414, 896, 3],
  [414, 896, 2],
  [414, 736, 3],
  [402, 874, 3],
  [393, 852, 3],
  [390, 844, 3],
  [375, 812, 3],
  [375, 667, 2],
];

/** What an iPhone shows while the installed app starts, instead of a white screen. */
function appleSplash(): Plugin {
  return {
    name: 'atrigrid-apple-splash',
    transformIndexHtml(): HtmlTagDescriptor[] {
      return SPLASH_SCREENS.flatMap(([w, h, ratio]) =>
        (['light', 'dark'] as const).map((scheme) => ({
          tag: 'link',
          injectTo: 'head' as const,
          attrs: {
            rel: 'apple-touch-startup-image',
            href: `/splash/${w}x${h}@${ratio}${scheme === 'dark' ? '-dark' : ''}.png`,
            media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait) and (prefers-color-scheme: ${scheme})`,
          },
        })),
      );
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  // The map's style, glyphs, sprites and tiles come from these hosts.
  const mapHosts = [
    'tiles.openfreemap.org',
    ...[env.VITE_MAP_STYLE_LIGHT, env.VITE_MAP_STYLE_DARK]
      .filter(Boolean)
      .map((url) => new URL(url).host),
  ];
  const hosts = [...new Set(mapHosts)].map((h) => h.replace(/\./g, '\\.')).join('|');
  // Regular expressions, not functions: Workbox writes these rules into sw.js as text,
  // where a function could not see `hosts`.
  const mapTiles = new RegExp(`^https://(?:${hosts})/.*\\.(?:pbf|mvt|png|webp|jpe?g)(?:\\?.*)?$`);
  const mapOther = new RegExp(`^https://(?:${hosts})/`);

  return {
    plugins: [
      vue(),
      tailwindcss(),
      appleSplash(),
      VitePWA({
        // "prompt", not "autoUpdate": a new version never reloads the page under
        // someone who is typing. See src/components/UpdateToast.vue.
        registerType: 'prompt',
        // Registered by src/composables/usePwa.ts, which also watches for updates.
        injectRegister: false,
        // The launcher fetches the icons itself when the app is installed.
        includeManifestIcons: false,
        manifest: {
          name: 'Atrigrid',
          short_name: 'Atrigrid',
          description:
            'An open sensing grid for Tripoli, Lebanon. Live air quality, street by street.',
          id: '/',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          lang: 'en',
          // The light theme's page colour: the default theme, and what the icon sits on at launch.
          background_color: '#eef4f8',
          theme_color: '#eef4f8',
          categories: ['weather', 'utilities', 'education'],
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: '/icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            { name: 'Live map', url: '/air/live' },
            { name: 'Atri Air', url: '/air' },
            { name: 'Network', url: '/air/network' },
          ],
        },
        workbox: {
          // One self-contained sw.js: the deploy swaps single files, so the worker must
          // never depend on a second file that might not be there yet.
          inlineWorkboxRuntime: true,
          // Installing downloads the shell only: the page, the code and styles of every
          // screen, the two text faces and the tab icon. The map library, the charts, the
          // scroll animation code, the pictures and the white paper are fetched when a
          // screen that needs them is opened, and kept from then on (runtimeCaching).
          globPatterns: [
            'index.html',
            'assets/*.{js,css}',
            'assets/readex-pro-{latin,arabic}-wght-normal-*.woff2',
            'favicon.svg',
          ],
          globIgnores: [
            'assets/SensorMap-*',
            'assets/maplibre-*',
            'assets/TrendChart-*',
            'assets/gsap-*',
            'assets/ScrollTrigger-*',
            // The gateway planner is a tool for the team; nobody else needs it installed.
            'assets/PlannerView-*',
            'assets/coverage.worker-*',
          ],
          maximumFileSizeToCacheInBytes: 200 * 1024,
          // Hashed files never change, so their name is their version.
          dontCacheBustURLsMatching: /^assets\//,
          // A single-page app: any address opens the shell, which then routes it.
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//, /^\/assets\//],
          cleanupOutdatedCaches: true,
          // The first visit is controlled straight away. Later versions wait to be
          // let in (skipWaiting is sent by usePwa.ts), so a page is never swapped mid-use.
          clientsClaim: true,
          runtimeCaching: [
            // Readings must never come from a cache: a stale number would look live.
            // Offline, these fail and the pages show their own "could not load" state.
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin &&
                (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')),
              handler: 'NetworkOnly',
            },
            // The planner's ground and building heights: kept once seen, refreshed in the background.
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && url.pathname.startsWith('/planner-data/'),
              handler: 'StaleWhileRevalidate',
              options: { cacheName: 'planner-data', expiration: { maxEntries: 6 } },
            },
            // The white paper is a 10 MB download, not part of the app.
            {
              urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.endsWith('.pdf'),
              handler: 'NetworkOnly',
            },
            // Code and fonts left out of the install (map, charts, animation).
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && /^\/assets\/.+\.(?:js|css|woff2?)$/.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'code',
                expiration: { maxEntries: 80, maxAgeSeconds: 30 * DAY },
              },
            },
            // Pictures and the frames of the exploded views, as they are seen.
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && /^\/assets\/.+\.(?:webp|png|jpe?g|svg|avif)$/.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'media',
                expiration: { maxEntries: 260, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true },
              },
            },
            // The map: tiles are kept; style, glyphs and sprites are refreshed in the background.
            {
              urlPattern: mapTiles,
              handler: 'CacheFirst',
              options: {
                cacheName: 'map-tiles',
                expiration: { maxEntries: 300, maxAgeSeconds: 14 * DAY, purgeOnQuotaError: true },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: mapOther,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'map-style',
                expiration: { maxEntries: 40, maxAgeSeconds: 14 * DAY },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: {
        '@': resolve(import.meta.dirname, 'src'),
      },
    },
    server: {
      port: 5173,
      // Same routes nginx serves in production, for `VITE_DATA_SOURCE=api` with
      // no VITE_API_URL: /api/* -> API (prefix stripped), /socket.io -> API.
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/socket.io': { target: 'http://localhost:3000', ws: true },
      },
    },
    worker: {
      format: 'es',
    },
    build: {
      target: 'esnext',
      sourcemap: true,
    },
    test: {
      include: ['test/**/*.test.ts'],
      environment: 'node',
    },
    optimizeDeps: {
      include: ['echarts', 'vue-echarts'],
      // Pre-bundling would break the URL MapLibre uses to find its worker module.
      exclude: ['maplibre-gl'],
    },
  };
});
