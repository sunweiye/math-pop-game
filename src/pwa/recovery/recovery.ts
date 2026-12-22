import template from '@/pwa/recovery/recovery.html?raw';
import type { LocaleSelection } from '@/i18n/locale';
import { getRecoveryCopy } from '@/i18n/recovery-messages';

const HTML_ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
} as const satisfies Record<string, string>;

/** Escapes text and quoted attributes before inserting translations into the static template. */
function escapeHtml(value: string): string {
  // This character class contains only the five declared entity keys.
  return value.replace(
    /[&<>"']/g,
    (character) => HTML_ENTITIES[character as keyof typeof HTML_ENTITIES],
  );
}

/**
 * Renders a complete recovery document in the worker without mounting Vue.
 *
 * @param selection - Language selection resolved from the worker's browser preferences.
 * @returns Escaped HTML with a native retry form that works even if the script fails to load.
 */
export function recoveryHtml(selection: LocaleSelection): string {
  const values = { ...getRecoveryCopy(selection), lang: selection.catalog.lang };
  // The placeholder pattern contains exactly the keys present in values.
  return template.replace(
    /\{\{(lang|title|brand|heading|copy|button)\}\}/g,
    (_match, key: string) => escapeHtml(values[key as keyof typeof values]),
  );
}
