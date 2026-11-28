<script setup lang="ts">
/**
 * The grid being built over Tripoli. The city is one dot per land cell (from
 * OpenStreetMap). Three rooftop gateways go up in a triangle; each one's
 * coverage (about 2.5 km, to scale) sweeps outward and every sensor lights up
 * and links to it as the sweep reaches it. Then the gateways link to the
 * platform and readings keep flowing.
 *
 * Pure SVG and CSS animation (no library), so the hero stays light. It plays
 * when the map scrolls into view; with reduced motion it shows the finished grid.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import map from '../assets/grid-map.json';
import { useLocale } from '../composables/useLocale';

defineProps<{ label: string }>();
const emit = defineEmits<{ stage: [stage: number] }>();
const { t } = useLocale();

/** Place names, in map fractions. The sea's name sits in open water. */
const PLACES = [
  { id: 'sea', x: 0.22, y: 0.1, sea: true },
  { id: 'mina', x: 0.075, y: 0.25, sea: false },
  { id: 'tabbaneh', x: 0.44, y: 0.27, sea: false },
  { id: 'qobbeh', x: 0.75, y: 0.47, sea: false },
  { id: 'tripoli', x: 0.44, y: 0.58, sea: false },
  { id: 'abouSamra', x: 0.66, y: 0.82, sea: false },
] as const;

const W = 1000;
const H = Math.round(W / map.aspect);
const DOT = 2.1;
const R = map.grid.R * W;

/** Seconds: when each gateway goes up, how long its sweep takes, when the platform links. */
const GATEWAY_AT = [0.5, 2.2, 3.9];
const SWEEP = 1.8;
const PLATFORM_AT = 5.9;
const FLOW_AT = 6.5;

const dots = computed(() =>
  map.dots
    .map(
      ([x, y]) =>
        `M${(x * W - DOT).toFixed(1)} ${(y * H).toFixed(1)}a${DOT} ${DOT} 0 1 0 ${2 * DOT} 0a${DOT} ${DOT} 0 1 0 ${-2 * DOT} 0`,
    )
    .join(''),
);

const gateways = map.grid.gateways.map(([x, y], i) => ({ x: x * W, y: y * H, i }));

