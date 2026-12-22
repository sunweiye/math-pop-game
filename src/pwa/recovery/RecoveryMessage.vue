<script setup lang="ts">
import type { RecoveryCopy } from '@/i18n/recovery-messages';

/**
 * Localized content for the standalone recovery form, independent of the game bundle.
 */
interface Props {
  /**
   * Localized recovery text derived from the shared catalog adapter.
   */
  copy: RecoveryCopy;
}

defineProps<Props>();
</script>

<template>
  <section aria-labelledby="recovery-vue-title">
    <p class="brand">{{ copy.brand }}</p>
    <h1 id="recovery-vue-title">{{ copy.heading }}</h1>
    <p>{{ copy.copy }}</p>
    <form action="/" method="get">
      <button type="submit">{{ copy.button }}</button>
    </form>
  </section>
</template>
