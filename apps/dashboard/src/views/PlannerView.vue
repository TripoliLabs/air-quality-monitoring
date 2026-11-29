<script setup lang="ts">
/**
 * The gateway planner: place gateways and nodes on the map and see, from the
 * ground and the buildings between them, which links should work.
 *
 * Plans are saved on the server. Only people with an editor's access key can
 * change them; a save is refused if someone else saved in between, so nobody's
 * work is overwritten without them knowing.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppIcon from '../components/AppIcon.vue';
import LinkProfileChart from '../components/planner/LinkProfileChart.vue';
import PlannerMap, {
  type Ghost,
  type Hover,
  type MapLink,
} from '../components/planner/PlannerMap.vue';
import { useLocale } from '../composables/useLocale';
import { useTheme } from '../composables/usePrefs';
import type { CoverageGrid } from '../lib/planner/coverage';
import type { CoverageReply, CoverageRequest } from '../lib/planner/coverage.worker';
import { eirpDbm } from '../lib/planner/link';
import { analyzeLink, analyzePlan } from '../lib/planner/plan';
import { RELIEF_DARK, RELIEF_LIGHT, reliefGradient } from '../lib/planner/relief';
import {
  adviseNode,
  type Area,
  type GatewaySuggestResult,
  type NodeAdvice,
  type NodeSuggestResult,
  suggestGateways,
  suggestNodes,
} from '../lib/planner/suggest';
import { loadTerrainPack, type TerrainPack } from '../lib/planner/terrain';
import {
  DEFAULT_HEIGHT,
  DEFAULT_RADIO,
  type LinkProfile,
  type LinkResult,
  type PlanData,
  type RadioSettings,
  type Site,
  type SiteKind,
  type Verdict,
} from '../lib/planner/types';
import {
  type Plan,
  plannerApi,
  PlannerApiError,
  type PlannerSession,
  type PlanSummary,
  type PlanVisibility,
} from '../services/planner-api';

const PACK_URL = '/planner-data/tripoli.agtp';
const BUILDINGS_URL = '/planner-data/tripoli-buildings.geojson.gz';
/** Lebanon's limit on radiated power in this band, dBm (TRA TRATS013). */
const EIRP_LIMIT_DBM = 14;

const { t, n } = useLocale();
const { isDark } = useTheme();
const route = useRoute();
const router = useRouter();

// ---- who is here -----------------------------------------------------------
const session = ref<PlannerSession | null>(null);
const checked = ref(false);
const unreachable = ref(false);
const token = ref('');
const signInError = ref('');
const busy = ref(false);
const canEdit = computed(() => session.value?.role === 'editor');

async function signIn(): Promise<void> {
  signInError.value = '';
  busy.value = true;
  try {
    session.value = await plannerApi.signIn(token.value.trim());
    token.value = '';
    await afterSignIn();
  } catch (error) {
    signInError.value =
      error instanceof PlannerApiError && error.status === 0
        ? t('planner.unreachable')
        : error instanceof PlannerApiError && error.status === 429
          ? t('planner.signIn.tooMany')
          : t('planner.signIn.wrong');
  } finally {
    busy.value = false;
  }
}

async function signOut(): Promise<void> {
  await plannerApi.signOut().catch(() => undefined);
  session.value = null;
  plans.value = [];
  closePlan();
  if (route.params.id) await router.replace({ name: 'planner' });
}

// ---- the terrain -----------------------------------------------------------
const pack = shallowRef<TerrainPack | null>(null);
const packError = ref(false);
let packBytes: ArrayBuffer | null = null;

async function loadPack(): Promise<void> {
  try {
    const response = await fetch(PACK_URL);
    if (!response.ok) throw new Error(String(response.status));
    const loaded = await loadTerrainPack(await response.arrayBuffer());
    packBytes = loaded.serialize();
    pack.value = loaded;
  } catch {
    packError.value = true;
  }
}

// ---- plans -----------------------------------------------------------------
const plans = ref<PlanSummary[]>([]);
const plan = ref<Plan | null>(null);
const data = ref<PlanData>({ sites: [], radio: { ...DEFAULT_RADIO } });
const planName = ref('');
const visibility = ref<PlanVisibility>('team');
const savedSnapshot = ref('');
const loadError = ref('');
const saving = ref(false);
const saveError = ref('');
const conflict = ref<{ updatedBy: string } | null>(null);
const newName = ref('');
const confirmDelete = ref(false);

const snapshot = (): string =>
  JSON.stringify({ name: planName.value, visibility: visibility.value, data: data.value });
const dirty = computed(() => plan.value !== null && snapshot() !== savedSnapshot.value);
/** Signed-in editors edit; everyone else, and a public plan opened by link, only looks. */
const editable = computed(() => canEdit.value && plan.value !== null);

function adopt(loaded: Plan): void {
  plan.value = loaded;
  data.value = structuredClone(loaded.data);
  planName.value = loaded.name;
  visibility.value = loaded.visibility;
  savedSnapshot.value = snapshot();
  conflict.value = null;
  saveError.value = '';
  resetHistory();
  mode.value = 'select';
}

function closePlan(): void {
  plan.value = null;
  data.value = { sites: [], radio: { ...DEFAULT_RADIO } };
  selectedId.value = null;
  coverage.value = null;
  suggestion.value = null;
  advice.value = null;
  notice.value = null;
  resetHistory();
}

async function refreshPlans(): Promise<void> {
  plans.value = await plannerApi.plans();
}

async function openPlan(id: string): Promise<void> {
  loadError.value = '';
  try {
    adopt(await plannerApi.plan(id));
  } catch (error) {
    closePlan();
    loadError.value =
      error instanceof PlannerApiError && error.status === 0
        ? t('planner.unreachable')
        : t('planner.plans.notFound');
  }
}

async function createPlan(): Promise<void> {
  const name = newName.value.trim();
  if (!name) return;
  busy.value = true;
  try {
    const created = await plannerApi.create(name, { sites: [], radio: { ...DEFAULT_RADIO } });
    newName.value = '';
    await router.push({ name: 'planner', params: { id: created.id } });
  } catch {
    loadError.value = t('planner.unreachable');
  } finally {
    busy.value = false;
  }
}

async function save(): Promise<void> {
  if (!plan.value || !editable.value || saving.value || !dirty.value) return;
  saving.value = true;
  saveError.value = '';
  try {
    const saved = await plannerApi.save(plan.value.id, plan.value.version, {
      name: planName.value.trim() || plan.value.name,
      visibility: visibility.value,
      data: data.value,
    });
    plan.value = saved;
    planName.value = saved.name;
    savedSnapshot.value = snapshot();
  } catch (error) {
    if (error instanceof PlannerApiError && error.conflict) conflict.value = error.conflict;
    else saveError.value = t('planner.save.failed');
  } finally {
    saving.value = false;
  }
}

/** After a conflict: take the other person's version and drop mine. */
async function takeTheirs(): Promise<void> {
  if (plan.value) await openPlan(plan.value.id);
}

/** After a conflict: keep my work as a new plan next to theirs. */
async function keepMineAsCopy(): Promise<void> {
  if (!plan.value) return;
  const copy = await plannerApi.create(
    t('planner.save.copyName', { name: planName.value }).slice(0, 80),
    data.value,
    visibility.value,
  );
  await router.push({ name: 'planner', params: { id: copy.id } });
}

async function deletePlan(): Promise<void> {
  if (!plan.value) return;
  await plannerApi.remove(plan.value.id);
  confirmDelete.value = false;
  await router.push({ name: 'planner' });
}

