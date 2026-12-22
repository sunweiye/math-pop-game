import type english from '@/i18n/locales/en.json';

/** One bundled translation catalog and its actual document language. */
export interface Catalog {
  /** Resource identifier derived from the JSON filename, without its extension. */
  id: string;
  /** Language of the actual translated content, used for the document lang attribute. */
  lang: string;
  /** Current application's complete translation message tree. */
  messages: typeof english.messages;
}

const resources = import.meta.glob<Omit<Catalog, 'id'>>('@/i18n/locales/*.json', {
  eager: true,
  import: 'default',
});

/**
 * Bundled translations indexed by JSON filename without the extension.
 * Eager loading makes the same catalog lookup available offline in the app and worker.
 */
export const catalogs: Record<string, Catalog> = Object.fromEntries(
  Object.entries(resources).map(([path, resource]) => {
    const id = path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
    return [id, { id, ...resource }];
  }),
);
