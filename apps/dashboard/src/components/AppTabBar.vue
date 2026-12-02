<script setup lang="ts">
/**
 * Primary navigation on phones: a bar within thumb reach.
 *
 * Inside Atri Air it carries the air pages. On the platform pages (shown only in
 * the installed app) it carries the networks: Air, and Water and Power marked as
 * coming soon.
 */
import { useLocale } from '../composables/useLocale';
import { NAV_ITEMS } from '../router';
import AppIcon, { type IconName } from './AppIcon.vue';

defineProps<{ section: 'air' | 'platform' }>();

const { t } = useLocale();

const NETWORKS: { name?: string; label: string; icon: IconName }[] = [
  { name: 'home', label: 'nav.home', icon: 'home' },
  { name: 'air', label: 'nav.air', icon: 'air' },
  { label: 'nav.water', icon: 'water' },
  { label: 'nav.power', icon: 'power' },
];
</script>

<template>
  <!--
    The home indicator needs only part of the safe area below it; the full inset
    left a visible gap under the buttons, so the bar keeps a smaller share of it.
  -->
  <nav
    class="app-chrome fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[max(0.25rem,calc(env(safe-area-inset-bottom)-0.875rem))] backdrop-blur-md md:hidden"
    :aria-label="t('nav.main')"
  >
    <ul class="mx-auto flex max-w-lg">
      <template v-if="section === 'air'">
        <li v-for="item in NAV_ITEMS" :key="item.name" class="min-w-0 flex-1">
          <RouterLink
            :to="{ name: item.name }"
            class="flex h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] leading-none text-ink-3"
            active-class="!text-brand font-medium"
          >
            <AppIcon :name="item.icon" class="text-lg" />
            <span class="max-w-full truncate px-0.5">{{ t(item.label) }}</span>
          </RouterLink>
        </li>
      </template>
      <template v-else>
        <li v-for="item in NETWORKS" :key="item.label" class="min-w-0 flex-1">
          <RouterLink
            v-if="item.name"
            :to="{ name: item.name }"
            class="flex h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] leading-none text-ink-3"
            exact-active-class="!text-brand font-medium"
          >
            <AppIcon :name="item.icon" class="text-lg" />
            <span class="max-w-full truncate px-0.5">{{ t(item.label) }}</span>
          </RouterLink>
          <span
            v-else
            class="flex h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] leading-none text-ink-3/60"
            aria-disabled="true"
          >
            <AppIcon :name="item.icon" class="text-lg" />
            <span class="max-w-full truncate px-0.5">
              {{ t(item.label) }}
              <span class="text-[0.5625rem] tracking-wide uppercase">· {{ t('nav.soon') }}</span>
            </span>
          </span>
        </li>
      </template>
    </ul>
  </nav>
</template>
