import { expectedCatalogs, gameCatalog } from './scoped-catalogs';
import { assert, expect, test } from 'vitest';
import {
  selection,
  type Selection,
  type NumberOptions,
} from '../../fixtures/games/number-queue/locale-catalogs-api';
import type { Ref } from 'vue';
import { readFileSync } from 'node:fs';

/** The i18n capabilities exercised by the locale tests. */
interface Plugin {
  /** Mode reported by the real i18n plugin. */
  mode: string;
  /** Public translation and number-formatting capabilities of the instance. */
  global: {
    /** Current translation locale ref. */
    locale: Ref<string>;
    /** Current fallback translation locale ref. */
    fallbackLocale: Ref<string>;
    /** Catalog locales exposed by the i18n instance. */
    availableLocales: string[];
    /** Formats a message with the catalog and interpolation rules.
     * @param key - Dotted message key requested by the test.
     * @param values - Optional interpolation values.
     */
    t(key: string, values?: Record<string, number | string>): string;
    /** Formats a number with the native locale options.
     * @param value - Number passed to the native formatter.
     * @param format - Options for the native number formatter.
     */
    n(value: number, format: NumberOptions): string;
    /** Reads messages already held by the requested locale.
     * @param locale - Locale identifier requested from the current i18n instance.
     */
    getLocaleMessage(locale: string): Record<string, unknown>;
  };
  /** Releases resources owned by the i18n instance. */
  dispose(): void;
}
const modules = import.meta.glob<Record<string, unknown>>('@/i18n/*.ts');
async function load<T>(name: string): Promise<T> {
  const loader = modules[`/src/i18n/${name}.ts`];
  expect(loader, `I18N production ${name} module must exist`).toBeTypeOf('function');
  // The assertion checks the requested literal-glob loader before calling it; T is the source API contract exercised by the caller.
  return (await loader!()) as T;
}
async function factory() {
  const api = await load<{
    createAppI18n(locale?: Selection): Plugin;
    applyDocumentLocale(locale: Selection, target?: Document): void;
  }>('index');
  expect(api.createAppI18n).toBeTypeOf('function');
  expect(api.applyDocumentLocale).toBeTypeOf('function');
  return api;
}
function flatten(value: Record<string, unknown>, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      if (entry && typeof entry === 'object') {
        // The object branch checks non-null object values before recursion; the leaf assertions check string values before trim and collection.
        return Object.entries(flatten(entry as Record<string, unknown>, path));
      }
      expect(entry, `catalog leaf ${path}`).toBeTypeOf('string');
      expect((entry as string).trim(), `non-empty ${path}`).not.toBe('');
      return [[path, entry as string]];
    }),
  );
}
const LOCALE_CASES: { languages: string[]; expected: string }[] = [
  { languages: [], expected: 'en' },
  { languages: ['fr-FR', 'it-IT'], expected: 'fr-FR' },
  { languages: ['fr-FR', 'de-AT', 'en-US'], expected: 'fr-FR' },
  { languages: ['en-GB', 'zh-CN'], expected: 'en-GB' },
  { languages: ['de-DE'], expected: 'de-DE' },
  { languages: ['zh'], expected: 'zh' },
  { languages: ['zh-TW', 'de'], expected: 'zh-TW' },
  { languages: ['zh-Hant-HK'], expected: 'zh-Hant-HK' },
  { languages: ['  DE-at  '], expected: 'de-AT' },
  { languages: ['', 'devious', 'zh-Hans'], expected: 'zh-Hans' },
] as const;
test.each(LOCALE_CASES)('ordered $languages selects $expected', async ({ languages, expected }) => {
  const { resolveLocale } = await load<{ resolveLocale(input: unknown): Selection }>('locale');
  expect(resolveLocale).toBeTypeOf('function');
  const input = Object.freeze([...languages]);
  expect(await selection(input)).toMatchObject({ tag: expected });
  expect(input).toEqual(languages);
});

test('the real factory defaults to Composition English with English fallback', async () => {
  const { createAppI18n } = await factory();
  const plugin = createAppI18n();
  try {
    expect(plugin.mode).toBe('composition');
    expect(plugin.global.locale.value).toBe('en');
    expect(plugin.global.fallbackLocale.value).toBe('en');
    expect([...plugin.global.availableLocales].sort()).toEqual(['de', 'en', 'zh']);
    const other = createAppI18n(await selection('de'));
    try {
      expect(other).not.toBe(plugin);
      expect(other.global.locale.value).toBe('de');
      expect(plugin.global.locale.value).toBe('en');
    } finally {
      other.dispose();
    }
  } finally {
    plugin.dispose();
  }
});

