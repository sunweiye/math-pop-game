import { watch } from 'vue';
import type { PwaState } from '@/pwa/types';

const ACTIVATION_TIMEOUT_MS = 15000;

/** Activation can precede its acknowledgement or arrive after a timeout. */
interface Activation {
  /** Remember the acknowledged worker and wait for activation if needed. */
  approve(worker: ServiceWorker): void;
  /** Clear approval when the request was refused or failed. */
  forget(): void;
  /** Wait again only if the approved worker has moved into the active slot. */
  retry(active: ServiceWorker | null | undefined): void;
  /** Return whether an activation event belongs to the confirmed update. */
  isApproved(worker: ServiceWorker | null): boolean;
  /** Reload once after activation if the host is ready. */
  reloadUpdated(): void;
  /** Release the activation deadline on host teardown. */
  dispose(): void;
}

/** Track approved updates during setup so Vue owns the readiness watcher. */
export function createActivation(
  isReady: () => boolean,
  isDisposed: () => boolean,
  patch: (value: Partial<PwaState>) => void,
): Activation {
  let updateWorker: ServiceWorker | undefined;
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  let hasReloaded = false;

  /** An activation event or a matching controller can arrive before the approval reply. */
  function hasActivated(worker: ServiceWorker): boolean {
    return worker.state === 'activated' || navigator.serviceWorker.controller === worker;
  }

  /** Reload only an approved update, once the game can safely leave the current page. */
  function reloadUpdated(): void {
    if (isDisposed() || hasReloaded || !updateWorker || !hasActivated(updateWorker) || !isReady()) {
      return;
    }
    hasReloaded = true;
    clearTimeout(updateTimer);
    location.reload();
  }

  // A late activation may arrive during a round started after the timeout.
  watch(isReady, reloadUpdated);

  /** Release the dialog on timeout without forgetting the approved worker. */
  function waitForActivation(): void {
    updateTimer = setTimeout(() => {
      patch({ updating: false, panel: 'update-failed' });
    }, ACTIVATION_TIMEOUT_MS);
  }

  function approve(worker: ServiceWorker): void {
    updateWorker = worker;
    if (hasActivated(worker)) {
      reloadUpdated();
    } else {
      waitForActivation();
    }
  }

  function forget(): void {
    updateWorker = undefined;
  }

  function retry(active: ServiceWorker | null | undefined): void {
    if (!updateWorker || active !== updateWorker) {
      return;
    }
    if (updateWorker.state === 'activating') {
      patch({ updating: true });
      waitForActivation();
    } else {
      reloadUpdated();
    }
  }

  function isApproved(worker: ServiceWorker | null): boolean {
    return worker === updateWorker;
  }

  function dispose(): void {
    clearTimeout(updateTimer);
  }

  return { approve, forget, retry, isApproved, reloadUpdated, dispose };
}
