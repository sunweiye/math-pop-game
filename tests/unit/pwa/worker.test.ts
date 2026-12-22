// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const base = 'https://qa.invalid/';
const buildId = 'qa-unit-build';
type PrecacheContext = { request: Request; event: Event; state: Record<string, unknown> };
/** Hooks invoked by the Workbox strategy before and after the network request. */
interface PrecacheHooks {
  /** Return the request sent to the server. */
  requestWillFetch(context: PrecacheContext): Promise<Request>;
  /** Return a readable resource only after its full response has arrived. */
  fetchDidSucceed?(context: PrecacheContext & { response: Response }): Promise<Response>;
}

const calls = vi.hoisted(() => ({
  claim: vi.fn(),
  precache: vi.fn(),
  route: vi.fn(),
  addPlugins: vi.fn<(plugins: PrecacheHooks[]) => void>(),
}));
let current: Map<string, Response>;
let old: Map<string, Response>;
let clients: TestClient[];
let handlers: Map<string, MessageHandler[]>;
let scope: ReturnType<typeof makeScope>;
let fetchResource: typeof fetch;
let navigate: () => Promise<Response>;

class TestClient {
  readonly type = 'window';
  constructor(
    public id: string,
    public url: string,
  ) {}
}
/** The public worker event inputs supplied by the controlled host fixture. */
interface WorkerMessage {
  /** Payload delivered to the worker message listener. */
  data: {
    /** Requested worker protocol operation. */
    type: string;
    /** Request incremental updates on the repair port. */
    progress?: boolean;
  };
  /** Requesting window client, or null when no client is supplied. */
  source: TestClient | null;
  /** Reply channels attached to the worker event. */
  ports: {
    /** Posts the actual worker reply payload to this controlled channel. */
    postMessage: (message: unknown) => void;
  }[];
  /** Keeps the controlled event alive until its supplied promise settles. */
  waitUntil: (promise: Promise<unknown>) => void;
}
type MessageHandler = (event: WorkerMessage) => unknown;

function absolute(input: RequestInfo | URL) {
  let address: string;
  if (typeof input === 'string') {
    address = input;
  } else if (input instanceof URL) {
    address = input.href;
  } else {
    address = input.url;
  }
  return new URL(address, base).href;
}
function cacheKey(url: string) {
  return new URL('/qa-revision/' + encodeURIComponent(new URL(url, base).pathname), base).href;
}
function indexResponse(id = buildId) {
  return new Response(`<html><head><meta name="math-pop-build" content="${id}"></head></html>`, {
    headers: { 'Content-Type': 'text/html' },
  });
}
function scriptResponse() {
  return new Response('export const cached = true', {
    headers: { 'Content-Type': 'application/javascript' },
  });
}
function manifest() {
  return {
    id: '/',
    name: 'MATH-POP',
    short_name: 'MATH-POP',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    icons: [192, 512].flatMap((size) =>
      ['any', 'maskable'].map((purpose) => ({
        src: `/icons/${purpose}-${size}.png`,
        sizes: `${size}x${size}`,
        purpose,
        type: 'image/png',
      })),
    ),
  };
}
function manifestResponse(value: unknown = manifest()) {
  return new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/manifest+json' },
  });
}
function cache(map: Map<string, Response>) {
  return {
    match: vi.fn(async (input: RequestInfo | URL) => map.get(absolute(input))?.clone()),
    put: vi.fn(async (input: RequestInfo | URL, response: Response) => {
      map.set(absolute(input), response.clone());
    }),
    delete: vi.fn(async (input: RequestInfo | URL) => map.delete(absolute(input))),
    keys: vi.fn(async () => [...map.keys()].map((url) => new Request(url))),
  };
}
function makeScope() {
  // The owned worker scope intentionally starts without a message handler; importing the real worker registers the handler before message dispatch.
  return {
    __WB_MANIFEST: [
      { url: '/index.html', revision: 'index-a' },
      { url: '/assets/app.js', revision: 'app-a' },
      { url: '/manifest.webmanifest', revision: 'manifest-a' },
    ],
    registration: { scope: base },
    navigator: { language: 'en' },
    location: new URL('/sw.js', base),
    clients: {
      matchAll: vi.fn(async () => clients),
      get: vi.fn(async (id: string) => clients.find((client) => client.id === id)),
      claim: calls.claim,
    },
    skipWaiting: vi.fn(async () => undefined),
    onmessage: undefined as MessageHandler | undefined,
    addEventListener: vi.fn((type: string, handler: MessageHandler) => {
      handlers.set(type, [...(handlers.get(type) || []), handler]);
    }),
  };
}

