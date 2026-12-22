import { parse, stringify } from 'bcp-47';
import { catalogs, type Catalog } from '@/i18n/catalogs';
import registry from '@/i18n/registry.json';

/** Locale tag string; values produced by normalizeLocaleTag are validated BCP 47, but the alias itself adds no compile-time guarantee. */
export type AppLocale = string;

/** Independent requested tag, available translation and compatible number format. */
export interface LocaleSelection {
  /** First valid requested tag, or en when none is valid. */
  tag: AppLocale;
  /** First available translation catalog, falling back to bundled English. */
  catalog: Catalog;
  /** Intl-compatible formatting locale; en when the requested tag is unsupported. */
  numberLocale: AppLocale;
}

/** Optional browser preference values validated by the shared locale resolver. */
interface BrowserLanguageSource {
  /** Ordered browser language preferences; non-array values are ignored. */
  languages?: unknown;
  /** Primary browser language, validated as a candidate after the preference list. */
  language?: unknown;
  /** Legacy primary language, validated as the final candidate. */
  userLanguage?: unknown;
}

/** Inclusive registered subtag bounds in the checked-in IANA registry. */
type RegisteredRange = [start: string, end: string];

type SubtagKind = keyof typeof registry.subtags;

// Every entry retains its original SubtagKind key when constructing the lookup.
const REGISTERED_SUBTAGS = Object.fromEntries(
  Object.entries(registry.subtags).map(([kind, values]) => [
    kind,
    new Set(values.filter((value) => !value.includes('..'))),
  ]),
) as Record<SubtagKind, Set<string>>;

// Checked-in range records use exactly the two endpoints separated by "..".
const REGISTERED_RANGES = Object.fromEntries(
  Object.entries(registry.subtags).map(([kind, values]) => [
    kind,
    values.filter((value) => value.includes('..')).map((value) => value.split('..')),
  ]),
) as Record<SubtagKind, RegisteredRange[]>;

/** Matches a subtag against individual entries and inclusive, equal-width registry ranges. */
function isRegistered(kind: SubtagKind, value: string): boolean {
  const code = value.toLowerCase();
  return (
    REGISTERED_SUBTAGS[kind].has(code) ||
    REGISTERED_RANGES[kind].some(
      ([start, end]) => code.length === start.length && code >= start && code <= end,
    )
  );
}

/** Narrows a lowercase tag to an own key of the registry's legacy tag table. */
function isGrandfatheredTag(tag: string): tag is keyof typeof registry.grandfathered {
  return Object.hasOwn(registry.grandfathered, tag);
}

/**
 * Validates the tag structure and registered core subtags before normalizing casing.
 *
 * @remarks
 * Grandfathered tags follow the registry's preferred replacement when available.
 * Private-use tags can survive even when Intl cannot canonicalize them. Extension
 * payloads are not checked against extension-specific registries.
 *
 * @param input - Untrusted language preference, including surrounding whitespace.
 * @returns The normalized tag, or undefined if the candidate fails validation.
 */