function exportPlan(): void {
  const blob = new Blob([JSON.stringify({ name: planName.value, data: data.value }, null, 2)], {
    type: 'application/json',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${planName.value.replace(/[^\w-]+/g, '-').toLowerCase() || 'plan'}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function afterSignIn(): Promise<void> {
  await refreshPlans();
  if (typeof route.params.id === 'string') await openPlan(route.params.id);
}

watch(
  () => route.params.id,
  async (id) => {
    if (!checked.value) return;
    if (typeof id === 'string') await openPlan(id);
    else {
      closePlan();
      if (session.value) await refreshPlans().catch(() => undefined);
    }
  },
);

// ---- editing ---------------------------------------------------------------
const mapRef = ref<InstanceType<typeof PlannerMap> | null>(null);
const mode = ref<'select' | SiteKind>('select');
const selectedId = ref<string | null>(null);
const selected = computed(() => data.value.sites.find((s) => s.id === selectedId.value) ?? null);
const gateways = computed(() => data.value.sites.filter((s) => s.kind === 'gateway'));
const nodes = computed(() => data.value.sites.filter((s) => s.kind === 'node'));
const threeD = ref(true);
const showBuildings = ref(true);
const showRelief = ref(true);
const reliefStops = computed(() => (isDark.value ? RELIEF_DARK : RELIEF_LIGHT));
const hover = ref<Hover | null>(null);

function nextId(kind: SiteKind): string {
  const prefix = kind === 'gateway' ? 'gw' : 'n';
  for (let i = 1; ; i++) {
    const id = `${prefix}-${i}`;
    if (!data.value.sites.some((s) => s.id === id)) return id;
  }
}

function addSite(kind: SiteKind, lat: number, lon: number, extra: Partial<Site> = {}): string {
  lastStepAt = 0;
  const id = nextId(kind);
  const number = id.split('-')[1];
  data.value.sites.push({
    id,
    kind,
    name: t(kind === 'gateway' ? 'planner.site.gatewayName' : 'planner.site.nodeName', {
      n: number,
    }),
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    ...DEFAULT_HEIGHT[kind],
    ...extra,
  });
  return id;
}

function place(lat: number, lon: number): void {
  if (!editable.value || mode.value === 'select') return;
  // A gateway dropped on open ground stands on a mast, not on a roof that is not there.
  const onRoof = (pack.value?.buildingAt(lat, lon) ?? 0) > 0;
  addSite(
    mode.value,
    lat,
    lon,
    mode.value === 'gateway' && !onRoof ? { mount: 'ground', heightM: 10 } : {},
  );
  // The tool stays on, so several can be placed in a row. Nothing is selected
  // meanwhile: its panel would cover the map where the next one goes.
  selectedId.value = null;
}

function moveSite(id: string, lat: number, lon: number): void {
  const site = data.value.sites.find((s) => s.id === id);
  if (!site || !editable.value) return;
  lastStepAt = 0;
  site.lat = Number(lat.toFixed(6));
  site.lon = Number(lon.toFixed(6));
  selectedId.value = id;
}

function removeSite(id: string): void {
  const site = data.value.sites.find((s) => s.id === id);
  if (!site || !editable.value) return;
  lastStepAt = 0;
  data.value.sites = data.value.sites.filter((s) => s.id !== id);
  if (selectedId.value === id) selectedId.value = null;
  notify(t('planner.edit.removed', { name: site.name }), true);
}

function clearAll(): void {
  const count = data.value.sites.length;
  if (!editable.value || count === 0) return;
  lastStepAt = 0;
  data.value.sites = [];
  selectedId.value = null;
  suggestion.value = null;
  hideCoverage();
  notify(t('planner.edit.cleared', { count: n(count) }), true);
}

function setMode(next: 'select' | SiteKind): void {
  mode.value = editable.value ? next : 'select';
}

// ---- undo and redo ---------------------------------------------------------
// Every change to what is on the map or to the radio settings is a step. The
// plan's name and who may see it are not: those are saved, not undone.
const undoStack = ref<string[]>([]);
const redoStack = ref<string[]>([]);
let lastData = '';
let lastStepAt = 0;
let restoring = false;

function resetHistory(): void {
  undoStack.value = [];
  redoStack.value = [];
  lastData = JSON.stringify(data.value);
  lastStepAt = 0;
  restoring = false;
}

watch(
  () => JSON.stringify(data.value),
  (now) => {
    if (now === lastData) return;
    if (restoring) restoring = false;
    else {
      // Typing in a field changes the plan on every key. Changes close together are one step.
      const at = Date.now();
      if (at - lastStepAt > 600) {
        undoStack.value.push(lastData);
        if (undoStack.value.length > 100) undoStack.value.shift();
      }
      lastStepAt = at;
      redoStack.value = [];
    }
    lastData = now;
  },
);

function restore(from: string[], to: string[]): void {
  const state = from.pop();
  if (state === undefined || !editable.value) return;
  to.push(JSON.stringify(data.value));
  restoring = state !== lastData;
  lastStepAt = 0;
  data.value = JSON.parse(state) as PlanData;
  if (!data.value.sites.some((s) => s.id === selectedId.value)) selectedId.value = null;
  notice.value = null;
}
const undo = (): void => restore(undoStack.value, redoStack.value);
const redo = (): void => restore(redoStack.value, undoStack.value);

// ---- a short message on the map, with a way back ---------------------------
const notice = ref<{ text: string; undo: boolean } | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
function notify(text: string, withUndo = false): void {
  notice.value = { text, undo: withUndo };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.value = null), 7000);
}

// ---- the cross-section strip under the map ---------------------------------
const DOCK_KEY = 'aq.planner.section';
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const dockOpen = ref(stored(DOCK_KEY) === 'open');
watch(dockOpen, (open) => {
  try {
    localStorage.setItem(DOCK_KEY, open ? 'open' : 'closed');
  } catch {
    // Private windows may refuse; the strip then just starts closed next time.
  }
});

// ---- the "more" menu -------------------------------------------------------
const menu = ref<HTMLDetailsElement | null>(null);
function closeMenuFromOutside(event: Event): void {
  if (menu.value?.open && !menu.value.contains(event.target as Node)) menu.value.open = false;
}

function select(id: string | null): void {
  selectedId.value = id;
  const site = data.value.sites.find((s) => s.id === id);
  if (site) mapRef.value?.flyTo(site.lat, site.lon);
}

// ---- the verdicts ----------------------------------------------------------
const report = computed(() => (pack.value ? analyzePlan(pack.value, data.value) : null));
const verdicts = computed(() => {
  const out: Record<string, Verdict | undefined> = {};
  for (const r of report.value?.nodes ?? []) out[r.node.id] = r.best?.verdict;
  return out;
});
const bestOf = computed(() => {
  const out = new Map<string, LinkResult | null>();
  for (const r of report.value?.nodes ?? []) out.set(r.node.id, r.best);
  return out;
});
const siteById = computed(() => new Map(data.value.sites.map((s) => [s.id, s])));

const links = computed<MapLink[]>(() => {
  const out: MapLink[] = [];
  for (const r of report.value?.nodes ?? []) {
    // The best link of every node; for the selected node or gateway, all of its links.
    r.links.forEach((link, i) => {
      const chosen = selectedId.value === r.node.id || selectedId.value === link.gatewayId;
      if (i > 0 && !chosen) return;
      const from = siteById.value.get(link.gatewayId);
      if (from) out.push({ from, to: r.node, verdict: link.verdict, faint: i > 0 });
    });
  }
  return out;
});

/** Which gateway the cross-section is drawn to: the one picked, else the node's best. */
const profileGatewayId = ref<string | null>(null);
watch(selectedId, () => {
  profileGatewayId.value = null;
  advice.value = null;
});

const section = computed<{
  link: LinkResult;
  profile: LinkProfile;
  gateway: Site;
  node: Site;
} | null>(() => {
  const site = selected.value;
  if (!pack.value || !site || site.kind !== 'node') return null;
  const gatewayId = profileGatewayId.value ?? bestOf.value.get(site.id)?.gatewayId;
  const gateway = gatewayId ? siteById.value.get(gatewayId) : undefined;
  if (!gateway) return null;
  const holder: { out?: LinkProfile } = {};
  const link = analyzeLink(pack.value, gateway, site, data.value.radio, undefined, holder);
  return holder.out ? { link, profile: holder.out, gateway, node: site } : null;
});

const selectedLinks = computed(() =>
  selected.value?.kind === 'node'
    ? (report.value?.nodes.find((r) => r.node.id === selected.value?.id)?.links ?? [])
    : [],
);
const servedBy = computed(() => {
  const site = selected.value;
  if (site?.kind !== 'gateway' || !report.value) return null;
  const counts = { good: 0, weak: 0, none: 0 };
  for (const r of report.value.nodes) {
    const link = r.links.find((l) => l.gatewayId === site.id);
    if (link) counts[link.verdict]++;
  }
  return counts;
});

const eirp = computed(() => eirpDbm(data.value.radio));
const overLimit = computed(
  () => eirp.value.node > EIRP_LIMIT_DBM + 0.05 || eirp.value.gateway > EIRP_LIMIT_DBM + 0.05,
);

const RADIO_FIELDS: { key: keyof RadioSettings; step: number }[] = [
  { key: 'nodeTxDbm', step: 1 },
  { key: 'nodeGainDbi', step: 0.5 },
  { key: 'gatewayTxDbm', step: 1 },
  { key: 'gatewayGainDbi', step: 0.5 },
  { key: 'cableLossDb', step: 0.5 },
  { key: 'fadeMarginDb', step: 1 },
  { key: 'clutterDb', step: 1 },
];

// ---- coverage --------------------------------------------------------------
const coverage = shallowRef<CoverageGrid | null>(null);
const coverageFor = ref<string | null>(null);
const coverageProgress = ref<number | null>(null);
const coverage3m = reactive({ nodeHeightM: 3, radiusM: 4000, cellM: 25 });
let worker: Worker | null = null;
let runId = 0;

function coverageWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../lib/planner/coverage.worker.ts', import.meta.url), {
      type: 'module',
    });
    if (packBytes) worker.postMessage({ type: 'pack', bytes: packBytes } satisfies CoverageRequest);
    worker.onmessage = (event: MessageEvent<CoverageReply>) => {
      const reply = event.data;
      if (reply.id !== runId) return;
      if (reply.type === 'progress') coverageProgress.value = reply.done;
      else {
        coverageProgress.value = null;
        coverage.value = reply.type === 'done' ? reply.grid : null;
      }
    };
  }
  return worker;
}

