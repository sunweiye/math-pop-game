<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PwaState } from '@/pwa/types';
import { STATUS_LABEL_KEYS, STATUS_PATHS } from '@/components/pwa/status-button';

/** Inputs for the application status shortcut. */
interface Props {
  /** Live cache, update and installation capabilities. */
  state: PwaState;
  /** Keep the shortcut visible but inactive while a dialog or transition owns input. */
  disabled?: boolean;
}

/** Commands sent to the application shell. */
interface Emits {
  /** Open the status panel without starting an update or installation. */
  open: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useI18n({ useScope: 'global' });
const button = useTemplateRef('button');

// Prioritize only the shortcut. The panel still offers every applicable action.
const status = computed(() => {
  if (props.state.cache === 'error') {
    return 'error';
  }
  if (props.state.updateAvailable) {
    return 'update';
  }
  return props.state.standalone ? 'installed' : 'install';
});
const label = computed(() => {
  const key =
    status.value === 'install' && !props.state.installAvailable
      ? 'pwa.howToInstall'
      : STATUS_LABEL_KEYS[status.value];
  return t('pwa.statusLabel', { status: t(key) });
});
defineExpose({ button });
</script>

<template>
  <button
    ref="button"
    type="button"
    class="app-status-button"
    :disabled="disabled"
    :data-status="status"
    :title="label"
    :aria-label="label"
    aria-haspopup="dialog"
    @click="emit('open')"
  >
    <svg
      viewBox="0 0 52 50"
      fill="none"
      stroke="currentColor"
      stroke-width="3.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path :d="STATUS_PATHS[status]" />
      <g v-if="status === 'error'">
        <circle
          cx="42"
          cy="10"
          r="9"
          fill="currentColor"
          stroke="var(--status-badge-contrast)"
          stroke-width="1.5"
        />
        <path stroke="var(--status-badge-contrast)" stroke-width="2.6" d="M42 5v5m0 4v.1" />
      </g>
      <circle
        v-else-if="status === 'update'"
        cx="44"
        cy="8"
        r="6"
        fill="var(--status-update-dot)"
        stroke-width="2"
      />
      <circle v-else-if="status === 'installed'" cx="26" cy="25" r="13" />
    </svg>
  </button>
</template>
