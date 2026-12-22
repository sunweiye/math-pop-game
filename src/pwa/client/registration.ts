import { nextTick } from 'vue';
import { createActivation } from '@/pwa/client/activation';
import { createWorkerMessaging } from '@/pwa/client/messaging';
import type { PwaState, UsePwaApi, UsePwaOptions } from '@/pwa/types';

const REGISTRATION_TIMEOUT_MS = 15_000;
const FIRST_INSTALL_TIMEOUT_MS = 60_000;

/** Host capabilities needed to observe registration and publish changes. */
interface RegistrationOptions extends Pick<UsePwaApi, 'state'>, Pick<UsePwaOptions, 'isReady'> {
  /** Ignore late browser results after host teardown. */
  isDisposed(): boolean;
  /** Apply a partial change to the host's presentation state. */
  patch(value: Partial<PwaState>): void;
  /** Track each binding for removal when the host unmounts. */
  listen(target: EventTarget, event: string, handler: EventListener): void;
}

/** Host commands backed by one current service worker registration. */
interface Registration extends Pick<
  UsePwaApi,
  'canUpdate' | 'requestUpdate' | 'confirmUpdate' | 'retry'
> {
  /** Adopt existing offline resources before checking the network. */
  initialize(): Promise<void>;
  /** Release registration, messaging and activation waits after removing listeners. */
  dispose(): void;
}

