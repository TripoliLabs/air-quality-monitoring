<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useLocale } from '../composables/useLocale';
import { useTheme } from '../composables/usePrefs';
import { NAV_ITEMS, PLATFORM_NAV } from '../router';
import AppIcon from './AppIcon.vue';
import BrandMark from './BrandMark.vue';
import LiveIndicator from './LiveIndicator.vue';

const { t, locale, setLocale } = useLocale();
const { isDark, toggleTheme } = useTheme();
const route = useRoute();
/** Inside Atri Air the header carries the air pages; elsewhere, the platform's. */
const inAir = computed(() => route.meta.section === 'air');
</script>

<template>
  <header
    class="app-chrome sticky top-0 z-40 border-b border-line/70 bg-bg/85 pt-[env(safe-area-inset-top)] backdrop-blur-md supports-[backdrop-filter]:bg-bg/75"
  >
    <div class="shell flex h-14 items-center gap-3 sm:h-16 sm:gap-6 md:max-lg:gap-3">
      <RouterLink
        :to="{ name: 'home' }"
        class="flex items-center gap-2.5"
        :aria-label="t('nav.home')"
      >
        <BrandMark :size="30" />
        <span class="text-lg font-semibold tracking-tight">{{ t('app.name') }}</span>
      </RouterLink>
      <RouterLink
        v-if="inAir"
        :to="{ name: 'air' }"
        class="-ms-1 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-medium text-brand sm:-ms-3"
      >
        {{ t('nav.air') }}
      </RouterLink>

      <nav v-if="!inAir" class="hidden items-center gap-1 md:flex" :aria-label="t('nav.main')">
        <RouterLink
          v-for="item in PLATFORM_NAV"
          :key="item.label"
          :to="item.to"
          class="rounded-control px-3 py-2 text-sm text-ink-2 transition-colors hover:text-ink"
        >
          {{ t(item.label) }}
        </RouterLink>
      </nav>
      <nav v-else class="hidden items-center gap-1 md:flex" :aria-label="t('nav.main')">
        <RouterLink
          v-for="item in NAV_ITEMS"
          :key="item.name"
          :to="{ name: item.name }"
          class="rounded-control px-3 py-2 text-sm whitespace-nowrap text-ink-2 transition-colors hover:text-ink md:max-lg:px-2"
          active-class="!text-ink bg-sunken font-medium"
        >
          {{ t(item.label) }}
        </RouterLink>
      </nav>

      <div class="ms-auto flex items-center gap-1 sm:gap-2">
        <LiveIndicator v-if="inAir" class="me-1 hidden sm:flex" />
        <RouterLink
          v-else
          :to="{ name: 'air' }"
          class="btn btn-primary me-1 hidden min-h-10 sm:inline-flex"
        >
          {{ t('mission.ctaAir') }}
        </RouterLink>
        <button
          type="button"
          class="min-h-10 rounded-control px-3 text-sm font-medium transition-colors hover:bg-sunken"
          :lang="locale === 'en' ? 'ar' : 'en'"
          :aria-label="t('nav.switchLanguageLabel')"
          @click="setLocale(locale === 'en' ? 'ar' : 'en')"
        >
          {{ t('nav.switchLanguage') }}
        </button>
        <button
          type="button"
          class="flex size-10 items-center justify-center rounded-control transition-colors hover:bg-sunken"
          :aria-label="isDark ? t('nav.themeToLight') : t('nav.themeToDark')"
          :title="isDark ? t('nav.themeToLight') : t('nav.themeToDark')"
          @click="toggleTheme"
        >
          <AppIcon :name="isDark ? 'sun' : 'moon'" />
        </button>
      </div>
    </div>
  </header>
</template>
