import { expect, test as base, type Page } from '@playwright/test';
import { startDefaultRound } from '../../fixtures/games/number-queue/gameplay';
import { withPwaBuilds, type PwaBuilds } from '../../fixtures/shared/pwa-builds';
import { pwaServer } from '../../fixtures/shared/pwa-server';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type VersionedServer = Awaited<ReturnType<typeof pwaServer>> & PwaBuilds;
const test = base.extend<{ server: VersionedServer }, { builds: PwaBuilds }>({
  // eslint-disable-next-line no-empty-pattern -- A worker fixture must destructure its dependencies.
  builds: [async ({}, use) => withPwaBuilds(use), { scope: 'worker' }],
  server: async ({ context, builds }, use) => {
    const { a, b, buildA, buildB } = builds;
    expect(buildA).not.toBe(buildB);
    // Identical legal draws leave pairs in each batch on both versions. The game
    // still owns the shuffle, visible queue, clock and every progress change.
    await context.addInitScript(() => {
      Math.random = () => 0.9999999999999999;
    });
    const server = await pwaServer(a, b);
    // Offline/cache recovery cases exercise the real new candidate by default.
    server.state.build = 'b';
    try {
      await use(Object.assign(server, builds));
    } finally {
      await server.close();
    }
  },
});

async function expectCache(page: Page, label: string): Promise<void> {
  const trigger = page.locator('.app-status-button');
  await trigger.click();
  await expect(page.locator('.app-status-dialog .cache-status')).toHaveText(label, {
    timeout: 15000,
  });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(trigger).toBeFocused();
}

async function returnToReady(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator('.game-world[inert]')).toHaveCount(1);
  await expect(
    page.locator('.app-header[inert][aria-hidden="true"] .app-status-button'),
  ).toBeDisabled();
  await expect(page.locator('[data-update], [data-install]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Restart game', exact: true }).click();
  await expect(page.locator('.round-setup-dialog')).toBeVisible();
  await expect(page.locator('.game-world[inert]')).toHaveCount(1);
  await expect(
    page.locator('.app-header[inert][aria-hidden="true"] .app-status-button'),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('.start-button')).toBeFocused();
}

async function ready(page: Page, origin: string, build: string) {
  await page.goto(origin);
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toBeVisible();
  await expect(page.locator('meta[name="math-pop-build"]')).toHaveAttribute('content', build);
  await expectCache(page, 'Ready for offline play');
}

