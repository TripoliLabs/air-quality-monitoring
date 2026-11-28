<script setup lang="ts">
/**
 * A new version has been deployed and is waiting. Someone with nothing under way
 * never hears of it: it is loaded at once if they have only just opened the app,
 * and otherwise the next time they look away from it. Someone who has typed
 * something (a search, the download form) is asked instead, so the page is never
 * reloaded under their hands.
 */
import { onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import { useRoute } from 'vue-router';
import { useLocale } from '../composables/useLocale';
import { usePwa } from '../composables/usePwa';

defineProps<{
  /** The phone tab bar is on screen: sit above it. */
  aboveTabBar: boolean;
}>();

const { t } = useLocale();
const { needRefresh, update, postpone } = usePwa();
const route = useRoute();

/** Something has been typed or chosen on this page. */
const typed = ref(false);
/** The screen has been touched, or a key pressed, since the app opened. */
const touched = ref(false);
const hidden = ref(document.hidden);

watch(
  () => route.path,
  () => (typed.value = false),
);

let updating = false;
watchEffect(() => {
  if (updating || !needRefresh.value || typed.value) return;
  // Once they have started reading, the page is not reloaded in front of them.
  if (touched.value && !hidden.value) return;
  updating = true;
  void update();
});

const onInput = (): void => {
  typed.value = true;
};
const onTouch = (): void => {
  touched.value = true;
};
const onVisibility = (): void => {
  hidden.value = document.hidden;
};

onMounted(() => {
  document.addEventListener('input', onInput, true);
  document.addEventListener('change', onInput, true);
  document.addEventListener('pointerdown', onTouch, true);
  document.addEventListener('keydown', onTouch, true);
  document.addEventListener('visibilitychange', onVisibility);
});
onBeforeUnmount(() => {
  document.removeEventListener('input', onInput, true);
  document.removeEventListener('change', onInput, true);
  document.removeEventListener('pointerdown', onTouch, true);
  document.removeEventListener('keydown', onTouch, true);
  document.removeEventListener('visibilitychange', onVisibility);
});
</script>

<template>
  <div
    v-if="needRefresh && typed"
    class="floating z-50 flex items-center gap-3 rounded-panel border bg-raised py-2.5 ps-4 pe-2.5 text-sm shadow-lg"
    :class="{ 'above-tab-bar': aboveTabBar }"
    role="status"
  >
    <span class="min-w-0 flex-1">{{ t('app.updateReady') }}</span>
    <button type="button" class="btn btn-primary min-h-9 px-3" @click="update()">
      {{ t('app.updateNow') }}
    </button>
    <button type="button" class="btn min-h-9 px-2 text-ink-2 hover:text-ink" @click="postpone()">
      {{ t('app.updateLater') }}
    </button>
  </div>
</template>
