<script setup lang="ts">
import { useLocale } from '../composables/useLocale';
import { usePwa } from '../composables/usePwa';
import { config } from '../lib/config';
import { setDemo } from '../lib/demo';
import { NAV_ITEMS } from '../router';
import AppIcon from './AppIcon.vue';
import BrandMark from './BrandMark.vue';

const { t } = useLocale();
const { canInstall, install } = usePwa();
const REPO = 'https://github.com/TripoliLabs/atrigrid';
</script>

<template>
  <footer class="mt-16 border-t border-line">
    <div class="shell flex flex-col gap-8 py-10 md:flex-row md:items-start md:justify-between">
      <div class="max-w-sm">
        <div class="flex items-center gap-2.5">
          <BrandMark :size="26" />
          <span class="font-semibold">{{ t('app.name') }}</span>
        </div>
        <p class="mt-3 text-sm text-ink-2">{{ t('footer.tagline') }}</p>
        <p class="mt-1 text-sm text-ink-3">{{ t('footer.by') }}</p>
      </div>

      <nav :aria-label="t('nav.main')">
        <ul class="grid grid-cols-2 gap-x-10 gap-y-2 text-sm text-ink-2 sm:grid-cols-3">
          <li>
            <RouterLink :to="{ name: 'home' }" class="hover:text-ink">{{
              t('nav.mission')
            }}</RouterLink>
          </li>
          <li>
            <RouterLink :to="{ name: 'air' }" class="hover:text-ink">{{
              t('nav.airFull')
            }}</RouterLink>
          </li>
          <li v-for="item in NAV_ITEMS" :key="item.name">
            <RouterLink :to="{ name: item.name }" class="hover:text-ink">{{
              t(item.label)
            }}</RouterLink>
          </li>
          <li>
            <a
              :href="REPO"
              target="_blank"
              rel="noopener"
              class="inline-flex items-center gap-1 hover:text-ink"
            >
              {{ t('footer.source') }}
              <AppIcon name="external" class="text-xs" />
            </a>
          </li>
          <li>
            <button type="button" class="text-start hover:text-ink" @click="setDemo(!config.demo)">
              {{ config.demo ? t('demo.leave') : t('demo.open') }}
            </button>
          </li>
          <li v-if="canInstall">
            <button
              type="button"
              class="inline-flex items-center gap-1 hover:text-ink"
              @click="install()"
            >
              {{ t('install.title') }}
              <AppIcon name="download" class="text-xs" />
            </button>
          </li>
        </ul>
      </nav>
    </div>
    <div
      class="shell flex flex-col gap-1 pb-[calc(2rem+env(safe-area-inset-bottom))] text-xs text-ink-3 sm:flex-row sm:justify-between"
    >
      <span>{{ t('footer.license') }}</span>
      <span>{{ t('footer.mapCredit') }}</span>
    </div>
  </footer>
</template>
