<script setup lang="ts">
import { computed, provide, readonly, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { GameComponent, GameHostApi } from '@/contracts/game-host';
import { APP_SETTINGS_KEY, type AppSettings, type SettingsExtension } from '@/contracts/settings';
import SettingsDialog from '@/app/SettingsDialog.vue';
import { useSettings } from '@/app/composables/useSettings';
import { usePwaFocus } from '@/app/composables/usePwaFocus';
import { usePwa } from '@/services/pwa';
import PwaDialogs from '@/components/pwa/PwaDialogs.vue';
import AppStatusButton from '@/components/pwa/AppStatusButton.vue';
import NumberQueueGame from '@/games/number-queue/NumberQueueGame.vue';
import logo from '@/assets/logo.svg?no-inline';

/**
 * The game entry hosted by the application shell. Supplying a component replaces the default game.
 */
interface Props {
  /**
   * Optional game entry component. The shell hosts Number Queue by default.
   */
  gameComponent?: GameComponent;
}

const { gameComponent = NumberQueueGame satisfies GameComponent } = defineProps<Props>();
const { t } = useI18n({ useScope: 'global' });
const game = useTemplateRef<GameHostApi>('game');
const dialogs = useTemplateRef('dialogs');
const statusButton = useTemplateRef('statusButton');

const { settings, save } = useSettings();
const isSettingsOpen = ref(false);
const isSessionOnly = ref(false);
const extension = shallowRef<SettingsExtension>();
const extensionForm = useTemplateRef('extensionForm');

provide(APP_SETTINGS_KEY, {
  settings: readonly(settings),
  get isOpen() {
    return isSettingsOpen.value;
  },
  openSettings,
});

// A host panel blocks input without changing the underlying game's readiness.
const pwa = usePwa({
  isReady: () => !isSettingsOpen.value && game.value?.ready === true && !game.value.obscured,
  pauseForStatus: () => !isSettingsOpen.value && (game.value?.pauseForStatus?.() ?? false),
});
const pwaState = pwa.state;

usePwaFocus({
  game: () => game.value,
  state: () => pwaState.value,
  dialog: () => dialogs.value?.element ?? null,
  cacheStatus: () => dialogs.value?.cacheStatus ?? null,
  statusButton: () => statusButton.value?.button ?? null,
});

const isPwaOverlayActive = computed(
  () => pwaState.value.panel !== 'none' || pwaState.value.updating,
);
const isHostOverlayActive = computed(() => isPwaOverlayActive.value || isSettingsOpen.value);
const isHeaderInert = computed(() => isHostOverlayActive.value || game.value?.obscured !== false);
// Keep a waiting update in the service, but never advertise it during a round.
const visiblePwaState = computed(() =>
  pwaState.value.updateAvailable && !pwa.canUpdate()
    ? { ...pwaState.value, updateAvailable: false }
    : pwaState.value,
);
const pauseReason = computed(() => game.value?.pauseReason);

// Discard the previous game's draft if the host swaps entries or opens a priority PWA panel.
watch([game, isPwaOverlayActive], closeSettings, { flush: 'sync' });

function openSettings(fields?: SettingsExtension): boolean {
  if (!game.value || isHostOverlayActive.value) {
    return false;
  }
  extension.value = fields;
  isSettingsOpen.value = true;
  return true;
}

function closeSettings(): void {
  isSettingsOpen.value = false;
  isSessionOnly.value = false;
  extension.value = undefined;
}

function saveSettings(draft: AppSettings): void {
  // A retry after a failed storage write must not resubmit a committed game draft.
  if (extension.value) {
    extensionForm.value?.save();
    extension.value = undefined;
  }
  isSessionOnly.value = !save(draft);
  if (!isSessionOnly.value) {
    closeSettings();
  }
}

function escapeGame() {
  if (!isHostOverlayActive.value) {
    game.value?.escape?.();
  }
}
</script>

<template>
  <main class="app-shell" :data-pause-reason="pauseReason" @keydown.esc="escapeGame">
    <p class="landscape-note">{{ t('app.landscapeHint') }}</p>
    <div class="game-stack">
      <header
        class="app-header"
        :inert="isHeaderInert ? true : undefined"
        :aria-hidden="isHeaderInert ? true : undefined"
      >
        <h1 class="app-title">
          <img class="wordmark" :src="logo" alt="MATH-POP" />
        </h1>
        <AppStatusButton
          ref="statusButton"
          :state="visiblePwaState"
          :disabled="isHeaderInert"
          @open="pwa.openStatus"
        />
      </header>
      <component :is="gameComponent" ref="game" :obscured-by-host="isHostOverlayActive" />
      <PwaDialogs v-if="isPwaOverlayActive" ref="dialogs" :pwa="pwa" />
      <SettingsDialog
        v-else-if="isSettingsOpen"
        :settings="settings"
        :is-sound-unavailable="game?.isSoundUnavailable ?? false"
        :session-only="isSessionOnly"
        @save="saveSettings"
        @cancel="closeSettings"
      >
        <component v-if="extension" :is="extension" ref="extensionForm" />
      </SettingsDialog>
    </div>
  </main>
</template>
