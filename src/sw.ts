/// <reference lib="webworker" />
import type { RouteHandlerCallbackOptions } from 'workbox-core';
import {
  addPlugins,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { recoveryHtml } from '@/pwa/recovery/recovery';
import { resolveBrowserLocale } from '@/i18n/locale';
import { cacheStatus } from '@/pwa/worker/cache';
import { loadWithDeadline, NAVIGATION_TIMEOUT_MS, PRECACHE_DEADLINE } from '@/pwa/worker/network';
import { fetchReplacementShell } from '@/pwa/worker/shell';
import { applyUpdate } from '@/pwa/worker/update';
import { isRecord } from '@/pwa/worker/validation';

declare const self: ServiceWorkerGlobalScope;

const entries = self.__WB_MANIFEST;
const resourceURLs = entries.map(
  (entry) => new URL(typeof entry === 'string' ? entry : entry.url, self.registration.scope).href,
);
/**
 * Navigation requires the game shell and its assets. Optional recovery resources
 * are checked by full offline preparation but cannot block an intact game shell.
 */
const gameURLs = resourceURLs.filter((url) => {
  const path = new URL(url).pathname;
  return path === '/index.html' || path.startsWith('/assets/');
});

/** Prefer this build, then try a complete online replacement while time remains. */
async function loadShell(
  options: RouteHandlerCallbackOptions,
  signal: AbortSignal,
): Promise<Response | undefined> {
  try {
    if ((await cacheStatus(true, gameURLs, { signal })).ready && !signal.aborted) {
      return await createHandlerBoundToURL('/index.html')(options);
    }
  } catch {
    // Cache storage itself may be unavailable. Try the online shell before recovery.
  }
  signal.throwIfAborted();
  return fetchReplacementShell(signal);
}

// Navigation must run before Workbox's directory-index precache route.
registerRoute(
  new NavigationRoute(async (options) => {
    try {
      // All repairs and replacement checks share one deadline per navigation.
      const shell = await loadWithDeadline(NAVIGATION_TIMEOUT_MS, (signal) =>
        loadShell(options, signal),
      );
      if (shell) {
        return shell;
      }
    } catch {
      // The independent recovery page also works offline or during an incomplete deploy.
    }

    return new Response(recoveryHtml(resolveBrowserLocale(self.navigator)), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }),
);

addPlugins([PRECACHE_DEADLINE]);
precacheAndRoute(entries);
cleanupOutdatedCaches();

self.addEventListener('message', (event) => {
  const payload: unknown = event.data;
  const type: unknown = isRecord(payload) ? payload.type : undefined;
  const port = event.ports[0];
  if (!port || !['CACHE_STATUS', 'PREPARE_OFFLINE', 'APPLY_UPDATE'].includes(String(type))) {
    return;
  }
  // Clients that do not request progress expect a single, final reply.
  const reportProgress =
    type === 'PREPARE_OFFLINE' && isRecord(payload) && payload.progress === true
      ? (completed: number) =>
          port.postMessage({
            type: 'PREPARE_OFFLINE_PROGRESS',
            completed,
            total: resourceURLs.length,
          })
      : undefined;
  event.waitUntil(
    (async () => {
      try {
        const result =
          type === 'APPLY_UPDATE'
            ? await applyUpdate(event.source)
            : await cacheStatus(type === 'PREPARE_OFFLINE', resourceURLs, { reportProgress });
        port.postMessage({ type, buildId: __BUILD_ID__, ...result });
      } catch {
        port.postMessage({
          type,
          buildId: __BUILD_ID__,
          ...(type === 'APPLY_UPDATE'
            ? { ok: false, reason: 'failed' }
            : { ready: false, missing: resourceURLs }),
        });
      }
    })(),
  );
});
