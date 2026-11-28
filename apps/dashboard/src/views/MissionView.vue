<script setup lang="ts">
/**
 * Atrigrid's home: what the grid is, where the name comes from, how it is
 * built, and what joins it after air. Atri Air lives under /air.
 */
import '@fontsource/noto-sans-phoenician/400.css';
// Served by the site itself (copied into the build), not fetched from GitHub.
import WHITEPAPER from '../../../../docs/whitepaper/atrigrid-white-paper.pdf?url';
import AppIcon from '../components/AppIcon.vue';
import GatewayScroll from '../components/GatewayScroll.vue';
import GridMap from '../components/GridMap.vue';
import NodeScroll from '../components/NodeScroll.vue';
import PlacesStory from '../components/PlacesStory.vue';
import MissionStatement from '../components/MissionStatement.vue';
import FamilyTree from '../components/FamilyTree.vue';
import BandChart from '../components/BandChart.vue';
import { ref } from 'vue';
import { useLocale } from '../composables/useLocale';

const { t, n } = useLocale();
/** Which stage of the hero map's build is playing (0 = not started). */
const mapStage = ref(0);

const REPO = 'https://github.com/TripoliLabs/atrigrid';

const principles = ['open', 'outages', 'city'] as const;
const layers = [
  { id: 'sensors', icon: 'signal' },
  { id: 'gateways', icon: 'network' },
  { id: 'platform', icon: 'data' },
] as const;
const law = ['band', 'power', 'airtime', 'approval'] as const;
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
          <GridMap :label="t('mission.mapLabel')" @stage="mapStage = $event" />
          <figcaption class="mt-4">
            <!-- one line per stage of the build, sharing a cell so nothing jumps -->
            <p class="grid min-h-12 font-medium" aria-live="polite">
              <span
                v-for="k in 3"
                :key="k"
                class="transition-[opacity,translate] duration-500 [grid-area:1/1]"
                :class="mapStage === k ? 'opacity-100' : 'invisible translate-y-1 opacity-0'"
                >{{ t(`mission.mapStages.s${k}`) }}</span
              >
            </p>
            <span class="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink-3">
              <span class="inline-flex items-center gap-2"
                ><span class="size-2.5 rounded-full bg-brand" />{{ t('mission.mapSensor') }}</span
              >
              <span class="inline-flex items-center gap-2"
                ><span class="size-2.5 rounded-[3px] bg-ink" />{{ t('mission.mapGateway') }}</span
              >
              <span class="inline-flex items-center gap-2"
                ><span
                  class="size-3 rounded-full border border-dashed border-brand/60 bg-brand/10"
                />{{ t('mission.mapCoverage') }}</span
              >
              <span>{{ t('mission.mapNote') }}</span>
            </span>
          </figcaption>
        </figure>
      </div>
    </section>

    <!-- The mission, in one statement -->
    <MissionStatement />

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
          <!-- Phoenician reads right to left, so the letters keep dir="rtl"; self-start
               puts the word at the card's start edge, like the mark in the card beside it. -->
          <p
            class="phoenician self-start text-[clamp(3.5rem,2.5rem+4vw,6rem)] leading-none text-brand"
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

    <!-- 3. How we build it: principles -->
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
        </div>
        <ul class="divide-y divide-line">
          <li v-for="id in principles" :key="id" class="py-4 first:pt-0">
            <h3 class="font-semibold">{{ t(`mission.principles.${id}.title`) }}</h3>
            <p class="mt-1 text-[0.9375rem] text-ink-2">{{ t(`mission.principles.${id}.body`) }}</p>
          </li>
        </ul>
      </div>
    </section>

    <!-- Where the sensors go: a scrubbed story of rendered scenes -->
    <section id="places" aria-labelledby="places-title" class="scroll-mt-20 pt-16 sm:pt-24">
      <div class="shell">
        <h2
          id="places-title"
          class="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-semibold tracking-[-0.02em]"
        >
          {{ t('mission.placesTitle') }}
        </h2>
        <p class="mt-3 max-w-2xl text-lg text-ink-2">{{ t('mission.placesLede') }}</p>
      </div>
      <div class="mt-10">
        <PlacesStory />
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

      <FamilyTree class="mt-12" />
    </section>

    <!-- Radio rules -->
    <section id="law" aria-labelledby="law-title" class="border-y bg-sunken/60">
      <div class="shell py-16 sm:py-24">
        <h2
          id="law-title"
          class="text-[clamp(1.75rem,1.3rem+1.8vw,2.75rem)] font-semibold tracking-[-0.02em]"
        >
          {{ t('mission.lawTitle') }}
        </h2>
        <p class="mt-3 max-w-2xl text-lg text-ink-2">{{ t('mission.lawLede') }}</p>
        <BandChart class="mt-10" />
        <ul class="mt-12 grid grid-cols-1 gap-x-12 gap-y-8 md:grid-cols-2">
          <li v-for="id in law" :key="id">
            <h3 class="font-semibold">{{ t(`mission.law.${id}.title`) }}</h3>
            <p class="mt-1 max-w-prose text-[0.9375rem] text-ink-2">
              {{ t(`mission.law.${id}.body`) }}
            </p>
          </li>
        </ul>
        <p class="mt-10 text-sm text-ink-3">{{ t('mission.lawSources') }}</p>
      </div>
    </section>

    <!-- 6. Build it with us -->
    <section aria-labelledby="join-title" class="shell pt-16 pb-8 sm:pt-24">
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
          <a :href="WHITEPAPER" download="atrigrid-white-paper.pdf" class="btn btn-quiet">
            {{ t('about.whitepaper') }}
            <AppIcon name="download" />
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
