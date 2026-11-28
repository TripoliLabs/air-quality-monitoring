<script setup lang="ts">
/** The Dragino DLOS8N gateway opening into its parts. Drawn from Dragino's enclosure
 * drawings; the inside is not published, so it is not drawn. */
import track from '../assets/gateway/labels.json';
import { wantsHighRes } from '../composables/useImageQuality';
import { useLocale } from '../composables/useLocale';
import ExplodeScroll from './ExplodeScroll.vue';

const { t } = useLocale();

const urls = (set: Record<string, string>): string[] =>
  Object.entries(set)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, url]) => url);
// Two sets: 600 px wide, and twice that for sharp screens on a good connection.
const LOW = urls(
  import.meta.glob<string>('../assets/gateway/lo/g_*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
);
const HIGH = urls(
  import.meta.glob<string>('../assets/gateway/hi/g_*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
);
// The picture is at most 42rem wide.
const FRAMES = wantsHighRes(Math.min(window.innerWidth, 672), 600) ? HIGH : LOW;
</script>

<template>
  <ExplodeScroll
    :frames="FRAMES"
    :track="track"
    :sides="{ antenna: 'l', body: 'l', cables: 'l', leds: 'r', mount: 'r' }"
    messages="about.gateway"
    :steps="['roof', 'inside', 'power']"
    :title="t('about.gateway.title')"
    title-id="gateway-title"
    :aspect="0.75"
  />
</template>
