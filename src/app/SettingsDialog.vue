<script setup lang="ts">
import ActionIcon from '@/components/ui/ActionIcon.vue';
import { onMounted, reactive, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { catalogs } from '@/i18n/catalogs';
import UiModal from '@/components/ui/UiModal.vue';
import { DIFFICULTY_IDS, type AppSettings } from '@/contracts/settings';

/** Session preferences copied when the dialog opens. */
interface Props {
  /** Saved values, kept separate from unconfirmed edits. */
  settings: AppSettings;
  /** Disable the switch without overwriting the player's preference during a device failure. */
  isSoundUnavailable: boolean;
  /** Warn when the confirmed choices can only be kept in this session. */
  sessionOnly: boolean;
}
/** Settings actions handled by the game host. */
interface Emits {
  /** Apply all three preferences together. */
  save: [settings: AppSettings];
  /** Discard the draft and restore the previous screen. */
  cancel: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useI18n({ useScope: 'global' });
const draft = reactive({ ...props.settings });
const modal = useTemplateRef('modal');

onMounted(() => {
  const dialog = modal.value?.element;
  (dialog?.querySelector<HTMLElement>('[data-default-focus]') ?? dialog)?.focus();
});
</script>

<template>
  <UiModal ref="modal" labelled-by="settings-title" class="app-settings" @escape="emit('cancel')">
    <h2 id="settings-title" class="dialog-title">{{ t('settings.title') }}</h2>
    <fieldset>
      <legend>{{ t('settings.difficulty') }}</legend>
      <div class="choices speeds">
        <label v-for="(speed, index) in DIFFICULTY_IDS" :key="speed">
          <input
            v-model="draft.difficulty"
            type="radio"
            name="difficulty"
            :value="speed"
            :data-default-focus="draft.difficulty === speed ? '' : undefined"
          />
          <span>
            <svg viewBox="0 0 30 18" width="30" height="18" aria-hidden="true">
              <path
                v-for="n in 3"
                :key="n"
                :d="'M' + (n * 8 - 5) + ' 3l6 6-6 6'"
                fill="none"
                stroke="currentColor"
                stroke-width="3.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                :opacity="n <= index + 1 ? 1 : 0.18"
              />
            </svg>
            {{ t('settings.' + speed) }}
          </span>
        </label>
      </div>
    </fieldset>
    <div>
      <label for="settings-language">{{ t('settings.language') }}</label>
      <div class="language-picker">
        <ActionIcon name="language" />
        <select id="settings-language" v-model="draft.language" name="language">
          <option value="auto">{{ t('settings.auto') }}</option>
          <option
            v-for="catalog in catalogs"
            :key="catalog.id"
            :lang="catalog.lang"
            :value="catalog.id"
          >
            {{ catalog.messages.settings.languageName }}
          </option>
        </select>
      </div>
    </div>
    <button
      class="sound"
      type="button"
      role="switch"
      :disabled="isSoundUnavailable"
      :aria-checked="draft.sound"
      :aria-describedby="isSoundUnavailable ? 'sound-unavailable' : undefined"
      @click="draft.sound = !draft.sound"
    >
      <svg
        viewBox="0 0 24 24"
        width="24"
        height="24"
        stroke="currentColor"
        stroke-width="2"
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor" />
        <path v-if="draft.sound" d="M16 9q3 3 0 6M19 6q6 6 0 12" />
        <path v-else d="M16 10l5 5m0-5-5 5" />
      </svg>
      {{ t('settings.sound') }}
      <span class="switch" aria-hidden="true"></span>
    </button>
    <p v-if="isSoundUnavailable" id="sound-unavailable" role="status">
      {{ t('settings.soundUnavailable') }}
    </p>
    <slot />
    <p v-if="sessionOnly" role="alert">{{ t('settings.session') }}</p>
    <div class="actions">
      <button class="action secondary" type="button" @click="emit('cancel')">
        <ActionIcon :name="sessionOnly ? 'check' : 'cancel'" />{{
          sessionOnly ? t('common.gotIt') : t('common.cancel')
        }}
      </button>
      <button class="action green" data-save type="button" @click="emit('save', { ...draft })">
        <ActionIcon name="check" />{{ t('settings.save') }}
      </button>
    </div>
  </UiModal>
</template>

<style scoped>
:global(.dialog.app-settings) {
  --settings-surface: white;
  --settings-accent: #268363;
  display: grid;
  width: min(100%, 400px);
  gap: 16px;
  padding: 20px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
fieldset {
  border: 0;
  min-width: 0;
  margin: 0;
  padding: 0;
}
label[for='settings-language'],
legend {
  text-align: left;
  padding: 0 0 7px;
  font-size: 16px;
}
.choices,
.actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.speeds {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
label {
  display: grid;
  position: relative;
  cursor: pointer;
}
input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  margin: 0;
  cursor: pointer;
}
label span {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 48px;
  border-radius: 15px;
  border: 2px solid #d5e6da;
  background: var(--settings-surface);
  font-size: 15px;
}
.speeds span {
  flex-direction: column;
  padding: 7px 0;
}
input:checked + span {
  background: #dcf7c7;
  border-color: var(--settings-accent);
  color: #145539;
  box-shadow: 0 2px 0 var(--settings-accent);
}
input:focus-visible + span {
  outline: 3px solid var(--mp-focus);
  outline-offset: 2px;
}
.language-picker {
  position: relative;
}
.language-picker svg {
  position: absolute;
  top: 50%;
  left: 14px;
  transform: translateY(-50%);
}
select {
  width: 100%;
  min-height: 48px;
  padding-inline-start: 46px;
  font: inherit;
  color: inherit;
  background-color: var(--settings-surface);
  border: 2px solid #a9cdb8;
  border-radius: 15px;
}
.sound {
  display: flex;
  gap: 8px;
  align-items: center;
  background: transparent;
  border: 0;
  padding: 0;
  min-height: 48px;
  font-size: 17px;
}
.switch {
  width: 52px;
  padding: 4px;
  border-radius: 18px;
  background: #63786e;
  margin-left: auto;
}
.switch::after {
  content: '';
  display: block;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--settings-surface);
}
[aria-checked='true'] .switch {
  background: var(--settings-accent);
}
[aria-checked='true'] .switch::after {
  margin-left: auto;
}
.sound:disabled {
  color: var(--mp-disabled-ink);
  opacity: 1;
}
.sound:disabled .switch {
  background: var(--mp-disabled-ink);
}
#sound-unavailable {
  margin: -12px 0 0;
  text-align: left;
  overflow-wrap: anywhere;
}
.actions .action {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-inline: 4px;
  font-size: 16px;
}
</style>
