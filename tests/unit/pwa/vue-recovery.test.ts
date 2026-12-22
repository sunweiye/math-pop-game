import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { App } from 'vue';
import type * as VueModule from 'vue';
import { readFileSync } from 'node:fs';
import {
  selection,
  catalogInputs,
  mockCatalogInputs,
  type Selection,
} from '../../fixtures/games/number-queue/locale-catalogs-api';
const renderers = import.meta.glob<{ recoveryHtml(input: Selection): string }>(
  '@/pwa/recovery/recovery.ts',
);

type Locale = 'en' | 'zh' | 'de';
const approved = JSON.parse(
  readFileSync('tests/fixtures/games/number-queue/language-copy.json', 'utf8'),
).messages;
const entries = import.meta.glob('@/pwa/recovery/main.ts');
let app: App | undefined;
let hasMounted = false;
let root: HTMLElement;
let fallback: HTMLElement;

beforeEach(() => {
  vi.resetModules();
  hasMounted = false;
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.replaceChildren();
  vi.doUnmock('vue');
  vi.doUnmock('@/i18n/catalogs');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function prepare(locale: Locale) {
  const renderer = renderers['/src/pwa/recovery/recovery.ts'];
  expect(renderer).toBeTypeOf('function');
  // The fixed renderer loader is checked before invocation; its output must contain the retained static fallback and independent Vue host required by this fixture.
  const { recoveryHtml } = await renderer!();
  const page = new DOMParser().parseFromString(
    recoveryHtml(await selection([locale])),
    'text/html',
  );
  document.documentElement.lang = page.documentElement.lang;
  vi.stubGlobal('navigator', { languages: [locale], language: locale });
  document.title = page.title;
  document.body.innerHTML = page.body.innerHTML;
  root = document.querySelector<HTMLElement>('#recovery-app')!;
  fallback = document.querySelector<HTMLElement>('#recovery-static')!;
}

async function start(fault: 'none' | 'mount-throw' | 'vue-error' = 'none') {
  const loader = entries['/src/pwa/recovery/main.ts'];
  expect(loader, 'actual independent recovery entry must exist').toBeTypeOf('function');
  expect(root, 'renderer provides an initially hidden Vue host').not.toBeNull();
  expect(fallback, 'renderer retains its static fallback').not.toBeNull();
  vi.doMock('vue', async (original) => {
    const vue = await original<typeof VueModule>();
    return {
      ...vue,
      createApp: (...args: Parameters<typeof vue.createApp>) => {
        const instance = vue.createApp(...args);
        app = instance;
        const realMount = instance.mount.bind(instance);
        if (fault === 'vue-error') {
          instance.mixin({
            beforeMount() {
              throw new Error('controlled actual Vue lifecycle error');
            },
          });
        }
        // The adapter forwards the original mount parameter tuple and return value; the assertion preserves Vue mount overloads while adding only the controlled fault observation.
        instance.mount = ((...mountArgs: Parameters<typeof instance.mount>) => {
          hasMounted = true;
          expect(fallback.hidden, 'static remains visible until real mount returns').toBe(false);
          expect(root.hidden, 'Vue is hidden before successful mount').toBe(true);
          expect(instance.config.errorHandler).toBeTypeOf('function');
          if (fault === 'mount-throw') {
            throw new Error('controlled createApp.mount failure');
          }
          return realMount(...mountArgs);
        }) as typeof instance.mount;
        return instance;
      },
    };
  });
  // The loader and both required renderer hosts are asserted above before the actual independent entry is imported.
  await loader!();
  expect(hasMounted, 'entry actually calls Vue mount').toBe(true);
}

function staticRemainsUsable() {
  expect(fallback.hidden).toBe(false);
  expect(root.hidden).toBe(true);
  expect(root.childElementCount, 'failed app is cleaned up').toBe(0);
  expect(fallback.querySelector('h1')?.textContent).toBe(approved.en.pwa.missingTitle);
  // prepare installed the renderer output; its retained native form is a required recovery contract, so absence must fail this probe.
  const form = fallback.querySelector('form')!;
  expect(form.action).toBe(new URL('/', document.baseURI).href);
  expect(form.method).toBe('get');
  expect(form.querySelector('button')?.type).toBe('submit');
  expect(form.querySelector('button')?.textContent).toBe(approved.en.common.tryAgain);
}

test.each(['en', 'zh', 'de'] as const)(
  'real independent Vue entry mounts %s and replaces visibility only after success',
  async (locale) => {
    await prepare(locale);
    await start();
    expect(root.hasAttribute('data-v-app')).toBe(true);
    expect(root.hidden).toBe(false);
    expect(fallback.hidden).toBe(true);
    expect(fallback.querySelector('form'), 'static DOM is retained').not.toBeNull();
    expect(root.querySelectorAll('section')).toHaveLength(1);
    expect(root.querySelector('.brand')?.textContent).toBe(approved[locale].app.brand);
    expect(root.querySelector('h1')?.textContent).toBe(approved[locale].pwa.missingTitle);
    expect(root.querySelector('section > p:not(.brand)')?.textContent).toBe(
      approved[locale].pwa.missingBody,
    );
    // The preceding mounted-output assertions establish the rendered recovery section; heading and native form are required child contracts, not optional fallbacks.
    const heading = root.querySelector('h1')!;
    expect(heading.id).toBe('recovery-vue-title');
    expect(root.querySelector('section')?.getAttribute('aria-labelledby')).toBe(heading.id);
    const form = root.querySelector('form')!;
    expect(form.getAttribute('action')).toBe('/');
    expect(form.method).toBe('get');
    expect(form.querySelector('button')?.type).toBe('submit');
    expect(form.querySelector('button')?.textContent).toBe(approved[locale].common.tryAgain);
    expect(document.documentElement.lang).toBe(locale === 'zh' ? 'zh-Hans' : locale);
    expect(document.title).toBe(
      locale === 'zh' ? 'MATH-POP · 数字消消乐' : approved[locale].app.title,
    );
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
  },
);

test.each(['mount-throw', 'vue-error'] as const)(
  '%s never clears or hides the usable static recovery',
  async (fault) => {
    await prepare('en');
    await start(fault);
    staticRemainsUsable();
  },
);

test('real Vue entry binds special translation input as literal text', async () => {
  await prepare('en');
  const tricky = '& <em>literal</em> "quoted" $& $$ {{title}} {{copy}}';
  const input = {
    title: `Title ${tricky}`,
    brand: `Brand ${tricky}`,
    heading: `Heading ${tricky}`,
    copy: `Body ${tricky}`,
    button: `Retry ${tricky}`,
  };
  const catalogs = catalogInputs();
  // catalogInputs supplies the owned English fixture catalog before this test patches its exact three message groups.
  Object.assign(catalogs.en!.messages.app, { title: input.title, brand: input.brand });
  Object.assign(catalogs.en!.messages.pwa, {
    missingTitle: input.heading,
    missingBody: input.copy,
  });
  catalogs.en!.messages.common.tryAgain = input.button;
  mockCatalogInputs(catalogs);
  vi.resetModules();
  await start();
  expect(root.hidden).toBe(false);
  expect(fallback.hidden).toBe(true);
  expect(root.querySelector('.brand')?.textContent).toBe(input.brand);
  expect(root.querySelector('h1')?.textContent).toBe(input.heading);
  expect(root.querySelector('section > p:not(.brand)')?.textContent).toBe(input.copy);
  expect(root.querySelector('form button')?.textContent).toBe(input.button);
  expect(root.querySelectorAll('em,img,script')).toHaveLength(0);
});

test.each([
  ['auto', 'zh', 'zh'],
  [undefined, 'de', 'de'],
  ['removed', 'de', 'de'],
  ['constructor', 'zh', 'zh'],
  ['__proto__', 'de', 'de'],
  ['zh', 'de', 'zh'],
  ['de', 'zh', 'de'],
  ['en', 'zh', 'en'],
] as const)(
  'recovery preference %s over the worker document %s renders %s',
  async (language, source, expected) => {
    await prepare(source);
    vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) =>
        key === 'math-pop.preferences.v1' ? JSON.stringify({ language }) : null,
    });
    await start();
    expect(root.hidden).toBe(false);
    expect(fallback.hidden).toBe(true);
    expect(document.documentElement.lang).toBe(expected === 'zh' ? 'zh-Hans' : expected);
    expect(document.title).toBe(
      expected === 'zh' ? 'MATH-POP · 数字消消乐' : approved[expected].app.title,
    );
    expect(root.querySelector('h1')?.textContent).toBe(approved[expected].pwa.missingTitle);
    expect(root.querySelector('form button')?.textContent).toBe(approved[expected].common.tryAgain);
  },
);

test('recovery falls back to English for an unavailable document language', async () => {
  await prepare('de');
  document.documentElement.lang = 'fr';
  await start();
  expect(root.hidden).toBe(false);
  expect(fallback.hidden).toBe(true);
  expect(document.documentElement.lang).toBe('en');
  expect(root.querySelector('h1')?.textContent).toBe(approved.en.pwa.missingTitle);
  expect(root.querySelector('form button')?.textContent).toBe(approved.en.common.tryAgain);
});
