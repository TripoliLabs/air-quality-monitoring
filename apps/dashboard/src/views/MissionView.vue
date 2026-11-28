<script setup lang="ts">
/**
 * Atrigrid's home: what the grid is, where the name comes from, how it is
 * built, and what joins it after air. Atrigrid Air lives under /air.
 */
import '@fontsource/noto-sans-phoenician/400.css';
import { storeToRefs } from 'pinia';
import { computed } from 'vue';
import AppIcon from '../components/AppIcon.vue';
import GatewayScroll from '../components/GatewayScroll.vue';
import GridMap from '../components/GridMap.vue';
import LiveIndicator from '../components/LiveIndicator.vue';
import NodeScroll from '../components/NodeScroll.vue';
import { useAqi } from '../composables/useAqi';
import { useLocale } from '../composables/useLocale';
import { useAirStore } from '../stores/air';

const { t, n } = useLocale();
const aqi = useAqi();
const { city, ready } = storeToRefs(useAirStore());
const air = computed(() => aqi.category(city.value.aqi));

const REPO = 'https://github.com/TripoliLabs/air-quality-monitoring';
const WHITEPAPER = `${REPO}/blob/main/docs/whitepaper/atrigrid-white-paper.pdf`;

const principles = ['open', 'outages', 'city'] as const;
const layers = [
  { id: 'sensors', icon: 'signal' },
  { id: 'gateways', icon: 'network' },
  { id: 'platform', icon: 'data' },
] as const;
const roadmap = ['air', 'water', 'power', 'more'] as const;
const hardware = ['board', 'particles', 'climate', 'power', 'carrier'] as const;
</script>