async function popPair(page: Page, expectedCleared = 2): Promise<void> {
  // A new pair may arrive after closure or refill. Only choose live, enabled IDs.
  const pair = await page.waitForFunction(
    () => {
      const buttons = document.querySelectorAll<HTMLButtonElement>(
        'button[data-ball-id]:enabled:not([aria-disabled="true"])',
      );
      const values = Array.from(buttons, (node) => ({
        id: node.dataset.ballId,
        value: Number(node.querySelector('.ball-number')?.textContent),
      }));
      for (const [index, first] of values.entries()) {
        const match = values.slice(index + 1).find((other) => first.value + other.value === 10);
        if (first.id && match?.id) {
          return [first.id, match.id];
        }
      }
      return null;
    },
    undefined,
    { timeout: 15000 },
  );
  // The balls move between hits, so remeasure the center for each physical click.
  const ids = await pair.jsonValue();
  expect(ids).toHaveLength(2);
  // waitForFunction only returns a truthy pair and its length is asserted above.
  for (const id of ids!) {
    const button = page.locator(`button[data-ball-id="${id}"]`);
    const box = await button.boundingBox();
    if (!box) {
      throw new Error(`Missing live ball ${id}`);
    }
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await expect(page.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    String(expectedCleared),
  );
}

function expectedPrecache(directory: string) {
  const worker = readFileSync(resolve(directory, 'sw.js'));
  // The regex admits only generated precache object literals with a quoted url and a quoted-or-null revision; entry is that complete matched literal, not arbitrary response JSON.
  const entries = [
    ...worker.toString().matchAll(/\{"revision":(?:"[^"]+"|null),"url":"[^"]+"\}/g),
  ].map(([entry]) => JSON.parse(entry) as { url: string; revision: string | null });
  expect(entries.length).toBeGreaterThanOrEqual(8);
  return {
    workerSha256: createHash('sha256').update(worker).digest('hex'),
    resources: entries.map((entry) => ({
      ...entry,
      sha256: createHash('sha256')
        .update(readFileSync(resolve(directory, entry.url)))
        .digest('hex'),
    })),
  };
}

async function auditRuntimeCache(
  page: Page,
  expected: ReturnType<typeof expectedPrecache>,
  build: string,
  isOffline: boolean,
) {
  const result = await page.evaluate(
    async ({ entries, offline: isOffline }) => {
      async function sha(response: Response) {
        return [
          ...new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer())),
        ]
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('');
      }
      const registration = await navigator.serviceWorker.getRegistration('/');
      const controller = navigator.serviceWorker.controller;
      if (!controller || !registration?.active) {
        throw new Error('Runtime audit requires the actual controlling active worker');
      }
      const workerStatus = await new Promise<Record<string, unknown>>((done, fail) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => {
          channel.port1.close();
          fail(new Error('Actual CACHE_STATUS reply timed out'));
        }, 5000);
        channel.port1.onmessage = (event) => {
          clearTimeout(timer);
          channel.port1.close();
          done(event.data);
        };
        controller.postMessage({ type: 'CACHE_STATUS' }, [channel.port2]);
      });
      const cachesFound = await Promise.all(
        (await caches.keys()).map(async (name) => ({
          name,
          cache: await caches.open(name),
          keys: await (await caches.open(name)).keys(),
        })),
      );
      const observations = [];
      // Collect each cache/fetch/hash observation before appending it in manifest order; the later comparison uses the corresponding manifest index.
      for (const entry of entries) {
        const url = new URL(entry.url, location.origin);
        const key = new URL(url);
        if (entry.revision) {
          key.searchParams.set('__WB_REVISION__', entry.revision);
        }
        const owner = cachesFound.find(({ keys }) =>
          keys.some((request) => request.url === key.href),
        );
        const cached = owner ? await owner.cache.match(key.href) : undefined;
        const served = await fetch(url, {
          cache: isOffline ? 'default' : 'no-store',
          credentials: 'include',
        });
        observations.push({
          url: url.href,
          key: key.href,
          cacheName: owner?.name ?? null,
          cachedSha256: cached ? await sha(cached) : null,
          servedSha256: await sha(served),
          status: served.status,
          mime: served.headers.get('Content-Type'),
        });
      }
      const workerResponse = isOffline
        ? null
        : await fetch('/sw.js', { cache: 'no-store', credentials: 'include' });
      const manifest = await (
        await fetch('/manifest.webmanifest', {
          cache: isOffline ? 'default' : 'no-store',
          credentials: 'include',
        })
      ).json();
      return {
        workerStatus,
        workerURL: controller.scriptURL,
        scope: registration.scope,
        pageBuild: document.querySelector('meta[name="math-pop-build"]')?.getAttribute('content'),
        workerResponseSha256: workerResponse ? await sha(workerResponse) : null,
        resources: observations,
        cacheKeys: cachesFound.flatMap(({ keys }) => keys.map((request) => request.url)),
        identity: {
          id: manifest.id,
          scope: manifest.scope,
          start_url: manifest.start_url,
          name: manifest.name,
          short_name: manifest.short_name,
          display: manifest.display,
        },
      };
    },
    { entries: expected.resources, offline: isOffline },
  );
  expect(result.pageBuild).toBe(build);
  expect(result.workerStatus).toMatchObject({ type: 'CACHE_STATUS', buildId: build, ready: true });
  expect(new URL(result.workerURL).pathname).toBe('/sw.js');
  expect(new URL(result.scope).pathname).toBe('/');
  expect(result.identity).toEqual({
    id: '/',
    scope: '/',
    start_url: '/',
    name: 'MATH-POP',
    short_name: 'MATH-POP',
    display: 'standalone',
  });
  if (!isOffline) {
    expect(result.workerResponseSha256).toBe(expected.workerSha256);
  }
  for (let i = 0; i < expected.resources.length; i += 1) {
    // The page callback appends exactly one observation for each supplied manifest entry in the same order. The comparison loop is bounded by that same expected resource list.
    expect(result.resources[i]!.status).toBe(200);
    expect(result.resources[i]!.cacheName).not.toBeNull();
    expect(result.resources[i]!.cachedSha256).toBe(expected.resources[i]!.sha256);
    expect(result.resources[i]!.servedSha256).toBe(expected.resources[i]!.sha256);
  }
  return result;
}

