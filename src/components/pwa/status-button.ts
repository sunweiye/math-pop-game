import type { Catalog } from '@/i18n/catalogs';

type PwaMessageKey = `pwa.${keyof Catalog['messages']['pwa']}`;

export const STATUS_PATHS = {
  error: 'M17 35A7 7 0 0 1 16 21A10 10 0 0 1 36 22A6.5 6.5 0 0 1 35 35Z',
  update: 'M14 24A12 12 0 0 1 36 19M36 13V20H29M38 27A12 12 0 0 1 16 32M16 38V31H23',
  install: 'M26 12V28M18 20L26 28L34 20M14 29V36H38V29',
  installed: 'M19 25L24 30L33 20',
} as const;

export const STATUS_LABEL_KEYS = {
  error: 'pwa.cacheNotReady',
  update: 'pwa.updateReady',
  install: 'pwa.installGame',
  installed: 'pwa.installedTitle',
} as const satisfies Record<keyof typeof STATUS_PATHS, PwaMessageKey>;