test('every catalog has the same nonempty keys and interpolation names', async () => {
  const { createAppI18n } = await factory();
  const plugin = createAppI18n();
  try {
    const english = flatten(plugin.global.getLocaleMessage('en'));
    const values = [...Object.values(english), ...Object.values(flatten(gameCatalog('en')))];
    expect(values).toEqual(
      expect.arrayContaining([
        'Tap to start',
        'Pause',
        'Take a little break',
        'Your game is paused.',
        'Restart game',
        'All cleared!',
        'One number slipped past',
        'You collected all {total} numbers.',
        'Number {value}',
        'App status',
        'App status: {status}',
        'Close',
        'Portrait works best. Scroll to see the whole game.',
        'Look for Install app or Add to Home Screen in your browser menu. If neither is available, keep playing in this tab.',
      ]),
    );
    function parameters(text: string) {
      return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    }
    for (const locale of ['en', 'zh', 'de'] as const) {
      plugin.global.locale.value = locale;
      const catalog = flatten(plugin.global.getLocaleMessage(locale));
      const game = flatten(gameCatalog(locale));
      const initialGame = flatten(gameCatalog('en'));
      expect(Object.keys(game).sort()).toEqual(Object.keys(initialGame).sort());
      for (const [key, value] of Object.entries(game)) {
        assert.isDefined(initialGame[key], key);
        expect(parameters(value), key).toEqual(parameters(initialGame[key]));
      }
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(english).sort());
      for (const [key, value] of Object.entries(catalog)) {
        // The preceding key-set equality guarantees that each translated catalog key also exists in the flattened English catalog.
        expect(parameters(value), `${locale} ${key}`).toEqual(parameters(english[key]!));
        const rendered = plugin.global.t(key, { total: 50, value: 4, status: 'online' });
        expect(rendered, `${locale} ${key}`).not.toBe(key);
        expect(rendered).not.toMatch(/\{(?:total|value|status)\}/);
      }
    }
  } finally {
    plugin.dispose();
  }
});

test.each([
  { locale: 'en' as const, score: '2,500', title: 'MATH-POP · Math game' },
  { locale: 'zh' as const, score: '2,500', title: 'MATH-POP · 数字消消乐' },
  { locale: 'de' as const, score: '2.500', title: 'MATH-POP · Mathe-Spiel' },
])(
  '$locale formats cleared progress and updates the requested document',
  async ({ locale, score, title }) => {
    const { createAppI18n, applyDocumentLocale } = await factory();
    const target = document.implementation.createHTMLDocument('Before');
    target.documentElement.lang = 'fr';
    const plugin = createAppI18n(await selection(locale));
    try {
      expect(plugin.global.n(0, { useGrouping: true, maximumFractionDigits: 0 })).toBe('0');
      expect(plugin.global.n(100, { useGrouping: true, maximumFractionDigits: 0 })).toBe('100');
      expect(plugin.global.n(2500, { useGrouping: true, maximumFractionDigits: 0 })).toBe(score);
      applyDocumentLocale(await selection(locale), target);
      expect(target.documentElement.lang).toBe(locale === 'zh' ? 'zh-Hans' : locale);
      expect(target.title).toBe(title);
    } finally {
      plugin.dispose();
    }
  },
);

test('the static shell has meaningful English metadata before Vue starts', () => {
  const html = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  expect(html.documentElement.lang).toBe('en');
  expect(html.title).toBe('MATH-POP · Math game');
});

test.each(['en', 'zh', 'de'] as const)(
  '%s messages match independent translations for every key',
  async (locale) => {
    const { createAppI18n } = await factory();
    const plugin = createAppI18n(await selection(locale));
    try {
      const english = {
        ...flatten(plugin.global.getLocaleMessage('en')),
        ...flatten(gameCatalog('en')),
      };
      const actual = {
        ...flatten(plugin.global.getLocaleMessage(locale)),
        ...flatten(gameCatalog(locale)),
      };
      const expectedEnglish = {
        ...flatten(expectedCatalogs('en').shared),
        ...flatten(expectedCatalogs('en').game),
      };
      const expected = {
        ...flatten(expectedCatalogs(locale).shared),
        ...flatten(expectedCatalogs(locale).game),
      };
      for (const [productionKey, source] of Object.entries(english)) {
        const semanticKeys = Object.keys(expectedEnglish).filter(
          (key) => expectedEnglish[key] === source,
        );
        expect(semanticKeys.length, `expected English copy ${productionKey}`).toBeGreaterThan(0);
        expect(
          semanticKeys.map((key) => expected[key]),
          `${locale} ${productionKey}`,
        ).toContain(actual[productionKey]);
      }
      for (const [semanticKey, source] of Object.entries(expectedEnglish)) {
        // Fixed brand may remain an asset; metadata is independently checked through document API.
        if (semanticKey === 'app.brand' || semanticKey === 'app.title') {
          continue;
        }
        expect(Object.values(english), `complete message coverage ${semanticKey}`).toContain(
          source,
        );
      }
    } finally {
      plugin.dispose();
    }
  },
);
