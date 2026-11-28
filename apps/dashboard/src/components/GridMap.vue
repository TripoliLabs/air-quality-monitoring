<script setup lang="ts">
/**
 * Tripoli drawn as a grid of points: one dot per land cell (from OpenStreetMap),
 * the first sensor sites lit, and their links to a gateway drawn in once.
 * All dots are one path, so the whole map is a handful of SVG elements.
 */
import { computed } from 'vue';
import map from '../assets/grid-map.json';

defineProps<{ label: string }>();

const W = 1000;
const H = Math.round(W / map.aspect);
const R = 2.1;

const dots = computed(() =>
  map.dots
    .map(
      ([x, y]) =>
        `M${(x * W - R).toFixed(1)} ${(y * H).toFixed(1)}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0`,
    )
    .join(''),
);
const gw = { x: map.gateway[0] * W, y: map.gateway[1] * H };
const sites = map.sites.map(([x, y], i) => ({ x: x * W, y: y * H, i }));
</script>

<template>
  <svg
    :viewBox="`0 0 ${W} ${H}`"
    class="block h-auto w-full"
    role="img"
    :aria-label="label"
    dir="ltr"
  >
    <path :d="dots" class="fill-ink-3" opacity="0.32" />
    <g class="stroke-brand" stroke-width="2.2" fill="none" stroke-linecap="round">
      <line
        v-for="s in sites"
        :key="`l${s.i}`"
        :x1="gw.x"
        :y1="gw.y"
        :x2="s.x"
        :y2="s.y"
        pathLength="1"
        class="link-draw"
        :style="{ animationDelay: `${0.25 + s.i * 0.12}s` }"
      />
    </g>
    <g v-for="s in sites" :key="`s${s.i}`" :transform="`translate(${s.x} ${s.y})`">
      <circle r="9" class="fill-brand ring" :style="{ animationDelay: `${1.2 + s.i * 0.4}s` }" />
      <circle r="8" class="fill-brand stroke-surface" stroke-width="3" />
    </g>
    <rect
      :x="gw.x - 9"
      :y="gw.y - 9"
      width="18"
      height="18"
      rx="3"
      class="fill-ink stroke-surface"
      stroke-width="3"
    />
  </svg>
</template>

<style scoped>
.link-draw {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: draw 1s var(--ease-out-soft) forwards;
}
@keyframes draw {
  to {
    stroke-dashoffset: 0;
  }
}
.ring {
  transform-box: fill-box;
  transform-origin: center;
  animation: pulse-ring 3.2s ease-out infinite;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .link-draw {
    stroke-dashoffset: 0;
    animation: none;
  }
  .ring {
    display: none;
  }
}
</style>