export function normalizeLocaleTag(input: unknown): AppLocale | undefined {
  if (typeof input !== 'string' || !input.trim()) {
    return undefined;
  }
  const value = input.trim();
  const lower = value.toLowerCase();
  if (isGrandfatheredTag(lower)) {
    // The own-key check establishes that this grandfathered registry key exists.
    const preferred = registry.grandfathered[lower];
    return preferred.toLowerCase() === lower ? preferred : normalizeLocaleTag(preferred);
  }

  let isInvalidTag = false;
  const parts = parse(value, {
    normalize: false,
    warning: () => {
      isInvalidTag = true;
    },
  });

  if (isInvalidTag) {
    return undefined;
  }

  if (!parts.language) {
    return parts.privateuse.length
      ? stringify({ ...parts, privateuse: parts.privateuse.map((part) => part.toLowerCase()) })
      : undefined;
  }

  const language = parts.language.toLowerCase();
  const variants = parts.variants.map((part) => part.toLowerCase());
  const singletons = parts.extensions.map((extension) => extension.singleton.toLowerCase());
  const extlang = parts.extendedLanguageSubtags[0]?.toLowerCase();
  // The key assertion only permits lookup; a missing extlang still fails the prefix check.
  if (
    !isRegistered('language', language) ||
    (parts.script && !isRegistered('script', parts.script)) ||
    (parts.region && !isRegistered('region', parts.region)) ||
    variants.some((part) => !isRegistered('variant', part)) ||
    new Set(variants).size !== variants.length ||
    new Set(singletons).size !== singletons.length ||
    parts.extendedLanguageSubtags.length > 1 ||
    (extlang && registry.extlangs[extlang as keyof typeof registry.extlangs] !== language)
  ) {
    return undefined;
  }

  const normalized = stringify({
    ...parts,
    language,
    extendedLanguageSubtags: parts.extendedLanguageSubtags.map((part) => part.toLowerCase()),
    // A nonempty parsed script has a first character; empty scripts take the null branch.
    script: parts.script
      ? parts.script[0]!.toUpperCase() + parts.script.slice(1).toLowerCase()
      : null,
    region: parts.region?.toUpperCase() ?? null,
    variants,
    extensions: parts.extensions.map((extension) => ({
      singleton: extension.singleton.toLowerCase(),
      extensions: extension.extensions.map((part) => part.toLowerCase()),
    })),
    privateuse: parts.privateuse.map((part) => part.toLowerCase()),
  });

  try {
    return Intl.getCanonicalLocales(normalized)[0] ?? normalized;
  } catch {
    // Valid BCP47 tags can lack an Intl-compatible canonical representation.
    return normalized;
  }
}

/**
 * Selects a number format independently of the bundled translations.
 *
 * @param input - Language tag whose region and numbering preferences should be preserved.
 * @returns The normalized tag when supported by Intl.NumberFormat, otherwise English.
 */
export function resolveNumberLocale(input: unknown): AppLocale {
  const tag = normalizeLocaleTag(input);
  if (!tag) {
    return 'en';
  }
  try {
    return Intl.NumberFormat.supportedLocalesOf([tag]).length ? tag : 'en';
  } catch {
    // Use English formatting when Intl cannot interpret the requested tag.
    return 'en';
  }
}

/**
 * Resolves language preferences in order while keeping formatting and copy independent.
 *
 * @remarks
 * The first valid tag drives number formatting. A later preference may supply the
 * first available translation. For example, with only German and English installed,
 * the preferences `['fr-CA', 'de']` select German copy and request Canadian French numbers.
 *
 * @param input - One candidate or an ordered array of candidates. Invalid entries are skipped.
 * @returns The requested tag, chosen catalog and number locale, each with an English fallback.
 */
export function resolveLocale(input: unknown): LocaleSelection {
  const candidates = Array.isArray(input) ? input : [input];
  const tags = candidates.flatMap((candidate) => {
    const tag = normalizeLocaleTag(candidate);
    return tag ? [tag] : [];
  });
  const tag = tags[0] ?? 'en';
  // The eager catalog set always includes the bundled English resource.
  const catalog =
    tags
      .map((candidate) => {
        const language = parse(candidate).language?.toLowerCase() ?? '';
        return Object.hasOwn(catalogs, language) ? catalogs[language] : undefined;
      })
      .find((value) => value !== undefined) ?? catalogs.en!;
  return { tag, catalog, numberLocale: resolveNumberLocale(tag) };
}

/** Allows optional browser preference fields to be read before validating their contents. */
function isBrowserLanguageSource(value: unknown): value is BrowserLanguageSource {
  // Each optional field remains unknown until resolveLocale checks the actual candidate.
  return value !== null && typeof value === 'object';
}

/**
 * Reads browser preferences from a window or worker without relying on a global navigator.
 *
 * @param source - Navigator-like object. The languages list precedes language and userLanguage.
 * @returns Resolved preferences, falling back to English when no usable values are present.
 */
export function resolveBrowserLocale(source: unknown): LocaleSelection {
  const browser: BrowserLanguageSource = isBrowserLanguageSource(source) ? source : {};
  return resolveLocale([
    ...(Array.isArray(browser.languages) ? browser.languages : []),
    browser.language,
    browser.userLanguage,
  ]);
}
