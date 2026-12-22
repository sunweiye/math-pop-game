<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{ initial: number }>();
const emit = defineEmits<{ change: [value: number] }>();
const count = ref<number>(props.initial);

function increment() {
  count.value += 1;
  emit('change', count.value);
}
</script>

<template>
  <section aria-label="QA SFC tooling fixture">
    <p role="status">Count: {{ count }}</p>
    <button type="button" @click="increment">Increment</button>
  </section>
</template>
