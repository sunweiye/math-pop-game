<script setup lang="ts">
import type { GameHostApi, GameHostProps } from '@/contracts/game-host';
import ActionIcon from '@/components/ui/ActionIcon.vue';
import { useGameI18n } from './composables/useGameI18n';
import { computed, inject, ref, useTemplateRef, watch } from 'vue';
import { APP_SETTINGS_KEY, DEFAULT_DIFFICULTY_ID } from '@/contracts/settings';
import { useAudio } from './composables/useAudio';
import { DIFFICULTY_PRESETS } from './model/config';
import { useGame } from './composables/useGame';
import { getExampleValues } from './model/rules';
import type { Ball, RoundSelection } from './model/types';
import GameBoard from './GameBoard.vue';
import GameHud from './GameHud.vue';
import GameDialogs from './GameDialogs.vue';
import RoundSetupDialog from './RoundSetupDialog.vue';
import { useBoardScale } from './composables/useBoardScale';
import { useFeedback } from './composables/useFeedback';
import { useFocus } from './composables/useFocus';
import { ANIMATION_DURATION_STYLE, FALL_FALLBACK_MS, REDUCED_FALL_MS } from './animation-durations';
import type { GameModal, ActiveModal } from './types';
import './styles/number-queue.css';
import './styles/themes.css';

const props = defineProps<GameHostProps>();
const NO_BALLS: readonly Ball[] = [];

const { gameT } = useGameI18n();

const appSettings = inject(APP_SETTINGS_KEY, null);
const {
  snapshot,
  track,
  geometry,
  pathRef,
  start,
  select,
  cancelSelection,
  pause,
  resume,
  restart,
} = useGame(
  () => DIFFICULTY_PRESETS[appSettings?.settings.value.difficulty ?? DEFAULT_DIFFICULTY_ID],
);
const isSoundUnavailable = useAudio(snapshot, () => appSettings?.settings.value.sound ?? true);
const isFalling = ref(false);
const isSetupOpen = ref(false);
const frame = useTemplateRef('frame');
const startButton = useTemplateRef('startButton');
const hud = useTemplateRef('hud');
const gameDialogs = useTemplateRef('gameDialogs');
const setupDialog = useTemplateRef('setupDialog');
const status = computed(() => snapshot.value?.status);
/** Local dialogs yield to the host without resuming a paused round. */
const modal = computed<ActiveModal>(() => {
  if (props.obscuredByHost) {
    return null;
  }
  if (isSetupOpen.value && status.value === 'ready') {
    return 'setup';
  }
  if (status.value === 'paused') {
    return 'paused';
  }
  if (isFalling.value) {
    return null;
  }
  if (status.value === 'won' || status.value === 'gameOver') {
    return status.value;
  }
  return null;
});
const gameModal = computed<GameModal | null>(() => (modal.value === 'setup' ? null : modal.value));

/**
 * Keep delayed controls distinct from the board-wide disabled state.
 * The selection handler still checks the engine lock before forwarding an ID.
 */
const isBallSelectionDisabled = computed(
  () =>
    status.value !== 'running' ||
    (!!snapshot.value?.inputLocked && snapshot.value.penalty?.kind !== 'input-delay') ||
    props.obscuredByHost,
);

/** Real balls on the board; a lost round keeps them until the fall animation ends. */
const visibleBalls = computed<readonly Ball[]>(() => {
  const current = snapshot.value;
  if (!current || current.status === 'ready') {
    return NO_BALLS;
  }
  if (current.status === 'gameOver' && !isFalling.value) {
    return NO_BALLS;
  }
  return current.balls;
});

/** Show a deterministic rule example while ready without drawing from the next round. */
const exampleValues = computed(() =>
  snapshot.value?.status === 'ready'
    ? getExampleValues({ target: snapshot.value.target, operation: snapshot.value.operation })
    : [],
);

