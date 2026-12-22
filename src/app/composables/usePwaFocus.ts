import { nextTick, onUnmounted, watch } from 'vue';
import type { GameHostApi } from '@/contracts/game-host';
import type { PwaState } from '@/pwa/types';

/** The active game and the host controls that can receive focus. */
interface PwaFocusOptions {
  /** Current instance, or null while the game is unmounted. */
  game: () => GameHostApi | null;
  /** Current host dialog, offline preparation and update state. */
  state: () => Pick<PwaState, 'panel' | 'cache' | 'updating'>;
  /** The active host dialog, or null when no panel is mounted. */
  dialog: () => HTMLElement | null;
  /** Live status line in the application panel. */
  cacheStatus: () => HTMLElement | null;
  /** Status button in the app header, or null while the button is unmounted. */
  statusButton: () => HTMLElement | null;
}

/** Keep host focus requests local to the current game and dialog transition. */
export function usePwaFocus(options: PwaFocusOptions): void {
  let request = 0;

  watch(
    [options.game, () => options.state().panel, () => options.state().updating],
    async ([game, panel, updating], [previousGame, previousPanel]) => {
      const current = ++request;
      // Wait until the game has released its controls and chosen its fallback focus.
      await nextTick();

      if (
        current !== request ||
        game !== options.game() ||
        panel !== options.state().panel ||
        updating !== options.state().updating
      ) {
        return;
      }

      if (panel !== 'none' || updating) {
        const dialog = options.dialog();
        const installButton =
          panel === 'status' && previousPanel && previousPanel !== 'none'
            ? dialog?.querySelector<HTMLElement>('[data-install]')
            : null;
        (
          installButton ??
          dialog?.querySelector<HTMLElement>('[data-default-focus]:not(:disabled)') ??
          dialog
        )?.focus();
        return;
      }

      if (
        game !== previousGame ||
        !previousPanel ||
        previousPanel === 'none' ||
        !game?.ready ||
        game.obscured
      ) {
        return;
      }

      const target = options.statusButton();
      if (target?.isConnected && !target.closest('[inert]') && !target.matches(':disabled')) {
        target.focus();
        target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    },
    { immediate: true, flush: 'post' },
  );

  watch(
    () => options.state().cache,
    async (cache, previous) => {
      if (previous !== 'error' || cache !== 'preparing' || options.state().panel !== 'status') {
        return;
      }
      // Capture the game at retry time. The retry button disappears on the next render.
      const current = request;
      const game = options.game();
      const wasReady = game?.ready;
      await nextTick();
      const state = options.state();
      if (
        current === request &&
        game === options.game() &&
        game !== null &&
        game.ready === wasReady &&
        !game.obscured &&
        state.panel === 'status' &&
        !state.updating
      ) {
        options.cacheStatus()?.focus();
      }
    },
    { flush: 'sync' },
  );

  onUnmounted(() => {
    request += 1;
  });
}
