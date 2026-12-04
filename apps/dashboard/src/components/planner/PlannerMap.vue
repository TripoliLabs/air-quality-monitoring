<script setup lang="ts">
/**
 * The planner's map. The ground relief and the buildings it draws come from
 * the terrain pack, the same data the calculation reads, so what looks like a
 * hill or a tall block here is one to the calculation too.
 */
import {
  addProtocol,
  type GeoJSONSource,
  type ImageSource,
  Map as MapLibreMap,
  Marker,
  MercatorCoordinate,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useTheme } from '../../composables/usePrefs';
import { config } from '../../lib/config';
import {
  COVER_GOOD,
  COVER_NO_LINK,
  COVER_WEAK,
  type CoverageGrid,
} from '../../lib/planner/coverage';
import { contourLines } from '../../lib/planner/contours';
import { DEM_FADE_M, demTilePng } from '../../lib/planner/dem-tiles';
import { RELIEF_DARK, RELIEF_LIGHT } from '../../lib/planner/relief';
import type { TerrainPack } from '../../lib/planner/terrain';
import type { Site, Verdict } from '../../lib/planner/types';

export interface MapLink {
  from: Site;
  to: Site;
  verdict: Verdict;
  /** Drawn fainter: a link that is not the node's best one. */
  faint: boolean;
}

export interface Ghost {
  lat: number;
  lon: number;
  label: string;
  kind: 'gateway' | 'node';
  /** What the marker shows: the suggestion's number. */
  mark: string;
}

export interface MapArea {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Hover {
  lat: number;
  lon: number;
  groundM: number;
  buildingM: number;
}

const props = defineProps<{
  pack: TerrainPack;
  buildingsUrl: string;
  sites: Site[];
  verdicts: Record<string, Verdict | undefined>;
  links: MapLink[];
  ghosts: Ghost[];
  selectedId: string | null;
  /** What a click on the map does. */
  mode: 'select' | 'gateway' | 'node';
  editable: boolean;
  coverage: CoverageGrid | null;
  threeD: boolean;
  showBuildings: boolean;
  /** Colour the ground by height and draw contour lines. */
  showRelief: boolean;
  labels: { gateway: string; node: string };
  /** A height in metres as text, for the tag on a raised marker. */
  heightLabel: (metres: number) => string;
  /** The area a suggestion searched, outlined while its results show. */
  searched: MapArea | null;
}>();

const emit = defineEmits<{
  place: [lat: number, lon: number];
  move: [id: string, lat: number, lon: number];
  select: [id: string | null];
  hover: [hover: Hover | null];
  ghost: [index: number];
}>();

/** Colours shared with the legend and the lists (see PlannerView). */
const VERDICT_COLOR: Record<Verdict, string> = {
  good: '#1f9d55',
  weak: '#d98a00',
  none: '#d23b34',
};

const { theme, isDark } = useTheme();
setWorkerUrl(workerUrl);

/** The fade past the pack, in degrees, with room to spare (a degree is at least 90 km here). */
const DEM_MARGIN_DEG = (DEM_FADE_M / 90_000) * 1.2;

// One protocol for the whole app; it serves whichever pack the open planner uses.
let servedPack: TerrainPack | null = null;
let protocolAdded = false;
function serveTerrain(pack: TerrainPack): void {
  servedPack = pack;
  if (protocolAdded) return;
  protocolAdded = true;
  addProtocol('atrigrid-dem', async (request) => {
    const [z, x, y] = request.url.replace('atrigrid-dem://', '').split('/').map(Number);
    if (!servedPack) throw new Error('terrain not loaded');
    return { data: await demTilePng(servedPack, z, x, y) };
  });
}

/** GeoJSON as the map takes it. */
type GeoData = Exclude<Parameters<GeoJSONSource['setData']>[0], string>;

// Worked out once per pack; switching the theme redraws the style but not these.
let contourData: { pack: TerrainPack; data: GeoData } | null = null;
function contours(): GeoData {
  if (contourData?.pack !== props.pack) {
    contourData = {
      pack: props.pack,
      data: {
        type: 'FeatureCollection',
        features: contourLines(props.pack).map((line) => ({
          type: 'Feature',
          properties: { level: line.level, rank: line.rank },
          geometry: { type: 'LineString', coordinates: line.points },
        })),
      },
    };
  }
  return contourData.data;
}

const container = ref<HTMLDivElement | null>(null);
const map = shallowRef<MapLibreMap | null>(null);
const failed = ref(false);
let styleReady = false;
let buildings: GeoData | null = null;
const markers = new Map<string, Marker>();
const ghostMarkers: Marker[] = [];

async function loadBuildings(): Promise<void> {
  try {
    const response = await fetch(props.buildingsUrl);
    if (!response.ok || !response.body) return;
    const head = new Uint8Array(await response.clone().arrayBuffer(), 0, 2);
    const zipped = head[0] === 0x1f && head[1] === 0x8b;
    const stream = zipped
      ? response.body.pipeThrough(new DecompressionStream('gzip'))
      : response.body;
    buildings = (await new Response(stream).json()) as GeoData;
    const m = map.value;
    if (m && styleReady) (m.getSource('planner-buildings') as GeoJSONSource)?.setData(buildings);
  } catch {
    // The map still works without the 3D buildings; the calculation does not use this file.
  }
}

function searchedFeature(): GeoData {
  const a = props.searched;
  return {
    type: 'FeatureCollection',
    features: a
      ? [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: [
                [a.west, a.south],
                [a.east, a.south],
                [a.east, a.north],
                [a.west, a.north],
                [a.west, a.south],
              ],
            },
          },
        ]
      : [],
  };
}