/** Coordinate checks, retries and update decisions against the same registration. */
export function createRegistration({
  state,
  isReady,
  isDisposed,
  patch,
  listen,
}: RegistrationOptions): Registration {
  const { message, cancelAll } = createWorkerMessaging();
  const activation = createActivation(isReady, isDisposed, patch);
  const buildId = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : '';
  const observedWorkers = new WeakSet<ServiceWorker>();
  const observedContainers = new WeakSet<ServiceWorkerContainer>();
  let registration: ServiceWorkerRegistration | undefined;
  let verifiedWorker: ServiceWorker | undefined;
  let hasFailedFirstInstall = false;
  let registrationAttempt = 0;
  let stopRegistrationWait: (() => void) | undefined;
  let installTimer: ReturnType<typeof setTimeout> | undefined;

  /** Expose a background cache failure without interrupting an active round. */
  function cacheFailure() {
    clearTimeout(installTimer);
    patch({ cache: 'error' });
  }

  /**
   * Accept readiness only from the still-active worker serving this page's build.
   *
   * @param worker - Worker whose cache should be checked.
   * @param shouldRepair - Request a repair attempt before reporting missing resources.
   */
  async function verify(worker: ServiceWorker, shouldRepair = false) {
    // Both timeouts and replies can arrive after the active worker changes.
    const operation = shouldRepair ? 'PREPARE_OFFLINE' : 'CACHE_STATUS';
    const reply = await message(worker, operation).catch(() => undefined);
    const current = registration?.active;
    if (isDisposed() || (current && current !== worker && current === verifiedWorker)) {
      return;
    }
    // Without a replacement check, a lost worker must leave preparation retryable.
    if (worker !== current || !reply) {
      if (state.value.cache === 'preparing') {
        cacheFailure();
      }
      return;
    }
    if (buildId && reply.buildId === buildId && reply.ready === true) {
      patch({ cache: 'ready' });
    } else {
      cacheFailure();
    }
  }

  /** Distinguish activation of a confirmed update from ordinary installation progress. */
  function observeWorker(worker: ServiceWorker) {
    if (!registration || observedWorkers.has(worker)) {
      return;
    }
    const owner = registration;
    observedWorkers.add(worker);
    listen(worker, 'statechange', () => {
      if (registration !== owner) {
        return;
      }
      if (worker.state === 'redundant') {
        // A failed first install never resolves serviceWorker.ready. A replacement
        // install or an existing version must retain its own readiness state.
        if (!owner.active && !owner.waiting && (!owner.installing || owner.installing === worker)) {
          hasFailedFirstInstall = true;
          cacheFailure();
        }
        return;
      }
      if (worker.state === 'activated' && activation.isApproved(worker)) {
        activation.reloadUpdated();
      } else if (worker.state === 'activated' || worker.state === 'installed') {
        syncRegistration();
      }
    });
  }

  /** A first install can briefly wait without an older worker to replace. */
  function waitingUpdate() {
    return registration?.active ? registration.waiting : null;
  }

  /** Refresh waiting-worker state and start one automatic check per new active worker. */
  function syncRegistration() {
    if (!registration || isDisposed()) {
      return;
    }
    patch({ updateAvailable: !!waitingUpdate() });
    const active = registration.active;
    if (active && active !== verifiedWorker) {
      // Cache checks and repairs now use their own message deadlines.
      stopRegistrationWait?.();
      clearTimeout(installTimer);
      verifiedWorker = active;
      // Retrying a failed first install can leave holes in the new worker's precache.
      // Only an explicit retry changes the error back to preparing.
      const shouldRepair = hasFailedFirstInstall && state.value.cache === 'preparing';
      hasFailedFirstInstall = false;
      // Verification handles its own cache failures; registration observation must not wait for it.
      void verify(active, shouldRepair);
    }
  }

  /** Observe registration changes without attaching another listener to the same registration. */
  function adopt(value: ServiceWorkerRegistration) {
    if (isDisposed()) {
      return;
    }
    if (registration !== value) {
      listen(value, 'updatefound', () => {
        if (registration !== value) {
          return;
        }
        if (value.installing) {
          observeWorker(value.installing);
        }
        syncRegistration();
      });
      // Keep the current worker's pending cache check valid if attaching the listener fails.
      registration = value;
    }
    // A retry can reuse a registration whose installing worker has changed.
    if (value.installing) {
      observeWorker(value.installing);
    }
    syncRegistration();
  }

  /** An active worker can still verify its cache independently of the readiness observer. */
  function registrationFailure() {
    if (!isDisposed() && !registration?.active && state.value.cache !== 'ready') {
      cacheFailure();
    }
  }

  /** Adopt an installed registration first so offline play need not wait for a network check. */
  async function initialize() {
    if (!import.meta.env.PROD) {
      return;
    }
    if (!('serviceWorker' in navigator)) {
      cacheFailure();
      return;
    }
    let container: ServiceWorkerContainer;
    try {
      container = navigator.serviceWorker;
      if (!observedContainers.has(container)) {
        listen(container, 'controllerchange', () => {
          if (activation.isApproved(container.controller)) {
            activation.reloadUpdated();
          }
        });
        observedContainers.add(container);
      }
    } catch {
      // Storage policies can deny access even when the service worker API is present.
      registrationFailure();
      return;
    }
    // Browser registration cannot be aborted. Bound the caller's wait and ignore late results.
    stopRegistrationWait?.();
    registrationAttempt += 1;
    const attempt = registrationAttempt;
    const deadline = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        registrationAttempt += 1;
        registrationFailure();
        resolve();
      }, REGISTRATION_TIMEOUT_MS);
      stopRegistrationWait = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    const stop = stopRegistrationWait;
    try {
      await Promise.race([register(container, attempt), deadline]);
    } finally {
      stop?.();
      if (stopRegistrationWait === stop) {
        stopRegistrationWait = undefined;
      }
    }
  }

  /** Use one deadline for the lookup and script registration, then allow time for precaching. */
  async function register(container: ServiceWorkerContainer, attempt: number): Promise<void> {
    function isCurrent(): boolean {
      return !isDisposed() && registrationAttempt === attempt;
    }

    try {
      const existing = await container.getRegistration('/');
      if (!isCurrent()) {
        return;
      }
      if (existing) {
        adopt(existing);
      }
    } catch {
      // A failed registration lookup is followed by the normal registration attempt.
    }
    if (!isCurrent()) {
      return;
    }
    try {
      const value = await container.register('/sw.js', { scope: '/', updateViaCache: 'none' });
      if (!isCurrent()) {
        return;
      }
      adopt(value);
      if (!value.active && state.value.cache === 'preparing') {
        installTimer = setTimeout(registrationFailure, FIRST_INSTALL_TIMEOUT_MS);
      }
      // A network update check is best effort; installed offline caches remain usable.
      void value.update().catch(() => {
        // A failed network check does not invalidate the already adopted registration.
      });
      // Observe first activation without blocking verification of an installed worker.
      void container.ready
        .then((ready) => {
          if (isCurrent()) {
            adopt(ready);
          }
        })
        .catch(() => {
          if (isCurrent()) {
            registrationFailure();
          }
        });
    } catch {
      if (isCurrent()) {
        registrationFailure();
      }
    }
  }

  /** Recheck readiness when requesting and confirming an update. */
  function canUpdate() {
    return isReady() && !state.value.updating;
  }

  /** Ask for confirmation only while a waiting worker is still available. */
  function requestUpdate() {
    if (canUpdate() && waitingUpdate()) {
      patch({ panel: 'update-confirm' });
    }
  }

  /**
   * Request activation from the waiting worker and reload only once activation is observed.
   *
   * @remarks
   * A second open window can prevent activation. After a successful reply, allow up to
   * 15 seconds for activation before offering a retry. The reply alone cannot prove
   * that the new worker is active.
   */
  async function confirmUpdate() {
    const { panel } = state.value;
    if (!canUpdate() || !['update-confirm', 'other-tab', 'update-failed'].includes(panel)) {
      return;
    }
    const worker = waitingUpdate();
    if (!worker) {
      // Activation moves the worker out of waiting. Retry the wait, not the command.
      if (panel === 'update-failed') {
        activation.retry(registration?.active);
      }
      return;
    }
    observeWorker(worker);
    patch({ updating: true });
    try {
      const reply = await message(worker, 'APPLY_UPDATE');
      if (!reply.ok || !reply.buildId) {
        activation.forget();
        patch({
          updating: false,
          panel: reply.reason === 'other-tab' ? 'other-tab' : 'update-failed',
        });
        return;
      }
      activation.approve(worker);
    } catch {
      activation.forget();
      patch({ updating: false, panel: 'update-failed' });
    }
  }

  /** Retry registration if needed, otherwise ask the active worker to repair its cache. */
  async function retry() {
    if (isDisposed() || state.value.cache === 'preparing') {
      return;
    }
    patch({ cache: 'preparing', offline: !navigator.onLine });
    const worker = registration?.active;
    if (!worker) {
      // Render the live status before initialization can fail synchronously.
      await nextTick();
      if (isDisposed()) {
        return;
      }
      await initialize();
      return;
    }
    await verify(worker, true);
  }

  function dispose(): void {
    stopRegistrationWait?.();
    clearTimeout(installTimer);
    cancelAll();
    activation.dispose();
  }

  return { initialize, canUpdate, requestUpdate, confirmUpdate, retry, dispose };
}
