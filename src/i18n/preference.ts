import { catalogs } from '@/i18n/catalogs';

/** Accept only bundled catalogs as explicit choices. Unknown or removed IDs restore automatic mode. */
export function languagePreference(value: unknown): string {
  return typeof value === 'string' && Object.hasOwn(catalogs, value) ? value : 'auto';
}