function applySearched(): void {
  const m = map.value;
  if (m && styleReady)
    (m.getSource('planner-searched') as GeoJSONSource)?.setData(searchedFeature());
}

function linkFeatures(): GeoData {
  return {
    type: 'FeatureCollection',
    features: props.links.map((l) => ({
      type: 'Feature',
      properties: { color: VERDICT_COLOR[l.verdict], faint: l.faint },
      geometry: {
        type: 'LineString',
        coordinates: [
          [l.from.lon, l.from.lat],
          [l.to.lon, l.to.lat],
        ],
      },
    })),
  };
}

/** Everything the planner adds on top of the basemap; redone after a theme change. */
function decorate(m: MapLibreMap): void {
  const box = props.pack.header.bbox;
  const firstLabel = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  // Under the streets, so the height colours tint the land and not the road network.
  const firstRoad =
    m
      .getStyle()
      .layers.find(
        (l) =>
          'source-layer' in l &&
          ['waterway', 'transportation', 'aeroway'].includes(String(l['source-layer'])),
      )?.id ?? firstLabel;

  // The basemap's own flat buildings would fight with ours.
  for (const layer of m.getStyle().layers) {
    if ('source-layer' in layer && layer['source-layer'] === 'building')
      m.setLayoutProperty(layer.id, 'visibility', 'none');
  }

  const dem = {
    type: 'raster-dem' as const,
    tiles: ['atrigrid-dem://{z}/{x}/{y}'],
    tileSize: 256,
    encoding: 'terrarium' as const,
    minzoom: 9,
    maxzoom: 13,
    // A margin past the pack, where the drawn ground eases down to sea level.
    bounds: [
      box.west - DEM_MARGIN_DEG,
      box.south - DEM_MARGIN_DEG,
      box.east + DEM_MARGIN_DEG,
      box.north + DEM_MARGIN_DEG,
    ] as [number, number, number, number],
  };
  // Two sources: sharing one between terrain and hillshade makes the shading flicker.
  m.addSource('planner-dem', dem);
  m.addSource('planner-hillshade', dem);
  // Ground height as colour, under the shading. Sea level stays clear so the sea keeps its own colour.
  const ramp = isDark.value ? RELIEF_DARK : RELIEF_LIGHT;
  m.addSource('planner-relief', dem);
  m.addLayer(
    {
      id: 'planner-relief',
      type: 'color-relief',
      source: 'planner-relief',
      paint: {
        'color-relief-opacity': isDark.value ? 0.55 : 0.6,
        'color-relief-color': [
          'interpolate',
          ['linear'],
          ['elevation'],
          0,
          'rgba(0, 0, 0, 0)',
          ...ramp.flatMap((stop) => [stop.m, stop.color]),
        ],
      },
    },
    firstRoad,
  );
  m.addLayer(
    {
      id: 'planner-hillshade',
      type: 'hillshade',
      source: 'planner-hillshade',
      paint: {
        'hillshade-exaggeration': 0.6,
        'hillshade-shadow-color': isDark.value ? '#000814' : '#3d5566',
        'hillshade-highlight-color': isDark.value ? '#35576b' : '#ffffff',
      },
    },
    firstLabel,
  );

  m.addSource('planner-coverage', {
    type: 'image',
    url: BLANK,
    coordinates: [
      [box.west, box.north],
      [box.east, box.north],
      [box.east, box.south],
      [box.west, box.south],
    ],
  });
  m.addLayer(
    {
      id: 'planner-coverage',
      type: 'raster',
      source: 'planner-coverage',
      paint: { 'raster-opacity': 0.55, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 },
      layout: { visibility: 'none' },
    },
    firstLabel,
  );

  m.addSource('planner-buildings', {
    type: 'geojson',
    data: buildings ?? { type: 'FeatureCollection', features: [] },
  });
  m.addLayer(
    {
      id: 'planner-buildings',
      type: 'fill-extrusion',
      source: 'planner-buildings',
      minzoom: 12,
      paint: {
        'fill-extrusion-height': ['get', 'h'],
        'fill-extrusion-base': 0,
        // Taller is darker, so height reads even when the map looks straight down.
        'fill-extrusion-color': isDark.value
          ? ['interpolate', ['linear'], ['get', 'h'], 0, '#2a4656', 15, '#4f7488', 40, '#9cc3d6']
          : ['interpolate', ['linear'], ['get', 'h'], 0, '#f1ede6', 15, '#cdbfa9', 40, '#8a765a'],
        'fill-extrusion-opacity': 0.9,
      },
    },
    firstLabel,
  );

  // Contour lines: every 10 m close in, every 50 m further out, every 100 m from afar.
  const font = m
    .getStyle()
    .layers.map((l) => (l.type === 'symbol' ? l.layout?.['text-font'] : undefined))
    .find((f): f is string[] => Array.isArray(f));
  const contourColor = isDark.value ? '#e9d9c0' : '#5a4632';
  const inView = ['>=', ['get', 'rank'], ['step', ['zoom'], 2, 11.5, 1, 13, 0]] as never;
  m.addSource('planner-contours', { type: 'geojson', data: contours() });
  m.addLayer(
    {
      id: 'planner-contours',
      type: 'line',
      source: 'planner-contours',
      filter: inView,
      paint: {
        'line-color': contourColor,
        'line-width': ['match', ['get', 'rank'], 2, 1.4, 1, 1, 0.7],
        'line-opacity': ['match', ['get', 'rank'], 2, 0.7, 1, 0.5, 0.38],
      },
    },
    firstLabel,
  );
  if (font) {
    m.addLayer({
      id: 'planner-contour-labels',
      type: 'symbol',
      source: 'planner-contours',
      filter: ['>=', ['get', 'rank'], ['step', ['zoom'], 2, 13, 1]] as never,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 420,
        'text-field': ['concat', ['to-string', ['get', 'level']], ' m'],
        'text-font': font,
        'text-size': 11,
        'text-max-angle': 30,
      },
      paint: {
        'text-color': contourColor,
        'text-halo-color': isDark.value ? '#0e2330' : '#ffffff',
        'text-halo-width': 1.4,
        'text-opacity': 0.85,
      },
    });
  }

  // A quiet outline of the area the heights and buildings cover.
  m.addSource('planner-area', {
    type: 'geojson',
    data: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: [
          [box.west, box.south],
          [box.east, box.south],
          [box.east, box.north],
          [box.west, box.north],
          [box.west, box.south],
        ],
      },
    },
  });
  m.addLayer(
    {
      id: 'planner-area',
      type: 'line',
      source: 'planner-area',
      paint: {
        'line-color': isDark.value ? '#9cc3d6' : '#3d5566',
        'line-width': 1.25,
        'line-opacity': 0.6,
        'line-dasharray': [3, 3],
      },
    },
    firstLabel,
  );

  // Draws nothing. The map tells a custom layer how it projects each frame, and
  // that is what lifts the markers to their height on the screen.
  m.addLayer({
    id: 'planner-lift',
    type: 'custom',
    renderingMode: '3d',
    render: (_gl, args) => {
      liftMatrix = args.defaultProjectionData.mainMatrix;
      liftMarkers();
    },
  });

  m.addSource('planner-searched', { type: 'geojson', data: searchedFeature() });
  m.addLayer({
    id: 'planner-searched',
    type: 'line',
    source: 'planner-searched',
    paint: {
      'line-color': isDark.value ? '#63c7e3' : '#0a6788',
      'line-width': 1.5,
      'line-opacity': 0.8,
      'line-dasharray': [2, 2],
    },
  });

  m.addSource('planner-links', { type: 'geojson', data: linkFeatures() });
  m.addLayer({
    id: 'planner-links',
    type: 'line',
    source: 'planner-links',
    layout: { 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['case', ['get', 'faint'], 1.5, 3],
      'line-opacity': ['case', ['get', 'faint'], 0.45, 0.95],
    },
  });

  styleReady = true;
  applyView();
  applyCoverage();
}