function showCoverage(gateway: Site): void {
  coverageFor.value = gateway.id;
  coverageProgress.value = 0;
  coverageWorker().postMessage({
    type: 'run',
    id: ++runId,
    gateway: { ...gateway },
    radio: { ...data.value.radio },
    options: { ...coverage3m },
  } satisfies CoverageRequest);
}

function hideCoverage(): void {
  runId++;
  coverage.value = null;
  coverageFor.value = null;
  coverageProgress.value = null;
}

// A coverage map describes one gateway where it stood; moving it or changing the radio makes it stale.
watch(
  () => {
    const g = siteById.value.get(coverageFor.value ?? '');
    return g ? JSON.stringify([g.lat, g.lon, g.heightM, g.mount, data.value.radio]) : null;
  },
  (now, before) => {
    if (before !== undefined && before !== null && now !== before) {
      const g = siteById.value.get(coverageFor.value ?? '');
      if (g) showCoverage(g);
      else hideCoverage();
    }
  },
);

// ---- advice ----------------------------------------------------------------
/** Height of one storey, metres: the same figure the building data uses. */
const FLOOR_M = 3.2;
const MAST_M = 3;

const suggestKind = ref<SiteKind>('gateway');
const suggestCount = ref(2);
const nodeSpacing = ref(500);
const thinking = ref(false);
const advice = ref<NodeAdvice | null>(null);
/** The last answer, and which of its sites are already on the map. */
const suggestion = ref<
  | { kind: 'gateway'; result: GatewaySuggestResult; taken: number[] }
  | { kind: 'node'; result: NodeSuggestResult; taken: number[] }
  | null
>(null);

interface Offer {
  /** Its place in the answer, which is also its number on the map. */
  index: number;
  kind: SiteKind;
  lat: number;
  lon: number;
  extra: Partial<Site>;
  title: string;
  detail: string;
}

const offers = computed<Offer[]>(() => {
  const held = suggestion.value;
  if (!held) return [];
  const open = <T,>(list: T[]): [T, number][] =>
    list.map((item, i): [T, number] => [item, i]).filter(([, i]) => !held.taken.includes(i));
  if (held.kind === 'gateway')
    return open(held.result.suggestions).map(([g, index]) => ({
      index,
      kind: 'gateway',
      lat: g.lat,
      lon: g.lon,
      extra: { mount: 'roof', heightM: g.heightM },
      title: t('planner.suggest.ghost', { n: n(index + 1) }),
      detail: t('planner.suggest.detail', {
        ground: metres(g.groundM),
        roof: metres(g.buildingM),
        adds: n(g.adds),
        after: n(g.coveredAfter),
        total: n(g.targets),
        percent: n((g.coveredAfter / g.targets) * 100, 0),
      }),
    }));
  return open(held.result.suggestions).map(([node, index]) => ({
    index,
    kind: 'node',
    lat: node.lat,
    lon: node.lon,
    extra: { mount: 'ground', heightM: node.heightM },
    title: t('planner.suggest.nodeGhost', { n: n(index + 1) }),
    detail: t('planner.suggest.nodeDetail', {
      distance: distance(node.link.distanceM),
      gateway: siteById.value.get(node.link.gatewayId)?.name ?? '',
      sight: t(`planner.sight.${node.link.sight}`),
      spare: db(node.link.marginDb),
    }),
  }));
});

const ghosts = computed<Ghost[]>(() =>
  offers.value.map((o) => ({
    lat: o.lat,
    lon: o.lon,
    label: o.title,
    kind: o.kind,
    mark: n(o.index + 1),
  })),
);
const searched = computed<Area | null>(() => suggestion.value?.result.area ?? null);

function suggest(): void {
  if (!pack.value) return;
  thinking.value = true;
  const kind = suggestKind.value;
  // Let the "working" state paint before the calculation holds the thread.
  setTimeout(() => {
    try {
      const terrain = pack.value as TerrainPack;
      suggestion.value =
        kind === 'gateway'
          ? {
              kind,
              taken: [],
              result: suggestGateways(terrain, data.value, {
                count: suggestCount.value,
                // With nodes placed, look around them; otherwise judge the part of the city in view.
                area: nodes.value.length > 0 ? undefined : (mapRef.value?.bounds() ?? undefined),
              }),
            }
          : {
              kind,
              taken: [],
              result: suggestNodes(terrain, data.value, {
                count: suggestCount.value,
                spacingM: nodeSpacing.value,
              }),
            };
    } finally {
      thinking.value = false;
    }
  }, 30);
}

/** Puts one suggested site on the map. The other suggestions stay. */
function takeOffer(index: number): void {
  const offer = offers.value.find((o) => o.index === index);
  if (!offer || !suggestion.value || !editable.value) return;
  selectedId.value = addSite(offer.kind, offer.lat, offer.lon, offer.extra);
  suggestion.value.taken.push(index);
  if (offers.value.length === 0) suggestion.value = null;
}

function takeAllOffers(): void {
  if (!editable.value) return;
  for (const offer of offers.value) addSite(offer.kind, offer.lat, offer.lon, offer.extra);
  suggestion.value = null;
}

/** A marker on the map names its suggestion by its place among those still open. */
function takeGhost(position: number): void {
  const offer = offers.value[position];
  if (offer) takeOffer(offer.index);
}

// ---- where on the building --------------------------------------------------
const buildingHere = computed(() =>
  pack.value && selected.value ? pack.value.buildingAt(selected.value.lat, selected.value.lon) : 0,
);
const floorsHere = computed(() =>
  Array.from({ length: Math.min(30, Math.floor(buildingHere.value / FLOOR_M)) }, (_, i) => i + 1),
);
const aboveStreet = computed(() =>
  selected.value
    ? selected.value.heightM + (selected.value.mount === 'roof' ? buildingHere.value : 0)
    : 0,
);
const placeChoice = computed(() => {
  const site = selected.value;
  if (!site) return 'custom';
  if (site.mount === 'roof') return site.heightM === MAST_M ? 'roof' : 'custom';
  if (site.heightM === MAST_M) return 'street';
  const floor = floorsHere.value.find((k) => Math.abs(k * FLOOR_M - site.heightM) < 0.05);
  return floor ? `floor-${floor}` : 'custom';
});
function setPlace(choice: string): void {
  const site = selected.value;
  if (!site || !editable.value) return;
  if (choice === 'roof') Object.assign(site, { mount: 'roof', heightM: MAST_M });
  else if (choice === 'street') Object.assign(site, { mount: 'ground', heightM: MAST_M });
  else if (choice.startsWith('floor-'))
    Object.assign(site, {
      mount: 'ground',
      heightM: Number((Number(choice.slice(6)) * FLOOR_M).toFixed(1)),
    });
}

function adviseSelected(): void {
  const site = selected.value;
  if (!pack.value || site?.kind !== 'node') return;
  advice.value = adviseNode(pack.value, data.value, site.id);
}

// ---- words -----------------------------------------------------------------
const VERDICT_COLOR: Record<Verdict, string> = {
  good: '#1f9d55',
  weak: '#d98a00',
  none: '#d23b34',
};
const distance = (m: number): string =>
  m >= 1000
    ? t('planner.units.km', { value: n(m / 1000, 2) })
    : t('planner.units.m', { value: n(m, 0) });
const metres = (m: number, digits = 0): string => t('planner.units.m', { value: n(m, digits) });
const db = (value: number): string => t('planner.units.db', { value: n(value, 0) });
const dbm = (value: number, digits = 0): string =>
  t('planner.units.dbm', { value: n(value, digits) });