const scale = useBoardScale(frame);
const {
  reducedMotion: isReducedMotion,
  progressPulse: isProgressPulseActive,
  progressStatic: isProgressOutlineActive,
  errorActive: isErrorFeedbackActive,
} = useFeedback({
  feedback: () => snapshot.value?.feedback,
  status: () => status.value,
  isObscuredByHost: () => props.obscuredByHost,
  modal: () => modal.value,
  scale: () => scale.value,
});

// The engine is already stopped. Only delay the result while the final queue is visible.
watch(
  [status, isReducedMotion, () => props.obscuredByHost],
  ([state, reduced, isObscuredByHost], previous, onCleanup) => {
    isFalling.value =
      state === 'gameOver' &&
      previous[0] === 'running' &&
      !isObscuredByHost &&
      document.visibilityState !== 'hidden' &&
      !!snapshot.value?.balls.some((ball) => ball.s >= 0);
    if (isFalling.value) {
      // Static feedback ends on the timer. Animated falls normally end on the tail's drop.
      const timeout = window.setTimeout(
        () => {
          isFalling.value = false;
        },
        reduced ? REDUCED_FALL_MS : FALL_FALLBACK_MS,
      );
      onCleanup(() => window.clearTimeout(timeout));
    }
  },
  { flush: 'sync' },
);
const { rememberFocus, rememberSettingsFocus } = useFocus({
  status: () => status.value,
  isObscuredByHost: () => props.obscuredByHost,
  modal: () => modal.value,
  balls: () => snapshot.value?.balls ?? NO_BALLS,
  hasSelectableBall: () =>
    !snapshot.value?.inputLocked &&
    visibleBalls.value.some((ball) => !snapshot.value?.penalty?.ballIds.includes(ball.id)),
  frame: () => frame.value,
  dialog: () => setupDialog.value?.element ?? gameDialogs.value?.element ?? null,
  startButton: () => startButton.value,
  pauseButton: () => hud.value?.pauseButton ?? null,
});
watch(
  [status, () => props.obscuredByHost],
  ([state, isObscuredByHost]) => {
    if (state !== 'ready' || isObscuredByHost) {
      isSetupOpen.value = false;
    }
  },
  { flush: 'sync' },
);

/** Settings replace the pause menu or open over the example without running the clock. */
function openSettings() {
  if (
    !props.obscuredByHost &&
    ((status.value === 'ready' && !modal.value) || modal.value === 'paused') &&
    appSettings?.openSettings()
  ) {
    rememberSettingsFocus();
  }
}

/** Open the chooser only from an unobstructed ready screen. */
function openSetup() {
  if (status.value === 'ready' && !modal.value && !props.obscuredByHost) {
    isSetupOpen.value = true;
  }
}
/** Discard the chooser without starting a round or changing its settings. */
function cancelSetup() {
  isSetupOpen.value = false;
}
/**
 * Submit the draft as one request and keep the chooser open if the engine rejects it.
 *
 * @param selection - Equation and theme chosen for this round.
 */
function confirmSetup(selection: RoundSelection) {
  if (status.value !== 'ready' || modal.value !== 'setup') {
    return;
  }
  if (start(selection, selection.theme)) {
    isSetupOpen.value = false;
  }
}
/** Remember the active control before a manual pause moves focus to the dialog. */
function pauseGame() {
  rememberFocus();
  pause('manual');
}
/** End the paused round and open the chooser with the previous selection. */
function requestRestart() {
  if (modal.value === 'paused') {
    restart();
    openSetup();
  }
}
/**
 * Reject blocked input and frozen IDs before forwarding a selection to the game clock.
 *
 * @param id - Stable identifier of the clicked ball, independent of its queue position.
 */
function selectBall(id: number) {
  if (
    !isBallSelectionDisabled.value &&
    !modal.value &&
    !snapshot.value?.inputLocked &&
    !snapshot.value?.penalty?.ballIds.includes(id)
  ) {
    select(id);
  }
}
/** Cancel a pending first pick on a background interaction, ignoring nested button content. */
function clearSelection(event: MouseEvent | KeyboardEvent) {
  if (
    status.value === 'running' &&
    !modal.value &&
    !props.obscuredByHost &&
    !(event.target instanceof Element && event.target.closest('button'))
  ) {
    cancelSelection();
  }
}
/** Let Escape clear a pick only when no dialog is handling keyboard input. */
function escapeSelection() {
  if (status.value === 'running' && !modal.value && !props.obscuredByHost) {
    cancelSelection();
  }
}

