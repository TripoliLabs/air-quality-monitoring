<script setup lang="ts">
/** The sensor box opening into its parts (frames from hardware/render/node.py). */
import track from '../assets/node/labels.json';
import { wantsHighRes } from '../composables/useImageQuality';
import { useLocale } from '../composables/useLocale';
import ExplodeScroll from './ExplodeScroll.vue';

const { t } = useLocale();

const urls = (set: Record<string, string>): string[] =>
  Object.entries(set)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, url]) => url);
// Two sets: 800 px wide, and twice that for sharp screens on a good connection.
const LOW = urls(
  import.meta.glob<string>('../assets/node/lo/f_*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
);
const HIGH = urls(
  import.meta.glob<string>('../assets/node/hi/f_*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
);
// The picture is at most 42rem wide.
const FRAMES = wantsHighRes(Math.min(window.innerWidth, 672), 800) ? HIGH : LOW;
</script>

<template>
  <ExplodeScroll
    :frames="FRAMES"
    :track="track"
    :sides="{ panel: 'r', boost: 'l', pms: 'l', antenna: 'l', tbeam: 'r', bme: 'r' }"
    messages="about.node"
    :steps="['whole', 'top', 'bottom']"
    :title="t('about.hardwareTitle')"
    title-id="hardware-title"
    :aspect="1"
  />
</template>