test('offline refresh and a new window can play, fail naturally and replay', async ({
  page,
  context,
  server,
}, info) => {
  test.setTimeout(120000);
  await ready(page, server.origin, server.buildB);
  await page.reload();
  await expectCache(page, 'Ready for offline play');
  server.state.reachable = false;
  await context.setOffline(true);
  await page.reload();
  await expectCache(page, 'Offline · ready to play');
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(server.origin);
  await startDefaultRound(reopened);
  await popPair(reopened);
  await expect(reopened.getByRole('button', { name: 'Play again', exact: true })).toBeVisible({
    timeout: 100000,
  });
  await reopened.getByRole('button', { name: 'Play again', exact: true }).click();
  await startDefaultRound(reopened);
  await info.attach('offline-replay-runtime', {
    body: await reopened.screenshot(),
    contentType: 'image/png',
  });
});

test('actual wrong-MIME icon cache is detected and retry repairs the current revision', async ({
  page,
  context,
  server,
}) => {
  await ready(page, server.origin, server.buildB);
  const key = await page.evaluate(async () => {
    // Open each cache before enumerating its requests; return only after the first matching icon has actually been overwritten.
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      // Mutate only the first matching icon and await that write before returning its cache key; later retry checks depend on this completed corruption.
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.endsWith('.png')) {
          await cache.put(
            request,
            new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
          );
          return { name, url: request.url };
        }
      }
    }
    return null;
  });
  expect(key).not.toBeNull();
  server.state.reachable = false;
  await context.setOffline(true);
  await page.reload();
  const error = page.locator('.app-status-button[data-status="error"]');
  await expect(error).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await error.click();
  const status = page.locator('.cache-status[role="status"]');
  await expect(status).toHaveText('Offline play is not ready');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(status).toBeFocused();
  await expect(status).toHaveText('Offline play is not ready');
  await page.keyboard.press('Shift+Tab');
  const close = page.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeFocused();
  await close.click();
  await expect(error).toBeFocused();
  await startDefaultRound(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(error).toBeEnabled();
  await expect(page.locator('[data-retry]')).toHaveCount(0);
  await error.press('Enter');
  await expect(page.locator('.app-shell')).toHaveAttribute('data-pause-reason', 'pwa');
  await expect(error).toBeDisabled();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(status).toBeFocused();
  await expect(status).toHaveText('Offline play is not ready');
  await close.click();
  const keep = page.getByRole('button', { name: 'Keep playing', exact: true });
  await expect(keep).toBeFocused();
  await expect(error).toBeDisabled();
  await keep.click();
  await expect(error).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  await returnToReady(page);
  server.state.reachable = true;
  await context.setOffline(false);
  await error.click();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(status).toHaveText('Ready for offline play');
  await expect(status).toBeFocused();
  await close.click();
  await expect(page.locator('.app-status-button[data-status="install"]')).toBeFocused();
  // The cache-tampering callback result is checked for null before this returned key is used.
  expect(
    await page.evaluate(
      async ({ name, url }) =>
        (await (await caches.open(name)).match(url))?.headers.get('Content-Type'),
      key!,
    ),
  ).toBe('image/png');
});

