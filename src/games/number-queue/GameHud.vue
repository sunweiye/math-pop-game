<script setup lang="ts">
import { useGameI18n } from './composables/useGameI18n';
import { computed, ref, useTemplateRef, watch } from 'vue';
import type { Feedback, Operation, ThemeId, PenaltyState, GameStatus } from './model/types';
import { themeAssets, type ThemeStatusKey } from './theme-assets';
import { resolveNumberLocale } from '@/i18n/locale';

/**
 * Equation, progress and penalty feedback projected from the current round.
 */
interface Props {
  /**
   * Authoritative number of removed balls for the current progress display.
   */
  clearedBalls: number;
  /**
   * Finite ball total used as the current progress maximum.
   */
  totalBalls: number;
  /**
   * Confirmed equation target for the round.
   */
  target: number;
  /**
   * Confirmed addition or subtraction operation.
   */
  operation: Operation;
  /**
   * Public operand and result feedback supplied by the model.
   */
  feedback: Feedback;
  /**
   * Whether the pause button is disabled.
   */
  pauseDisabled: boolean;
  /**
   * Whether correct feedback uses the brief animated highlight.
   */
  progressPulse: boolean;
  /**
   * Whether correct feedback uses the reduced-motion static outline.
   */
  progressStatic: boolean;
  /**
   * Whether motion-based incorrect equation feedback is visible.
   */
  errorActive: boolean;
  /**
   * Confirmed scene used to select the active cost message.
   */
  theme: ThemeId;
  /**
   * Current public model cost state, or null when no cost is active.
   */
  penalty: PenaltyState | null;
  /**
   * Current authoritative round status.
   */
  status: GameStatus;
  /**
   * Authoritative entry, closure or input-delay selection lock.
   */
  inputLocked: boolean;
}

/**
 * Player requests raised from the HUD without directly controlling the simulation clock.
 */
interface Emits {
  /**
   * Ask the parent to pause the running round.
   */
  pause: [];
  /** Open preferences from the ready screen. */
  settings: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();

const { gameT, t, n, locale } = useGameI18n();
const announcementKey = ref<ThemeStatusKey | ''>('');
const announcementId = ref(0);
/**
 * Remember that a penalty was announced until input actually reopens.
 * A pause or another input lock can outlast the penalty itself.
 */
let isReadinessPending = false;
const pauseButton = useTemplateRef('pauseButton');
const numberLocale = computed(() => resolveNumberLocale(locale.value));
watch(
  [() => props.penalty?.kind, () => props.feedback.id, () => props.status, () => props.inputLocked],
  ([kind, id, status, isInputLocked], previous) => {
    if (status === 'ready' || status === 'won' || status === 'gameOver') {
      isReadinessPending = false;
      announcementKey.value = '';
    } else if (kind) {
      isReadinessPending = true;
      announcementKey.value = themeAssets[props.theme].statusKey;
      if (props.feedback.kind === 'incorrect' && id !== previous?.[1]) {
        announcementId.value += 1;
      }
    } else if (status !== 'running' || isInputLocked) {
      announcementKey.value = '';
    } else if (isReadinessPending) {
      isReadinessPending = false;
      announcementKey.value = 'themeStatus.ready';
      announcementId.value += 1;
    }
  },
  { immediate: true },
);
defineExpose({ pauseButton });
/** Format a HUD integer with localized digits and no grouping separators. */
function integer(value: number) {
  return n(value, { locale: numberLocale.value, useGrouping: false, maximumFractionDigits: 0 });
}
/** Render an empty equation slot as an underscore while preserving zero as a valid operand. */
function operand(value: number | null | undefined) {
  return value === null || value === undefined ? '_' : integer(value);
}
</script>

<template>
  <header class="hud">
    <div
      class="progress-card"
      :class="{ 'progress-static': progressStatic, 'progress-pulse': progressPulse }"
      role="progressbar"
      :aria-label="gameT('hud.clearedLabel')"
      aria-valuemin="0"
      :aria-valuemax="totalBalls"
      :aria-valuenow="clearedBalls"
      :aria-valuetext="
        gameT('hud.clearedProgress', { cleared: integer(clearedBalls), total: integer(totalBalls) })
      "
    >
      <span class="progress-label" aria-hidden="true">{{ gameT('hud.clearedLabel') }}</span>
      <strong class="progress-value" dir="ltr" aria-hidden="true"
        ><bdi>{{ integer(clearedBalls) }}</bdi
        >/<bdi>{{ integer(totalBalls) }}</bdi></strong
      >
      <span class="progress-bar" aria-hidden="true"
        ><span class="progress-fill" :style="{ width: `${(clearedBalls / totalBalls) * 100}%` }"
      /></span>
    </div>
  </header>
  <div class="target-card" :class="{ 'is-error': feedback.kind === 'incorrect' }">
    <div
      class="target-equation"
      role="status"
      aria-atomic="true"
      :data-error-active="errorActive ? '' : undefined"
    >
      <span>{{ operand(feedback.left) }}</span><span>{{
        operation === 'subtract' ? '−' : '+'
      }}</span
      ><span>{{ operand(feedback.right) }}</span
      ><span>{{ feedback.kind === 'incorrect' ? '≠' : '=' }}</span
      ><strong>{{ integer(target) }}</strong>
      <span v-if="announcementKey" :key="announcementId" class="nq-sr-only">{{
        gameT(announcementKey)
      }}</span>
    </div>
  </div>
  <button
    v-if="status === 'ready'"
    class="pause-button"
    type="button"
    data-settings
    :aria-label="t('settings.title')"
    :title="t('settings.title')"
    @click="emit('settings')"
  >
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <g fill="none" stroke="currentColor">
        <circle cx="16" cy="16" r="9" stroke-width="4" />
        <circle cx="16" cy="16" r="3" stroke-width="2.5" />
        <path
          v-for="i in 8"
          :key="i"
          :transform="'rotate(' + i * 45 + ' 16 16)'"
          d="M16 4v2"
          stroke-width="5"
        />
      </g>
    </svg>
  </button>
  <button
    v-else
    ref="pauseButton"
    class="pause-button"
    type="button"
    :disabled="pauseDisabled"
    @click="emit('pause')"
  >
    <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 7 V25 M22 7 V25" /></svg
    >{{ gameT('hud.pause') }}
  </button>
</template>
