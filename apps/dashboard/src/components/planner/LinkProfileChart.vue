<script setup lang="ts">
/**
 * A cross-section of one link: the ground, the buildings standing on it, the
 * straight line between the two antennas, and the space under the line that
 * has to stay free (60% of the first Fresnel zone).
 */
import { computed } from 'vue';
import type { LinkProfile, LinkResult } from '../../lib/planner/types';

const props = defineProps<{
  profile: LinkProfile;
  link: LinkResult;
  labels: { gateway: string; node: string; distance: string; height: string; title: string };
  format: (value: number, digits?: number) => string;
}>();

const W = 720;
const H = 220;
const PAD = { l: 44, r: 12, t: 12, b: 26 };
const MAX_POINTS = 480;

const view = computed(() => {
  const p = props.profile;
  const n = p.d.length;
  const stride = Math.max(1, Math.ceil(n / MAX_POINTS));
  const total = p.d[n - 1] || 1;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    low = Math.min(low, p.ground[i]);
    high = Math.max(high, p.top[i], p.line[i]);
  }
  const span = Math.max(high - low, 10);
  low -= span * 0.06;
  high += span * 0.1;
  const x = (d: number): number => PAD.l + (d / total) * (W - PAD.l - PAD.r);
  const y = (h: number): number => PAD.t + (1 - (h - low) / (high - low)) * (H - PAD.t - PAD.b);

  // Within each stride keep the highest point, so a thin tall building is not skipped.
  const index: number[] = [];
  for (let i = 0; i < n; i += stride) {
    let best = i;
    for (let j = i; j < Math.min(n, i + stride); j++) if (p.top[j] > p.top[best]) best = j;
    index.push(best);
  }
  if (index[index.length - 1] !== n - 1) index.push(n - 1);

  const base = y(low);
  const area = (values: Float32Array): string =>
    `M${x(0)},${base} ` +
    index.map((i) => `L${x(p.d[i]).toFixed(1)},${y(values[i]).toFixed(1)}`).join(' ') +
    ` L${x(total)},${base} Z`;
  const line = (value: (i: number) => number): string =>
    index
      .map((i, k) => `${k ? 'L' : 'M'}${x(p.d[i]).toFixed(1)},${y(value(i)).toFixed(1)}`)
      .join(' ');

  const ticksY = [0, 0.25, 0.5, 0.75, 1].map((f) => low + f * (high - low));
  const ticksX = [0, 0.25, 0.5, 0.75, 1].map((f) => f * total);
  const worstIndex = (() => {
    let best = 0;
    for (let i = 0; i < n; i++)
      if (Math.abs(p.d[i] - props.link.worstAtM) < Math.abs(p.d[best] - props.link.worstAtM))
        best = i;
    return best;
  })();

  return {
    total,
    base,
    ground: area(p.ground),
    buildings: area(p.top),
    sight: line((i) => p.line[i]),
    zone: line((i) => p.line[i] - 0.6 * p.fresnel[i]),
    ticksY: ticksY.map((h) => ({ y: y(h), label: props.format(h, 0) })),
    ticksX: ticksX.map((d) => ({
      x: x(d),
      label: d >= 1000 ? `${props.format(d / 1000, 1)} km` : `${props.format(d, 0)} m`,
    })),
    start: { x: x(0), y: y(p.line[0]) },
    end: { x: x(total), y: y(p.line[n - 1]) },
    worst: { x: x(p.d[worstIndex]), y: y(p.top[worstIndex]) },
  };
});

const lineColor = computed(
  () => ({ clear: '#1f9d55', partial: '#d98a00', blocked: '#d23b34' })[props.link.sight],
);
</script>

<template>
  <figure class="m-0" dir="ltr">
    <svg
      :viewBox="`0 0 ${W} ${H}`"
      class="block h-auto w-full"
      role="img"
      :aria-label="labels.title"
      preserveAspectRatio="xMidYMid meet"
    >
      <g class="text-ink-3" font-size="10" fill="currentColor">
        <g v-for="tick in view.ticksY" :key="`y${tick.y}`">
          <line
            :x1="PAD.l"
            :x2="W - PAD.r"
            :y1="tick.y"
            :y2="tick.y"
            stroke="currentColor"
            stroke-opacity="0.18"
          />
          <text :x="PAD.l - 6" :y="tick.y + 3" text-anchor="end">{{ tick.label }}</text>
        </g>
        <text
          v-for="(tick, i) in view.ticksX"
          :key="`x${tick.x}`"
          :x="tick.x"
          :y="H - 8"
          :text-anchor="i === 0 ? 'start' : i === view.ticksX.length - 1 ? 'end' : 'middle'"
        >
          {{ tick.label }}
        </text>
      </g>

      <path :d="view.buildings" class="fill-ink-3" fill-opacity="0.55" />
      <path :d="view.ground" class="fill-[#8a6f4d] dark:fill-[#6b5a44]" />
      <path
        :d="view.zone"
        fill="none"
        :stroke="lineColor"
        stroke-width="1.2"
        stroke-dasharray="4 4"
        stroke-opacity="0.8"
      />
      <path :d="view.sight" fill="none" :stroke="lineColor" stroke-width="2" />

      <circle
        v-if="link.sight !== 'clear'"
        :cx="view.worst.x"
        :cy="view.worst.y"
        r="5"
        fill="none"
        stroke="#d23b34"
        stroke-width="2"
      />
      <g class="fill-ink text-ink" font-size="11" font-weight="600">
        <rect :x="view.start.x - 5" :y="view.start.y - 5" width="10" height="10" rx="2" />
        <circle :cx="view.end.x" :cy="view.end.y" r="5" :fill="lineColor" />
        <text :x="view.start.x + 9" :y="Math.max(11, view.start.y - 8)" fill="currentColor">
          {{ labels.gateway }}
        </text>
        <text
          :x="view.end.x - 9"
          :y="Math.max(11, view.end.y - 8)"
          text-anchor="end"
          fill="currentColor"
        >
          {{ labels.node }}
        </text>
      </g>
    </svg>
  </figure>
</template>