defineExpose<GameHostApi>({
  get ready() {
    return status.value === 'ready';
  },
  get obscured() {
    return !!modal.value || isFalling.value;
  },
  pauseForStatus() {
    if (status.value !== 'running' || modal.value || props.obscuredByHost) {
      return false;
    }
    rememberFocus();
    pause('pwa');
    // The leading ball can reach the endpoint when the clock syncs before pausing.
    return snapshot.value?.status === 'paused';
  },
  get isSoundUnavailable() {
    return isSoundUnavailable.value;
  },
  get pauseReason() {
    return snapshot.value?.pauseReason ?? null;
  },
  escape: escapeSelection,
});
</script>

<template>
  <div ref="frame" class="game-frame" :style="{ '--game-scale': scale }">
    <div
      class="game-world"
      :style="ANIMATION_DURATION_STYLE"
      :inert="modal || isFalling || obscuredByHost ? true : undefined"
      :aria-hidden="modal || isFalling || obscuredByHost ? true : undefined"
      @click="clearSelection"
    >
      <GameBoard
        :theme="snapshot?.theme ?? 'forest'"
        :penalty="snapshot?.penalty ?? null"
        :success-active="isProgressPulseActive || isProgressOutlineActive"
        :geometry="geometry"
        :track="track"
        :falling="isFalling"
        @fall-end="isFalling = false"
        :balls="visibleBalls"
        :example="status === 'ready'"
        :example-values="exampleValues"
        :entry-offset="snapshot?.entryOffset ?? null"
        :reduced-motion="isReducedMotion"
        :selected-id="snapshot?.selectedId ?? null"
        :disabled="isBallSelectionDisabled"
        :feedback="snapshot?.feedback ?? null"
        :error-active="isErrorFeedbackActive"
        :danger-intensity="snapshot?.dangerIntensity ?? 0"
        @select="selectBall"
        @path-element="pathRef = $event"
      >
        <template #hud>
          <GameHud
            v-if="snapshot"
            ref="hud"
            :cleared-balls="snapshot.clearedBalls"
            :total-balls="snapshot.totalBalls"
            :target="snapshot.target"
            :operation="snapshot.operation"
            :feedback="snapshot.feedback"
            :theme="snapshot.theme"
            :penalty="snapshot.penalty"
            :status="snapshot.status"
            :input-locked="snapshot.inputLocked"
            :pause-disabled="status !== 'running' || obscuredByHost"
            :progress-pulse="isProgressPulseActive"
            :progress-static="isProgressOutlineActive"
            :error-active="isErrorFeedbackActive"
            @pause="pauseGame"
            @settings="openSettings"
          />
        </template>
        <template #controls>
          <button
            v-if="status === 'ready'"
            ref="startButton"
            class="start-button action green"
            type="button"
            :disabled="obscuredByHost && !appSettings?.isOpen"
            @click="openSetup"
          >
            <ActionIcon name="play" />{{ gameT('game.start') }}
          </button>
        </template>
      </GameBoard>
    </div>
    <RoundSetupDialog
      v-if="modal === 'setup' && snapshot"
      ref="setupDialog"
      :rule="{ target: snapshot.target, operation: snapshot.operation }"
      :theme="snapshot.theme"
      @confirm="confirmSetup"
      @cancel="cancelSetup"
    />
    <GameDialogs
      v-else-if="gameModal"
      ref="gameDialogs"
      :modal="gameModal"
      :total-balls="snapshot?.totalBalls ?? 0"
      @resume="resume"
      @settings="openSettings"
      @request-restart="requestRestart"
      @replay="restart"
    />
  </div>
</template>