<template>
  <div>
    <!-- 1. Hero: the city as a grid -->
    <section class="relative overflow-hidden border-b">
      <div
        class="shell grid grid-cols-1 items-center gap-10 py-12 sm:py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-14 lg:py-20"
      >
        <div>
          <p class="text-sm font-medium text-brand">{{ t('mission.kicker') }}</p>
          <h1
            class="mt-3 text-[clamp(2.25rem,1.3rem+4.4vw,4.75rem)] leading-[1.04] font-semibold tracking-[-0.035em]"
          >
            {{ t('mission.heroTitle') }}
          </h1>
          <p class="mt-6 max-w-xl text-lg text-ink-2 sm:text-xl">{{ t('mission.heroLede') }}</p>
          <div class="mt-8 flex flex-wrap gap-3">
            <RouterLink :to="{ name: 'air' }" class="btn btn-primary min-h-12 px-6 text-base">
              {{ t('mission.ctaAir') }}
              <AppIcon name="chevron" directional />
            </RouterLink>
            <a href="#how" class="btn btn-quiet min-h-12 px-6 text-base">{{
              t('mission.ctaHow')
            }}</a>
          </div>
        </div>
        <figure>
          <GridMap :label="t('mission.mapLabel')" />
          <figcaption class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink-3">
            <span class="inline-flex items-center gap-2"
              ><span class="size-2.5 rounded-full bg-brand" />{{ t('mission.mapSensor') }}</span
            >
            <span class="inline-flex items-center gap-2"
              ><span class="size-2.5 rounded-[3px] bg-ink" />{{ t('mission.mapGateway') }}</span
            >
            <span>{{ t('mission.mapNote') }}</span>
          </figcaption>
        </figure>
      </div>
    </section>

    <!-- 2. The name: Atri + grid -->
    <section aria-labelledby="name-title" class="shell py-16 sm:py-24">
      <h2
        id="name-title"
        class="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-semibold tracking-[-0.02em]"
      >
        {{ t('mission.nameTitle') }}
      </h2>
      <p class="mt-3 max-w-2xl text-lg text-ink-2">{{ t('mission.nameLede') }}</p>

      <div
        class="mt-10 grid grid-cols-1 items-stretch gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-6"
      >
        <article class="panel flex flex-col p-6 sm:p-8">
          <p
            class="phoenician text-[clamp(3.5rem,2.5rem+4vw,6rem)] leading-none text-brand"
            dir="rtl"
            lang="phn"
            aria-hidden="true"
          >
            𐤀𐤕𐤓
          </p>
          <p class="mt-2 text-sm text-ink-3" dir="ltr">{{ t('mission.atriLetters') }}</p>
          <h3 class="mt-6 text-2xl font-semibold">{{ t('mission.atriTitle') }}</h3>
          <p class="mt-2 text-ink-2">{{ t('mission.atriBody') }}</p>
        </article>

        <div
          class="flex items-center justify-center text-4xl font-light text-ink-3"
          aria-hidden="true"
        >
          +
        </div>

        <article class="panel flex flex-col p-6 sm:p-8">
          <svg
            viewBox="0 0 168 60"
            class="h-[clamp(3.5rem,2.5rem+4vw,6rem)] w-auto self-start"
            aria-hidden="true"
          >
            <g class="fill-ink-3" opacity="0.5">
              <template v-for="row in 4" :key="row">
                <circle
                  v-for="col in 12"
                  :key="col"
                  :cx="6 + (col - 1) * 14"
                  :cy="6 + (row - 1) * 16"
                  r="2.4"
                />
              </template>
            </g>
            <g class="stroke-brand" stroke-width="2" fill="none">
              <path d="M20 22 L62 38 L104 6 L146 38" />
            </g>
            <g class="fill-brand">
              <circle cx="20" cy="22" r="5" />
              <circle cx="62" cy="38" r="5" />
              <circle cx="104" cy="6" r="5" />
              <circle cx="146" cy="38" r="5" />
            </g>
          </svg>
          <p class="mt-2 text-sm text-ink-3">{{ t('mission.gridSub') }}</p>
          <h3 class="mt-6 text-2xl font-semibold">{{ t('mission.gridTitle') }}</h3>
          <p class="mt-2 text-ink-2">{{ t('mission.gridBody') }}</p>
        </article>
      </div>
    </section>

    <!-- 3. Why -->
    <section aria-labelledby="why-title" class="border-y bg-sunken/60">
      <div
        class="shell grid grid-cols-1 gap-10 py-16 sm:py-24 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16"
      >
        <div>
          <h2
            id="why-title"
            class="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-semibold tracking-[-0.02em]"
          >
            {{ t('mission.whyTitle') }}
          </h2>
          <p class="mt-5 max-w-prose text-lg">{{ t('mission.whyBody') }}</p>
        </div>
        <ul class="divide-y divide-line">
          <li v-for="id in principles" :key="id" class="py-4 first:pt-0">
            <h3 class="font-semibold">{{ t(`mission.principles.${id}.title`) }}</h3>
            <p class="mt-1 text-[0.9375rem] text-ink-2">{{ t(`mission.principles.${id}.body`) }}</p>
          </li>
        </ul>
      </div>
    </section>

    <!-- 4. How the grid is built -->
    <section id="how" aria-labelledby="how-title" class="shell scroll-mt-20 pt-16 sm:pt-24">
      <h2
        id="how-title"
        class="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-semibold tracking-[-0.02em]"
      >
        {{ t('mission.howTitle') }}
      </h2>
      <p class="mt-3 max-w-2xl text-lg text-ink-2">{{ t('mission.howLede') }}</p>
      <ol class="relative mt-10 grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
        <li v-for="(layer, i) in layers" :key="layer.id" class="panel relative p-6">
          <div class="flex items-center gap-3">
            <span
              class="flex size-10 items-center justify-center rounded-full bg-brand text-on-brand"
            >
              <AppIcon :name="layer.icon" />
            </span>
            <span class="num text-sm text-ink-3">{{ n(i + 1) }} / {{ n(3) }}</span>
          </div>
          <h3 class="mt-4 text-xl font-semibold">{{ t(`mission.layers.${layer.id}.title`) }}</h3>
          <p class="mt-1.5 text-[0.9375rem] text-ink-2">
            {{ t(`mission.layers.${layer.id}.body`) }}
          </p>
        </li>
      </ol>
    </section>

    <section id="node" aria-labelledby="hardware-title" class="shell pt-16 sm:pt-20">
      <NodeScroll />
      <div class="mt-10 grid grid-cols-1 gap-x-12 gap-y-6 lg:grid-cols-2">
        <p class="max-w-prose">{{ t('about.hardwareIntro') }}</p>
        <div>
          <ul class="divide-y divide-line">
            <li v-for="part in hardware" :key="part" class="py-3 text-[0.9375rem]">
              {{ t(`about.hardware.${part}`) }}
            </li>
          </ul>
        </div>
      </div>
    </section>

    <section id="gateway" aria-labelledby="gateway-title" class="shell pt-16 sm:pt-20">
      <GatewayScroll />
      <div class="mt-10 grid grid-cols-1 gap-x-12 gap-y-6 lg:grid-cols-2">
        <p class="max-w-prose">{{ t('about.gateway.intro') }}</p>
        <ul class="divide-y divide-line">
          <li
            v-for="spec in ['size', 'radio', 'backhaul']"
            :key="spec"
            class="py-3 text-[0.9375rem]"
          >
            {{ t(`about.gateway.specs.${spec}`) }}
          </li>
        </ul>
      </div>
    </section>

    <!-- 5. Roadmap -->
    <section id="roadmap" aria-labelledby="roadmap-title" class="shell scroll-mt-20 py-16 sm:py-24">
      <h2
        id="roadmap-title"
        class="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-semibold tracking-[-0.02em]"
      >
        {{ t('mission.roadmapTitle') }}
      </h2>
      <p class="mt-3 max-w-2xl text-lg text-ink-2">{{ t('mission.roadmapLede') }}</p>

      <ol class="relative mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <!-- the grid line the stages sit on -->
        <span
          class="absolute inset-x-0 top-[0.6875rem] hidden h-px bg-line lg:block"
          aria-hidden="true"
        />
        <li v-for="id in roadmap" :key="id" class="relative">
          <span
            class="relative z-10 block size-[1.375rem] rounded-full border-4 border-bg"
            :class="id === 'air' ? 'bg-brand' : 'bg-line'"
            aria-hidden="true"
          />
          <div
            class="mt-4 h-[calc(100%-2.375rem)] rounded-panel border p-5"
            :class="id === 'air' ? 'border-brand bg-surface' : 'bg-surface/60'"
          >
            <span
              class="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium"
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
              <RouterLink :to="{ name: 'air' }" class="btn btn-primary mt-4 w-full">
                {{ t('mission.openAir') }}
                <AppIcon name="chevron" directional />
              </RouterLink>
            </template>
          </div>
        </li>
      </ol>
    </section>

    <!-- 6. Build it with us -->
    <section aria-labelledby="join-title" class="shell pb-8">
      <div
        class="panel flex flex-col gap-6 p-6 sm:p-10 lg:flex-row lg:items-center lg:justify-between"
      >
        <div class="max-w-xl">
          <h2 id="join-title" class="text-2xl font-semibold sm:text-3xl">
            {{ t('mission.joinTitle') }}
          </h2>
          <p class="mt-2 text-ink-2">{{ t('mission.joinBody') }}</p>
        </div>
        <div class="flex flex-wrap gap-3">
          <a :href="REPO" target="_blank" rel="noopener" class="btn btn-primary">
            {{ t('about.github') }}
            <AppIcon name="external" />
          </a>
          <a :href="WHITEPAPER" target="_blank" rel="noopener" class="btn btn-quiet">
            {{ t('about.whitepaper') }}
            <AppIcon name="external" />
          </a>
          <RouterLink :to="{ name: 'data' }" class="btn btn-quiet">{{
            t('data.title')
          }}</RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.phoenician {
  font-family: 'Noto Sans Phoenician', serif;
}
</style>
