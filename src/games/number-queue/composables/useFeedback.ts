import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { ERROR_SHAKE_MS, PROGRESS_PULSE_MS, REDUCED_SUCCESS_MS } from '../animation-durations';
import type { UseFeedbackApi, UseFeedbackOptions } from '../types';

/**
 * Adapts engine feedback to short-lived visual cues.
 *
 * @remarks
 * Timers control decoration only. A newer event, a hidden page or teardown invalidates
 * pending effects without changing simulation deadlines or round progress.
 *
 * @param options - Reactive getters for current feedback, dialog state and board scale.
 * @returns Motion preference and flags for animated or static cues.
 */
export function useFeedback(options: UseFeedbackOptions): UseFeedbackApi {
  const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const isReducedMotion = ref(motionPreference?.matches ?? false);
  const decoration = ref<'correct' | 'incorrect' | null>(null);
  let decorationGeneration = 0;
  let decorationTimer: number | undefined;
  const isProgressPulseActive = computed(
    () => decoration.value === 'correct' && !isReducedMotion.value,
  );
  const isProgressOutlineActive = computed(
    () => decoration.value === 'correct' && isReducedMotion.value,
  );
  const isErrorFeedbackActive = computed(
    () => decoration.value === 'incorrect' && !isReducedMotion.value,
  );
  watch(
    [() => options.feedback()?.id, options.status, options.isObscuredByHost, options.modal],
    async ([id], [previousId]) => {
      clearDecoration();
      const feedback = options.feedback();
      if (
        id === previousId ||
        !feedback ||
        (feedback.kind !== 'correct' && feedback.kind !== 'incorrect') ||
        !canDecorate()
      ) {
        return;
      }
      // clearTimeout cannot cancel this watcher while it awaits nextTick. A resize or
      // scroll can invalidate the pending effect without changing the feedback ID.
      const generation = decorationGeneration;

      // Let Vue remove the previous decoration from the DOM before reapplying it.
      // Otherwise, batched updates can hide the reset between two effects of the same kind.
      await nextTick();

      if (generation !== decorationGeneration || id !== options.feedback()?.id || !canDecorate()) {
        return;
      }

      // Reduced motion skips only the shake for a wrong answer. GameHud and GameBoard
      // keep the ≠ sign, equation outline and both ball rings until the feedback changes.
      // Correct answers still use a timer to clear the static progress and theme cues.
      if (feedback.kind === 'incorrect' && isReducedMotion.value) {
        return;
      }

      decoration.value = feedback.kind;
      let duration: number;
      if (feedback.kind === 'incorrect') {
        duration = ERROR_SHAKE_MS;
      } else if (isReducedMotion.value) {
        duration = REDUCED_SUCCESS_MS;
      } else {
        duration = PROGRESS_PULSE_MS;
      }
      decorationTimer = window.setTimeout(() => {
        if (generation === decorationGeneration) {
          clearDecoration();
        }
      }, duration);
    },
    { flush: 'sync' },
  );

  /** Invalidate both queued Vue updates and timeout callbacks from the previous effect. */
  function clearDecoration() {
    decorationGeneration += 1;
    window.clearTimeout(decorationTimer);
    decoration.value = null;
  }
  /** Stop the current animation as soon as the system motion preference changes. */
  function changeMotion(event: MediaQueryListEvent) {
    isReducedMotion.value = event.matches;
    clearDecoration();
  }
  /** Discard hidden-page feedback so returning to the tab cannot replay a stale cue. */
  function hideDecoration() {
    if (document.visibilityState === 'hidden') {
      clearDecoration();
    }
  }
  /** Allow feedback only during visible play with no dialog covering the board. */
  function canDecorate() {
    return (
      options.status() === 'running' &&
      !options.isObscuredByHost() &&
      !options.modal() &&
      document.visibilityState !== 'hidden'
    );
  }

  // A container-only resize must invalidate a pending cue before its nextTick resumes.
  watch(options.scale, clearDecoration, { flush: 'sync' });

  onMounted(() => {
    motionPreference?.addEventListener('change', changeMotion);
    document.addEventListener('visibilitychange', hideDecoration);
    window.addEventListener('pagehide', clearDecoration);
    // A window resize cancels cues even when the board width stays the same.
    window.addEventListener('resize', clearDecoration);
    window.addEventListener('scroll', clearDecoration, true);
  });

  onUnmounted(() => {
    clearDecoration();
    motionPreference?.removeEventListener('change', changeMotion);
    document.removeEventListener('visibilitychange', hideDecoration);
    window.removeEventListener('pagehide', clearDecoration);
    window.removeEventListener('resize', clearDecoration);
    window.removeEventListener('scroll', clearDecoration, true);
  });

  return {
    reducedMotion: isReducedMotion,
    progressPulse: isProgressPulseActive,
    progressStatic: isProgressOutlineActive,
    errorActive: isErrorFeedbackActive,
  };
}
