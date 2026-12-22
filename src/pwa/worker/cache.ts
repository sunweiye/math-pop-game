import { cacheNames } from 'workbox-core';
import { getCacheKeyForURL } from 'workbox-precaching';
import { loadWithDeadline, OFFLINE_RESOURCE_TIMEOUT_MS } from '@/pwa/worker/network';
import { isValidResource } from '@/pwa/worker/validation';

/** Readiness of the exact resource set requested by navigation or offline preparation. */
interface CacheStatus {
  /** True only when the set is nonempty and every resource is valid. */
  ready: boolean;
  /** Unresolved resource URLs in manifest order. */
  missing: string[];
}

/** Navigation limits repair time, while manual preparation reports progress to its client. */
interface CacheOptions {
  /** Cancel further repairs when the navigation has returned the recovery page. */
  signal?: AbortSignal;
  /** Notify the requesting client after each resource check finishes. */
  reportProgress?: (completed: number) => void;
}

/** Finish the body before touching the cache so a stalled download cannot commit late. */
async function download(url: string, signal: AbortSignal): Promise<Response | undefined> {
  const fetched = await fetch(url, { credentials: 'same-origin', cache: 'reload', signal });
  if (!(await isValidResource(url, fetched))) {
    return;
  }
  await fetched.clone().arrayBuffer();
  signal.throwIfAborted();
  return fetched;
}

/**
 * Check current Workbox revision keys in manifest order and optionally repair invalid entries.
 *
 * @param shouldRepair - Fetch and recheck invalid or absent responses when a revision key exists.
 * @param urls - Game resources for navigation or the full manifest for offline checks.
 * @param options - Cancellation or progress reporting for the current caller.
 * @returns Readiness for a nonempty, fully valid set and the unresolved URLs in input order.
 */
export async function cacheStatus(
  shouldRepair: boolean,
  urls: readonly string[],
  { signal, reportProgress }: CacheOptions = {},
): Promise<CacheStatus> {
  const missing: string[] = [];
  const cache = await caches.open(cacheNames.precache);
  // Validation, repair and missing-resource reporting retain the manifest order.
  for (const [index, url] of urls.entries()) {
    const key = getCacheKeyForURL(url);
    if (!key) {
      missing.push(url);
      reportProgress?.(index + 1);
      continue;
    }
    let response = await cache.match(key);
    if (!(await isValidResource(url, response)) && shouldRepair) {
      signal?.throwIfAborted();
      try {
        const fetched = signal
          ? await download(url, signal)
          : await loadWithDeadline(OFFLINE_RESOURCE_TIMEOUT_MS, (repair) => download(url, repair));
        if (fetched) {
          // A failed WebKit install can leave an unreadable key that silently rejects put().
          // Remove only that missing revision after validating its replacement.
          if (!response) {
            await cache.delete(key);
            signal?.throwIfAborted();
          }
          await cache.put(key, fetched);
          response = await cache.match(key);
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof DOMException && error.name === 'TimeoutError') {
          // Stop a stalled batch rather than making every remaining miss wait again.
          return { ready: false, missing: [...missing, url] };
        }
        // Keep the missing resource visible; leave all usable entries intact.
      }
    }
    if (!(await isValidResource(url, response))) {
      missing.push(url);
    }
    reportProgress?.(index + 1);
  }
  return { ready: urls.length > 0 && missing.length === 0, missing };
}
