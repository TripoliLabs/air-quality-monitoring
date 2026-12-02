<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppFooter from './components/AppFooter.vue';
import AppHeader from './components/AppHeader.vue';
import AppTabBar from './components/AppTabBar.vue';
import InstallCard from './components/InstallCard.vue';
import InstallSheet from './components/InstallSheet.vue';
import OfflineNotice from './components/OfflineNotice.vue';
import StateBlock from './components/StateBlock.vue';
import UpdateToast from './components/UpdateToast.vue';
import { useLocale } from './composables/useLocale';
import { usePwa } from './composables/usePwa';
import { config } from './lib/config';
import { setDemo } from './lib/demo';
import { applyTitle } from './router';
import { useAirStore } from './stores/air';

const { t, locale } = useLocale();
const route = useRoute();
const store = useAirStore();
const { installed } = usePwa();
/** The phone tab bar belongs to Atri Air; the platform pages don't need it. */
const inAir = computed(() => route.meta.section === 'air');
/**
 * In the installed app the platform pages get a bar too, for switching between
 * networks: there is no browser around it to go back with.
 */
const tabBar = computed((): 'air' | 'platform' | null => {
  if (inAir.value) return 'air';
  if (installed.value && route.meta.section === 'platform' && !route.meta.tool) return 'platform';
  return null;
});

// The tab title is text too: re-translate it when the language changes.
watch(locale, () => applyTitle(route.meta.title, t));

// One connection for the whole app: every page shows the same live picture.
onMounted(() => void store.start());
</script>

<template>
  <a
    href="#content"
    class="sr-only z-50 rounded-control bg-brand px-4 py-2 text-on-brand focus:not-sr-only focus:fixed focus:start-4 focus:top-4"
  >
    {{ t('app.skipToContent') }}
  </a>

  <div class="flex min-h-dvh flex-col">
    <!-- The demo a visitor asked for: always labelled, never dismissable. -->
    <div
      v-if="config.demo"
      class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-ink px-4 py-2 text-center text-sm text-bg"
      role="status"
    >
      <span :title="t('demo.hint')">
        <strong class="font-semibold">{{ t('demo.banner') }}</strong>
      </span>
      <button
        type="button"
        class="rounded-control px-2 py-0.5 font-medium underline underline-offset-2 hover:no-underline"
        @click="setDemo(false)"
      >
        {{ t('demo.leave') }}
      </button>
    </div>
    <!-- A development build on the local mock. -->
    <p
      v-else-if="store.source === 'mock'"
      class="bg-ink px-4 py-1.5 text-center text-xs text-bg"
      :title="t('connection.demoHint')"
    >
      {{ t('connection.demo') }} — {{ t('connection.demoHint') }}
    </p>
    <AppHeader />
    <OfflineNotice />

    <!-- Every page with the tab bar ends in the footer, which clears the bar itself. -->
    <main id="content" class="flex-1">
      <StateBlock
        v-if="route.meta.needsData && store.error && !store.ready"
        class="mt-10"
        icon="alert"
        tone="danger"
        :title="t('states.errorTitle')"
        :body="t('states.errorBody')"
      >
        <button type="button" class="btn btn-primary" @click="store.retry()">
          {{ t('states.retry') }}
        </button>
      </StateBlock>
      <RouterView v-else />
    </main>

    <AppFooter v-if="!route.meta.tool" class="md:pb-0" :class="tabBar ? 'pb-12' : ''" />
    <AppTabBar v-if="tabBar" :section="tabBar" />

    <InstallCard v-if="!route.meta.tool" :above-tab-bar="!!tabBar" />
    <UpdateToast :above-tab-bar="!!tabBar" />
    <InstallSheet />
  </div>
</template>