const when = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const setting = (link: LinkResult): string =>
  link.spreadingFactor ? `SF${link.spreadingFactor}` : t('planner.link.noSetting');

function onKey(event: KeyboardEvent): void {
  if (!plan.value) return;
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  if (command && key === 's') {
    event.preventDefault();
    void save();
    return;
  }
  // While typing in a field, keys belong to the field (its own undo included).
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
    if (event.key === 'Escape') target.blur();
    return;
  }
  if (command && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (command && key === 'y') {
    event.preventDefault();
    redo();
  } else if (command || event.altKey) return;
  else if (event.key === 'Escape') {
    if (mode.value !== 'select') mode.value = 'select';
    else selectedId.value = null;
  } else if (!editable.value) return;
  else if (key === 'g') setMode('gateway');
  else if (key === 'n') setMode('node');
  else if (key === 'v') setMode('select');
  else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId.value) {
    event.preventDefault();
    removeSite(selectedId.value);
  }
}
function onLeave(event: BeforeUnloadEvent): void {
  if (dirty.value) event.preventDefault();
}

// A working tool for the team: keep it out of search results.
const noindex = document.createElement('meta');
noindex.name = 'robots';
noindex.content = 'noindex';

onMounted(async () => {
  document.head.appendChild(noindex);
  window.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', onLeave);
  document.addEventListener('pointerdown', closeMenuFromOutside);
  void loadPack();
  try {
    session.value = await plannerApi.session();
  } catch {
    unreachable.value = true;
  }
  checked.value = true;
  if (session.value) await afterSignIn().catch(() => (unreachable.value = true));
  // Without a key, a public plan still opens from its link, read-only.
  else if (typeof route.params.id === 'string' && !unreachable.value)
    await openPlan(route.params.id);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('beforeunload', onLeave);
  document.removeEventListener('pointerdown', closeMenuFromOutside);
  clearTimeout(noticeTimer);
  noindex.remove();
  worker?.terminate();
});
</script>