test('updates wait during play and a second paused window blocks activation', async ({
  page,
  context,
  server,
}, info) => {
  test.setTimeout(90_000);
  // Check each icon exists in the independently read precache before comparing revisions.
  const expectedA = expectedPrecache(server.a);
  const expectedB = expectedPrecache(server.b);
  const iconURLs = [
    'favicon.svg',
    'apple-touch-icon-180.png',
    'icon-192.png',
    'icon-512.png',
    'maskable-192.png',
    'maskable-512.png',
  ];
  for (const name of iconURLs) {
    const a = expectedA.resources.find(({ url }) => url === `icons/${name}`)!;
    const b = expectedB.resources.find(({ url }) => url === `icons/${name}`)!;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(b.sha256).not.toBe(a.sha256);
    expect(b.revision).not.toBe(a.revision);
  }
  server.state.build = 'a';
  let mainNavigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      mainNavigations += 1;
    }
  });
  await ready(page, server.origin, server.buildA);
  await page.reload();
  const oldOnline = await auditRuntimeCache(page, expectedA, server.buildA, false);
  server.state.reachable = false;
  await context.setOffline(true);
  await page.reload();
  await expectCache(page, 'Offline · ready to play');
  const oldOffline = await auditRuntimeCache(page, expectedA, server.buildA, true);
  server.state.reachable = true;
  await context.setOffline(false);
  await startDefaultRound(page);
  const build = page.locator('meta[name="math-pop-build"]');
  await expect(build).toHaveAttribute('content', server.buildA);
  await expect(page.locator('.target-equation')).toHaveText(/^_\s*\+\s*_\s*=\s*10$/);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  // Establish real in-progress play before the worker changes and verify it survives waiting.
  for (let cleared = 2; cleared <= 26; cleared += 2) {
    await popPair(page, cleared);
  }
  server.state.build = 'b';
  await page.evaluate(async () => {
    // ready() and the cache audit have observed this origin’s active service worker; this case does not unregister it before requesting its update. This is a scenario precondition, not a guarantee for arbitrary pages.
    await (await navigator.serviceWorker.getRegistration('/'))!.update();
  });
  await page.waitForFunction(
    async () => Boolean((await navigator.serviceWorker.getRegistration('/'))?.waiting),
    undefined,
    { timeout: 15000 },
  );
  const trigger = page.locator('.app-status-button');
  await expect(trigger).toBeEnabled();
  await expect(trigger).toHaveAttribute('data-status', 'install');
  await expect(trigger).not.toHaveAccessibleName(/Update ready/);
  await expect(page.locator('[data-update]')).toHaveCount(0);
  await expect(page.getByText(/Update ready/)).toHaveCount(0);
  await expect(build).toHaveAttribute('content', server.buildA);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '26');
  await trigger.click();
  await expect(page.locator('.app-shell')).toHaveAttribute('data-pause-reason', 'pwa');
  await expect(trigger).toBeDisabled();
  await expect(page.locator('.app-status-dialog')).toBeVisible();
  await expect(page.locator('[data-update]')).toHaveCount(0);
  await expect(page.getByText(/Update ready/)).toHaveCount(0);
  await page.locator('[data-install]').click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('[data-install]')).toBeFocused();
  await expect(page.locator('[data-update]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const keep = page.getByRole('button', { name: 'Keep playing', exact: true });
  await expect(keep).toBeFocused();
  await expect(trigger).toBeDisabled();
  await expect(trigger).toHaveAttribute('data-status', 'install');
  await keep.click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '26');
  const other = await context.newPage();
  await other.goto(server.origin);
  await startDefaultRound(other);
  await other.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Keep playing', exact: true })).toBeVisible();
  await page.bringToFront();
  const resume = page.getByRole('button', { name: 'Keep playing', exact: true });
  if (await resume.isVisible()) {
    await resume.click();
  }
  await expect(other.locator('.app-status-button')).toBeDisabled();
  await expect(other.locator('[data-update]')).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '26');
  await returnToReady(page);
  await page.locator('.app-status-button[data-status="update"]').click();
  await page.getByRole('button', { name: 'Update ready', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Later', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Update now', exact: true }).click();
  await expect(
    page.getByText('Close other game tabs, then try again.', { exact: true }),
  ).toBeVisible();
  await expect(build).toHaveAttribute('content', server.buildA);
  await other.close();
  const beforeActivation = mainNavigations;
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(build).toHaveAttribute('content', server.buildB, { timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expect(page.locator('.target-equation')).toHaveText(/^_\s*\+\s*_\s*=\s*10$/);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  expect(mainNavigations - beforeActivation).toBe(1);
  const newOnline = await auditRuntimeCache(page, expectedB, server.buildB, false);
  const newKeys = new Set(newOnline.resources.map(({ key }) => key));
  for (const resource of oldOnline.resources) {
    if (!newKeys.has(resource.key)) {
      expect(newOnline.cacheKeys).not.toContain(resource.key);
    }
  }
  await startDefaultRound(page);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restart game', exact: true })).toBeVisible();
  const nativeEndpoint = await page.locator('svg.track path.track-edge').evaluate((node) => {
    // This locator explicitly selects a native svg.track path; the callback reads its SVG geometry API.
    const path = node as SVGGeometryElement;
    const end = path.getPointAtLength(path.getTotalLength());
    return { x: end.x, y: end.y };
  });
  expect(Math.hypot(nativeEndpoint.x - 191, nativeEndpoint.y - 512)).toBeLessThanOrEqual(0.2);
  server.state.reachable = false;
  await context.setOffline(true);
  const offlineB = await context.newPage();
  await offlineB.goto(server.origin);
  await expect(offlineB.locator('meta[name="math-pop-build"]')).toHaveAttribute(
    'content',
    server.buildB,
  );
  await expect(offlineB.locator('.target-equation')).toHaveText(/^_\s*\+\s*_\s*=\s*10$/);
  await expectCache(offlineB, 'Offline · ready to play');
  const newOffline = await auditRuntimeCache(offlineB, expectedB, server.buildB, true);
  await info.attach('actual-A-to-B-responses-and-cache-revisions', {
    body: JSON.stringify({ expectedA, expectedB, oldOnline, oldOffline, newOnline, newOffline }),
    contentType: 'application/json',
  });
  await startDefaultRound(offlineB);
  await popPair(offlineB);
});

