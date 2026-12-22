import { onMounted, onUnmounted, readonly, shallowRef } from 'vue';
import { createInstallation } from '@/pwa/client/install';
import { createRegistration } from '@/pwa/client/registration';
import type { PwaState, UsePwaApi, UsePwaOptions } from '@/pwa/types';

export type { PwaPanel, PwaState } from '@/pwa/types';

/**
 * Connects the host to installation prompts, offline readiness and worker updates.
 *
 * @remarks
 * Call during Vue setup. Registration starts on mount. Unmounting removes listeners,
 * cancels pending message requests and clears the activation timeout. An installed
 * worker can verify its cache even when a network update check fails.
 *
 * @param options - Live readiness and pause command of the currently mounted game.
 * @returns Readonly presentation state and commands for installation, recovery and updates.
 */
export function usePwa(options: UsePwaOptions): UsePwaApi {
  let isDisposed = false;
  const cleanup: (() => void)[] = [];
  const installation = createInstallation(() => state.value, patch);
  const state = shallowRef<PwaState>({
    cache: 'preparing',
    offline: !navigator.onLine,
    standalone: installation.isStandalone(),
    installAvailable: false,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  });
  const registration = createRegistration({
    state,
    isReady: options.isReady,
    isDisposed: () => isDisposed,
    patch,
    listen,
  });

  /** Replace the shallow state object while mounted, ignoring late asynchronous results. */
  function patch(value: Partial<PwaState>) {
    if (!isDisposed) {
      state.value = { ...state.value, ...value };
    }
  }

  /** Register a browser listener together with its matching unmount cleanup. */
  function listen(target: EventTarget, event: string, handler: EventListener) {
    target.addEventListener(event, handler);
    cleanup.push(() => target.removeEventListener(event, handler));
  }

  function openStatus() {
    const { panel, updating } = state.value;
    if (updating) {
      return;
    }
    // Returning from installation must not pause an already suspended round again.
    const isReturning = ['install', 'ios', 'unavailable', 'installed'].includes(panel);
    if (isReturning || (panel === 'none' && (options.isReady() || options.pauseForStatus()))) {
      patch({ panel: 'status' });
    }
  }

  /** Do not dismiss a confirmed update while the worker is activating. */
  function closePanel() {
    if (!state.value.updating) {
      patch({ panel: 'none' });
    }
  }

  onMounted(() => {
    listen(window, 'online', () => patch({ offline: false }));
    listen(window, 'offline', () => patch({ offline: true }));
    installation.mount(listen);
    // Startup proceeds asynchronously; initialize handles its registration/cache failure paths.
    void registration.initialize();
  });

  onUnmounted(() => {
    isDisposed = true;
    for (const remove of cleanup) {
      remove();
    }
    registration.dispose();
  });

  return {
    state: readonly(state),
    openStatus,
    openInstall: installation.openInstall,
    install: installation.install,
    closePanel,
    canUpdate: registration.canUpdate,
    requestUpdate: registration.requestUpdate,
    confirmUpdate: registration.confirmUpdate,
    retry: registration.retry,
  };
}
