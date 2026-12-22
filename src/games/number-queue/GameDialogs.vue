<script setup lang="ts">
import ActionIcon from '@/components/ui/ActionIcon.vue';
import { useGameI18n } from './composables/useGameI18n';
import { computed, useTemplateRef } from 'vue';
import { resolveNumberLocale } from '@/i18n/locale';
import UiModal from '@/components/ui/UiModal.vue';
import type { GameModal } from './types';

/**
 * Round state used to choose pause and end-of-round actions.
 */
interface Props {
  /**
   * Current game dialog kind selected by the parent.
   */
  modal: GameModal;
  /**
   * Finite ball total for the localized completion message.
   */
  totalBalls: number;
}

/**
 * Requests for round controls. The parent owns all state transitions.
 */
interface Emits {
  /**
   * Resume the currently paused round.
   */
  resume: [];
  /** Edit preferences without resuming the current round. */
  settings: [];
  /**
   * Replace the paused round with the round chooser.
   */
  requestRestart: [];
  /**
   * Return to the ready screen after a win or loss.
   */
  replay: [];
}

defineProps<Props>();
const emit = defineEmits<Emits>();

const { gameT, t, n, locale } = useGameI18n();
const dialog = useTemplateRef('dialog');
const numberLocale = computed(() => resolveNumberLocale(locale.value));
const element = computed(() => dialog.value?.element ?? null);
defineExpose({ element });
</script>

<template>
  <UiModal ref="dialog" labelled-by="game-dialog-title" class="game-dialog">
    <template v-if="modal === 'paused'">
      <h2 id="game-dialog-title" class="dialog-title">{{ gameT('game.pauseTitle') }}</h2>
      <p>{{ gameT('game.pauseBody') }}</p>
      <button class="action green" type="button" data-default-focus @click="emit('resume')">
        <ActionIcon name="play" />{{ gameT('game.resume') }}
      </button>
      <div class="pause-options">
        <button class="action yellow" type="button" @click="emit('requestRestart')">
          <ActionIcon name="restart" />{{ gameT('game.restart') }}
        </button>
        <button type="button" class="action secondary" data-settings @click="emit('settings')">
          <ActionIcon name="settings" />{{ t('settings.title') }}
        </button>
      </div>
      <p class="dialog-note">{{ gameT('game.pauseNote') }}</p>
    </template>
    <template v-else>
      <h2 id="game-dialog-title" class="dialog-title">
        {{ modal === 'won' ? gameT('game.wonTitle') : gameT('game.lostTitle') }}
      </h2>
      <div class="dialog-content">
        <p v-if="modal === 'won'">
          {{
            gameT('game.wonBody', {
              total: n(totalBalls, {
                locale: numberLocale,
                useGrouping: false,
                maximumFractionDigits: 0,
              }),
            })
          }}
        </p>
        <p v-else>{{ gameT('game.lostBody') }}</p>
      </div>
      <button
        class="action"
        :class="modal === 'won' ? 'green' : 'yellow'"
        type="button"
        data-default-focus
        @click="emit('replay')"
      >
        <ActionIcon name="restart" />{{ gameT('game.replay') }}
      </button>
    </template>
  </UiModal>
</template>
