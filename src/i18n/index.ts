import { createI18n } from 'vue-i18n';
import { catalogs } from '@/i18n/catalogs';
import { resolveBrowserLocale, resolveLocale, type LocaleSelection } from '@/i18n/locale';
import { languagePreference } from '@/i18n/preference';

const messages = Object.fromEntries(
  Object.values(catalogs).map((catalog) => [catalog.id, catalog.messages]),
);

/** Resolve a saved choice or use the browser's ordered preferences, including regional formats. */
export function preferredLocale(value: unknown): LocaleSelection {
  const language = languagePreference(value);
  return language === 'auto' ? resolveBrowserLocale(navigator) : resolveLocale(language);
}

/** Keep the chosen translation on regional aliases without changing the catalog or formatting tag. */
export function messagesForSelection(selection: LocaleSelection) {
  const { tag, catalog } = selection;
  return tag === catalog.id ? catalog.messages : { ...catalog.messages, __catalogId: catalog.id };
}

/**
 * Read the active translation ID for independently bundled messages.
 * An alias can keep French Canadian numbers while a later preference selects German text.
 * A tag set directly on the composer may not have a registered alias.
 */
export function activeCatalogId(tag: string, messages: Record<string, unknown>): string {
  if (typeof messages.__catalogId === 'string') {
    return messages.__catalogId;
  }
  return Object.hasOwn(catalogs, tag) ? tag : resolveLocale(tag).catalog.id;
}

/**
 * Creates a Vue I18n instance with the selected messages also available under the requested tag.
 *
 * @param selection - Resolved language preferences, defaulting to English.
 * @returns A fresh composition-mode plugin with English as its final message fallback.
 */
export function createAppI18n(selection: LocaleSelection = resolveLocale(undefined)) {
  return createI18n({
    legacy: false,
    locale: selection.tag,
    fallbackLocale: 'en',
    messages: { ...messages, [selection.tag]: messagesForSelection(selection) },
  });
}

/**
 * Sets the document language and title to match the translation actually displayed.
 *
 * @param selection - Resolved preferences including the chosen translation catalog.
 * @param target - Document to update, defaulting to the current page.
 */
export function applyDocumentLocale(selection: LocaleSelection, target: Document = document): void {
  target.documentElement.lang = selection.catalog.lang;
  target.title = selection.catalog.messages.app.title;
}
