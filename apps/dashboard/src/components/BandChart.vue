<script setup lang="ts">
/**
 * The 863–870 MHz band as Lebanon's TRA divides it (TRATS013), with the eight
 * uplink channels and the gateway's reply channel from edge/chirpstack's
 * EU868 config. Frequencies always read left to right, so it stays LTR in Arabic.
 */
import { useLocale } from '../composables/useLocale';

const { t, n } = useLocale();

const LO = 863;
const HI = 870;
const at = (mhz: number): string => `${((mhz - LO) / (HI - LO)) * 100}%`;

const UPLINKS = [867.1, 867.3, 867.5, 867.7, 867.9, 868.1, 868.3, 868.5];
const REPLY = 869.525;
const HIGH = [869.4, 869.65] as const;
const AXIS = [863, 864, 865, 866, 867, 868, 869, 870];
</script>

<template>
  <figure :aria-label="t('mission.bandLabel')">
    <div dir="ltr" class="relative pt-8 pb-14">
      <!-- the band -->
      <div class="relative h-12 overflow-hidden rounded-lg border bg-surface">
        <span
          class="absolute inset-y-0 bg-brand/15"
          :style="{ left: at(HIGH[0]), width: `calc(${at(HIGH[1])} - ${at(HIGH[0])})` }"
        />
        <span
          class="absolute top-1/2 left-3 hidden -translate-y-1/2 text-sm text-ink-2 sm:block"
          dir="auto"
          >{{ t('mission.band.general') }}</span
        >
        <!-- uplink channels -->
        <span
          v-for="f in UPLINKS"
          :key="f"
          class="absolute inset-y-2 w-[3px] -translate-x-1/2 rounded-full bg-brand"
          :style="{ left: at(f) }"
        />
        <!-- gateway reply -->
        <span
          class="absolute inset-y-2 w-[3px] -translate-x-1/2 rounded-full bg-ink"
          :style="{ left: at(REPLY) }"
        />
      </div>

      <!-- labels: sensors above, gateway reply below, so they never collide -->
      <span
        class="absolute top-0 -translate-x-1/2 text-sm font-medium whitespace-nowrap text-brand"
        :style="{ left: at(867.8) }"
        dir="auto"
        >{{ t('mission.band.sensors') }}</span
      >
      <span class="absolute right-0 bottom-7 text-sm font-medium whitespace-nowrap" dir="auto">{{
        t('mission.band.reply')
      }}</span>

      <!-- axis -->
      <div class="absolute inset-x-0 bottom-0 h-5">
        <span
          v-for="f in AXIS"
          :key="f"
          class="num absolute text-xs text-ink-3"
          :class="f === LO ? '' : f === HI ? '-translate-x-full' : '-translate-x-1/2'"
          :style="{ left: at(f) }"
          >{{ n(f) }}</span
        >
      </div>
    </div>
    <figcaption class="mt-1 text-sm text-ink-3">{{ t('mission.band.unit') }}</figcaption>
  </figure>
</template>
