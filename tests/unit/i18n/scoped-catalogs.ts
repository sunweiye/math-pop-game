import { existsSync, readFileSync } from 'node:fs';
import { assert, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import { settingsCatalog } from '../../fixtures/games/number-queue/settings-catalog';

type Language = Parameters<typeof settingsCatalog>[0];

/** Split the reference copy by owner, including the shared orientation and cancel actions. */
export function expectedCatalogs(language: Language) {
  const { app, common, game, roundSetup, settings, pwa, ...groups } = settingsCatalog(language);
  const { landscapeHint, ...actions } = game;
  const { cancel, ...setup } = roundSetup;
  return {
    shared: {
      app: { ...app, landscapeHint },
      common: { ...common, cancel },
      settings,
      pwa,
    },
    game: {
      ...groups,
      game: actions,
      roundSetup: setup,
    },
  };
}

/** Read the actual game JSON independently of the runtime translation loader. */
export function gameCatalog(language: Language): Record<string, unknown> {
  const path = `src/games/number-queue/i18n/locales/${language}.json`;
  expect(existsSync(path), path).toBe(true);
  const messages: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!messages || typeof messages !== 'object' || Array.isArray(messages)) {
    throw new Error(`Invalid game catalog: ${path}`);
  }
  return Object.fromEntries(Object.entries(messages));
}

type TranslateGame = (key: string, values?: Record<string, number | string>) => string;

const hooks = import.meta.glob<{ useGameI18n(): { gameT: TranslateGame } }>(
  '@/games/number-queue/composables/useGameI18n.ts',
);

/** Run the game's actual translation hook in a standalone Vue component. */
export async function mountTranslations(input: unknown) {
  const load = hooks['/src/games/number-queue/composables/useGameI18n.ts'];
  expect(load, 'the game provides its own translation scope').toBeTypeOf('function');
  assert.isDefined(load);
  const { useGameI18n } = await load();
  const plugin = createAppI18n(resolveLocale(input));
  let translate: TranslateGame | undefined;
  const root = mount(
    {
      setup() {
        translate = useGameI18n().gameT;
      },
      render: () => null,
    },
    { global: { plugins: [plugin] } },
  );
  if (!translate) {
    root.unmount();
    throw new Error('Missing local game translator');
  }
  return { plugin, gameT: translate, dispose: () => root.unmount() };
}
