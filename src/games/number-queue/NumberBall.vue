<script setup lang="ts">
import { useGameI18n } from './composables/useGameI18n';
import { computed } from 'vue';
import { resolveNumberLocale } from '@/i18n/locale';
import type { ThemeId } from './model/types';
import { themeAssets } from './theme-assets';
import frozenLock from './assets/frozen-lock.svg';

/**
 * Visual and interaction state for one live ball or a decorative preview.
 */
interface Props {
  /**
   * Stable identity for selection, independent of the position updated by the board.
   */
  ballId: number;
  /** Number to format for the visible label and accessible name. */
  value: number;
  /**
   * Whether this item is the currently selected operand.
   */
  selected: boolean;
  /**
   * Whether the native interactive button is disabled.
   */
  disabled: boolean;
  /**
   * Whether the latest incorrect pair includes this item.
   */
  isError: boolean;
  /**
   * Whether motion-based incorrect feedback is currently visible.
   */
  errorActive: boolean;
  /**
   * Confirmed scene used to select the local object artwork.
   */
  theme: ThemeId;
  /**
   * Whether the focusable item rejects selection through its public guard.
   */
  unavailable: boolean;
  /**
   * Whether the model currently marks this moving item as frozen.
   */
  frozen: boolean;
  /**
   * Whether the item renders as a noninteractive span; defaults to false.
   */
  decorative?: boolean;
  /**
   * Whether the localized number is visible; defaults to true.
   */
  showValue?: boolean;
}

/**
 * Selection by stable ID so equal values remain distinguishable.
 */
interface Emits {
  /**
   * Emit the ball's stable ID only when selection is allowed.
   */
  select: [id: number];
}

const props = withDefaults(defineProps<Props>(), { decorative: false, showValue: true });
const emit = defineEmits<Emits>();

const { gameT, n, locale } = useGameI18n();
const numberLocale = computed(() => resolveNumberLocale(locale.value));
const valueLabel = computed(() =>
  n(props.value, {
    locale: numberLocale.value,
    useGrouping: false,
    maximumFractionDigits: 0,
  }),
);
/**
 * Stop the board's background click handler even when this ball is unavailable.
 * Emit the stable ball ID only when interaction is allowed.
 */
function selectBall(event: MouseEvent) {
  event.stopPropagation();
  if (props.unavailable) {
    return;
  }
  emit('select', props.ballId);
}
</script>

<template>
  <component
    :is="decorative ? 'span' : 'button'"
    class="ball"
    :type="decorative ? undefined : 'button'"
    :aria-label="decorative ? undefined : gameT('game.ballLabel', { value: valueLabel })"
    :aria-pressed="decorative ? undefined : selected"
    :aria-disabled="!decorative && unavailable ? true : undefined"
    :data-ball-id="decorative ? undefined : ballId"
    :disabled="decorative ? undefined : disabled"
    v-on="decorative ? {} : { click: selectBall }"
  >
    <span
      class="ball-inner"
      :class="{ 'is-error': isError, 'is-unavailable': unavailable, 'is-frozen': frozen }"
      :data-error-active="errorActive ? '' : undefined"
      aria-hidden="true"
      ><img class="ball-art" :src="themeAssets[theme].piece" alt="" width="64" height="64" />
      <img v-if="frozen" class="theme-lock" :src="frozenLock" alt="" />
      <span v-if="showValue" class="ball-number">{{ valueLabel }}</span></span
    >
  </component>
</template>
