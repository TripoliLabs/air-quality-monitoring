<script setup lang="ts">
/**
 * A one-time suggestion, on phones, to put Atrigrid on the home screen. It waits
 * until the reader has had a moment with the page (longer on a first visit), can be
 * closed, and once closed never comes back. The footer keeps a quiet link for later.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useLocale } from '../composables/useLocale';
import { usePwa } from '../composables/usePwa';
import AppIcon from './AppIcon.vue';
import BrandMark from './BrandMark.vue';

defineProps<{
  /** The phone tab bar is on screen: sit above it. */
  aboveTabBar: boolean;
}>();

const FIRST_VISIT_DELAY_MS = 20_000;
const RETURN_VISIT_DELAY_MS = 4_000;

const { t } = useLocale();
const { canInstall, dismissed, sheetOpen, needRefresh, visits, install, dismissInstall } = usePwa();

const waited = ref(false);
/** Phones and tablets: a desktop browser has its own install button in the address bar. */
const touch = ref(false);
const show = computed(
  () =>
    waited.value &&
    touch.value &&
    canInstall.value &&
    !dismissed.value &&
    !sheetOpen.value &&
    !needRefresh.value,
);

let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  touch.value = window.matchMedia('(pointer: coarse)').matches;
  timer = setTimeout(
    () => (waited.value = true),
    visits.value > 1 ? RETURN_VISIT_DELAY_MS : FIRST_VISIT_DELAY_MS,
  );
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <Transition name="rise">
    <aside
      v-if="show"
      class="floating z-40 flex items-center gap-3 rounded-panel border bg-raised p-3 shadow-lg"
      :class="{ 'above-tab-bar': aboveTabBar }"
      :aria-label="t('install.title')"
    >
      <BrandMark :size="40" class="shrink-0" />
      <div class="min-w-0 flex-1">
        <p class="text-sm leading-tight font-medium">{{ t('install.title') }}</p>
        <p class="mt-0.5 text-xs leading-snug text-ink-2">{{ t('install.pitch') }}</p>
      </div>
      <button type="button" class="btn btn-primary min-h-9 shrink-0 px-3" @click="install()">
        {{ t('install.action') }}
      </button>
      <button
        type="button"
        class="flex size-9 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-sunken hover:text-ink"
        :aria-label="t('install.dismiss')"
        @click="dismissInstall()"
      >
        <AppIcon name="close" />
      </button>
    </aside>
  </Transition>
</template>
