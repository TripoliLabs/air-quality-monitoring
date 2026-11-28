<script setup lang="ts">
/** A calm line under the header while the device has no connection. */
import { useLocale } from '../composables/useLocale';
import { usePwa } from '../composables/usePwa';

const { t } = useLocale();
const { online } = usePwa();
</script>

<template>
  <p
    v-if="!online"
    class="border-b border-line bg-sunken px-4 py-1.5 text-center text-xs text-ink-2"
    role="status"
  >
    {{ t('app.offline') }}
  </p>
</template>
