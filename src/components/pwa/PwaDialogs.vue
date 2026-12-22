<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { UsePwaApi } from '@/pwa/types';
import { ACTION_ICONS, PWA_PANELS, type PanelDefinition } from '@/components/pwa/panels';
import ActionIcon from '@/components/ui/ActionIcon.vue';
import UiModal from '@/components/ui/UiModal.vue';

/** The shell owns the controller across status, installation and update dialogs. */
interface Props {
  /** Live state and commands of the application's single PWA controller. */
  pwa: UsePwaApi;
}

const props = defineProps<Props>();
const { t } = useI18n({ useScope: 'global' });

const modal = useTemplateRef('modal');
const cacheStatus = useTemplateRef('cacheStatus');
const closeButton = useTemplateRef('closeButton');

const state = computed(() => props.pwa.state.value);
const cacheCopy = computed(() => {
  if (state.value.cache === 'error') {
    return t('pwa.cacheNotReady');
  }
  if (state.value.cache === 'ready') {
    return state.value.offline ? t('pwa.offlineReady') : t('pwa.cacheReady');
  }
  return t('pwa.preparingCache');
});
const panel = computed<PanelDefinition | null>(() =>
  state.value.panel === 'none' || state.value.panel === 'status'
    ? null
    : PWA_PANELS[state.value.panel],
);
const element = computed(() => modal.value?.element ?? null);

defineExpose({ element, cacheStatus });

/** Installation sits one level below status. Escape follows the same path as Back. */
function dismiss() {
  if (state.value.updating) {
    return;
  }

  if (panel.value && panel.value.action !== 'confirmUpdate') {
    props.pwa.openStatus();
  } else {
    props.pwa.closePanel();
  }
}

/** Return asynchronous commands to Vue so it can observe their completion. */
function primaryAction() {
  if (panel.value) {
    return props.pwa[panel.value.action]();
  }
}
</script>

<template>
  <UiModal
    ref="modal"
    labelled-by="pwa-dialog-title"
    :class="[
      state.panel !== 'none' ? 'pwa-dialog' : 'game-dialog',
      { 'app-status-dialog': state.panel === 'status' },
    ]"
    @escape="dismiss"
  >
    <template v-if="state.panel === 'status'">
      <h2 id="pwa-dialog-title" class="dialog-title">{{ t('pwa.statusTitle') }}</h2>
      <p
        ref="cacheStatus"
        class="cache-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        tabindex="-1"
        @keydown.shift.tab.prevent.stop="closeButton?.focus()"
      >
        {{ cacheCopy }}
      </p>
      <p v-if="state.cache === 'error'">{{ t('pwa.cacheFailedBody') }}</p>
      <div class="dialog-actions">
        <!-- v-on objects keep the returned Promise visible to no-misused-promises; @click is typed as void. -->
        <button
          v-if="state.cache === 'error'"
          type="button"
          class="action warning"
          data-retry
          v-on="{ click: pwa.retry }"
        >
          <ActionIcon name="restart" />{{ t('common.tryAgain') }}
        </button>
        <button
          v-if="state.updateAvailable && pwa.canUpdate()"
          type="button"
          class="action"
          data-update
          @click="pwa.requestUpdate"
        >
          <ActionIcon name="update" />{{ t('pwa.updateReady') }}
        </button>
        <button
          v-if="!state.standalone"
          type="button"
          class="action"
          data-install
          @click="pwa.openInstall"
        >
          <ActionIcon name="install" />{{
            state.installAvailable ? t('pwa.installGame') : t('pwa.howToInstall')
          }}
        </button>
        <button
          ref="closeButton"
          type="button"
          class="action secondary"
          data-default-focus
          @click="pwa.closePanel"
        >
          <ActionIcon name="back" />{{ t('common.close') }}
        </button>
      </div>
    </template>
    <template v-else-if="panel">
      <p class="pwa-context">{{ t('pwa.context') }}</p>
      <h2 id="pwa-dialog-title" class="dialog-title">{{ t(panel.titleKey) }}</h2>
      <div class="pwa-content">
        <p>{{ t(panel.copyKey) }}</p>
        <p v-if="state.updating" role="status">{{ t('pwa.updating') }}</p>
      </div>
      <div class="dialog-actions">
        <button
          class="action"
          type="button"
          :data-default-focus="panel.secondaryKey ? undefined : ''"
          :disabled="state.updating"
          v-on="{ click: primaryAction }"
        >
          <ActionIcon :name="ACTION_ICONS[panel.action]" />{{ t(panel.primaryKey) }}
        </button>
        <button
          v-if="panel.secondaryKey"
          class="action secondary"
          type="button"
          data-default-focus
          :disabled="state.updating"
          @click="dismiss"
        >
          <ActionIcon name="back" />{{ t(panel.secondaryKey) }}
        </button>
      </div>
    </template>
    <h2 v-else id="pwa-dialog-title" class="dialog-title" aria-labelledby="pwa-updating-status">
      <span id="pwa-updating-status" role="status">{{ t('pwa.updating') }}</span>
    </h2>
  </UiModal>
</template>
