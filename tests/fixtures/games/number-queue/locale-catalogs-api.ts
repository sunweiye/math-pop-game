import { expect, vi } from 'vitest';
import type { App, Ref } from 'vue';
import approved from './speed-progress-copy.json';

type Messages = typeof approved.messages.en;
/** One discovered translation resource exposed through the real locale adapter. */
interface Catalog {
  /** Translation resource identifier derived from its filename. */
  id: string;
  /** HTML language associated with the actual catalog text. */
  lang: string;
  /** Messages provided by the actual translation resource. */
  messages: Messages;
}
/** The legal requested tag, chosen catalog and usable number locale. */
export interface Selection {
  /** Canonical legal requested language tag, or the English fallback. */
  tag: string;
  /** Available catalog selected independently of number formatting. */
  catalog: Catalog;
  /** Locale usable for native number formatting under the fallback rules. */
  numberLocale: string;
}
export type NumberOptions = Intl.NumberFormatOptions & { locale?: string };
/** The i18n capabilities exercised by the locale tests. */
export interface Plugin {
  /** Mode reported by the real i18n plugin. */
  mode: string;
  /** Installs the plugin into the supplied Vue application.
   * @param app - Vue application receiving the plugin.
   */
  install(app: App): unknown;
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
     * @param values - Optional numeric interpolation values.
     */
    t(key: string, values?: Record<string, number>): string;
    /** Formats a number with the native locale options.
     * @param value - Number passed to the native formatter.
     * @param options - Options for the native number formatter.
     */
    n(value: number, options: NumberOptions): string;
    /** Reads messages already held by the requested locale.
     * @param locale - Locale identifier requested from the current i18n instance.
     */
    getLocaleMessage(locale: string): Messages;
  };
  /** Releases resources owned by the i18n instance. */
  dispose(): void;
}
/** The public locale-selection functions invoked by this test adapter. */
interface LocaleAPI {
  /** Validates and canonicalizes a general language tag.
   * @param input - Untrusted language input passed to the public resolver.
   */
  normalizeLocaleTag(input: unknown): string | undefined;
  /** Selects the legal tag, catalog and native number locale.
   * @param input - Untrusted language input passed to the public resolver.
   */
  resolveLocale(input: unknown): Selection;
  /** Reads ordered browser preferences and the legacy fallbacks.
   * @param input - Untrusted language input passed to the public resolver.
   */
  resolveBrowserLocale(input: unknown): Selection;
  /** Chooses a native-number locale using the English fallback.
   * @param input - Untrusted language input passed to the public resolver.
   */
  resolveNumberLocale(input: unknown): string;
}
const modules = import.meta.glob<unknown>('@/i18n/*.ts');

export async function localeAPI(): Promise<LocaleAPI> {
  const loader = modules['/src/i18n/locale.ts'];
  expect(loader, 'real locale module exists').toBeTypeOf('function');
  // The loader assertion checks this fixed locale-module entry; the asserted API is the known source contract exercised by the caller tests.
  return (await loader!()) as LocaleAPI;
}

export async function selection(input: unknown): Promise<Selection> {
  const api = await localeAPI();
  expect(api.resolveLocale).toBeTypeOf('function');
  const value = api.resolveLocale(input);
  expect(
    value !== null && typeof value === 'object',
    'LC separate tag/catalog/number selection',
  ).toBe(true);
  expect(value).toMatchObject({
    tag: expect.any(String),
    numberLocale: expect.any(String),
    catalog: { id: expect.any(String), lang: expect.any(String), messages: expect.any(Object) },
  });
  return value;
}

export async function factory() {
  const loader = modules['/src/i18n/index.ts'];
  expect(loader, 'real factory module exists').toBeTypeOf('function');
  // The loader assertion checks this fixed factory entry; this view describes its public capabilities rather than validating an arbitrary module.
  return (await loader!()) as {
    createAppI18n(input?: Selection): Plugin;
    applyDocumentLocale(input: Selection, target?: Document): void;
  };
}

export function catalogInputs(): Record<string, Catalog> {
  return Object.fromEntries(
    Object.entries(approved.messages).map(([id, messages]) => [
      id,
      {
        id,
        lang: id === 'zh' ? 'zh-Hans' : id,
        messages: structuredClone(messages),
      },
    ]),
  );
}

export function mockCatalogInputs(catalogs: Record<string, Catalog>) {
  expect(
    modules['/src/i18n/catalogs.ts'],
    'actual resource aggregator exists before data injection',
  ).toBeTypeOf('function');
  vi.doMock('@/i18n/catalogs', () => ({ catalogs }));
}