/** Deterministic jitter so the data pulses don't march in step. */
const jitter = (i: number, k: number): number =>
  (((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1) + 1) % 1;

const sensors = map.grid.sensors.map(([x, y, g, f], i) => {
  const at = GATEWAY_AT[g] + 0.15 + f * SWEEP;
  return {
    i,
    x: x * W,
    y: y * H,
    gw: gateways[g],
    at,
    flow: { delay: FLOW_AT + jitter(i, 1) * 4, dur: 3.2 + jitter(i, 2) * 3.5 },
  };
});

/** The platform: off to the north-east, where the gateways' 4G links lead. */
const platform = { x: W - 70, y: 64 };

const svg = ref<SVGSVGElement | null>(null);
const playing = ref(false);
const reduced =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let io: IntersectionObserver | null = null;
const timers: number[] = [];

function play(): void {
  playing.value = true;
  [GATEWAY_AT[0], GATEWAY_AT[1], PLATFORM_AT].forEach((t, i) => {
    timers.push(window.setTimeout(() => emit('stage', i + 1), t * 1000));
  });
}

onMounted(() => {
  if (reduced) {
    emit('stage', 3);
    return;
  }
  emit('stage', 0);
  io = new IntersectionObserver(
    ([e]) => {
      if (e.isIntersecting) {
        io?.disconnect();
        io = null;
        play();
      }
    },
    { threshold: 0.35 },
  );
  if (svg.value) io.observe(svg.value);
});

onBeforeUnmount(() => {
  io?.disconnect();
  timers.forEach((t) => window.clearTimeout(t));
});

const s = (t: number): string => `${t.toFixed(2)}s`;
</script>

<template>
  <svg
    ref="svg"
    :viewBox="`0 0 ${W} ${H}`"
    class="grid-map block h-auto w-full overflow-visible"
    :class="{ playing, reduced }"
    role="img"
    :aria-label="label"
    dir="ltr"
  >
    <defs>
      <clipPath id="grid-map-clip">
        <rect :width="W" :height="H" rx="24" />
      </clipPath>
    </defs>

    <g clip-path="url(#grid-map-clip)">
      <!-- Tripoli: sea, land, the Abou Ali river, main roads (OpenStreetMap) -->
      <rect :width="W" :height="H" class="sea" />
      <path :d="map.coast" class="land" />
      <path :d="map.roads.minor" class="road-minor" />
      <path :d="map.roads.major" class="road-major" />
      <path :d="map.river" class="river" />
      <!-- coverage -->
      <g v-for="g in gateways" :key="`c${g.i}`" :transform="`translate(${g.x} ${g.y})`">
        <circle
          :r="R"
          class="cover fill-brand/[0.07] stroke-brand/40"
          stroke-width="1.5"
          stroke-dasharray="6 7"
          :style="{ animationDelay: s(GATEWAY_AT[g.i]) }"
        />
        <circle
          :r="R"
          class="sweep fill-none stroke-brand"
          stroke-width="3"
          :style="{ animationDelay: s(GATEWAY_AT[g.i]) }"
        />
      </g>

      <!-- the city -->
      <path :d="dots" class="city fill-ink-3" />
    </g>

    <!-- 4G backhaul: gateways to the platform -->
    <g class="stroke-ink-3" stroke-width="2" fill="none" stroke-linecap="round">
      <line
        v-for="g in gateways"
        :key="`b${g.i}`"
        :x1="g.x"
        :y1="g.y"
        :x2="platform.x"
        :y2="platform.y"
        pathLength="1"
        class="draw backhaul"
        :style="{ animationDelay: s(PLATFORM_AT + g.i * 0.12) }"
      />
    </g>

    <!-- radio links: each sensor to its gateway -->
    <g class="stroke-brand" stroke-width="1.6" fill="none" stroke-linecap="round" opacity="0.55">
      <line
        v-for="n in sensors"
        :key="`l${n.i}`"
        :x1="n.x"
        :y1="n.y"
        :x2="n.gw.x"
        :y2="n.gw.y"
        pathLength="1"
        class="draw"
        :style="{ animationDelay: s(n.at) }"
      />
    </g>

    <!-- readings in flight -->
    <g class="stroke-brand" stroke-width="4" fill="none" stroke-linecap="round">
      <line
        v-for="n in sensors"
        :key="`p${n.i}`"
        :x1="n.x"
        :y1="n.y"
        :x2="n.gw.x"
        :y2="n.gw.y"
        pathLength="1"
        class="pulse"
        :style="{ animationDelay: s(n.flow.delay), animationDuration: s(n.flow.dur) }"
      />
    </g>
    <g class="stroke-ink" stroke-width="4" fill="none" stroke-linecap="round">
      <line
        v-for="g in gateways"
        :key="`q${g.i}`"
        :x1="g.x"
        :y1="g.y"
        :x2="platform.x"
        :y2="platform.y"
        pathLength="1"
        class="pulse"
        :style="{
          animationDelay: s(FLOW_AT + 0.6 + g.i * 0.9),
          animationDuration: s(2.6 + g.i * 0.4),
        }"
      />
    </g>

    <!-- sensors -->
    <g v-for="n in sensors" :key="`s${n.i}`" :transform="`translate(${n.x} ${n.y})`">
      <circle
        r="8"
        class="pop fill-brand stroke-surface"
        stroke-width="3"
        :style="{ animationDelay: s(n.at) }"
      />
    </g>

    <!-- gateways -->
    <g v-for="g in gateways" :key="`g${g.i}`" :transform="`translate(${g.x} ${g.y})`">
      <circle
        r="16"
        class="beacon fill-none stroke-ink"
        stroke-width="2"
        :style="{ animationDelay: s(FLOW_AT + g.i * 0.8) }"
      />
      <rect
        x="-11"
        y="-11"
        width="22"
        height="22"
        rx="4"
        class="pop fill-ink stroke-surface"
        stroke-width="3"
        :style="{ animationDelay: s(GATEWAY_AT[g.i]) }"
      />
    </g>

    <!-- platform -->
    <g :transform="`translate(${platform.x} ${platform.y})`">
      <g class="pop" :style="{ animationDelay: s(PLATFORM_AT - 0.2) }">
        <rect
          x="-26"
          y="-26"
          width="52"
          height="52"
          rx="12"
          class="fill-brand stroke-surface"
          stroke-width="3"
        />
        <g class="stroke-on-brand" stroke-width="3" stroke-linecap="round">
          <line x1="-12" y1="-9" x2="12" y2="-9" />
          <line x1="-12" y1="0" x2="12" y2="0" />
          <line x1="-12" y1="9" x2="4" y2="9" />
        </g>
      </g>
    </g>
    <!-- place names -->
    <g aria-hidden="true">
      <text
        v-for="p in PLACES"
        :key="p.id"
        :x="p.x * W"
        :y="p.y * H"
        text-anchor="middle"
        :class="p.sea ? 'label sea-label' : 'label'"
      >
        {{ t(`mission.mapPlaces.${p.id}`) }}
      </text>
    </g>
  </svg>
