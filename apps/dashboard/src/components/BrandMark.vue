<script setup lang="ts">
/**
 * The Atrigrid mark: a grid of points, three of them linked into a triangle.
 * The triangle is the "A" of Atri, the three cities of Tri-polis, and the three
 * gateways that together cover the city. Symmetric, so it needs no mirroring
 * in Arabic.
 */
defineProps<{ size?: number }>();

const STEP = [9, 16, 23];
const NODES = [
  [9, 23],
  [16, 9],
  [23, 23],
];
const isNode = (x: number, y: number): boolean => NODES.some(([a, b]) => a === x && b === y);
</script>

<template>
  <svg
    :width="size ?? 32"
    :height="size ?? 32"
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    class="shrink-0"
  >
    <rect width="32" height="32" rx="9" class="fill-brand" />
    <g class="fill-on-brand" opacity="0.42">
      <template v-for="y in STEP" :key="y">
        <circle v-for="x in STEP.filter((x) => !isNode(x, y))" :key="x" :cx="x" :cy="y" r="1.25" />
      </template>
    </g>
    <path d="M9 23 16 9l7 14Z" class="stroke-on-brand" stroke-width="2" stroke-linejoin="round" />
    <g class="fill-on-brand">
      <circle v-for="([x, y], i) in NODES" :key="i" :cx="x" :cy="y" r="2.9" />
    </g>
  </svg>
</template>
