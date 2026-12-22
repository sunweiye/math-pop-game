<script setup lang="ts">
import { useTemplateRef, type VNode } from 'vue';

/**
 * Content supplied by the dialog owner inside the shared focus boundary.
 */
interface Slots {
  /**
   * Render the content inside the dialog's focus boundary.
   * @returns The dialog body and its controls.
   */
  default(): VNode[];
}

/**
 * Accessible name binding for a dialog whose focus remains within its controls.
 */
interface Props {
  /**
   * ID of the element that supplies the accessible dialog name.
   */
  labelledBy: string;
}

/**
 * Keyboard requests that the owner can handle according to the active dialog.
 */
interface Emits {
  /**
   * Notify the host after preventing and stopping the Escape key event.
   */
  escape: [event: KeyboardEvent];
}

defineSlots<Slots>();
defineProps<Props>();
defineOptions({ inheritAttrs: false });

const emit = defineEmits<Emits>();
const element = useTemplateRef('element');

defineExpose({ element });

/**
 * Delegate Escape to the host and wrap Tab at the first and last eligible controls.
 *
 * @param event - Keyboard event inside the dialog. Only the checked radio joins the tab cycle.
 */
function dialogKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('escape', event);
  }
  if (event.key !== 'Tab') {
    return;
  }
  const controls = [
    ...(element.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), select:not(:disabled), input[type="radio"]:checked:not(:disabled)',
    ) ?? []),
  ].filter((control) => control.tabIndex >= 0);
  const first = controls[0];
  const last = controls.at(-1);
  if (!first) {
    event.preventDefault();
    element.value?.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
</script>

<template>
  <div class="modal-scrim">
    <section
      ref="element"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="labelledBy"
      tabindex="-1"
      class="dialog"
      v-bind="$attrs"
      @keydown="dialogKey"
    >
      <slot />
    </section>
  </div>
</template>
