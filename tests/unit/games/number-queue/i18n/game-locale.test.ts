import { mount } from '@vue/test-utils';
import { assert, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';
import NumberBall from '@/games/number-queue/NumberBall.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import { expectedCatalogs, mountTranslations } from '../../../i18n/scoped-catalogs';

test.each([
  { input: ['fr-CA', 'de-AT'], tag: 'fr-CA', language: 'de' },
  { input: ['de-AT'], tag: 'de-AT', language: 'de' },
  { input: ['fr-CA'], tag: 'fr-CA', language: 'en' },
] as const)(
  'regional $tag uses $language for both scopes without fetching messages',
  async ({ input, tag, language }) => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      const { plugin, gameT, dispose } = await mountTranslations(input);
      try {
        const expected = expectedCatalogs(language);
        expect(plugin.global.getLocaleMessage(tag)).toEqual({
          ...expected.shared,
          __catalogId: language,
        });
        expect(plugin.global.t('settings.language')).toBe(expected.shared.settings.language);
        expect(gameT('game.start')).toBe(expected.game.game.start);
        expect(plugin.global.locale.value).toBe(tag);
        expect(plugin.global.n(2500, { locale: tag, useGrouping: true })).toBe(
          new Intl.NumberFormat(tag, { useGrouping: true }).format(2500),
        );
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        dispose();
      }
    } finally {
      fetch.mockRestore();
    }
  },
);

test('a standalone number ball follows live languages without global message merging', async () => {
  const plugin = createAppI18n(resolveLocale('en'));
  const root = mount(NumberBall, {
    props: {
      ballId: 1,
      value: 8,
      selected: false,
      disabled: false,
      isError: false,
      errorActive: false,
      theme: 'forest',
      unavailable: false,
      frozen: false,
    },
    global: { plugins: [plugin] },
  });
  try {
    for (const [tag, language] of [
      ['de-DE-u-nu-arab', 'de'],
      ['zh', 'zh'],
      ['fr-CA', 'en'],
    ] as const) {
      plugin.global.locale.value = tag;
      await nextTick();
      const { shared, game } = expectedCatalogs(language);
      const value = new Intl.NumberFormat(tag).format(8);
      expect(root.get('.ball-number').text()).toBe(value);
      assert.isDefined(game.game.ballLabel);
      expect(root.attributes('aria-label')).toBe(game.game.ballLabel.replace('{value}', value));
      expect(plugin.global.getLocaleMessage(language)).toEqual(shared);
    }
  } finally {
    root.unmount();
  }
});

test('one untranslated game key falls back independently of its translated neighbours', async () => {
  vi.resetModules();
  const german = expectedCatalogs('de');
  const partial = structuredClone(german.game);
  Reflect.deleteProperty(partial.game, 'ballLabel');
  partial.game.start = 'Ein eigener Start';
  vi.doMock('@/games/number-queue/i18n/locales/de.json', () => ({ default: partial }));
  try {
    const { plugin, gameT, dispose } = await mountTranslations('de-AT');
    try {
      expect(plugin.global.t('settings.language')).toBe(german.shared.settings.language);
      expect(gameT('game.start')).toBe(partial.game.start);
      const label = expectedCatalogs('en').game.game.ballLabel;
      assert.isDefined(label);
      expect(gameT('game.ballLabel', { value: 7 })).toBe(label.replace('{value}', '7'));
    } finally {
      dispose();
    }
  } finally {
    vi.doUnmock('@/games/number-queue/i18n/locales/de.json');
    vi.resetModules();
  }
});

test('a missing game catalog falls back to English without changing the app language', async () => {
  vi.resetModules();
  vi.doMock('@/games/number-queue/i18n/locales/de.json', () => ({ default: undefined }));
  try {
    const { plugin, gameT, dispose } = await mountTranslations('de-AT');
    try {
      expect(plugin.global.t('settings.language')).toBe(
        expectedCatalogs('de').shared.settings.language,
      );
      expect(gameT('game.start')).toBe(expectedCatalogs('en').game.game.start);
      expect(plugin.global.locale.value).toBe('de-AT');
    } finally {
      dispose();
    }
  } finally {
    vi.doUnmock('@/games/number-queue/i18n/locales/de.json');
    vi.resetModules();
  }
});