<template>
  <div class="planner">
    <!-- Nothing to show yet -->
    <div v-if="!checked" class="shell py-16 text-center text-ink-2">{{ t('planner.loading') }}</div>

    <!-- Sign in, or pick a plan -->
    <div v-else-if="!plan" class="shell max-w-3xl py-10 sm:py-14">
      <h1 class="text-title font-semibold">{{ t('planner.title') }}</h1>
      <p class="mt-3 max-w-2xl text-ink-2">{{ t('planner.intro') }}</p>

      <p v-if="unreachable" class="panel mt-8 p-5 text-danger" role="alert">
        {{ t('planner.unreachable') }}
      </p>
      <p v-if="loadError" class="panel mt-8 p-5 text-danger" role="alert">{{ loadError }}</p>

      <form v-if="!session && !unreachable" class="panel mt-8 p-5 sm:p-6" @submit.prevent="signIn">
        <h2 class="text-lg font-semibold">{{ t('planner.signIn.title') }}</h2>
        <p class="mt-1 text-sm text-ink-2">{{ t('planner.signIn.body') }}</p>
        <label class="mt-5 block text-sm font-medium" for="planner-key">
          {{ t('planner.signIn.label') }}
        </label>
        <div class="mt-2 flex flex-col gap-3 sm:flex-row">
          <input
            id="planner-key"
            v-model="token"
            type="password"
            autocomplete="off"
            spellcheck="false"
            dir="ltr"
            class="field flex-1 font-mono"
            placeholder="agp_…"
            required
          />
          <button type="submit" class="btn btn-primary" :disabled="busy || !token.trim()">
            {{ t('planner.signIn.submit') }}
          </button>
        </div>
        <p v-if="signInError" class="mt-3 text-sm text-danger" role="alert">{{ signInError }}</p>
      </form>

      <template v-if="session">
        <div class="mt-8 flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm text-ink-2">
            {{
              t(canEdit ? 'planner.signedInEditor' : 'planner.signedInViewer', {
                name: session.name,
              })
            }}
          </p>
          <button type="button" class="link text-sm" @click="signOut">
            {{ t('planner.signOut') }}
          </button>
        </div>

        <form
          v-if="canEdit"
          class="panel mt-4 flex flex-col gap-3 p-5 sm:flex-row"
          @submit.prevent="createPlan"
        >
          <label class="sr-only" for="planner-new">{{ t('planner.plans.newLabel') }}</label>
          <input
            id="planner-new"
            v-model="newName"
            class="field flex-1"
            maxlength="80"
            :placeholder="t('planner.plans.newPlaceholder')"
          />
          <button type="submit" class="btn btn-primary" :disabled="busy || !newName.trim()">
            {{ t('planner.plans.create') }}
          </button>
        </form>

        <h2 class="mt-8 text-lg font-semibold">{{ t('planner.plans.title') }}</h2>
        <p v-if="plans.length === 0" class="mt-3 text-ink-2">{{ t('planner.plans.empty') }}</p>
        <ul v-else class="mt-3 grid gap-3">
          <li v-for="p in plans" :key="p.id">
            <RouterLink
              :to="{ name: 'planner', params: { id: p.id } }"
              class="panel block p-4 transition-colors hover:bg-sunken sm:p-5"
            >
              <span class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span class="text-base font-semibold">{{ p.name }}</span>
                <span class="text-sm text-ink-2">
                  {{ t('planner.plans.counts', { gateways: n(p.gateways), nodes: n(p.nodes) }) }}
                </span>
              </span>
              <span class="mt-1 block text-sm text-ink-3">
                {{ t('planner.plans.saved', { when: when(p.updatedAt), name: p.updatedBy }) }}
                <template v-if="p.visibility === 'public'">
                  · {{ t('planner.visibility.public') }}</template
                >
              </span>
            </RouterLink>
          </li>
        </ul>
      </template>
    </div>

    <!-- The planner itself -->
    <div v-else class="planner-work">
      <!-- the plan, and what can be done to it as a whole -->
      <header class="planner-bar">
        <RouterLink
          :to="{ name: 'planner' }"
          class="planner-tool"
          :aria-label="t('planner.plans.back')"
          :title="t('planner.plans.back')"
        >
          <AppIcon name="back" directional />
        </RouterLink>
        <input
          v-if="editable"
          v-model="planName"
          class="planner-name"
          maxlength="80"
          :aria-label="t('planner.plans.name')"
        />
        <h1 v-else class="planner-name">{{ planName }}</h1>

        <p
          v-if="editable"
          class="planner-status"
          :data-state="saving ? 'saving' : dirty ? 'unsaved' : 'saved'"
          :title="t('planner.save.saved', { name: plan.updatedBy, when: when(plan.updatedAt) })"
          aria-live="polite"
        >
          <span class="planner-status-dot" />
          {{
            saving
              ? t('planner.save.saving')
              : dirty
                ? t('planner.save.unsavedShort')
                : t('planner.save.savedShort')
          }}
        </p>
        <p v-else class="planner-status" data-state="saved">
          {{ t('planner.readOnly') }}
        </p>

        <div v-if="editable" class="planner-actions">
          <button
            type="button"
            class="planner-tool"
            :disabled="undoStack.length === 0"
            :aria-label="t('planner.edit.undo')"
            :title="t('planner.edit.undoKey')"
            @click="undo"
          >
            <AppIcon name="undo" directional />
          </button>
          <button
            type="button"
            class="planner-tool"
            :disabled="redoStack.length === 0"
            :aria-label="t('planner.edit.redo')"
            :title="t('planner.edit.redoKey')"
            @click="redo"
          >
            <AppIcon name="redo" directional />
          </button>
          <button
            type="button"
            class="btn btn-quiet min-h-10 px-3"
            :disabled="data.sites.length === 0"
            @click="clearAll"
          >
            <AppIcon name="trash" />
            <span class="max-sm:sr-only">{{ t('planner.edit.clear') }}</span>
          </button>
          <button
            type="button"
            class="btn btn-primary min-h-10 px-4"
            :disabled="!dirty || saving"
            :title="t('planner.save.key')"
            @click="save"
          >
            <AppIcon name="save" />
            {{ t('planner.save.save') }}
          </button>

          <details ref="menu" class="relative">
            <summary
              class="planner-tool cursor-pointer list-none"
              :aria-label="t('planner.edit.more')"
              :title="t('planner.edit.more')"
            >
              <AppIcon name="more" />
            </summary>
            <div class="planner-menu">
              <label class="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  class="mt-1"
                  :checked="visibility === 'public'"
                  @change="
                    visibility = ($event.target as HTMLInputElement).checked ? 'public' : 'team'
                  "
                />
                <span>
                  {{ t('planner.visibility.toggle') }}
                  <span class="block text-ink-3">{{ t('planner.visibility.hint') }}</span>
                </span>
              </label>
              <hr class="my-3" />
              <button type="button" class="planner-menu-item" @click="exportPlan">
                <AppIcon name="download" />
                {{ t('planner.export') }}
              </button>
              <button
                v-if="!confirmDelete"
                type="button"
                class="planner-menu-item text-danger"
                @click="confirmDelete = true"
              >
                <AppIcon name="trash" />
                {{ t('planner.plans.delete') }}
              </button>
              <div v-else class="mt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  class="btn min-h-10 bg-danger px-3 text-white"
                  @click="deletePlan"
                >
                  {{ t('planner.plans.deleteConfirm') }}
                </button>
                <button
                  type="button"
                  class="btn btn-quiet min-h-10 px-3"
                  @click="confirmDelete = false"
                >
                  {{ t('planner.plans.deleteCancel') }}
                </button>
              </div>
            </div>
          </details>
        </div>
      </header>

      <div v-if="saveError || conflict" class="planner-alerts" role="alert">
        <p v-if="saveError" class="text-sm text-danger">{{ saveError }}</p>
        <div v-if="conflict" class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <p>
            <span class="font-medium">
              {{ t('planner.save.conflict', { name: conflict.updatedBy }) }}
            </span>
            <span class="text-ink-2"> {{ t('planner.save.conflictBody') }}</span>
          </p>
          <span class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-quiet min-h-10 px-3" @click="keepMineAsCopy">
              {{ t('planner.save.keepMine') }}
            </button>
            <button type="button" class="btn btn-quiet min-h-10 px-3" @click="takeTheirs">
              {{ t('planner.save.takeTheirs') }}
            </button>
          </span>
        </div>
      </div>

      <aside class="planner-side" :aria-label="t('planner.title')">
        <p v-if="!editable" class="planner-block text-sm text-ink-2">
          {{ t(session ? 'planner.readOnlyViewer' : 'planner.readOnlyPublic') }}
        </p>

        <!-- summary -->
        <section v-if="report" class="planner-block">
          <h2 class="planner-heading">{{ t('planner.summary.title') }}</h2>
          <p v-if="nodes.length === 0 || gateways.length === 0" class="text-sm text-ink-2">
            {{ t('planner.summary.empty') }}
          </p>
          <ul v-else class="grid grid-cols-3 gap-2 text-center">
            <li
              v-for="v in ['good', 'weak', 'none'] as const"
              :key="v"
              class="rounded-control bg-sunken px-2 py-2"
            >
              <span class="num block text-xl font-semibold" :style="{ color: VERDICT_COLOR[v] }">
                {{
                  n(v === 'none' ? report.counts.none + report.counts.unserved : report.counts[v])
                }}
              </span>
              <span class="block text-xs text-ink-2">{{ t(`planner.verdict.${v}`) }}</span>
            </li>
          </ul>
        </section>

        <!-- every site -->
        <section class="planner-block">
          <h2 class="planner-heading flex items-baseline justify-between gap-2">
            {{ t('planner.sites.title') }}
            <span v-if="data.sites.length" class="num text-xs font-normal text-ink-3">
              {{
                t('planner.plans.counts', { gateways: n(gateways.length), nodes: n(nodes.length) })
              }}
            </span>
          </h2>
          <p v-if="data.sites.length === 0" class="text-sm text-ink-2">
            {{ t(editable ? 'planner.sites.emptyEditor' : 'planner.sites.empty') }}
          </p>
          <ul class="-mx-2 grid gap-0.5">
            <li
              v-for="site in [...gateways, ...nodes]"
              :key="site.id"
              class="planner-row"
              :data-selected="selectedId === site.id"
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-start text-sm"
                @click="select(site.id)"
              >
                <span
                  class="inline-block size-3 shrink-0"
                  :class="site.kind === 'gateway' ? 'rounded-[3px] bg-ink' : 'rounded-full'"
                  :style="
                    site.kind === 'node'
                      ? {
                          background: verdicts[site.id]
                            ? VERDICT_COLOR[verdicts[site.id]!]
                            : 'var(--ink-3)',
                        }
                      : undefined
                  "
                />
                <span class="min-w-0 flex-1 truncate">{{ site.name }}</span>
                <span v-if="site.kind === 'node'" class="shrink-0 text-ink-2">
                  {{
                    verdicts[site.id]
                      ? t(`planner.verdict.${verdicts[site.id]}`)
                      : t('planner.verdict.unserved')
                  }}
                </span>
                <span v-else class="shrink-0 text-ink-3">{{ t('planner.site.gateway') }}</span>
              </button>
              <button
                v-if="editable"
                type="button"
                class="planner-row-remove"
                :aria-label="t('planner.edit.remove', { name: site.name })"
                :title="t('planner.edit.remove', { name: site.name })"
                @click="removeSite(site.id)"
              >
                <AppIcon name="close" />
              </button>
            </li>
          </ul>
        </section>

        <!-- suggestions -->
        <section v-if="pack" class="planner-block">
          <h2 class="planner-heading">{{ t('planner.suggest.title') }}</h2>
          <div class="planner-seg" role="group" :aria-label="t('planner.suggest.title')">
            <button
              v-for="kind in ['gateway', 'node'] as const"
              :key="kind"
              type="button"
              class="planner-chip flex-1 justify-center"
              :aria-pressed="suggestKind === kind"
              @click="suggestKind = kind"
            >
              {{ t(`planner.suggest.kind.${kind}`) }}
            </button>
          </div>
          <p class="mt-3 text-sm text-ink-2">
            {{
              suggestKind === 'node'
                ? t(gateways.length ? 'planner.suggest.nodeIntro' : 'planner.suggest.needGateway')
                : t(nodes.length > 0 ? 'planner.suggest.forNodes' : 'planner.suggest.forStreets')
            }}
          </p>
          <div class="mt-3 flex flex-wrap items-end gap-2">
            <label class="text-sm">
              {{ t('planner.suggest.count') }}
              <select v-model.number="suggestCount" class="field mt-1 block w-20">
                <option v-for="c in [1, 2, 3, 4, 5, 8, 10]" :key="c" :value="c">{{ n(c) }}</option>
              </select>
            </label>
            <label v-if="suggestKind === 'node'" class="text-sm">
              {{ t('planner.suggest.spacing') }}
              <select v-model.number="nodeSpacing" class="field mt-1 block w-28">
                <option v-for="m in [300, 500, 750, 1000]" :key="m" :value="m">
                  {{ distance(m) }}
                </option>
              </select>
            </label>
            <button
              type="button"
              class="btn btn-quiet min-h-10 flex-1"
              :disabled="thinking || (suggestKind === 'node' && gateways.length === 0)"
              @click="suggest"
            >
              {{ thinking ? t('planner.suggest.working') : t('planner.suggest.run') }}
            </button>
          </div>
          <div v-if="suggestion" class="mt-3 text-sm" aria-live="polite">
            <p class="text-ink-2">
              <template v-if="suggestion.kind === 'gateway'">
                {{
                  t(
                    suggestion.result.basis === 'nodes'
                      ? 'planner.suggest.judgedNodes'
                      : 'planner.suggest.judgedStreets',
                    {
                      roofs: n(suggestion.result.candidates),
                      targets: n(suggestion.result.targets),
                      before: n(suggestion.result.coveredBefore),
                    },
                  )
                }}
              </template>
              <template v-else>
                {{
                  t('planner.suggest.judgedSpots', {
                    tried: n(suggestion.result.candidates),
                    reachable: n(suggestion.result.reachable),
                  })
                }}
              </template>
              {{ t('planner.suggest.searched') }}
            </p>
            <p v-if="suggestion.result.suggestions.length === 0" class="mt-2">
              {{
                t(
                  suggestion.kind === 'gateway'
                    ? 'planner.suggest.none'
                    : 'planner.suggest.noSpots',
                )
              }}
            </p>
            <ol class="mt-2 grid gap-2">
              <li v-for="offer in offers" :key="offer.index" class="rounded-control border p-3">
                <p class="font-medium">{{ offer.title }}</p>
                <p class="text-ink-2">{{ offer.detail }}</p>
                <div class="mt-2 flex gap-4">
                  <button type="button" class="link" @click="mapRef?.flyTo(offer.lat, offer.lon)">
                    {{ t('planner.suggest.show') }}
                  </button>
                  <button
                    v-if="editable"
                    type="button"
                    class="link"
                    @click="takeOffer(offer.index)"
                  >
                    {{
                      t(
                        offer.kind === 'gateway'
                          ? 'planner.suggest.take'
                          : 'planner.suggest.takeNode',
                      )
                    }}
                  </button>
                </div>
              </li>
            </ol>
            <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <button
                v-if="editable && offers.length > 1"
                type="button"
                class="btn btn-quiet min-h-10 px-3"
                @click="takeAllOffers"
              >
                {{ t('planner.suggest.addAll', { count: n(offers.length) }) }}
              </button>
              <button type="button" class="link" @click="suggestion = null">
                {{ t('planner.suggest.clear') }}
              </button>
            </div>
          </div>
        </section>

        <!-- radio -->
        <details class="planner-block">
          <summary class="planner-heading cursor-pointer">{{ t('planner.radio.title') }}</summary>
          <p class="mt-2 text-sm" :class="overLimit ? 'text-danger' : 'text-ink-2'">
            {{
              t(overLimit ? 'planner.radio.over' : 'planner.radio.within', {
                node: dbm(eirp.node, 1),
                gateway: dbm(eirp.gateway, 1),
                limit: dbm(EIRP_LIMIT_DBM),
              })
            }}
          </p>
          <fieldset :disabled="!editable" class="mt-3 grid grid-cols-2 gap-3">
            <label v-for="field in RADIO_FIELDS" :key="field.key" class="block text-sm">
              {{ t(`planner.radio.${field.key}`) }}
              <input
                v-model.number="data.radio[field.key]"
                type="number"
                :step="field.step"
                class="field mt-1 w-full"
              />
            </label>
          </fieldset>
          <p class="mt-3 text-sm text-ink-3">{{ t('planner.radio.note') }}</p>
        </details>

        <!-- view, data, honesty -->
        <details class="planner-block">
          <summary class="planner-heading cursor-pointer">{{ t('planner.about.title') }}</summary>
          <p class="mt-2 text-sm text-ink-2">{{ t('planner.about.model') }}</p>
          <p class="mt-2 text-sm text-ink-2">{{ t('planner.about.limits') }}</p>
          <template v-if="pack">
            <h3 class="mt-4 text-sm font-semibold">
              {{ t('planner.about.sources', { date: pack.header.created }) }}
            </h3>
            <ul class="mt-2 grid gap-2 text-sm text-ink-2">
              <li v-for="source in pack.header.sources" :key="source.name" dir="ltr" lang="en">
                <a :href="source.url" class="link" target="_blank" rel="noopener">{{
                  source.name
                }}</a>
                — {{ source.detail }}. {{ source.licence }}.
              </li>
            </ul>
          </template>
          <div v-if="editable || session" class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <button type="button" class="link" @click="exportPlan">
              {{ t('planner.export') }}
            </button>
          </div>
        </details>
      </aside>

      <div class="planner-main">
        <div class="planner-stage">
          <div class="planner-map">
            <PlannerMap
              v-if="pack"
              ref="mapRef"
              :pack="pack"
              :buildings-url="BUILDINGS_URL"
              :sites="data.sites"
              :verdicts="verdicts"
              :links="links"
              :ghosts="ghosts"
              :selected-id="selectedId"
              :mode="editable ? mode : 'select'"
              :editable="editable"
              :coverage="coverage"
              :three-d="threeD"
              :show-buildings="showBuildings"
              :show-relief="showRelief"
              :labels="{ gateway: t('planner.site.gateway'), node: t('planner.site.node') }"
              :height-label="(m: number) => metres(m)"
              :searched="searched"
              @place="place"
              @move="moveSite"
              @select="select"
              @hover="hover = $event"
              @ghost="takeGhost"
            >
              <template #failed>{{ t('planner.mapFailed') }}</template>
            </PlannerMap>
            <p v-else class="grid size-full place-items-center p-6 text-center text-ink-2">
              {{ t(packError ? 'planner.packFailed' : 'planner.loadingTerrain') }}
            </p>

            <!-- what the map shows -->
            <div class="planner-float start-3 top-3 flex gap-1 p-1">
              <button
                type="button"
                class="planner-chip"
                :aria-pressed="threeD"
                @click="threeD = !threeD"
              >
                {{ t('planner.view.threeD') }}
              </button>
              <button
                type="button"
                class="planner-chip"
                :aria-pressed="showBuildings"
                @click="showBuildings = !showBuildings"
              >
                {{ t('planner.view.buildings') }}
              </button>
              <button
                type="button"
                class="planner-chip"
                :aria-pressed="showRelief"
                @click="showRelief = !showRelief"
              >
                {{ t('planner.view.relief') }}
              </button>
            </div>

            <!-- what a click on the map does -->
            <div
              v-if="editable"
              class="planner-float planner-palette flex gap-1 p-1"
              role="group"
              :aria-label="t('planner.tools.title')"
            >
              <button
                type="button"
                class="planner-chip"
                :aria-pressed="mode === 'select'"
                :title="t('planner.tools.selectKey')"
                @click="setMode('select')"
              >
                <AppIcon name="cursor" />
                <span class="max-sm:sr-only">{{ t('planner.tools.select') }}</span>
              </button>
              <button
                v-for="kind in ['gateway', 'node'] as const"
                :key="kind"
                type="button"
                class="planner-chip"
                :aria-pressed="mode === kind"
                :title="t(`planner.tools.key.${kind}`)"
                @click="setMode(mode === kind ? 'select' : kind)"
              >
                <span class="planner-glyph" :data-kind="kind" aria-hidden="true" />
                {{ t(`planner.tools.add.${kind}`) }}
              </button>
            </div>
            <p
              v-if="editable && mode !== 'select'"
              class="planner-float planner-hint flex items-center gap-3 py-1.5 ps-3 pe-1.5 text-sm"
              aria-live="polite"
            >
              {{ t(`planner.tools.placing.${mode}`) }}
              <button type="button" class="planner-chip min-h-8" @click="setMode('select')">
                {{ t('planner.tools.done') }}
              </button>
            </p>

            <!-- what is under the pointer -->
            <p
              v-if="hover"
              class="planner-float start-3 top-[3.75rem] px-3 py-1.5 text-sm max-lg:hidden"
              aria-hidden="true"
            >
              {{
                t(hover.buildingM > 0 ? 'planner.hover.building' : 'planner.hover.ground', {
                  ground: metres(hover.groundM),
                  building: metres(hover.buildingM),
                })
              }}
            </p>

            <!-- legend -->
            <ul
              class="planner-float bottom-9 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-xs"
            >
              <li
                v-for="v in ['good', 'weak', 'none'] as const"
                :key="v"
                class="flex items-center gap-1.5"
              >
                <span
                  class="inline-block size-2.5 rounded-full"
                  :style="{ background: VERDICT_COLOR[v] }"
                />
                {{ t(`planner.verdict.${v}`) }}
              </li>
              <li v-if="showRelief" class="flex items-center gap-1.5">
                {{ t('planner.view.ground') }}
                <!-- Low to high always runs left to right, like the colours. -->
                <span dir="ltr" class="flex items-center gap-1.5">
                  <span class="num text-ink-2">{{ metres(0) }}</span>
                  <span
                    class="inline-block h-2 w-14 rounded-full border"
                    :style="{ background: reliefGradient(reliefStops) }"
                  />
                  <span class="num text-ink-2">
                    {{ metres(reliefStops[reliefStops.length - 1].m) }}
                  </span>
                </span>
              </li>
              <li class="flex items-center gap-1.5">
                <span class="inline-block w-4 border-t border-dashed border-ink-2" />
                {{ t('planner.view.area') }}
              </li>
            </ul>

            <!-- what just happened, with a way back -->
            <p v-if="notice" class="planner-float planner-notice" role="status">
              {{ notice.text }}
              <button v-if="notice.undo" type="button" class="planner-chip min-h-8" @click="undo">
                {{ t('planner.edit.undo') }}
              </button>
              <button
                type="button"
                class="planner-tool size-8"
                :aria-label="t('planner.edit.dismiss')"
                @click="notice = null"
              >
                <AppIcon name="close" />
              </button>
            </p>
          </div>

          <!-- the selected gateway or node -->
          <section
            v-if="selected"
            class="planner-inspector"
            :aria-label="t(`planner.site.${selected.kind}`)"
          >
            <header class="flex items-center gap-2">
              <span class="planner-glyph" :data-kind="selected.kind" aria-hidden="true" />
              <input
                v-model="selected.name"
                class="planner-name min-w-0 flex-1 text-base"
                maxlength="80"
                :disabled="!editable"
                :aria-label="t('planner.site.name')"
              />
              <button
                type="button"
                class="planner-tool"
                :aria-label="t('planner.edit.close')"
                :title="t('planner.edit.close')"
                @click="selectedId = null"
              >
                <AppIcon name="close" />
              </button>
            </header>
            <p class="mt-0.5 text-xs text-ink-3">{{ t(`planner.site.${selected.kind}`) }}</p>
            <fieldset :disabled="!editable" class="mt-3 grid gap-3">
              <div class="grid grid-cols-2 gap-2">
                <label class="block text-sm">
                  {{ t('planner.site.height') }}
                  <input
                    v-model.number="selected.heightM"
                    type="number"
                    min="0"
                    max="300"
                    step="0.5"
                    class="field mt-1 w-full"
                  />
                </label>
                <label class="block text-sm">
                  {{ t('planner.site.mount') }}
                  <select v-model="selected.mount" class="field mt-1 w-full">
                    <option value="ground">{{ t('planner.site.mountGround') }}</option>
                    <option value="roof">{{ t('planner.site.mountRoof') }}</option>
                  </select>
                </label>
              </div>
              <label v-if="buildingHere > 0" class="block text-sm">
                {{ t('planner.site.place') }}
                <select
                  class="field mt-1 w-full"
                  :value="placeChoice"
                  @change="setPlace(($event.target as HTMLSelectElement).value)"
                >
                  <option v-if="placeChoice === 'custom'" value="custom" disabled>
                    {{ t('planner.site.placeCustom') }}
                  </option>
                  <option value="street">
                    {{ t('planner.site.placeStreet', { height: metres(MAST_M) }) }}
                  </option>
                  <option v-for="k in floorsHere" :key="k" :value="`floor-${k}`">
                    {{ t('planner.site.placeFloor', { n: n(k), height: metres(k * FLOOR_M, 1) }) }}
                  </option>
                  <option value="roof">
                    {{
                      t('planner.site.placeRoof', {
                        mast: metres(MAST_M),
                        height: metres(buildingHere + MAST_M),
                      })
                    }}
                  </option>
                </select>
              </label>
              <label class="block text-sm">
                {{ t('planner.site.note') }}
                <textarea
                  v-model="selected.note"
                  class="field mt-1 w-full"
                  rows="2"
                  maxlength="500"
                />
              </label>
            </fieldset>
            <p v-if="pack" class="mt-3 text-sm font-medium">
              {{ t('planner.site.above', { height: metres(aboveStreet, 1) }) }}
            </p>
            <p v-if="pack" class="mt-1 text-sm text-ink-2">
              {{
                t('planner.site.standing', {
                  ground: metres(pack.groundAt(selected.lat, selected.lon)),
                  building: metres(pack.buildingAt(selected.lat, selected.lon)),
                })
              }}
              <span class="num block text-ink-3"
                >{{ selected.lat.toFixed(5) }}, {{ selected.lon.toFixed(5) }}</span
              >
            </p>
            <p
              v-if="
                pack &&
                selected.mount === 'roof' &&
                pack.buildingAt(selected.lat, selected.lon) === 0
              "
              class="mt-2 text-sm text-danger"
            >
              {{ t('planner.site.noRoof') }}
            </p>

            <!-- a gateway: who it serves, and its coverage map -->
            <template v-if="selected.kind === 'gateway'">
              <p v-if="servedBy && nodes.length" class="mt-3 text-sm">
                {{
                  t('planner.site.serves', {
                    good: n(servedBy.good),
                    weak: n(servedBy.weak),
                    none: n(servedBy.none),
                  })
                }}
              </p>
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <button
                  v-if="coverageFor !== selected.id"
                  type="button"
                  class="btn btn-quiet min-h-10"
                  @click="showCoverage(selected)"
                >
                  {{ t('planner.coverage.show') }}
                </button>
                <button v-else type="button" class="btn btn-quiet min-h-10" @click="hideCoverage">
                  {{ t('planner.coverage.hide') }}
                </button>
                <span
                  v-if="coverageProgress !== null"
                  class="text-sm text-ink-2"
                  aria-live="polite"
                >
                  {{ t('planner.coverage.working', { percent: n(coverageProgress * 100, 0) }) }}
                </span>
              </div>
              <p v-if="coverage && coverageFor === selected.id" class="mt-2 text-sm text-ink-2">
                {{
                  t('planner.coverage.result', {
                    percent: n(
                      (coverage.counts.good /
                        Math.max(
                          1,
                          coverage.counts.good + coverage.counts.weak + coverage.counts.none,
                        )) *
                        100,
                      0,
                    ),
                    radius: distance(coverage3m.radiusM),
                    height: metres(coverage3m.nodeHeightM),
                  })
                }}
              </p>
            </template>

            <!-- a node: its links, and advice -->
            <template v-else>
              <p v-if="gateways.length === 0" class="mt-3 text-sm text-ink-2">
                {{ t('planner.link.noGateway') }}
              </p>
              <ul v-else class="mt-3 grid gap-2">
                <li v-for="link in selectedLinks" :key="link.gatewayId">
                  <button
                    type="button"
                    class="w-full rounded-control border p-3 text-start text-sm transition-colors hover:bg-sunken"
                    :class="section?.gateway.id === link.gatewayId ? 'border-brand' : ''"
                    @click="profileGatewayId = link.gatewayId"
                  >
                    <span class="flex items-center justify-between gap-2">
                      <span class="font-medium">{{ siteById.get(link.gatewayId)?.name }}</span>
                      <span class="font-semibold" :style="{ color: VERDICT_COLOR[link.verdict] }">
                        {{ t(`planner.verdict.${link.verdict}`) }}
                      </span>
                    </span>
                    <span class="mt-1 block text-ink-2">
                      {{
                        t('planner.link.line', {
                          distance: distance(link.distanceM),
                          sight: t(`planner.sight.${link.sight}`),
                          signal: dbm(Math.min(link.uplinkDbm, link.downlinkDbm)),
                          spare: db(link.marginDb),
                          setting: setting(link),
                        })
                      }}
                    </span>
                  </button>
                </li>
              </ul>
              <button
                v-if="gateways.length"
                type="button"
                class="btn btn-quiet mt-3 min-h-10"
                @click="adviseSelected"
              >
                {{ t('planner.advice.run') }}
              </button>
              <div v-if="advice" class="mt-3 text-sm" aria-live="polite">
                <p v-if="advice.raiseToM !== null">
                  {{ t('planner.advice.raise', { height: metres(advice.raiseToM) }) }}
                </p>
                <p v-if="advice.moves.length === 0 && advice.raiseToM === null">
                  {{
                    t(
                      advice.current?.verdict === 'good'
                        ? 'planner.advice.alreadyGood'
                        : 'planner.advice.nothing',
                    )
                  }}
                </p>
                <ul v-if="advice.moves.length" class="mt-2 grid gap-2">
                  <li
                    v-for="(m, i) in advice.moves"
                    :key="i"
                    class="flex items-center justify-between gap-2 rounded-control border p-2"
                  >
                    <span>
                      {{
                        t('planner.advice.move', {
                          distance: distance(m.movedM),
                          verdict: t(`planner.verdict.${m.link.verdict}`),
                          spare: db(m.link.marginDb),
                        })
                      }}
                    </span>
                    <span class="flex shrink-0 gap-3">
                      <button type="button" class="link" @click="mapRef?.flyTo(m.lat, m.lon)">
                        {{ t('planner.suggest.show') }}
                      </button>
                      <button
                        v-if="editable"
                        type="button"
                        class="link"
                        @click="(moveSite(selected.id, m.lat, m.lon), (advice = null))"
                      >
                        {{ t('planner.advice.take') }}
                      </button>
                    </span>
                  </li>
                </ul>
              </div>
            </template>

            <footer v-if="editable" class="mt-4 flex justify-end border-t pt-3">
              <button
                type="button"
                class="btn min-h-10 px-3 text-danger hover:bg-sunken"
                :title="t('planner.edit.removeKey')"
                @click="removeSite(selected.id)"
              >
                <AppIcon name="trash" />
                {{ t(`planner.site.remove.${selected.kind}`) }}
              </button>
            </footer>
          </section>
        </div>

        <!-- cross-section of the selected link: a strip that only opens when asked -->
        <section class="planner-dock" :aria-label="t('planner.profile.title')">
          <button
            type="button"
            class="planner-dock-bar"
            :aria-expanded="dockOpen && !!section"
            :disabled="!section"
            @click="dockOpen = !dockOpen"
          >
            <AppIcon
              name="chevron"
              class="transition-transform"
              :class="dockOpen && section ? 'rotate-90' : '-rotate-90'"
            />
            <span class="font-semibold">{{ t('planner.profile.title') }}</span>
            <template v-if="section">
              <span class="min-w-0 truncate text-ink-2">
                {{
                  t('planner.profile.heading', {
                    gateway: section.gateway.name,
                    node: section.node.name,
                  })
                }}
              </span>
              <span
                class="ms-auto shrink-0 font-semibold"
                :style="{ color: VERDICT_COLOR[section.link.verdict] }"
              >
                {{ t(`planner.verdict.${section.link.verdict}`) }} ·
                {{ t(`planner.sight.${section.link.sight}`) }}
              </span>
            </template>
            <span v-else class="min-w-0 truncate text-ink-3">{{ t('planner.profile.empty') }}</span>
          </button>
          <div v-if="section && dockOpen" class="planner-dock-body">
            <LinkProfileChart
              :profile="section.profile"
              :link="section.link"
              :format="n"
              :labels="{
                gateway: section.gateway.name,
                node: section.node.name,
                distance: t('planner.profile.distance'),
                height: t('planner.profile.height'),
                title: t('planner.profile.title'),
              }"
            />
            <div class="grid content-start gap-2">
              <p class="text-sm text-ink-2">
                {{
                  t(
                    section.link.worstClearanceM >= 0
                      ? 'planner.profile.above'
                      : 'planner.profile.below',
                    {
                      at: distance(section.link.worstAtM),
                      by: metres(Math.abs(section.link.worstClearanceM), 1),
                    },
                  )
                }}
                {{
                  t('planner.profile.loss', {
                    air: db(section.link.freeSpaceDb),
                    obstacles: db(section.link.diffractionDb),
                    signal: dbm(Math.min(section.link.uplinkDbm, section.link.downlinkDbm)),
                    spare: db(section.link.marginDb),
                    setting: setting(section.link),
                  })
                }}
              </p>
              <p class="text-xs text-ink-3">{{ t('planner.profile.key') }}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style>
