<script setup lang="ts">
/**
 * Atrigrid and the networks that share it: Atri Air (live, links into the air
 * dashboard), then water, power and more. A vertical tree on narrow screens,
 * a root over four branches on wide ones. The branches grow in once on scroll.
 */
import { storeToRefs } from 'pinia';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useAqi } from '../composables/useAqi';
import { useLocale } from '../composables/useLocale';
import { useAirStore } from '../stores/air';
import AppIcon from './AppIcon.vue';
import LiveIndicator from './LiveIndicator.vue';

const { t, n } = useLocale();
const aqi = useAqi();
const { city, ready } = storeToRefs(useAirStore());
const air = computed(() => aqi.category(city.value.aqi));

const BRANCHES = ['air', 'water', 'power', 'more'] as const;

const root = ref<HTMLElement | null>(null);
let cleanup: (() => void) | null = null;

onMounted(async () => {
  if (!root.value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const [{ gsap }, { ScrollTrigger }] = await Promise.all([
    import('gsap'),
    import('gsap/ScrollTrigger'),
  ]);
  gsap.registerPlugin(ScrollTrigger);
  const el = root.value;
  if (!el) return;
  const ctx = gsap.context(() => {
    gsap
      .timeline({ scrollTrigger: { trigger: el, start: 'top 80%', once: true } })
      .from('[data-root]', { autoAlpha: 0, y: 16, duration: 0.5, ease: 'power2.out' })
      .from(
        '[data-branch]',
        { autoAlpha: 0, y: 28, duration: 0.6, ease: 'power3.out', stagger: 0.12 },
        '-=0.15',
      );
  }, el);
  cleanup = () => ctx.revert();
});

onBeforeUnmount(() => cleanup?.());
</script>

<template>
  <div ref="root">
    <div class="flex lg:justify-center">
      <div
        data-root
        class="inline-flex items-center gap-4 rounded-panel border bg-surface p-4 pe-6"
      >
        <svg viewBox="0 0 40 40" class="size-11 shrink-0" aria-hidden="true">
          <g class="fill-ink-3" opacity="0.45">
            <template v-for="r in 3" :key="r">
              <circle v-for="c in 3" :key="c" :cx="8 + (c - 1) * 12" :cy="8 + (r - 1) * 12" r="2" />
            </template>
          </g>
          <path d="M8 20 L20 8 L32 20 L20 32" class="stroke-brand" stroke-width="2" fill="none" />
          <g class="fill-brand">
            <circle cx="8" cy="20" r="3.4" />
            <circle cx="20" cy="8" r="3.4" />
            <circle cx="32" cy="20" r="3.4" />
            <circle cx="20" cy="32" r="3.4" />
          </g>
        </svg>
        <div>
          <p class="text-xl font-semibold">{{ t('mission.roadmapRoot') }}</p>
          <p class="text-sm text-ink-2">{{ t('mission.roadmapRootBody') }}</p>
        </div>
      </div>
    </div>

    <ol class="tree">
      <li
        v-for="id in BRANCHES"
        :key="id"
        data-branch
        class="branch"
        :class="{ live: id === 'air' }"
      >
        <span class="stub" aria-hidden="true" />
        <div
          class="flex h-full flex-col rounded-panel border p-5"
          :class="id === 'air' ? 'border-brand bg-surface shadow-sm' : 'bg-surface/60'"
        >
          <span
            class="self-start rounded-full px-2.5 py-0.5 text-xs font-medium"
            :class="id === 'air' ? 'bg-brand text-on-brand' : 'bg-sunken text-ink-2'"
            >{{ t(`mission.roadmap.${id}.tag`) }}</span
          >
          <h3 class="mt-3 text-xl font-semibold">{{ t(`mission.roadmap.${id}.title`) }}</h3>
          <p class="mt-1.5 text-[0.9375rem] text-ink-2">{{ t(`mission.roadmap.${id}.body`) }}</p>
          <template v-if="id === 'air'">
            <p v-if="ready && air" class="mt-4 flex items-center gap-2 text-sm">
              <LiveIndicator />
              <span :style="{ color: aqi.text(city.aqi) }" class="font-medium">{{
                t(`aqi.names.${air.id}`)
              }}</span>
              <span class="num text-ink-3">AQI {{ n(city.aqi ?? 0) }}</span>
            </p>
            <RouterLink :to="{ name: 'air' }" class="btn btn-primary mt-auto w-full">
              {{ t('mission.openAir') }}
              <AppIcon name="chevron" directional />
            </RouterLink>
          </template>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
/* Narrow: a trunk down the start edge, a stub out to each card. */
.tree {
  --stub-y: 2.6rem;
  margin-inline-start: 1.375rem;
}
.branch {
  position: relative;
  padding-block-start: 1rem;
  padding-inline-start: 1.75rem;
}
.branch::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  width: 1px;
  background: var(--color-line);
}
.branch:last-child::before {
  inset-block-end: auto;
  height: calc(1rem + var(--stub-y));
}
.stub {
  position: absolute;
  inset-block-start: calc(1rem + var(--stub-y));
  inset-inline-start: 0;
  width: 1.75rem;
  height: 1px;
  background: var(--color-line);
}
.live::before,
.live .stub {
  background: var(--color-brand);
  height: 2px;
}
.live::before {
  width: 2px;
  height: auto;
}

.branch:first-child.live::before {
  inset-block-end: 0;
}

.branch > div {
  margin-block-start: 0;
}
.branch .btn {
  margin-block-start: 1rem;
}

/* Wide: the root's stem, a bus across, a stub down to each of four cards. */
@media (min-width: 64rem) {
  .tree {
    position: relative;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1.5rem;
    margin-inline-start: 0;
    padding-block-start: 3rem;
  }
  .tree::before {
    content: '';
    position: absolute;
    inset-block-start: 0;
    inset-inline-start: 50%;
    width: 1px;
    height: 1.5rem;
    background: var(--color-line);
  }
  .branch {
    padding: 0;
  }
  .branch::before,
  .live::before {
    inset-block: -1.5rem auto;
    inset-inline: -0.75rem;
    width: auto;
    height: 1px;
    background: var(--color-line);
  }
  .branch:first-child::before {
    inset-inline-start: 50%;
  }
  .branch:last-child::before {
    inset-inline-end: 50%;
    height: 1px;
  }
  .stub,
  .live .stub {
    inset-block-start: -1.5rem;
    inset-inline-start: 50%;
    width: 1px;
    height: 1.5rem;
  }
  .live .stub {
    width: 2px;
  }
}
</style>