const BLANK =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function applyView(): void {
  const m = map.value;
  if (!m || !styleReady) return;
  m.setTerrain(props.threeD ? { source: 'planner-dem', exaggeration: 1 } : null);
  m.easeTo({ pitch: props.threeD ? 55 : 0, duration: 500 });
  m.setLayoutProperty('planner-buildings', 'visibility', props.showBuildings ? 'visible' : 'none');
  m.setPaintProperty('planner-buildings', 'fill-extrusion-height', props.threeD ? ['get', 'h'] : 0);
  const relief = props.showRelief ? 'visible' : 'none';
  for (const id of ['planner-relief', 'planner-contours', 'planner-contour-labels'])
    if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', relief);
}

const COVER_RGBA: Record<number, [number, number, number, number]> = {
  [COVER_GOOD]: [31, 157, 85, 255],
  [COVER_WEAK]: [217, 138, 0, 255],
  [COVER_NO_LINK]: [210, 59, 52, 255],
};

function applyCoverage(): void {
  const m = map.value;
  if (!m || !styleReady) return;
  const grid = props.coverage;
  if (!grid) {
    m.setLayoutProperty('planner-coverage', 'visibility', 'none');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = grid.cols;
  canvas.height = grid.rows;
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(grid.cols, grid.rows);
  for (let i = 0; i < grid.cells.length; i++) {
    const rgba = COVER_RGBA[grid.cells[i]];
    if (rgba) image.data.set(rgba, i * 4);
  }
  context.putImageData(image, 0, 0);
  const { south, west, north, east } = grid.bbox;
  (m.getSource('planner-coverage') as ImageSource).updateImage({
    url: canvas.toDataURL(),
    coordinates: [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ],
  });
  m.setLayoutProperty('planner-coverage', 'visibility', 'visible');
}

function markerElement(): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'planner-site';
  // The stem runs from the marker down to its spot on the ground; the foot marks that spot.
  for (const part of ['stem', 'foot', 'mark', 'tag']) {
    const span = document.createElement('span');
    span.className = `planner-site-${part}`;
    span.setAttribute('aria-hidden', 'true');
    el.appendChild(span);
  }
  return el;
}

