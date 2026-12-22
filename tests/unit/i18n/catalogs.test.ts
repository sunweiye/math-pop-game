import { expectedCatalogs, gameCatalog } from './scoped-catalogs';
import { settingsCatalog } from '../../fixtures/games/number-queue/settings-catalog';
import themeCopy from '../../fixtures/games/number-queue/themes-penalties-copy.json';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import languageCopy from '../../fixtures/games/number-queue/language-copy.json';
import regionalCopy from '../../fixtures/games/number-queue/regional-copy.json';
import approved from '../../fixtures/games/number-queue/speed-progress-copy.json';
import {
  catalogInputs,
  factory,
  localeAPI,
  mockCatalogInputs,
  selection,
  type Selection,
} from '../../fixtures/games/number-queue/locale-catalogs-api';

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.doUnmock('@/i18n/catalogs');
  vi.restoreAllMocks();
});

const invalid: { label: string; value: unknown }[] = [
  { label: 'undefined', value: undefined },
  { label: 'null', value: null },
  { label: 'empty', value: '' },
  { label: 'blank', value: '  ' },
  { label: 'number', value: 42 },
  { label: 'NaN', value: NaN },
  { label: 'boolean', value: false },
  { label: 'symbol', value: Symbol('de') },
  { label: 'bigint', value: 1n },
  { label: 'object', value: {} },
  {
    label: 'no coercion',
    value: {
      toString() {
        throw new Error('must not coerce');
      },
    },
  },
  { label: 'underscore', value: 'en_US' },
  { label: 'empty subtag', value: 'de--CN' },
  { label: 'trailing separator', value: 'de-' },
  { label: 'incomplete extension', value: 'en-a' },
  { label: 'overlong subtag', value: 'en-abcdefghi' },
  { label: 'duplicate singleton', value: 'en-a-foo-a-bar' },
  { label: 'duplicate variant', value: 'de-1901-1901' },
  { label: 'unregistered language', value: 'zz' },
  { label: 'unregistered script', value: 'de-Abcd' },
  { label: 'wrong extlang prefix', value: 'en-cmn' },
];
test.each(invalid)('$label safely resolves to separate English defaults', async ({ value }) => {
  const api = await localeAPI();
  let result: Selection | undefined;
  expect(() => {
    result = api.resolveLocale(value);
  }).not.toThrow();
  expect(result).toMatchObject({
    tag: 'en',
    numberLocale: 'en',
    catalog: { id: 'en', lang: 'en' },
  });
});

test.each([
  ['de', 'de'],
  ['zh-DE', 'zh-DE'],
  ['de-CN', 'de-CN'],
  ['  DE-latn-cn  ', 'de-Latn-CN'],
  ['en-Latn', 'en-Latn'],
  ['zh-Hant-HK', 'zh-Hant-HK'],
  ['iw-IL', 'he-IL'],
  ['fjs', 'fjs'],
  ['xiw', 'xiw'],
  ['es-419', 'es-419'],
  ['de-CH-1901', 'de-CH-1901'],
  ['en-1901', 'en-1901'],
  ['en-ZZ', 'en-ZZ'],
  ['de-DE-u-nu-arab', 'de-DE-u-nu-arab'],
  ['not-a-locale', 'not-a-locale'],
  ['i-klingon', 'tlh'],
  ['en-GB-oed', 'en-GB-oxendict'],
  ['x-private', 'x-private'],
  ['qaa-Qaaa-QM', 'qaa-Qaaa-QM'],
  ['de-t-12', 'de-t-12'],
])(
  'registered/core-valid %s is normalized without an Intl-only validity gate',
  async (input, expected) => {
    const api = await localeAPI();
    expect(api.normalizeLocaleTag).toBeTypeOf('function');
    expect(api.normalizeLocaleTag(input)).toBe(expected);
  },
);

test('registered extlang is accepted but a second extlang is rejected', async () => {
  const api = await localeAPI();
  expect(api.normalizeLocaleTag).toBeTypeOf('function');
  expect(api.normalizeLocaleTag('zh-cmn')).toBeTypeOf('string');
  expect(api.normalizeLocaleTag('zh-cmn-cmn')).toBeUndefined();
});

test.each([
  { input: ['fr-FR', 'de-AT', 'en-US'], tag: 'fr-FR', id: 'de', lang: 'de' },
  { input: ['fr-CA', 'it-IT'], tag: 'fr-CA', id: 'en', lang: 'en' },
  { input: [null, 7, 'zh-DE', 'de'], tag: 'zh-DE', id: 'zh', lang: 'zh-Hans' },
  { input: ['de-CN'], tag: 'de-CN', id: 'de', lang: 'de' },
])(
  'ordered candidates separate first tag $tag from first catalog $id',
  async ({ input, tag, id, lang }) => {
    const frozen = Object.freeze([...input]);
    expect(await selection(frozen)).toMatchObject({
      tag,
      catalog: { id, lang },
      numberLocale: tag,
    });
    expect(frozen).toEqual(input);
  },
);

test.each([
  { source: { languages: ['fr-FR', 'de-AT'], language: 'en-GB' }, tag: 'fr-FR', id: 'de' },
  { source: { languages: [], language: 'zh-DE' }, tag: 'zh-DE', id: 'zh' },
  { source: { languages: 'de', language: 'fr-CA', userLanguage: 'de-CN' }, tag: 'fr-CA', id: 'de' },
  {
    source: { languages: [null, 'en_US'], language: undefined, userLanguage: 'de-CN' },
    tag: 'de-CN',
    id: 'de',
  },
  { source: null, tag: 'en', id: 'en' },
  { source: undefined, tag: 'en', id: 'en' },
])('browser sources choose $tag and catalog $id', async ({ source, tag, id }) => {
  const api = await localeAPI();
  expect(api.resolveBrowserLocale).toBeTypeOf('function');
  expect(api.resolveBrowserLocale(source)).toMatchObject({ tag, catalog: { id } });
});