test('missing required JS on offline reopen shows a recovery action rather than a blank game', async ({
  page,
  context,
  server,
}, info) => {
  await ready(page, server.origin, server.buildB);
  const removed = await page.evaluate(async () => {
    const urls = [];
    // Open each cache before enumerating it and await its deletions before returning removal evidence and reloading the offline probe.
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      // Await each matched-script deletion before recording it; the later reload must not race unfinished cache mutations.
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.endsWith('.js')) {
          if (await cache.delete(request)) {
            urls.push(request.url);
          }
        }
      }
    }
    return urls;
  });
  expect(removed.length).toBeGreaterThan(0);
  server.state.reachable = false;
  await context.setOffline(true);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(server.origin);
  await expect(reopened.getByText('Connect to finish setup', { exact: true })).toBeVisible();
  await expect(reopened.locator('button[data-ball-id]')).toHaveCount(0);
  await info.attach('offline-missing-runtime', {
    body: await reopened.screenshot(),
    contentType: 'image/png',
  });
  server.state.reachable = true;
  await context.setOffline(false);
  await reopened.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(reopened.getByRole('button', { name: 'Tap to start', exact: true })).toBeVisible();
});

test('recovery retries a damaged A cache against a usable B without closing the tab', async ({
  page,
  context,
  server,
}, info) => {
  server.state.build = 'a';
  await ready(page, server.origin, server.buildA);
  await page.reload();
  await expect(page.locator('.start-button')).toBeVisible();
  const oldScript = await page.locator('script[type="module"]').getAttribute('src');
  const nextHTML = readFileSync(resolve(server.b, 'index.html'), 'utf8');
  const nextScript = nextHTML.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];
  if (!oldScript || !nextScript || oldScript === nextScript) {
    throw new Error('Distinct production scripts required for the two deployments');
  }
  const removed = await page.evaluate(async (script) => {
    const urls = [];
    // Complete each mutation in the current revision before navigating offline.
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      // Save only successfully deleted revision keys.
      for (const key of await cache.keys()) {
        const path = new URL(key.url).pathname;
        if ((path === '/index.html' || path === script) && (await cache.delete(key))) {
          urls.push(path);
        }
      }
    }
    return urls;
  }, oldScript);
  expect(removed.sort()).toEqual([oldScript, '/index.html'].sort());
  server.state.reachable = false;
  await context.setOffline(true);
  await page.reload();
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await expect(retry).toBeVisible();
  server.state.build = 'b';
  server.state.reachable = true;
  await context.setOffline(false);
  const html = { 'Content-Type': 'text/html' };
  const invalid = [
    ['/index.html', new Response('<html>Other application</html>', { headers: html })],
    ['/index.html', new Response(nextHTML, { headers: { 'Content-Type': 'text/plain' } })],
    [nextScript, new Response('unavailable', { status: 503 })],
  ] as const;
  // Each failed navigation must preserve the same working recovery action for the next attempt.
  for (const [url, response] of invalid) {
    server.state.overrides.set(url, response);
    await Promise.all([page.waitForEvent('domcontentloaded'), retry.click()]);
    await expect(retry).toBeVisible();
    await expect(page.locator('.start-button')).toHaveCount(0);
    server.state.overrides.clear();
  }
  await Promise.all([page.waitForEvent('domcontentloaded'), retry.click()]);
  await info.attach('recovery-requests', {
    body: JSON.stringify(server.state.requests),
    contentType: 'application/json',
  });
  expect(server.state.requests).toContain(`b:${oldScript}`);
  await expect(page.locator('.start-button')).toBeVisible();
  await expect(page.locator('meta[name="math-pop-build"]')).toHaveAttribute(
    'content',
    server.buildB,
  );
  await startDefaultRound(page);
  await popPair(page);
});

test('first install failure exposes a retry that prepares the same page offline', async ({
  page,
  server,
}, info) => {
  const icon = '/icons/maskable-512.png';
  server.state.overrides.set(icon, new Response('unavailable', { status: 503 }));
  await page.goto(server.origin);
  await expect(page.locator('.start-button')).toBeVisible();
  await page.locator('.app-status-button').click();
  const status = page.locator('.app-status-dialog');
  await expect.poll(() => server.state.requests.includes(`b:${icon}`)).toBe(true);
  await expect(status.locator('[data-retry]')).toBeVisible({ timeout: 15000 });
  await info.attach('first-install-failed', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  server.state.overrides.clear();
  await status.locator('[data-retry]').click();
  await expect(status.locator('.cache-status')).toHaveText('Ready for offline play', {
    timeout: 15000,
  });
  await expect(status.locator('[data-retry]')).toHaveCount(0);
  await info.attach('first-install-repaired', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  expect(server.state.requests.filter((key) => key === `b:${icon}`).length).toBeGreaterThan(1);
  server.state.reachable = false;
  await page.reload();
  await expect(page.locator('.start-button')).toBeVisible();
  await startDefaultRound(page);
});