// The map's own projection, handed over each time it draws (see the 'planner-lift' layer).
let liftMatrix: ArrayLike<number> | null = null;

/** Height of a site's antenna above the street, metres. */
function aboveStreet(site: Site): number {
  return site.heightM + (site.mount === 'roof' ? props.pack.buildingAt(site.lat, site.lon) : 0);
}

/**
 * Lifts every marker to its antenna's height on the screen. A marker is an
 * HTML element pinned to the ground point, so the lift is an offset in pixels:
 * the difference between where the ground point and the point above it land.
 */
function liftMarkers(): void {
  const m = map.value;
  if (!m) return;
  const matrix = liftMatrix;
  if (!matrix) return;
  const width = m.getContainer().clientWidth;
  const height = m.getContainer().clientHeight;
  const onScreen = (lon: number, lat: number, altitude: number): [number, number] | null => {
    const c = MercatorCoordinate.fromLngLat([lon, lat], altitude);
    const x = matrix[0] * c.x + matrix[4] * c.y + matrix[8] * c.z + matrix[12];
    const y = matrix[1] * c.x + matrix[5] * c.y + matrix[9] * c.z + matrix[13];
    const w = matrix[3] * c.x + matrix[7] * c.y + matrix[11] * c.z + matrix[15];
    return w > 0 ? [((x / w + 1) / 2) * width, ((1 - y / w) / 2) * height] : null;
  };
  for (const site of props.sites) {
    const marker = markers.get(site.id);
    if (!marker) continue;
    let dx = 0;
    let dy = 0;
    // Flat view: buildings are drawn flat too, so nothing is lifted.
    if (props.threeD) {
      const ground = props.pack.groundAt(site.lat, site.lon);
      const foot = onScreen(site.lon, site.lat, ground);
      const head = onScreen(site.lon, site.lat, ground + aboveStreet(site));
      if (foot && head) {
        dx = head[0] - foot[0];
        dy = head[1] - foot[1];
      }
    }
    const before = marker.getOffset();
    if (Math.abs(before.x - dx) > 0.25 || Math.abs(before.y - dy) > 0.25)
      marker.setOffset([dx, dy]);
    const el = marker.getElement();
    const length = Math.hypot(dx, dy);
    el.style.setProperty('--stem', `${length.toFixed(1)}px`);
    el.style.setProperty('--stem-angle', `${Math.atan2(-dy, -dx).toFixed(4)}rad`);
    el.style.setProperty('--foot-x', `${(-dx).toFixed(1)}px`);
    el.style.setProperty('--foot-y', `${(-dy).toFixed(1)}px`);
    // The height tag shows for anything well above the street; the stem only once it
    // reaches clear of the marker itself.
    el.dataset.raised = String(props.threeD && aboveStreet(site) >= 5);
    el.dataset.stem = String(length > (site.kind === 'gateway' ? 24 : 18));
  }
}

