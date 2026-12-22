import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  selection,
  catalogInputs,
  mockCatalogInputs,
  type Selection,
} from '../../fixtures/games/number-queue/locale-catalogs-api';

/** Fetch signature; the offline callback always rejects without reading arguments. */
type OfflineFetch = (url: string, options?: RequestInit) => Promise<never>;

type Locale = 'en' | 'zh' | 'de';
// Read expected messages independently of the recovery renderer.
const approved = JSON.parse(
  readFileSync('tests/fixtures/games/number-queue/language-copy.json', 'utf8'),
) as {
  messages: Record<
    Locale,
    {
      app: { title: string; brand: string };
      pwa: { missingTitle: string; missingBody: string };
      common: { tryAgain: string };
    }
  >;
};
type NavigationHandler = (options: unknown) => Promise<Response>;
// The hoisted handler is intentionally undefined until the mocked route constructor registers it; each invocation is preceded by its function assertion.
const navigation = vi.hoisted(() => ({ handler: undefined as NavigationHandler | undefined }));
vi.mock('workbox-core', () => ({ cacheNames: { precache: 'qa-i18n-precache' } }));
vi.mock('workbox-precaching', () => ({
  addPlugins: vi.fn(),
  precacheAndRoute: vi.fn(),
  cleanupOutdatedCaches: vi.fn(),
  getCacheKeyForURL: (url: string) => url,
  createHandlerBoundToURL: () => async () => new Response('cached normal shell'),
}));
vi.mock('workbox-routing', () => ({
  registerRoute: vi.fn(),
  NavigationRoute: class {
    constructor(handler: NavigationHandler) {
      navigation.handler = handler;
    }
  },
}));
const modules = import.meta.glob<{ recoveryHtml(selection: Selection): string }>([
  '@/pwa/recovery/recovery.ts',
  // Probe both locations so a misplaced renderer can be distinguished from incorrect output.
  '@/i18n/recovery.ts',
]);
const RECOVERY_TITLES: Record<Locale, string> = {
  en: 'MATH-POP · Math game',
  zh: 'MATH-POP · 数字消消乐',
  de: 'MATH-POP · Mathe-Spiel',
} as const;
beforeEach(() => {
  vi.resetModules();
  navigation.handler = undefined;
});
afterEach(() => {
  vi.doUnmock('@/i18n/catalogs');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function inspect(html: string, locale: Locale) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.documentElement.lang).toBe(locale === 'zh' ? 'zh-Hans' : locale);
  expect(doc.title).toBe(RECOVERY_TITLES[locale]);
  expect(doc.querySelector('h1')?.textContent?.trim()).toBeTruthy();
  expect(doc.querySelector('.brand')?.textContent).toBe('MATH-POP');
  // A native GET form is required renderer output; absence deliberately fails the recovery contract when its properties are inspected.
  const form = doc.querySelector('form')!;
  expect(form.getAttribute('action')).toBe('/');
  expect(form.method).toBe('get');
  expect(form.querySelector('button')?.type).toBe('submit');
  expect(form.querySelector('button')?.textContent?.trim()).toBeTruthy();
  const expected = approved.messages[locale];
  expect(doc.querySelector('h1')?.textContent).toBe(expected.pwa.missingTitle);
  expect(doc.querySelector('section > p:not(.brand)')?.textContent).toBe(expected.pwa.missingBody);
  expect(form.querySelector('button')?.textContent).toBe(expected.common.tryAgain);
  const scripts = doc.querySelectorAll('script');
  expect(scripts).toHaveLength(1);
  expect(scripts[0]?.getAttribute('type')).toBe('module');
  expect(scripts[0]?.getAttribute('src')).toBe('/recovery/recovery.js');
  expect(scripts[0]?.textContent?.trim()).toBe('');
  expect(doc.querySelectorAll('link[href], img[src], iframe, object, embed')).toHaveLength(0);
  const fallback = doc.querySelector<HTMLElement>('#recovery-static');
  const host = doc.querySelector<HTMLElement>('#recovery-app');
  expect(fallback, 'static recovery exists before any module executes').not.toBeNull();
  expect(fallback?.hidden).toBe(false);
  expect(fallback?.querySelector('form')).toBe(form);
  expect(host, 'independent Vue host exists').not.toBeNull();
  expect(host?.hidden).toBe(true);
  expect(host?.childElementCount).toBe(0);
  expect(doc.querySelector('style')?.textContent).not.toMatch(/@import|url\s*\(/i);
  expect(doc.body.textContent).not.toMatch(/\{(?:total|value)\}|\bi18n\.[a-z]/);
  if (locale === 'en') {
    expect(doc.querySelector('h1')?.textContent).toBe('Connect to finish setup');
    expect(form.querySelector('button')?.textContent).toBe('Try again');
    expect(doc.body.textContent).toContain(
      'Some game files are missing. Go online, then try again.',
    );
  } else {
    expect(doc.querySelector('h1')?.textContent).not.toBe('Connect to finish setup');
    expect(form.querySelector('button')?.textContent).not.toBe('Try again');
    expect(doc.body.textContent).not.toContain(
      'Some game files are missing. Go online, then try again.',
    );
  }
  return doc;
}
const RECOVERY_LOCALE_CASES: { languages: string[]; locale: Locale }[] = [
  { languages: ['en-GB'], locale: 'en' },
  { languages: ['zh-Hant-HK'], locale: 'zh' },
  { languages: ['de-AT'], locale: 'de' },
  { languages: ['fr-FR', 'de-AT', 'en'], locale: 'de' },
  { languages: ['fr-FR'], locale: 'en' },
  { languages: [], locale: 'en' },
] as const;
test.each(RECOVERY_LOCALE_CASES)(
  'pure recovery $languages yields complete standalone $locale HTML',
  async ({ languages, locale }) => {
    const loader = modules['/src/pwa/recovery/recovery.ts'];
    expect(loader, 'I18N production standalone recovery module must exist').toBeTypeOf('function');
    // The function assertion above checks the exact standalone recovery loader before it is invoked.
    const { recoveryHtml } = await loader!();
    expect(recoveryHtml).toBeTypeOf('function');
    const requests = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('no dictionary network'));
    inspect(recoveryHtml(await selection(Object.freeze([...languages]))), locale);
    expect(requests).not.toHaveBeenCalled();
  },
);

