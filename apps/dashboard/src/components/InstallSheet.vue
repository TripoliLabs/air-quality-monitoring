<script setup lang="ts">
/**
 * Where to tap to put Atrigrid on the home screen, for browsers that cannot install
 * a page by themselves (every browser on an iPhone, Firefox on Android). The steps
 * come from lib/install-guide.ts for the browser in hand.
 */
import { ref, watch } from 'vue';
import { useLocale } from '../composables/useLocale';
import { usePwa } from '../composables/usePwa';
import AppIcon from './AppIcon.vue';
import BrandMark from './BrandMark.vue';

const { t, n } = useLocale();
const { sheetOpen, guide } = usePwa();

const dialog = ref<HTMLDialogElement | null>(null);
const copied = ref(false);

watch(sheetOpen, (open) => {
  const el = dialog.value;
  if (!el) return;
  if (open && !el.open) el.showModal();
  if (!open && el.open) el.close();
});

async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(location.href);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2500);
  } catch {
    // Some in-app browsers refuse the clipboard; the address bar still has the link.
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="sheet m-auto mb-0 w-full max-w-md rounded-t-sky border bg-surface p-0 text-ink sm:mb-auto sm:rounded-sky"
    aria-labelledby="install-sheet-title"
    @close="sheetOpen = false"
    @click.self="sheetOpen = false"
  >
    <div class="p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:p-6">
      <div class="flex items-start gap-3">
        <BrandMark :size="44" class="shrink-0" />
        <div class="min-w-0 flex-1">
          <h2 id="install-sheet-title" class="text-lg leading-tight font-semibold">
            {{ t('install.sheetTitle') }}
          </h2>
          <p class="mt-1 text-sm text-ink-2">{{ t('install.sheetBody') }}</p>
        </div>
        <button
          type="button"
          class="-me-2 -mt-2 flex size-10 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-sunken hover:text-ink"
          :aria-label="t('states.close')"
          @click="sheetOpen = false"
        >
          <AppIcon name="close" />
        </button>
      </div>

      <ol v-if="guide" class="mt-5 space-y-3">
        <li v-for="(step, i) in guide.steps" :key="step" class="flex gap-3">
          <span
            class="num flex size-7 shrink-0 items-center justify-center rounded-full bg-sunken text-sm font-medium text-brand"
            aria-hidden="true"
            >{{ n(i + 1) }}</span
          >
          <p class="pt-0.5 text-[0.9375rem] leading-snug">{{ t(`install.steps.${step}`) }}</p>
        </li>
      </ol>

      <button
        v-if="guide?.escape"
        type="button"
        class="btn btn-quiet mt-5 w-full"
        @click="copyLink"
      >
        <AppIcon :name="copied ? 'check' : 'external'" />
        {{ copied ? t('install.copied') : t('install.copyLink') }}
      </button>
      <button
        type="button"
        class="btn btn-primary mt-3 w-full"
        autofocus
        @click="sheetOpen = false"
      >
        {{ t('install.gotIt') }}
      </button>
    </div>
  </dialog>
</template>