function paintMarker(el: HTMLElement, site: Site): void {
  const verdict = props.verdicts[site.id];
  el.dataset.kind = site.kind;
  el.dataset.selected = String(site.id === props.selectedId);
  el.style.setProperty(
    '--site',
    site.kind === 'gateway' ? 'var(--ink)' : verdict ? VERDICT_COLOR[verdict] : 'var(--ink-3)',
  );
  el.title = site.name;
  el.setAttribute(
    'aria-label',
    `${site.kind === 'gateway' ? props.labels.gateway : props.labels.node}: ${site.name}`,
  );
  (el.querySelector('.planner-site-mark') as HTMLElement).textContent =
    site.kind === 'gateway' ? '▲' : '';
  (el.querySelector('.planner-site-tag') as HTMLElement).textContent = props.heightLabel(
    aboveStreet(site),
  );
}

function syncMarkers(): void {
  const m = map.value;
  if (!m) return;
  const seen = new Set<string>();
  for (const site of props.sites) {
    seen.add(site.id);
    let marker = markers.get(site.id);
    if (!marker) {
      const el = markerElement();
      const id = site.id;
      el.addEventListener('click', (event) => {
        event.stopPropagation();
        emit('select', id);
      });
      marker = new Marker({ element: el, draggable: props.editable })
        .setLngLat([site.lon, site.lat])
        .addTo(m);
      marker.on('dragend', () => {
        const at = marker?.getLngLat();
        if (at) emit('move', id, at.lat, at.lng);
      });
      markers.set(id, marker);
    } else {
      const at = marker.getLngLat();
      if (at.lat !== site.lat || at.lng !== site.lon) marker.setLngLat([site.lon, site.lat]);
      marker.setDraggable(props.editable);
    }
    paintMarker(marker.getElement(), site);
  }
  for (const [id, marker] of markers) {
    if (!seen.has(id)) {
      marker.remove();
      markers.delete(id);
    }
  }
  liftMarkers();
  m.triggerRepaint();
}

