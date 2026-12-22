import { expectedCatalogs, gameCatalog, mountTranslations } from '../../../i18n/scoped-catalogs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { resolveLocale, resolveNumberLocale } from '@/i18n/locale';
import base from '../../../../fixtures/games/number-queue/speed-progress-copy.json';
import current from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';

function leaves(value: unknown, prefix = ''): [key: string, text: string][] {
  if (typeof value === 'string') {
    return [[prefix, value]];
  }
  expect(value).not.toBeNull();
  expect(Array.isArray(value)).toBe(false);
  // This helper traverses the reference catalog tree; its non-string branches are message objects, with null and array nodes rejected above.
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}
test.each(['en', 'de', 'zh'] as const)(
  'actual %s catalog matches the 94 expected strings including the title and settings',
  async (language) => {
    const actual = JSON.parse(readFileSync(`src/i18n/locales/${language}.json`, 'utf8'));
    expect(actual.lang).toBe(language === 'zh' ? 'zh-Hans' : language);
    const { shared, game } = expectedCatalogs(language);
    const local = gameCatalog(language);
    expect(actual.messages).toEqual(shared);
    expect(local).toEqual(game);
    expect(leaves(actual.messages)).toHaveLength(52);
    expect(leaves(local)).toHaveLength(42);
    const old = new Map(leaves(base.messages[language]));
    const expected = new Map(leaves(current.messages[language]));
    for (const [key, text] of old) {
      if (!current.provenance.changedOldKeys.includes(key)) {
        expect(expected.get(key), key).toBe(text);
      }
    }
    const { plugin, gameT, dispose } = await mountTranslations(language);
    try {
      const inputs = { value: 0, total: 10, cleared: 2, status: 'online' };
      expect(plugin.global.getLocaleMessage(language)).toEqual(shared);
      const inputsByScope = [
        ...leaves(shared).map(([key, text]) => [key, text, plugin.global.t(key, inputs)] as const),
        ...leaves(game).map(([key, text]) => [key, text, gameT(key, inputs)] as const),
      ];
      for (const [key, text, rendered] of inputsByScope) {
        expect(rendered, key).toBe(
          text.replace(/\{(\w+)\}/g, (_, name: string) => {
            expect(Object.hasOwn(inputs, name), `declared interpolation ${key}.${name}`).toBe(true);
            return String(Reflect.get(inputs, name));
          }),
        );
      }
    } finally {
      dispose();
    }
  },
);

test('theme translations match both source hashes and share keys and placeholders in all three languages', () => {
  for (const [path, sha] of [
    [current.provenance.baseFixture, current.provenance.baseSHA],
    [current.provenance.copySource, current.provenance.copySHA],
  ]) {
    // Both path entries are populated by the fixture metadata; the following hash assertions check the referenced files.
    expect(createHash('sha256').update(readFileSync(path!)).digest('hex')).toBe(sha);
  }
  const expected = leaves(current.messages.en).map(([key, text]) => [
    key,
    [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
  ]);
  for (const language of ['de', 'zh'] as const) {
    expect(
      leaves(current.messages[language]).map(([key, text]) => [
        key,
        [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      ]),
    ).toEqual(expected);
  }
  expect(current.messages.de.roundSetup.subtractionHelp).toBe(
    base.messages.de.roundSetup.subtractionHelp,
  );
  expect(current.messages.en.themeStatus.orchardFreeze).not.toContain('Choose other');
});

test('ball and victory text format numbers using the full regional tag', async () => {
  const tag = 'de-DE-u-nu-arab',
    selected = resolveLocale(tag);
  const { plugin, gameT, dispose } = await mountTranslations(selected.tag);
  function formatNumber(value: number) {
    return new Intl.NumberFormat(resolveNumberLocale(tag), {
      useGrouping: false,
      maximumFractionDigits: 0,
    }).format(value);
  }
  try {
    for (const value of [0, 10, 50]) {
      expect(
        plugin.global.n(value, {
          locale: resolveNumberLocale(tag),
          useGrouping: false,
          maximumFractionDigits: 0,
        }),
      ).toBe(formatNumber(value));
      expect(gameT('game.ballLabel', { value: formatNumber(value) })).toBe(
        current.messages.de.game.ballLabel.replace('{value}', formatNumber(value)),
      );
      expect(gameT('game.wonBody', { total: formatNumber(value) })).toBe(
        current.messages.de.game.wonBody.replace('{total}', formatNumber(value)),
      );
    }
  } finally {
    dispose();
  }
});
