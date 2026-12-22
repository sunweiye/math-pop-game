import type { WorkboxPlugin } from 'workbox-core';

// Foreground requests must recover quickly. Offline downloads get longer per
// resource, but must finish before the client's idle progress deadline.
export const NAVIGATION_TIMEOUT_MS = 8_000;
export const OFFLINE_RESOURCE_TIMEOUT_MS = 45_000;

/** Workbox fetches only on a cache miss. Keep cancellation active through body consumption. */
export const PRECACHE_DEADLINE: WorkboxPlugin = {
  async requestWillFetch({ request, event, state }) {
    const duration = event.type === 'install' ? OFFLINE_RESOURCE_TIMEOUT_MS : NAVIGATION_TIMEOUT_MS;
    // WebKit can lose a composed timeout signal across Workbox request clones.
    const controller = new AbortController();
    const cancel = (): void => controller.abort(request.signal.reason);
    if (request.signal.aborted) {
      cancel();
    } else {
      request.signal.addEventListener('abort', cancel, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), duration);
    const outgoing = new Request(request, { signal: controller.signal });
    if (state) {
      // Keep the outgoing signal alive until the body finishes. WebKit can
      // lose cancellation if only Workbox's later request clone survives.
      state.signal = outgoing.signal;
      state.dispose = () => {
        clearTimeout(timer);
        request.signal.removeEventListener('abort', cancel);
      };
    }
    return outgoing;
  },
  async fetchDidSucceed({ request, response, state }) {
    // Keep ownership of the stream until the full resource can be handed to
    // the cache or the page. Some streams do not reject on cancellation.
    const signal: AbortSignal = state?.signal ?? request.signal;
    signal.throwIfAborted();
    let cancel: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      await Promise.race([response.clone().arrayBuffer(), aborted]);
      return response;
    } finally {
      if (cancel) {
        signal.removeEventListener('abort', cancel);
      }
      state?.dispose();
    }
  },
  async fetchDidFail({ state }) {
    state?.dispose();
  },
};

/** Bound the caller's wait even if a pending cache operation or stream ignores cancellation. */
export async function loadWithDeadline(
  timeoutMs: number,
  load: (signal: AbortSignal) => Promise<Response | undefined>,
): Promise<Response | undefined> {
  const controller = new AbortController();
  let timer: number | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new DOMException('Download timed out', 'TimeoutError')),
      timeoutMs,
    );
  });
  try {
    const response = await Promise.race([load(controller.signal), deadline]);
    if (!response) {
      controller.abort();
    }
    return response;
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