function syncGhosts(): void {
  const m = map.value;
  if (!m) return;
  while (ghostMarkers.length) ghostMarkers.pop()?.remove();
  props.ghosts.forEach((ghost, index) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'planner-ghost';
    el.dataset.kind = ghost.kind;
    el.textContent = ghost.mark;
    el.title = ghost.label;
    el.setAttribute('aria-label', ghost.label);
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      emit('ghost', index);
    });
    ghostMarkers.push(new Marker({ element: el }).setLngLat([ghost.lon, ghost.lat]).addTo(m));
  });
}

onMounted(() => {
  if (!container.value) return;
  serveTerrain(props.pack);
  const box = props.pack.header.bbox;
  let m: MapLibreMap;
  try {
    m = new MapLibreMap({
      container: container.value,
      style: config.mapStyle[theme.value],
      center: [35.836, 34.437],
      zoom: 13.2,
      pitch: props.threeD ? 55 : 0,
      bearing: 0,
      minZoom: 10,
      maxZoom: 18,
      maxPitch: 75,
      maxBounds: [
        [box.west - 0.08, box.south - 0.06],
        [box.east + 0.08, box.north + 0.06],
      ],
      attributionControl: { compact: true },
    });
  } catch {
    failed.value = true; // no WebGL
    return;
  }
  map.value = m;
  m.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right');
  m.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
  m.on('style.load', () => decorate(m));
  m.once('load', () => {
    container.value
      ?.querySelector('.maplibregl-ctrl-attrib')
      ?.classList.remove('maplibregl-compact-show');
  });
  m.on('error', (event) => {
    if (!styleReady && /style|fetch|network/i.test(String(event.error?.message)))
      failed.value = true;
  });
  m.on('click', (event) => {
    if (props.mode === 'select') emit('select', null);
    else emit('place', event.lngLat.lat, event.lngLat.lng);
  });
  m.on('mousemove', (event) => {
    const { lat, lng } = event.lngLat;
    emit(
      'hover',
      props.pack.contains(lat, lng)
        ? {
            lat,
            lon: lng,
            groundM: props.pack.groundAt(lat, lng),
            buildingM: props.pack.buildingAt(lat, lng),
          }
        : null,
    );
  });
  m.on('mouseout', () => emit('hover', null));
  syncMarkers();
  syncGhosts();
  void loadBuildings();
});

