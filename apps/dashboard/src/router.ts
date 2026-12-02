import { createRouter, createWebHistory, type Router, type RouteRecordRaw } from 'vue-router';
import type { IconName } from './components/AppIcon.vue';
import { applySeo } from './lib/seo';

declare module 'vue-router' {
  interface RouteMeta {
    /** i18n key for the document title. */
    title?: string;
    /** The view shows live data and cannot render without the store. */
    needsData?: boolean;
    /** Which part of the platform the page belongs to; drives the header and tab bar. */
    section?: 'platform' | 'air';
    /** A working tool that fills the screen: no footer, no install prompt. */
    tool?: boolean;
  }
}

/**
 * Atri Air's navigation, in order. The header and the mobile tab bar both
 * render from this list on every /air page.
 */
export const NAV_ITEMS: { name: string; label: string; icon: IconName }[] = [
  { name: 'live', label: 'nav.live', icon: 'live' },
  { name: 'trends', label: 'nav.trends', icon: 'trends' },
  { name: 'network', label: 'nav.network', icon: 'network' },
  { name: 'data', label: 'nav.data', icon: 'data' },
  { name: 'about', label: 'nav.about', icon: 'about' },
];

/** The platform's own pages: the mission page and its sections. */
export const PLATFORM_NAV: { label: string; to: { name: string; hash?: string } }[] = [
  { label: 'nav.air', to: { name: 'air' } },
  { label: 'nav.how', to: { name: 'home', hash: '#how' } },
  { label: 'nav.roadmap', to: { name: 'home', hash: '#roadmap' } },
];

const air = { section: 'air' as const };

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('./views/MissionView.vue'),
    meta: { section: 'platform' },
  },
  {
    path: '/air',
    name: 'air',
    component: () => import('./views/HomeView.vue'),
    meta: { title: 'nav.air', ...air },
  },
  {
    path: '/air/live',
    name: 'live',
    component: () => import('./views/LiveView.vue'),
    meta: { title: 'nav.live', needsData: true, ...air },
  },
  {
    path: '/air/sensor/:id',
    name: 'sensor',
    component: () => import('./views/SensorView.vue'),
    meta: { title: 'nav.live', needsData: true, ...air },
  },
  {
    path: '/air/neighborhood/:id',
    name: 'neighborhood',
    component: () => import('./views/NeighborhoodView.vue'),
    meta: { title: 'nav.live', needsData: true, ...air },
  },
  {
    path: '/air/trends',
    name: 'trends',
    component: () => import('./views/TrendsView.vue'),
    meta: { title: 'nav.trends', needsData: true, ...air },
  },
  {
    path: '/air/network',
    name: 'network',
    component: () => import('./views/NetworkView.vue'),
    meta: { title: 'nav.network', needsData: true, ...air },
  },
  {
    path: '/air/data',
    name: 'data',
    component: () => import('./views/DataView.vue'),
    meta: { title: 'data.title', ...air },
  },
  {
    path: '/air/about',
    name: 'about',
    component: () => import('./views/AboutView.vue'),
    meta: { title: 'about.title', ...air },
  },

  // The gateway planner: for the team, so it is not in the navigation.
  {
    path: '/planner/:id?',
    name: 'planner',
    component: () => import('./views/PlannerView.vue'),
    meta: { title: 'planner.title', section: 'platform', tool: true },
  },

  // Addresses from before the platform moved the air pages under /air.
  { path: '/live', redirect: { name: 'live' } },
  { path: '/sensor/:id', redirect: (to) => ({ name: 'sensor', params: to.params }) },
  { path: '/neighborhood/:id', redirect: (to) => ({ name: 'neighborhood', params: to.params }) },
  { path: '/trends', redirect: { name: 'trends' } },
  { path: '/network', redirect: { name: 'network' } },
  { path: '/data', redirect: { name: 'data' } },
  { path: '/about', redirect: { name: 'about' } },

  // Addresses from the previous dashboard keep working.
  { path: '/dashboard', redirect: { name: 'live' } },
  { path: '/analytics', redirect: { name: 'trends' } },
  { path: '/health', redirect: { name: 'network' } },
  { path: '/features', redirect: { name: 'about' } },
  { path: '/api-docs', redirect: { name: 'data' } },

  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('./views/NotFoundView.vue'),
    meta: { title: 'states.notFoundTitle' },
  },
];

/** Sets the tab title for a route; also called when the language changes. */
export function applyTitle(titleKey: string | undefined, t: (key: string) => string): void {
  document.title = titleKey ? `${t(titleKey)} – ${t('app.name')}` : t('app.fullName');
}

export function createAppRouter(i18n: { global: { t: (key: string) => string } }): Router {
  const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes,
    scrollBehavior(to, _from, saved) {
      if (saved) return saved;
      if (to.hash) return { el: to.hash, top: 80 };
      return { top: 0 };
    },
  });

  const { t } = i18n.global;
  router.afterEach((to) => {
    applyTitle(to.meta.title, t);
    // A missing page and the team's planner are not for search results.
    applySeo(to.path, to.name !== 'not-found' && !to.meta.tool);
  });

  return router;
}
