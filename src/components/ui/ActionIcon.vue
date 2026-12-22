<script setup lang="ts">
/** Decorative symbols paired with localized button or field labels. */
const paths = {
  play: 'M6 4Q6 2 8 3L21 11Q22.5 12 21 13L8 21Q6 22 6 20Z',
  restart: 'M4 10a8.5 8.5 0 1 1 1.5 7M4 4v6h6',
  settings:
    'M9 5l1-3h4l1 3 2 1 3-.5 2 3.5-2.5 2v2l2.5 2-2 3.5-3-.5-2 1-1 3h-4l-1-3-2-1-3 .5L2 15l2.5-2v-2L2 9l2-3.5 3 .5zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  language: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2C6 7 6 17 12 22 18 17 18 7 12 2',
  check: 'M4 12l5 5L20 6',
  cancel: 'M5 5l14 14M5 19 19 5',
  install: 'M12 3v12m-5-5 5 5 5-5M3 16v4h18v-4',
  update: 'M4 10a8 8 0 0 1 14-3l2 3m0-6v6h-6M20 14a8 8 0 0 1-14 3l-2-3m0 6v-6h6',
  back: 'M10 5l-7 7 7 7M3 12h18',
};

/** Action represented by the accompanying text. */
interface Props {
  /** Symbol to show without adding a second accessible name. */
  name: keyof typeof paths;
}
defineProps<Props>();
</script>

<template>
  <svg
    :data-icon="name"
    aria-hidden="true"
    focusable="false"
    width="1.24em"
    height="1.24em"
    pointer-events="none"
    style="vertical-align: -0.24em; margin-inline-end: 0.4em"
    viewBox="0 0 24 24"
    :fill="name === 'play' ? 'currentColor' : 'none'"
    stroke="currentColor"
    stroke-width="2.4"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path :d="paths[name]" />
  </svg>
</template>