@reference '../style.css';

.planner .field {
  @apply min-h-10 rounded-control border bg-surface px-3 py-1.5 text-sm text-ink;
}
.planner .field:disabled,
.planner fieldset:disabled .field {
  @apply bg-sunken text-ink-2;
}
.planner .btn:disabled {
  @apply cursor-not-allowed opacity-50;
}
.planner-work {
  @apply flex flex-col;
}

/* The bar: the plan's name, whether it is saved, and what acts on the whole plan. */
.planner-bar {
  @apply sticky top-14 z-30 flex flex-wrap items-center gap-x-2 gap-y-2 border-b bg-surface px-3 py-2 sm:top-16;
}
.planner-name {
  @apply min-h-10 min-w-0 flex-1 truncate rounded-control border border-transparent bg-transparent px-2 text-lg font-semibold text-ink;
}
input.planner-name:hover:not(:disabled) {
  @apply border-line;
}
input.planner-name:focus {
  @apply border-line bg-surface;
}
.planner-status {
  @apply flex shrink-0 items-center gap-1.5 text-sm text-ink-2;
}
.planner-status-dot {
  @apply inline-block size-2 rounded-full bg-ink-3;
}
.planner-status[data-state='saved'] .planner-status-dot {
  background: #1f9d55;
}
.planner-status[data-state='unsaved'] {
  @apply text-ink;
}
.planner-status[data-state='unsaved'] .planner-status-dot {
  background: #d98a00;
}
.planner-actions {
  @apply ms-auto flex items-center gap-1.5;
}
.planner-tool {
  @apply inline-grid size-10 shrink-0 place-items-center rounded-control text-ink-2 transition-colors;
}
.planner-tool:hover:not(:disabled) {
  @apply bg-sunken text-ink;
}
.planner-tool:disabled {
  @apply cursor-not-allowed opacity-40;
}
.planner-bar summary::-webkit-details-marker {
  display: none;
}
.planner-menu {
  @apply absolute end-0 top-full z-40 mt-2 w-72 rounded-panel border bg-surface p-3;
  box-shadow: 0 12px 32px -12px rgb(7 22 31 / 0.35);
}
.planner-menu-item {
  @apply flex min-h-10 w-full items-center gap-2 rounded-control px-2 text-start text-sm transition-colors hover:bg-sunken;
}
.planner-alerts {
  @apply border-b border-danger bg-surface px-4 py-3;
}

