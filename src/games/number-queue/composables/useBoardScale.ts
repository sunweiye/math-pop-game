import { onMounted, onUnmounted, readonly, ref, type Ref } from 'vue';

const LOGICAL_BOARD_WIDTH = 360;

/**
 * Fit the logical board to its frame, keeping the last scale while the frame is hidden.
 *
 * @param frame - Board container, or null while it is absent from the DOM.
 * @returns Read-only ratio of CSS pixels to logical units, initially one.
 */
export function useBoardScale(frame: Readonly<Ref<HTMLElement | null>>): Readonly<Ref<number>> {
  const scale = ref(1);
  let observer: ResizeObserver | undefined;

  function measureFrame() {
    const width = frame.value?.getBoundingClientRect().width;
    if (width !== undefined && width > 0) {
      scale.value = width / LOGICAL_BOARD_WIDTH;
    }
  }

  onMounted(() => {
    measureFrame();
    if (typeof ResizeObserver !== 'undefined' && frame.value) {
      observer = new ResizeObserver(measureFrame);
      observer.observe(frame.value);
    }
    window.addEventListener('resize', measureFrame);
  });

  onUnmounted(() => {
    observer?.disconnect();
    window.removeEventListener('resize', measureFrame);
  });

  return readonly(scale);
}
