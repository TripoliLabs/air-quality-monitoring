<script setup lang="ts">
import { computed } from 'vue';
import { useLocale } from '../composables/useLocale';
import { nodeIssues, shortGateway } from '../lib/node-health';
import type { SensorRow } from '../lib/stats';
import type { NodeHealth } from '../types';

const props = defineProps<{
  rows: SensorRow[];
  health: Record<string, NodeHealth>;
  now: number;
}>();

const { t, n, ago, sensorName } = useLocale();

interface Line {
  id: string;
  name: string;
  health?: NodeHealth;
  /** Which cells to mark: a value past its warning threshold. */
  warn: { signal: boolean; loss: boolean; restart: boolean };
}

// Retired nodes are not expected to report; nodes with a problem come first.
const lines = computed((): Line[] =>
  props.rows
    .filter((row) => row.status !== 'inactive')
    .map((row) => {
      const health = props.health[row.sensor.id];
      const kinds = new Set(
        nodeIssues(health, row.reading?.signalStrength, props.now).map((i) => i.kind),
      );
      return {
        id: row.sensor.id,
        name: sensorName(row.sensor),
        health,
        warn: {
          signal: kinds.has('signal'),
          loss: kinds.has('loss'),
          restart: kinds.has('restarts') || kinds.has('crash'),
        },
      };
    })
    .sort(
      (a, b) =>
        Number(Object.values(b.warn).some(Boolean)) - Number(Object.values(a.warn).some(Boolean)) ||
        a.name.localeCompare(b.name),
    ),
);

const reported = computed(() => lines.value.some((line) => line.health));

const signal = (h?: NodeHealth): string => (h?.rssi !== undefined ? `${n(h.rssi)} dBm` : '–');
const snr = (h?: NodeHealth): string =>
  h?.snr !== undefined ? t('network.snr', { snr: n(h.snr, 1) }) : '';
const restart = (h?: NodeHealth): string =>
  h?.resetReason && h.bootedAt !== undefined
    ? t('network.restartAgo', {
        reason: t(`network.reset.${h.resetReason}`),
        ago: ago(h.bootedAt, props.now),
      })
    : '–';
const loss = (h?: NodeHealth): string =>
  h?.lossPercent !== undefined ? `${n(h.lossPercent, 1)}%` : '–';
</script>

<template>
  <p v-if="!reported" class="py-2 text-sm text-ink-2">{{ t('network.healthNone') }}</p>

  <template v-else>
    <!-- Phone: one block per node -->
    <ul class="divide-y divide-line md:hidden">
      <li v-for="line in lines" :key="line.id">
        <RouterLink :to="{ name: 'sensor', params: { id: line.id } }" class="block py-3">
          <p class="truncate font-medium">{{ line.name }}</p>
          <dl class="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm">
            <dt class="text-ink-2">{{ t('network.column.signal') }}</dt>
            <dd class="num" :class="{ 'text-danger': line.warn.signal }">
              <bdi>{{ signal(line.health) }}</bdi>
              <bdi class="block text-xs text-ink-3">{{ snr(line.health) }}</bdi>
            </dd>
            <dt class="text-ink-2">{{ t('network.column.loss') }}</dt>
            <dd class="num" :class="{ 'text-danger': line.warn.loss }">
              <bdi>{{ loss(line.health) }}</bdi>
            </dd>
            <dt class="text-ink-2">{{ t('network.column.restart') }}</dt>
            <dd :class="{ 'text-danger': line.warn.restart }">{{ restart(line.health) }}</dd>
            <dt class="text-ink-2">{{ t('network.column.firmware') }}</dt>
            <dd class="num">{{ line.health?.firmware ?? '–' }}</dd>
          </dl>
        </RouterLink>
      </li>
    </ul>

    <!-- Wider screens: a table -->
    <table class="hidden w-full text-sm md:table">
      <thead>
        <tr class="border-b">
          <th
            v-for="column in [
              'device',
              'signal',
              'loss',
              'restart',
              'gateway',
              'firmware',
            ] as const"
            :key="column"
            scope="col"
            class="py-2 pe-4 font-normal whitespace-nowrap text-ink-2 last:pe-0"
            :class="[
              column === 'signal' || column === 'loss' ? 'text-end' : 'text-start',
              { 'ps-6': column === 'restart' },
            ]"
          >
            {{ t(`network.column.${column}`) }}
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-line">
        <tr v-for="line in lines" :key="line.id">
          <th scope="row" class="py-3 pe-4 text-start font-medium">
            <RouterLink :to="{ name: 'sensor', params: { id: line.id } }" class="hover:underline">
              {{ line.name }}
            </RouterLink>
          </th>
          <td class="num py-3 pe-4 text-end" :class="{ 'text-danger': line.warn.signal }">
            <bdi>{{ signal(line.health) }}</bdi>
            <bdi class="block text-xs text-ink-3">{{ snr(line.health) }}</bdi>
          </td>
          <td class="num py-3 pe-4 text-end" :class="{ 'text-danger': line.warn.loss }">
            <bdi>{{ loss(line.health) }}</bdi>
          </td>
          <td class="py-3 ps-6 pe-4" :class="{ 'text-danger': line.warn.restart }">
            {{ restart(line.health) }}
          </td>
          <td class="num py-3 pe-4 text-ink-2">
            {{ shortGateway(line.health?.gatewayId) ?? '–' }}
          </td>
          <td class="num py-3 text-ink-2">{{ line.health?.firmware ?? '–' }}</td>
        </tr>
      </tbody>
    </table>
  </template>
</template>