watch(
  () => [props.sites, props.verdicts, props.selectedId, props.editable],
  () => syncMarkers(),
  { deep: true },
);
watch(() => props.ghosts, syncGhosts, { deep: true });
watch(
  () => props.links,
  () => {
    const m = map.value;
    if (m && styleReady) (m.getSource('planner-links') as GeoJSONSource)?.setData(linkFeatures());
  },
  { deep: true },
);
watch(() => props.coverage, applyCoverage);
watch(
  () => [props.threeD, props.showBuildings, props.showRelief],
  () => {
    applyView();
    liftMarkers();
  },
);
watch(() => props.searched, applySearched);
watch(
  () => props.mode,
  (mode) => {
    const canvas = map.value?.getCanvas();
    if (canvas) canvas.style.cursor = mode === 'select' ? '' : 'crosshair';
  },
);
watch(theme, (value) => {
  styleReady = false;
  map.value?.setStyle(config.mapStyle[value]);
});

onBeforeUnmount(() => {
  for (const marker of markers.values()) marker.remove();
  markers.clear();
  map.value?.remove();
  map.value = null;
});

defineExpose({
  /** The part of the city in view, for "suggest within what I am looking at". */
  bounds(): { south: number; west: number; north: number; east: number } | null {
    const b = map.value?.getBounds();
    return b
      ? { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }
      : null;
  },
  flyTo(lat: number, lon: number): void {
    map.value?.easeTo({ center: [lon, lat], zoom: Math.max(map.value.getZoom(), 15) });
  },
});
</script>

<template>
  <div class="relative size-full">
    <div ref="container" class="size-full" />
    <p
      v-if="failed"
      class="absolute inset-0 grid place-items-center bg-sunken p-6 text-center text-sm text-ink-2"
    >
      <slot name="failed" />
    </p>
  </div>
</template>

<style>
.planner-site {
  --site: var(--ink-3);
  --stem: 0px;
  --stem-angle: 0rad;
  --foot-x: 0px;
  --foot-y: 0px;
  /* Not relative: MapLibre places a marker with a transform from the map's corner,
     and a marker left in the page flow is pushed aside by the markers before it. */
  position: absolute;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  border: 2.5px solid var(--surface);
  background: var(--site);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.45);
  cursor: pointer;
  padding: 0;
  font-size: 11px;
  line-height: 1;
  color: var(--surface);
}
.planner-site[data-kind='gateway'] {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  font-size: 14px;
}
.planner-site[data-selected='true'] {
  outline: 3px solid var(--brand);
  outline-offset: 2px;
}
.planner-site:focus-visible,
.planner-ghost:focus-visible {
  outline: 3px solid var(--brand);
  outline-offset: 2px;
}
.planner-site-mark {
  position: relative;
}
/* From the middle of the marker down to its spot on the ground. */
.planner-site-stem {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: -1;
  width: var(--stem);
  height: 3px;
  margin-top: -1.5px;
  transform-origin: 0 50%;
  transform: rotate(var(--stem-angle));
  background: var(--site);
  box-shadow: 0 0 0 1px var(--surface);
  pointer-events: none;
}
.planner-site-foot {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: -1;
  width: 8px;
  height: 8px;
  margin: -4px 0 0 -4px;
  transform: translate(var(--foot-x), var(--foot-y));
  border-radius: 999px;
  border: 1.5px solid var(--surface);
  background: var(--site);
  pointer-events: none;
}
.planner-site-tag {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 5px);
  transform: translateX(-50%);
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  display: none;
}
.planner-site:not([data-stem='true']) .planner-site-stem,
.planner-site:not([data-stem='true']) .planner-site-foot {
  display: none;
}
/* The height shows on every raised gateway, and on a node when it is picked or pointed at. */
.planner-site[data-raised='true'][data-kind='gateway'] .planner-site-tag,
.planner-site[data-raised='true'][data-selected='true'] .planner-site-tag,
.planner-site[data-raised='true']:hover .planner-site-tag {
  display: block;
}
.planner-ghost {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 2px dashed var(--brand);
  background: color-mix(in srgb, var(--surface) 85%, transparent);
  color: var(--brand);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  padding: 0;
}
.planner-ghost[data-kind='node'] {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  font-size: 11px;
}
</style>