.planner-main {
  @apply order-1 flex min-w-0 flex-col;
}
.planner-stage {
  @apply relative;
}
.planner-map {
  @apply relative h-[62dvh] min-h-[22rem] bg-sunken;
}
.planner-side {
  @apply order-2 border-t bg-surface;
}
.planner-block {
  @apply border-b p-4;
}
.planner-heading {
  @apply mb-2 text-sm font-semibold text-ink;
}
.planner-row {
  @apply flex items-center rounded-control transition-colors;
}
.planner-row:hover,
.planner-row[data-selected='true'] {
  @apply bg-sunken;
}
.planner-row[data-selected='true'] {
  @apply font-medium;
}
.planner-row-remove {
  @apply me-1 inline-grid size-8 shrink-0 place-items-center rounded-control text-ink-3 transition-colors hover:bg-surface hover:text-danger;
}
/* With a mouse, the remove button waits until the row is pointed at or focused. */
@media (hover: hover) {
  .planner-row-remove {
    @apply opacity-0;
  }
  .planner-row:hover .planner-row-remove,
  .planner-row-remove:focus-visible {
    @apply opacity-100;
  }
}

.planner-float {
  @apply absolute z-10 rounded-control border bg-surface/90 text-ink shadow-sm backdrop-blur;
}
.planner-chip {
  @apply inline-flex min-h-9 items-center gap-1.5 rounded-[0.45rem] px-3 text-sm text-ink-2 transition-colors;
}
.planner-chip:hover {
  @apply text-ink;
}
.planner-chip[aria-pressed='true'] {
  @apply bg-brand text-on-brand;
}
.planner-seg {
  @apply flex gap-1 rounded-control border p-1;
}
.planner-glyph {
  @apply inline-block size-3 shrink-0 rounded-full border-2 border-current;
}
.planner-glyph[data-kind='gateway'] {
  @apply size-3.5 rounded-[3px] border-0 bg-current;
}
/* Small screens: the tools sit under the view switches. Wide: centred over the map. */
.planner-palette {
  @apply start-3 top-[3.75rem];
}
.planner-hint {
  @apply start-3 top-[6.75rem];
}
.planner-notice {
  @apply bottom-20 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 py-1 ps-3 pe-1 text-sm;
}

