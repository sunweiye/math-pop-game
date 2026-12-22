import { nextTick, onUnmounted, watch } from 'vue';
import type { UseFocusApi, UseFocusOptions } from '../types';

/**
 * Restores keyboard focus across dialog changes and removal of the focused ball.
 *
 * @remarks
 * Each dialog transition invalidates earlier requests. After Vue patches the DOM,
 * only the latest request may focus a control, so a late callback cannot steal focus.
 *
 * @param options - Live game state and accessors for the currently mounted controls.
 * @returns Commands for remembering the pause and settings openers.
 */
export function useFocus(options: UseFocusOptions): UseFocusApi {
  let returnFocus: HTMLElement | null = null;
  let focusRequest = 0;
  let shouldRestoreSettings = false;
  watch(
    [options.isObscuredByHost, options.modal, options.status],
    async ([isObscuredByHost, modal, state], [isPreviouslyObscuredByHost]) => {
      const request = ++focusRequest;
      if (isObscuredByHost) {
        return;
      }
      // On release the DOM is patched. Set the fallback before the host restores its opener.
      if (!isPreviouslyObscuredByHost) {
        await nextTick();
      }

      if (
        request !== focusRequest ||
        state !== options.status() ||
        options.isObscuredByHost() ||
        modal !== options.modal()
      ) {
        return;
      }

      const isReturningFromSettings = isPreviouslyObscuredByHost && shouldRestoreSettings;
      shouldRestoreSettings = false;
      if (modal) {
        let target: HTMLElement | null | undefined;
        if (modal === 'paused' && isReturningFromSettings) {
          target = options.dialog()?.querySelector('[data-settings]');
        }
        (
          target ??
          options.dialog()?.querySelector<HTMLElement>('[data-default-focus]:not(:disabled)') ??
          options.dialog()
        )?.focus();
        // Focus alone can leave a partially visible action clipped inside the pause menu.
        target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      } else if (state === 'ready') {
        const frame = options.frame();
        if (isReturningFromSettings) {
          frame?.querySelector<HTMLElement>('[data-settings]')?.focus({ preventScroll: true });
        } else {
          options.startButton()?.focus({ preventScroll: true });
        }
        // Keep the top controls visible even when the start button sits below the fold.
        if (frame && frame.getBoundingClientRect().top < 0) {
          frame.scrollIntoView?.({ block: 'start', inline: 'nearest' });
        }
      } else if (state === 'running') {
        if (
          returnFocus?.isConnected &&
          !returnFocus.closest('[inert]') &&
          !returnFocus.matches(':disabled, [aria-disabled="true"]')
        ) {
          returnFocus.focus();
        } else {
          focusBallOrPause();
        }
      }
    },
    { immediate: true, flush: 'post' },
  );

  /** Detect removal before Vue detaches the button, without building a key for the whole queue. */
  function isFocusedBallMissing(): boolean {
    // Track snapshots even before a ball receives focus, since activeElement is not reactive.
    const balls = options.balls();
    const focused = document.activeElement;
    const id = focused instanceof HTMLElement ? focused.dataset.ballId : undefined;
    if (id === undefined) {
      return false;
    }
    const ballId = Number(id);
    return !balls.some((ball) => ball.id === ballId);
  }

  // Capture removal before Vue detaches the focused button. Closure or refill can
  // keep every survivor disabled for several frames, even when the IDs stay fixed.
  let pendingBallFocus: number | undefined;
  watch(
    [options.hasSelectableBall, isFocusedBallMissing],
    async ([hasSelectableBall, wasFocusedBallRemoved]) => {
      if (wasFocusedBallRemoved) {
        pendingBallFocus = focusRequest;
      }
      if (pendingBallFocus === undefined || !hasSelectableBall) {
        return;
      }
      const request = pendingBallFocus;
      pendingBallFocus = undefined;
      await nextTick();
      // Removal normally returns focus to the body. Respect a deliberate move elsewhere.
      if (
        request === focusRequest &&
        document.activeElement === document.body &&
        options.status() === 'running' &&
        !options.isObscuredByHost() &&
        !options.modal()
      ) {
        focusBallOrPause();
      }
    },
  );

  /** Remember the active control before the pause menu takes focus. */
  function rememberFocus() {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  /** A paused settings button is remounted after the host closes, so resolve it by its data attribute later. */
  function rememberSettingsFocus() {
    shouldRestoreSettings = true;
  }

  /** Prefer the first selectable ball in DOM order, falling back to the pause control. */
  function focusBallOrPause() {
    const ball = options
      .frame()
      ?.querySelector<HTMLButtonElement>(
        '[data-ball-id]:not(:disabled):not([aria-disabled="true"])',
      );
    (ball ?? options.pauseButton())?.focus();
  }

  onUnmounted(() => {
    // Invalidate pending nextTick callbacks so they cannot move focus after unmount.
    focusRequest += 1;
  });

  return { rememberFocus, rememberSettingsFocus };
}