test.each(['de-CH', 'zh-DE', 'de-CN', 'fr-FR', 'de-DE-u-nu-arab'])(
  '%s preserves native full-tag numbers with integer options',
  async (input) => {
    const selected = await selection(input);
    const api = await factory();
    const plugin = api.createAppI18n(selected);
    try {
      expect(plugin.global.locale.value).toBe(selected.tag);
      expect(selected.numberLocale).toBe(input);
      const options = { useGrouping: true, maximumFractionDigits: 0 };
      for (const value of [0, 100, 2500, 2500.6]) {
        expect(plugin.global.n(value, { ...options, locale: selected.numberLocale })).toBe(
          new Intl.NumberFormat(input, options).format(value),
        );
      }
      const target = document.implementation.createHTMLDocument();
      api.applyDocumentLocale(selected, target);
      expect(target.documentElement.lang).toBe(selected.catalog.lang);
      expect(target.title).toBe(selected.catalog.messages.app.title);
    } finally {
      plugin.dispose();
    }
  },
);

test.each(['x-private', 'qaa', 'de-t-12'])(
  'valid %s has English numbers without losing its tag',
  async (input) => {
    const api = await localeAPI();
    expect(api.normalizeLocaleTag).toBeTypeOf('function');
    expect(api.normalizeLocaleTag(input)).toBeTypeOf('string');
    expect(api.resolveNumberLocale).toBeTypeOf('function');
    expect(api.resolveNumberLocale(input)).toBe('en');
    expect((await selection(input)).tag).not.toBe('en');
  },
);

test.each(['fr', 'qaa'])(
  'adding pure catalog %s changes real selection/factory/copy without overwriting English',
  async (id) => {
    const catalogs = catalogInputs();
    const copy = structuredClone(approved.messages.en);
    copy.app.title = 'QA added catalog title';
    // Include game keys to detect arbitrary catalog overwrites.
    copy.game.start = 'QA added catalog start';
    copy.pwa.missingTitle = 'QA added recovery heading';
    catalogs[id] = { id, lang: id, messages: copy };
    mockCatalogInputs(catalogs);
    const selected = await selection(id === 'fr' ? ['fr-CA', 'de'] : ['qaa', 'de']);
    expect(selected.catalog.id).toBe(id);
    const api = await factory();
    const plugin = api.createAppI18n(selected);
    try {
      expect(plugin.global.locale.value).toBe(selected.tag);
      expect(plugin.global.t('app.title')).toBe(copy.app.title);
      expect(plugin.global.t('game.start')).toBe(copy.game.start);
      expect(plugin.global.getLocaleMessage('en')).toEqual(approved.messages.en);
      expect(
        plugin.global.n(2500, {
          locale: selected.numberLocale,
          useGrouping: true,
          maximumFractionDigits: 0,
        }),
      ).toBe(
        new Intl.NumberFormat(selected.numberLocale, {
          useGrouping: true,
          maximumFractionDigits: 0,
        }).format(2500),
      );
      const modules = import.meta.glob<{ getRecoveryCopy(value: Selection): { heading: string } }>(
        '@/i18n/recovery-messages.ts',
      );
      // The literal glob names this checked-in recovery adapter; the test subsequently exercises and checks its required getRecoveryCopy capability.
      const adapter = await modules['/src/i18n/recovery-messages.ts']!();
      expect(adapter.getRecoveryCopy).toBeTypeOf('function');
      expect(adapter.getRecoveryCopy(selected).heading).toBe(copy.pwa.missingTitle);
      plugin.global.locale.value = 'en';
      expect(plugin.global.t('game.start')).toBe(approved.messages.en.game.start);
    } finally {
      plugin.dispose();
    }
  },
);

test('catalog JSON matches the independent messages and the regional reference checksum', () => {
  const { source, sourceSHA256 } = languageCopy.provenance;
  expect(source).toBe('tests/fixtures/games/number-queue/regional-copy.json');
  expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(sourceSHA256);
  for (const id of ['en', 'de', 'zh'] as const) {
    expect(languageCopy.messages[id]).toEqual(regionalCopy.messages[id === 'zh' ? 'zh-CN' : id]);
    const path = `src/i18n/locales/${id}.json`;
    expect(existsSync(path), 'one actual JSON per catalog').toBe(true);
    const resource = JSON.parse(readFileSync(path, 'utf8'));
    expect(resource).toEqual({
      lang: id === 'zh' ? 'zh-Hans' : id,
      messages: expectedCatalogs(id).shared,
    });
    expect(gameCatalog(id)).toEqual(expectedCatalogs(id).game);
  }
});

test('TS aggregators/adapters contain no parallel translated string table or per-language number map', () => {
  // Callers supply the checked-in catalog tree, whose non-string nodes are message objects; this traversal is not a validator for arbitrary external values.
  const leaves = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : Object.values(value as object).flatMap(leaves);
  const translated = new Set(
    leaves([
      themeCopy.messages,
      settingsCatalog('en'),
      settingsCatalog('zh'),
      settingsCatalog('de'),
    ]),
  );
  for (const file of [
    'src/i18n/index.ts',
    'src/i18n/recovery-messages.ts',
    'src/games/number-queue/composables/useGameI18n.ts',
  ]) {
    expect(existsSync(file), file).toBe(true);
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const literals: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        literals.push(node.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    expect(
      literals.filter((value) => translated.has(value)),
      file,
    ).toEqual([]);
  }
  expect(readFileSync('src/i18n/index.ts', 'utf8')).not.toMatch(/\bnumberFormats\s*:/);
});