vi.mock('workbox-core', () => ({
  cacheNames: { precache: 'qa-precache' },
  clientsClaim: calls.claim,
  setCacheNameDetails: vi.fn(),
}));
vi.mock('workbox-precaching', () => ({
  addPlugins: calls.addPlugins,
  precacheAndRoute: calls.precache,
  cleanupOutdatedCaches: vi.fn(),
  getCacheKeyForURL: (url: string) => cacheKey(url),
  matchPrecache: async (url: string) => current.get(cacheKey(url))?.clone(),
  createHandlerBoundToURL: () => async () => indexResponse(),
}));
vi.mock('workbox-routing', () => ({
  registerRoute: calls.route,
  NavigationRoute: class {
    constructor(handler: () => Promise<Response>) {
      navigate = handler;
    }
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  current = new Map([
    [cacheKey('/index.html'), indexResponse()],
    [cacheKey('/assets/app.js'), scriptResponse()],
    [cacheKey('/manifest.webmanifest'), manifestResponse()],
  ]);
  old = new Map();
  handlers = new Map();
  clients = [new TestClient('requester', base)];
  scope = makeScope();
  vi.stubGlobal('self', scope);
  vi.stubGlobal('location', scope.location);
  vi.stubGlobal('WindowClient', TestClient);
  vi.stubGlobal('Client', TestClient);
  vi.stubGlobal('__BUILD_ID__', buildId);
  vi.stubEnv('PROD', true);
  const currentCache = cache(current);
  vi.stubGlobal('caches', {
    open: vi.fn(async (name: string) => (name === 'qa-precache' ? currentCache : cache(old))),
    match: vi.fn(async (input: RequestInfo | URL, options?: { cacheName?: string }) => {
      const url = absolute(input);
      return (
        options?.cacheName === 'qa-precache' ? current.get(url) : current.get(url) || old.get(url)
      )?.clone();
    }),
    keys: vi.fn(async () => ['qa-precache', 'qa-old-cache']),
  });
  fetchResource = vi.fn(async (input: RequestInfo | URL) =>
    new URL(absolute(input)).pathname === '/index.html' ? indexResponse() : scriptResponse(),
  );
  vi.stubGlobal('fetch', fetchResource);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// An unanswered request must remain distinguishable from a malformed reply.
async function message(
  type: string,
  source: TestClient | null = clients[0]!,
  progress?: boolean,
  replies: unknown[] = [],
) {
  await vi.importActual('@/sw');
  const listeners = [
    ...(handlers.get('message') || []),
    ...(scope.onmessage ? [scope.onmessage] : []),
  ];
  expect(
    listeners.length,
    'the actual worker module must handle its public message protocol',
  ).toBeGreaterThan(0);
  const waits: Promise<unknown>[] = [];
  const event: WorkerMessage = {
    data: { type, ...(progress === undefined ? {} : { progress }) },
    source,
    ports: [{ postMessage: (reply) => replies.push(reply) }],
    waitUntil: (promise) => {
      waits.push(promise);
    },
  };
  for (const listener of listeners) {
    const result = listener(event);
    if (result instanceof Promise) {
      waits.push(result);
    }
  }
  await Promise.all(waits);
  await new Promise<void>((resolve) => setImmediate(resolve));
  return replies.at(-1) as
    | {
        type: string;
        buildId: string;
        ready?: boolean;
        missing?: string[];
        ok?: boolean;
        reason?: string;
      }
    | undefined;
}

describe('navigation deadline', () => {
  const DEADLINE_MS = 8_000;
  const nextPage =
    '<meta name="math-pop-build" content="next-build"><script type="module" src="/assets/next.js"></script><link rel="stylesheet" href="/assets/next.css"><div id="app"></div>';
  const key = cacheKey('/assets/app.js');

  beforeEach(async () => {
    await vi.importActual('@/sw');
    expect(calls.route).toHaveBeenCalledOnce();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Observe the route without letting an unanswered fetch hang the test runner.
  async function expectRecoveryAtDeadline(page: Promise<Response>) {
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    expect(await Promise.race([page, undefined])).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    const response = await Promise.race([page, undefined]);
    expect(response?.headers.get('Cache-Control')).toBe('no-store');
    expect(await response?.text()).toContain('id="recovery-static"');
    expect(vi.getTimerCount()).toBe(0);
  }

  test('an intact cached game needs neither a network request nor a pending timer', async () => {
    expect(await (await navigate()).text()).toContain(buildId);
    expect(fetchResource).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a stalled repair aborts without another fetch or a late cache write', async () => {
    current.delete(cacheKey('/index.html'));
    current.delete(key);
    let finish: (value: Response) => void;
    // Simulate a fetch that ignores cancellation and resolves after the fallback.
    const request = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    vi.mocked(fetchResource).mockReturnValueOnce(request);
    await expectRecoveryAtDeadline(navigate());
    expect(vi.mocked(fetchResource).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    // The Promise constructor calls its executor synchronously.
    finish!(indexResponse());
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchResource).toHaveBeenCalledOnce();
    expect(current.has(cacheKey('/index.html'))).toBe(false);
    expect(current.has(key)).toBe(false);
  });

  test('the navigation budget includes reading the repair body', async () => {
    current.delete(cacheKey('/index.html'));
    vi.mocked(fetchResource).mockResolvedValueOnce(
      new Response(new ReadableStream(), { headers: { 'Content-Type': 'text/html' } }),
    );
    await expectRecoveryAtDeadline(navigate());
    expect(fetchResource).toHaveBeenCalledOnce();
    expect(vi.mocked(fetchResource).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  test.each([
    ['/index.html', 'headers'],
    ['/assets/next.js', 'headers'],
    ['/assets/next.css', 'headers'],
    ['/index.html', 'body'],
    ['/assets/next.js', 'body'],
  ] as const)(
    'replacement request for %s shares the time already spent on repair when waiting for %s',
    async (stalled, phase) => {
      current.delete(key);
      let stalledSignal: AbortSignal | undefined | null;
      vi.mocked(fetchResource).mockImplementation(async (input, options) => {
        const path = new URL(absolute(input)).pathname;
        if (path === '/assets/app.js') {
          await new Promise<void>((resolve) => setTimeout(resolve, 3_000));
          return new Response(null, { status: 404 });
        }
        if (path === stalled) {
          stalledSignal = options?.signal;
          if (phase === 'body') {
            const type = path.endsWith('.html') ? 'text/html' : 'application/javascript';
            return new Response(new ReadableStream(), { headers: { 'Content-Type': type } });
          }
          return new Promise<Response>(() => {
            /* This connection never answers. */
          });
        }
        if (path === '/index.html') {
          return new Response(nextPage, { headers: { 'Content-Type': 'text/html' } });
        }
        return path.endsWith('.js')
          ? scriptResponse()
          : new Response('body {}', { headers: { 'Content-Type': 'text/css' } });
      });
      await expectRecoveryAtDeadline(navigate());
      expect(stalledSignal?.aborted).toBe(true);
    },
  );

  test('a quick failure can still use a complete new build and release the deadline', async () => {
    current.delete(key);
    vi.mocked(fetchResource)
      .mockRejectedValueOnce(new TypeError('Network failure'))
      .mockResolvedValueOnce(new Response(nextPage, { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(scriptResponse())
      .mockResolvedValueOnce(new Response('body {}', { headers: { 'Content-Type': 'text/css' } }));
    const page = await navigate();
    expect(await page.text()).toBe(nextPage);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('manual offline preparation can finish after the navigation limit', async () => {
    current.delete(key);
    vi.mocked(fetchResource).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, DEADLINE_MS + 1));
      return scriptResponse();
    });
    const pending = message('PREPARE_OFFLINE');
    await vi.waitFor(() => expect(fetchResource).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(DEADLINE_MS + 1);
    expect(await pending).toMatchObject({ ready: true, missing: [] });
    expect(vi.mocked(fetchResource).mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    expect(current.has(key)).toBe(true);
  });
});

describe('network deadlines outside navigation', () => {
  beforeEach(async () => {
    await vi.importActual('@/sw');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test.each(['headers', 'body'])(
    'manual repair stops at a stalled %s without caching late bytes or continuing the batch',
    async (phase) => {
      const key = cacheKey('/assets/app.js');
      current.delete(key);
      current.delete(cacheKey('/manifest.webmanifest'));
      let finish!: () => void;
      if (phase === 'headers') {
        vi.mocked(fetchResource).mockReturnValueOnce(
          new Promise((resolve) => {
            finish = () => resolve(scriptResponse());
          }),
        );
      } else {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            finish = () => controller.close();
          },
        });
        vi.mocked(fetchResource).mockResolvedValueOnce(
          new Response(body, { headers: { 'Content-Type': 'application/javascript' } }),
        );
      }
      const replies: unknown[] = [];
      const pending = message('PREPARE_OFFLINE', undefined, true, replies);
      // Poll without advancing the fake clock before the network request begins.
      await vi.waitFor(() => expect(fetchResource).toHaveBeenCalled(), { interval: 0 });
      await vi.advanceTimersByTimeAsync(44_999);
      expect(fetchResource).toHaveBeenCalledOnce();
      expect(replies.at(-1)).toMatchObject({ type: 'PREPARE_OFFLINE_PROGRESS', completed: 1 });
      await vi.advanceTimersByTimeAsync(1);
      expect(replies.at(-1)).toMatchObject({ type: 'PREPARE_OFFLINE', ready: false });
      expect(vi.mocked(fetchResource).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      await pending;
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(current.has(key)).toBe(false);
      expect(fetchResource).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  async function workboxResponse(
    event: Event,
    input: Request,
    response: Response,
  ): Promise<Response> {
    const hooks = calls.addPlugins.mock.calls
      .flatMap(([plugins]) => plugins)
      .find((plugin) => plugin.requestWillFetch);
    if (!hooks) {
      throw new Error('Missing Workbox request deadline');
    }
    const state = {};
    const request = await hooks.requestWillFetch({ request: input, event, state });
    // A worker can lose abort propagation while passing a cloned request through Workbox.
    const detached = new Request(request.url);
    return hooks.fetchDidSucceed?.({ request: detached, event, response, state }) ?? response;
  }

  test.each([
    ['install', 'caller'],
    ['fetch', 'caller'],
    ['install', 45_000],
    ['fetch', 8_000],
  ] as const)('Workbox %s rejects a stalled body on cancellation by %s', async (kind, deadline) => {
    const caller = new AbortController();
    const request = new Request(base + 'icons/icon-192.png', { signal: caller.signal });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(137, 80, 78, 71));
        // This partial response stays open even when the network signal aborts.
      },
    });
    const pending = workboxResponse(new Event(kind), request, new Response(body)).then(
      () => 'accepted',
      () => 'rejected',
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([pending, 'pending'])).toBe('pending');
    if (deadline === 'caller') {
      caller.abort();
    } else {
      await vi.advanceTimersByTimeAsync(deadline - 1);
      expect(await Promise.race([pending, 'pending'])).toBe('pending');
      await vi.advanceTimersByTimeAsync(1);
      expect(caller.signal.aborted).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([pending, 'pending'])).toBe('rejected');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('Workbox leaves the checked body readable for its cache and the browser', async () => {
    const response = await workboxResponse(
      new Event('fetch'),
      new Request(base + 'assets/app.js'),
      scriptResponse(),
    );
    expect(response.headers.get('Content-Type')).toBe('application/javascript');
    expect(await response.text()).toBe('export const cached = true');
    expect(vi.getTimerCount()).toBe(0);
  });

  test.each([
    ['install', 45_000],
    ['fetch', 8_000],
  ] as const)(
    'Workbox %s keeps request options and bounds the network fallback',
    async (kind, deadline) => {
      const transform = calls.addPlugins.mock.calls
        .flatMap(([plugins]) => plugins)
        .find((plugin) => plugin.requestWillFetch)?.requestWillFetch;
      if (!transform) {
        throw new Error('Missing Workbox request deadline');
      }
      const request = new Request(base + 'assets/app.js', {
        headers: { 'x-example': 'preserve' },
        cache: 'reload',
        credentials: 'include',
      });
      const result = await transform({ request, event: new Event(kind), state: {} });
      expect(result.url).toBe(request.url);
      expect(result.cache).toBe(request.cache);
      expect(result.credentials).toBe(request.credentials);
      expect(result.headers.get('x-example')).toBe('preserve');
      await vi.advanceTimersByTimeAsync(deadline - 1);
      expect(result.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(result.signal.aborted).toBe(true);
      expect(request.signal.aborted).toBe(false);

      const caller = new AbortController();
      const canceled = await transform({
        request: new Request(request, { signal: caller.signal }),
        event: new Event(kind),
        state: {},
      });
      expect(canceled.signal.aborted).toBe(false);
      caller.abort();
      expect(canceled.signal.aborted).toBe(true);
    },
  );
});

describe('online replacement shell', () => {
  const marker = '<meta name="math-pop-build" content="next-build">';
  const script = '<script type="module" src="/assets/next.js"></script>';
  const style = '<link rel="stylesheet" href="/assets/next.css">';
  const root = '<div id="app"></div>';
  const html = `<html><head>${marker}${script}${style}</head><body>${root}</body></html>`;

  async function replacement(overrides: Record<string, Response> = {}) {
    const resources: Record<string, Response> = {
      '/index.html': new Response(html, { headers: { 'Content-Type': 'text/html' } }),
      '/assets/next.js': scriptResponse(),
      '/assets/next.css': new Response('body {}', { headers: { 'Content-Type': 'text/css' } }),
      ...overrides,
    };
    vi.mocked(fetchResource).mockImplementation(async (input) => {
      const path = new URL(absolute(input)).pathname;
      const response = resources[path];
      if (!response) {
        throw new Error(`Unexpected shell request: ${path}`);
      }
      return response;
    });
    // Load the worker outside the DOM TypeScript project, as for the message tests.
    const worker = await vi.importActual<{
      /** Return a verified online shell, if available. */
      fetchReplacementShell(): Promise<Response | undefined>;
    }>('@/pwa/worker/shell');
    return worker.fetchReplacementShell();
  }

  test('returns a readable new page after checking both entry assets', async () => {
    const response = await replacement();
    expect(await response?.text()).toBe(html);
    expect(fetchResource).toHaveBeenCalledTimes(3);
  });

  test.each([
    [503, 'text/html'],
    [200, 'text/plain'],
  ] as const)('rejects a shell served as %i %s', async (status, mime) => {
    const index = new Response(html, { status, headers: { 'Content-Type': mime } });
    expect(await replacement({ '/index.html': index })).toBeUndefined();
    expect(fetchResource).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['the active build', html.replace('next-build', buildId)],
    ['no build marker', html.replace(marker, '')],
    ['no mount point', html.replace(root, '')],
    ['no script', html.replace(script, '')],
    ['no stylesheet', html.replace(style, '')],
  ] as const)('rejects a page with %s before fetching assets', async (_, page) => {
    const index = new Response(page, { headers: { 'Content-Type': 'text/html' } });
    expect(await replacement({ '/index.html': index })).toBeUndefined();
    expect(fetchResource).toHaveBeenCalledTimes(1);
  });

  test('rejects a missing stylesheet even with the correct MIME type', async () => {
    const missing = new Response('missing', {
      status: 404,
      headers: { 'Content-Type': 'text/css' },
    });
    expect(await replacement({ '/assets/next.css': missing })).toBeUndefined();
  });

  test('rejects HTML served in place of the script', async () => {
    expect(await replacement({ '/assets/next.js': indexResponse() })).toBeUndefined();
  });

  test('rejects an empty stylesheet', async () => {
    const empty = new Response('', { headers: { 'Content-Type': 'text/css' } });
    expect(await replacement({ '/assets/next.css': empty })).toBeUndefined();
  });
});

describe('actual worker logic with controlled Workbox storage and browser boundaries', () => {
  test('CACHE_STATUS verifies all current revision responses and the index build identity', async () => {
    const reply = await message('CACHE_STATUS');
    expect(reply).toMatchObject({ type: 'CACHE_STATUS', buildId, ready: true, missing: [] });
  });

  test('an auth HTML response under a JS key is not a valid offline resource', async () => {
    current.set(
      cacheKey('/assets/app.js'),
      new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const reply = await message('CACHE_STATUS');
    expect(reply?.ready).toBe(false);
    expect(reply?.missing?.some((url) => new URL(url, base).pathname === '/assets/app.js')).toBe(
      true,
    );
  });

  test('a valid HTML MIME with another build ID is still not the current shell', async () => {
    current.set(cacheKey('/index.html'), indexResponse('another-build'));
    const reply = await message('CACHE_STATUS');
    expect(reply?.ready).toBe(false);
    expect(reply?.missing?.some((url) => new URL(url, base).pathname === '/index.html')).toBe(true);
  });

  test('an old cache copy cannot hide a missing current revision', async () => {
    current.delete(cacheKey('/assets/app.js'));
    old.set(cacheKey('/assets/app.js'), scriptResponse());
    expect((await message('CACHE_STATUS'))?.ready).toBe(false);
  });

  test('repair reports completed resources only to clients requesting progress', async () => {
    current.delete(cacheKey('/assets/app.js'));
    const replies: unknown[] = [];
    await message('PREPARE_OFFLINE', undefined, true, replies);
    expect(replies).toEqual([
      ...[1, 2, 3].map((completed) => ({ type: 'PREPARE_OFFLINE_PROGRESS', completed, total: 3 })),
      { type: 'PREPARE_OFFLINE', buildId, ready: true, missing: [] },
    ]);
  });

  test.each(['CACHE_STATUS', 'PREPARE_OFFLINE'])(
    '%s returns one reply without a repair progress subscription',
    async (type) => {
      const replies: unknown[] = [];
      await message(type, undefined, type === 'CACHE_STATUS' ? true : undefined, replies);
      expect(replies).toEqual([{ type, buildId, ready: true, missing: [] }]);
    },
  );

  test('PREPARE_OFFLINE fetches only the missing resource, validates and writes its revision key', async () => {
    current.delete(cacheKey('/assets/app.js'));
    const reply = await message('PREPARE_OFFLINE');
    expect(reply).toMatchObject({ type: 'PREPARE_OFFLINE', buildId, ready: true, missing: [] });
    expect(fetchResource).toHaveBeenCalledTimes(1);
    // The preceding exact call-count assertion guarantees the first recorded fetch call before its arguments are inspected.
    const [input, options] = vi.mocked(fetchResource).mock.calls[0]!;
    const request = new Request(
      typeof input === 'string' || input instanceof URL ? absolute(input) : input,
      options,
    );
    expect(new URL(request.url).pathname).toBe('/assets/app.js');
    expect(request.credentials).toBe('same-origin');
    expect(request.cache).toBe('reload');
    expect(current.get(cacheKey('/assets/app.js'))?.headers.get('Content-Type')).toBe(
      'application/javascript',
    );
  });

  test('a failed retry does not cache an auth page or report ready', async () => {
    current.delete(cacheKey('/assets/app.js'));
    vi.mocked(fetchResource).mockResolvedValue(
      new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const reply = await message('PREPARE_OFFLINE');
    expect(reply?.ready).toBe(false);
    expect(current.has(cacheKey('/assets/app.js'))).toBe(false);
  });

  test.each([
    ['null', null],
    ['auth error object', { error: 'login-required' }],
    ['wrong name', { ...manifest(), name: 'Sign in' }],
    ['wrong id', { ...manifest(), id: '/another-app' }],
    ['wrong start', { ...manifest(), start_url: '/login' }],
    ['wrong scope', { ...manifest(), scope: '/login/' }],
    ['browser display', { ...manifest(), display: 'browser' }],
    ['missing icon declarations', { ...manifest(), icons: [] }],
    [
      'external PNG declarations',
      {
        ...manifest(),
        icons: manifest().icons.map((icon) => ({ ...icon, src: 'https://other.invalid/icon.png' })),
      },
    ],
  ])('CACHE_STATUS rejects a parseable but invalid manifest: %s', async (_label, value) => {
    current.set(cacheKey('/manifest.webmanifest'), manifestResponse(value));
    const reply = await message('CACHE_STATUS');
    expect(reply?.ready).toBe(false);
    expect(
      reply?.missing?.some((url) => new URL(url, base).pathname === '/manifest.webmanifest'),
    ).toBe(true);
  });

  test.each([null, { error: 'login-required' }])(
    'PREPARE_OFFLINE never stores invalid manifest JSON %j',
    async (value) => {
      current.delete(cacheKey('/manifest.webmanifest'));
      vi.mocked(fetchResource).mockResolvedValue(manifestResponse(value));
      const reply = await message('PREPARE_OFFLINE');
      expect(reply?.ready).toBe(false);
      expect(current.has(cacheKey('/manifest.webmanifest'))).toBe(false);
      expect(
        reply?.missing?.some((url) => new URL(url, base).pathname === '/manifest.webmanifest'),
      ).toBe(true);
    },
  );

  test('only an explicit single-window APPLY_UPDATE may activate the waiting worker', async () => {
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    const reply = await message('APPLY_UPDATE');
    expect(reply).toMatchObject({ type: 'APPLY_UPDATE', buildId, ok: true });
    expect(scope.skipWaiting).toHaveBeenCalledTimes(1);
    expect(scope.clients.matchAll).toHaveBeenCalledWith({
      type: 'window',
      includeUncontrolled: true,
    });
    expect(calls.claim).not.toHaveBeenCalled();
  });

  test('any other same-scope window blocks activation even if its game could be paused', async () => {
    clients.push(new TestClient('other', new URL('/other-tab', base).href));
    expect(await message('APPLY_UPDATE')).toMatchObject({ ok: false, reason: 'other-tab' });
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    expect(calls.claim).not.toHaveBeenCalled();
  });

  test('a missing window source is rejected rather than activating', async () => {
    expect(await message('APPLY_UPDATE', null)).toMatchObject({
      ok: false,
      reason: 'invalid-client',
    });
    expect(scope.skipWaiting).not.toHaveBeenCalled();
  });

  test('there is no generic SKIP_WAITING backdoor', async () => {
    expect(await message('SKIP_WAITING')).toBeUndefined();
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    expect(calls.claim).not.toHaveBeenCalled();
  });
});
