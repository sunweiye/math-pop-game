import { expectedCatalogs, gameCatalog, mountTranslations } from '../../../i18n/scoped-catalogs';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import base from '../../../../fixtures/games/number-queue/language-copy.json';
import added from '../../../../fixtures/games/number-queue/round-setup-copy.json';
import current from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';
import { resolveLocale, resolveNumberLocale } from '@/i18n/locale';

type Language = keyof typeof added.messages;
// The keys come directly from this closed checked-in messages object, whose language keys define Language.
const languages = Object.keys(added.messages) as Language[];
function leaves(value: unknown, prefix = ''): [key: string, text: string][] {
  if (typeof value === 'string') {
    return [[prefix, value]];
  }
  expect(value).not.toBeNull();
  expect(typeof value).toBe('object');
  expect(Array.isArray(value)).toBe(false);
  // The assertions reject null, non-object and array nodes before the catalog object is traversed.
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

test('the eight setup messages extend the same base catalog in every language', () => {
  expect(added.provenance.baseFixture).toBe('tests/fixtures/games/number-queue/language-copy.json');
  expect(
    createHash('sha256').update(readFileSync(added.provenance.baseFixture)).digest('hex'),
  ).toBe(added.provenance.baseFixtureSHA);
  for (const language of languages) {
    expect(leaves(base.messages[language])).toHaveLength(56);
    expect(leaves(added.messages[language])).toHaveLength(8);
    expect(
      leaves(added.messages[language])
        .map(([key]) => key)
        .sort(),
    ).toEqual(
      leaves(added.messages.en)
        .map(([key]) => key)
        .sort(),
    );
    expect(leaves(added.messages[language]).every(([key]) => key.startsWith('roundSetup.'))).toBe(
      true,
    );
  }
});

test.each(languages)(
  '%s matches the eight setup messages and the expected progress wording',
  (language) => {
    // This view reads only checked-in language JSON; leaves validates the selected message tree and the equality checks its reference content.
    const actual = JSON.parse(readFileSync(`src/i18n/locales/${language}.json`, 'utf8')) as {
      messages: unknown;
    };
    const expected = expectedCatalogs(language);
    const entries = [...leaves(actual.messages), ...leaves(gameCatalog(language))];
    expect(Object.fromEntries(entries)).toEqual(
      Object.fromEntries([...leaves(expected.shared), ...leaves(expected.game)]),
    );
    expect(entries).toHaveLength(94);
    expect(entries.some(([key]) => key === 'hud.picked' || key === 'hud.difference')).toBe(false);
  },
);

test.each(languages)(
  '%s renders every setup message through the application catalog',
  async (language) => {
    const { plugin, gameT, dispose } = await mountTranslations(language);
    try {
      for (const [key, text] of leaves(added.messages[language])) {
        expect(key === 'roundSetup.cancel' ? plugin.global.t('common.cancel') : gameT(key)).toBe(
          key === 'roundSetup.subtractionHelp'
            ? current.messages[language].roundSetup.subtractionHelp
            : text,
        );
      }
    } finally {
      dispose();
    }
  },
);

test('German setup messages retain the requested regional numbering system', async () => {
  const selection = resolveLocale('de-DE-u-nu-arab');
  const { plugin, gameT, dispose } = await mountTranslations(selection.tag);
  try {
    expect(selection.catalog.id).toBe('de');
    expect(gameT('roundSetup.confirm')).toBe(added.messages.de.roundSetup.confirm);
    const locale = resolveNumberLocale(selection.tag);
    for (const value of [0, 1, 2, 10, 20, 50]) {
      expect(plugin.global.n(value, { locale, useGrouping: false, maximumFractionDigits: 0 })).toBe(
        new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 }).format(
          value,
        ),
      );
    }
  } finally {
    dispose();
  }
});