test('recovery markup belongs to PWA and is a fixed raw build input', () => {
  expect(existsSync('src/i18n/recovery.ts'), 'no legacy i18n renderer or compatibility shim').toBe(
    false,
  );
  const renderer = 'src/pwa/recovery/recovery.ts';
  const template = 'src/pwa/recovery/recovery.html';
  expect(existsSync(renderer), 'PWA owns the renderer').toBe(true);
  expect(existsSync(template), 'PWA owns the standalone HTML').toBe(true);
  const ast = ts.createSourceFile(
    renderer,
    readFileSync(renderer, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  // These are import declarations parsed from the checked-in TypeScript renderer; their module specifiers are source string literals.
  const imports = ast.statements
    .filter(ts.isImportDeclaration)
    .map((node) => (node.moduleSpecifier as ts.StringLiteral).text);
  expect(imports).toContain('@/pwa/recovery/recovery.html?raw');
  expect(
    imports.some(
      (path) =>
        /^(?:vue(?:-i18n)?|@vue\/)/.test(path) ||
        ['@/i18n', '@/i18n/index', '@/i18n/index.ts', '../../i18n'].includes(path),
    ),
  ).toBe(false);
  const html = readFileSync(template, 'utf8');
  expect(html.trimStart()).toMatch(/^<!doctype html>/i);
  expect([...html.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort()).toEqual([
    'brand',
    'button',
    'copy',
    'heading',
    'lang',
    'title',
  ]);
});

test('real renderer keeps escaped translation text, dollars and token-like literals intact', async () => {
  const loader = modules['/src/pwa/recovery/recovery.ts'] ?? modules['/src/i18n/recovery.ts'];
  expect(loader, 'an actual production renderer must implement the output contract').toBeTypeOf(
    'function',
  );
  const tricky = '& <em>literal</em> "quoted" $& $$ {{title}} {{copy}}';
  const input = {
    title: `Title ${tricky}`,
    brand: `Brand ${tricky}`,
    heading: `Heading ${tricky}`,
    copy: `Body ${tricky}`,
    button: `Retry ${tricky}`,
  };
  const catalogs = catalogInputs();
  // catalogInputs supplies the owned English catalog used by this test, and the loader has already passed its function assertion.
  Object.assign(catalogs.en!.messages.app, { title: input.title, brand: input.brand });
  Object.assign(catalogs.en!.messages.pwa, {
    missingTitle: input.heading,
    missingBody: input.copy,
  });
  catalogs.en!.messages.common.tryAgain = input.button;
  mockCatalogInputs(catalogs);
  const { recoveryHtml } = await loader!();
  const doc = new DOMParser().parseFromString(
    recoveryHtml(await selection(['en-US'])),
    'text/html',
  );
  expect(doc.title).toBe(input.title);
  expect(doc.querySelector('.brand')?.textContent).toBe(input.brand);
  expect(doc.querySelector('h1')?.textContent).toBe(input.heading);
  expect(doc.querySelector('section > p:not(.brand)')?.textContent).toBe(input.copy);
  expect(doc.querySelector('form button')?.textContent).toBe(input.button);
  expect(doc.querySelectorAll('em,img')).toHaveLength(0);
  const scripts = doc.querySelectorAll('script');
  expect(scripts).toHaveLength(1);
  expect(scripts[0]?.getAttribute('type')).toBe('module');
  expect(scripts[0]?.getAttribute('src')).toBe('/recovery/recovery.js');
  expect(scripts[0]?.textContent?.trim()).toBe('');
});

test.each(RECOVERY_LOCALE_CASES.slice(0, 3))(
  'actual SW missing-core navigation selects WorkerNavigator $locale',
  async ({ languages, locale }) => {
    const base = 'https://qa.invalid/';
    const fetchOffline = vi.fn<OfflineFetch>(async () => {
      throw new Error('controlled offline core-resource fetch');
    });
    vi.stubGlobal('fetch', fetchOffline);
    vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, put: vi.fn() }) });
    vi.stubGlobal('self', {
      __WB_MANIFEST: [
        { url: '/index.html', revision: 'i' },
        { url: '/assets/game.js', revision: 'j' },
      ],
      registration: { scope: base },
      location: new URL('/sw.js', base),
      navigator: { languages },
      addEventListener: vi.fn(),
    });
    await vi.importActual('@/sw');
    expect(navigation.handler).toBeTypeOf('function');
    // The preceding function assertion requires the actual worker route registration to have installed this handler before invocation.
    const response = await navigation.handler!({ request: new Request(base) });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    inspect(await response.text(), locale);
    expect(fetchOffline).toHaveBeenCalled();
    for (const [url] of fetchOffline.mock.calls) {
      expect(['/index.html', '/assets/game.js']).toContain(new URL(url).pathname);
    }
  },
);