.planner-inspector {
  @apply border-t bg-surface p-4;
}
.planner-dock {
  @apply border-t bg-surface;
}
.planner-dock-bar {
  @apply flex min-h-11 w-full items-center gap-2 px-3 text-start text-sm transition-colors;
}
.planner-dock-bar:hover:not(:disabled) {
  @apply bg-sunken;
}
.planner-dock-bar:disabled {
  @apply cursor-default;
}
.planner-dock-body {
  @apply grid gap-2 border-t px-4 pt-3 pb-4;
}

/* Wide screens: a fixed-height tool. The panel sits beside the map and scrolls on
   its own; the selected site floats over the map, so nothing moves when one is picked. */
@media (min-width: 64rem) {
  .planner-work {
    @apply grid grid-cols-[22rem_minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)];
    height: calc(100dvh - 4rem);
  }
  .planner-bar {
    @apply static col-span-2 px-4;
  }
  .planner-alerts {
    @apply col-span-2;
  }
  .planner-side {
    @apply order-none row-start-3 overflow-y-auto border-e border-t-0;
  }
  .planner-main {
    @apply order-none row-start-3 h-full overflow-hidden;
  }
  .planner-stage {
    @apply min-h-0 flex-1;
  }
  .planner-map {
    @apply h-full min-h-0;
  }
  .planner-palette {
    @apply start-auto top-3 left-1/2 -translate-x-1/2;
  }
  .planner-hint {
    @apply start-auto top-[3.75rem] left-1/2 -translate-x-1/2;
  }
  .planner-inspector {
    @apply absolute end-3 top-3 z-20 w-[21rem] overflow-y-auto rounded-panel border;
    /* Leaves the map's own zoom buttons free at the bottom corner. */
    max-height: calc(100% - 8rem);
    box-shadow: 0 12px 32px -12px rgb(7 22 31 / 0.35);
  }
  /* The drawing keeps a readable size; what it means sits beside it. */
  .planner-dock-body {
    @apply max-h-[42dvh] grid-cols-[minmax(0,44rem)_minmax(14rem,1fr)] gap-x-6 overflow-y-auto;
  }
}
</style>