</template>

<style scoped>
.sea {
  fill: color-mix(in oklab, var(--color-brand) 13%, var(--color-bg));
}
.land {
  fill: var(--color-surface);
  stroke: color-mix(in oklab, var(--color-brand) 45%, var(--color-line));
  stroke-width: 2;
  stroke-linejoin: round;
}
.road-major,
.road-minor,
.river {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.road-major {
  stroke: color-mix(in oklab, var(--color-ink-3) 42%, var(--color-surface));
  stroke-width: 4;
}
.road-minor {
  stroke: color-mix(in oklab, var(--color-ink-3) 26%, var(--color-surface));
  stroke-width: 2;
}
.river {
  stroke: color-mix(in oklab, var(--color-brand) 45%, var(--color-surface));
  stroke-width: 3;
}
.label {
  font-size: 24px;
  font-weight: 600;
  fill: var(--color-ink-2);
  paint-order: stroke;
  stroke: var(--color-surface);
  stroke-width: 6px;
  stroke-linejoin: round;
  pointer-events: none;
}
.sea-label {
  font-weight: 500;
  font-style: italic;
  letter-spacing: 0.04em;
  fill: color-mix(in oklab, var(--color-brand) 70%, var(--color-ink-3));
  stroke: none;
}
@media (max-width: 40rem) {
  .label {
    font-size: 34px;
  }
}
.city {
  opacity: 0.16;
  animation: fade 0.8s ease-out both;
}
.cover {
  transform-box: fill-box;
  transform-origin: center;
  animation: grow v-bind('`${SWEEP}s`') cubic-bezier(0.25, 0.1, 0.35, 1) both;
}
.sweep {
  transform-box: fill-box;
  transform-origin: center;
  opacity: 0;
  animation: sweep v-bind('`${SWEEP}s`') linear both;
}
.pop {
  transform-box: fill-box;
  transform-origin: center;
  animation: pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
.draw {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: draw 0.55s ease-out both;
}
.backhaul {
  stroke-dasharray: 0.012 0.018;
  animation: draw-dashed 0.9s ease-out both;
}
.pulse {
  stroke-dasharray: 0.06 1;
  stroke-dashoffset: 0.07;
  opacity: 0;
  animation: pulse 4s ease-in-out infinite;
}
.beacon {
  transform-box: fill-box;
  transform-origin: center;
  opacity: 0;
  animation: beacon 3.4s ease-out infinite;
}

/* Nothing moves until the map is on screen. */
.grid-map:not(.playing) * {
  animation-play-state: paused;
}

@keyframes fade {
  from {
    opacity: 0;
  }
}
@keyframes grow {
  from {
    transform: scale(0);
  }
}
@keyframes sweep {
  0% {
    transform: scale(0);
    opacity: 0.9;
  }
  85% {
    opacity: 0.5;
  }
  100% {
    transform: scale(1);
    opacity: 0;
  }
}
@keyframes pop {
  from {
    transform: scale(0);
  }
}
@keyframes draw {
  to {
    stroke-dashoffset: 0;
  }
}
@keyframes draw-dashed {
  from {
    opacity: 0;
    stroke-dashoffset: 0.3;
  }
  to {
    opacity: 1;
    stroke-dashoffset: 0;
  }
}
/* A reading travels sensor → gateway in the first part, then the line rests. */
@keyframes pulse {
  0% {
    stroke-dashoffset: 0.07;
    opacity: 1;
  }
  45% {
    stroke-dashoffset: -1;
    opacity: 1;
  }
  46%,
  100% {
    stroke-dashoffset: -1;
    opacity: 0;
  }
}
@keyframes beacon {
  0% {
    transform: scale(0.8);
    opacity: 0.6;
  }
  100% {
    transform: scale(3.2);
    opacity: 0;
  }
}

/* Reduced motion: the finished grid, still. */
.reduced * {
  animation: none !important;
}
.reduced .city {
  opacity: 0.16;
}
.reduced .draw {
  stroke-dashoffset: 0;
}
.reduced .backhaul {
  opacity: 1;
}
</style>