test('missing recovery entry does not block an otherwise complete game shell', async () => {
  const base = 'https://qa.invalid/';
  const match = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    if (path === '/index.html') {
      return new Response('<meta name="math-pop-build" content="qa-unit-build">', {
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (path === '/assets/game.js') {
      return new Response('/* usable game */', {
        headers: { 'Content-Type': 'application/javascript' },
      });
    }
    return undefined;
  });
  const fetchOffline = vi.fn().mockRejectedValue(new Error('controlled offline recovery entry'));
  vi.stubGlobal('fetch', fetchOffline);
  vi.stubGlobal('caches', { open: async () => ({ match, put: vi.fn() }) });
  vi.stubGlobal('self', {
    __WB_MANIFEST: [
      { url: '/index.html', revision: 'i' },
      { url: '/assets/game.js', revision: 'j' },
      { url: '/recovery/recovery.js', revision: 'r' },
    ],
    registration: { scope: base },
    location: new URL('/sw.js', base),
    navigator: { languages: ['en-US'] },
    addEventListener: vi.fn(),
  });
  await vi.importActual('@/sw');
  expect(navigation.handler).toBeTypeOf('function');
  // The preceding function assertion requires the actual worker route registration to have installed this handler before invocation.
  const response = await navigation.handler!({ request: new Request(base) });
  expect(await response.text()).toBe('cached normal shell');
  expect(fetchOffline).not.toHaveBeenCalled();
  expect(match.mock.calls.every(([url]) => !url.includes('/recovery/'))).toBe(true);
});
