<script setup lang="ts">
import ActionIcon from '@/components/ui/ActionIcon.vue';
import { computed, reactive, useTemplateRef } from 'vue';
import { useGameI18n } from './composables/useGameI18n';
import UiModal from '@/components/ui/UiModal.vue';
import { resolveNumberLocale } from '@/i18n/locale';
import { OPERATIONS, TARGETS } from './model/config';
import type { RoundRule, RoundSelection, ThemeId } from './model/types';
import ThemePicker from './ThemePicker.vue';

/**
 * Initial rule and theme copied into an editable draft when the chooser mounts.
 */
interface Props {
  /**
   * Previously confirmed rule copied into the writable local draft.
   */
  rule: RoundRule;
  /**
   * Previously confirmed theme copied into the writable local draft.
   */
  theme: ThemeId;
}

/**
 * Confirm the entire draft together or cancel without changing the active configuration.
 */
interface Emits {
  /**
   * Submit the rule and theme together for the parent to confirm.
   */
  confirm: [selection: RoundSelection];
  /**
   * Dismiss the draft without committing or starting a round.
   */
  cancel: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { gameT, t, n, locale } = useGameI18n();
/** Keep edits local until confirmation so cancelling cannot modify the ready-state rule. */
const draft = reactive({
  target: props.rule.target,
  operation: props.rule.operation,
  theme: props.theme,
});
const dialog = useTemplateRef('dialog');
const numberLocale = computed(() => resolveNumberLocale(locale.value));
const element = computed(() => dialog.value?.element ?? null);
defineExpose({ element });

/** Format a target for display while preserving the numeric value used for selection. */
function targetLabel(value: number) {
  return n(value, { locale: numberLocale.value, useGrouping: false, maximumFractionDigits: 0 });
}
</script>

<template>
  <UiModal
    ref="dialog"
    labelled-by="round-setup-title"
    class="round-setup-dialog"
    @escape="emit('cancel')"
  >
    <h2 id="round-setup-title" class="dialog-title">{{ gameT('roundSetup.title') }}</h2>
    <ThemePicker v-model="draft.theme" />
    <fieldset class="setup-field">
      <legend>{{ gameT('roundSetup.target') }}</legend>
      <div class="setup-targets">
        <label v-for="target in TARGETS" :key="target" class="setup-choice">
          <input
            v-model="draft.target"
            type="radio"
            name="round-target"
            :value="target"
            @keydown.enter.prevent
          />
          <span class="setup-choice-content">{{ targetLabel(target) }}</span>
        </label>
      </div>
    </fieldset>
    <fieldset class="setup-field">
      <legend>{{ gameT('roundSetup.operation') }}</legend>
      <div class="setup-operations">
        <label v-for="operation in OPERATIONS" :key="operation" class="setup-choice">
          <input
            v-model="draft.operation"
            type="radio"
            name="round-operation"
            :value="operation"
            @keydown.enter.prevent
          />
          <span class="setup-choice-content">
            <span class="setup-symbol" aria-hidden="true">{{
              operation === 'add' ? '+' : '−'
            }}</span>
            <span>{{
              gameT(operation === 'add' ? 'roundSetup.addition' : 'roundSetup.subtraction')
            }}</span>
          </span>
        </label>
      </div>
    </fieldset>
    <p v-if="draft.operation === 'subtract'" class="setup-help">
      {{ gameT('roundSetup.subtractionHelp') }}
    </p>
    <div class="setup-actions">
      <button
        class="action green"
        type="button"
        @click="
          emit('confirm', { target: draft.target, operation: draft.operation, theme: draft.theme })
        "
      >
        <ActionIcon name="play" />{{ gameT('roundSetup.confirm') }}
      </button>
      <button class="action secondary" type="button" @click="emit('cancel')">
        <ActionIcon name="cancel" />{{ t('common.cancel') }}
      </button>
    </div>
  </UiModal>
</template>
