<script setup lang="ts">
import { useGameI18n } from './composables/useGameI18n';
import type { ThemeId } from './model/types';
import { themeAssets, themeIds } from './theme-assets';

/**
 * Selected scene in the setup draft, before the round starts.
 */
interface Props {
  /**
   * Currently drafted theme selected by the native radio group.
   */
  modelValue: ThemeId;
}

/**
 * Theme changes sent to the draft owner independently of the arithmetic rule.
 */
interface Emits {
  /**
   * Update the parent's draft theme when the selected radio button changes.
   */
  'update:modelValue': [theme: ThemeId];
}

defineProps<Props>();
const emit = defineEmits<Emits>();
const { gameT } = useGameI18n();
</script>

<template>
  <fieldset class="setup-field">
    <legend>{{ gameT('themes.label') }}</legend>
    <div class="theme-choices">
      <div v-for="theme in themeIds" :key="theme" class="theme-option">
        <label class="theme-choice">
          <input
            type="radio"
            name="round-theme"
            :value="theme"
            :checked="modelValue === theme"
            :data-default-focus="modelValue === theme ? '' : undefined"
            :aria-describedby="`theme-goal-${theme}`"
            @change="emit('update:modelValue', theme)"
            @keydown.enter.prevent
          />
          <span class="theme-choice-content">
            <img :src="themeAssets[theme].preview" alt="" width="320" height="180" />
            <span>{{ gameT(`themes.${theme}`) }}</span>
            <svg class="theme-choice-check" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="9" fill="var(--nq-icon-contrast)" />
              <path d="m5 10 3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" />
            </svg>
          </span>
        </label>
        <span :id="`theme-goal-${theme}`" class="nq-sr-only">{{
          gameT(`themeGoal.${theme}`)
        }}</span>
      </div>
    </div>
  </fieldset>
</template>
