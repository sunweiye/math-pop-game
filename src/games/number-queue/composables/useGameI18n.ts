import { computed } from 'vue';
import { useI18n, type Composer } from 'vue-i18n';
import { activeCatalogId } from '@/i18n';
import english from '../i18n/locales/en.json';

type GameMessages = typeof english;
type GameCatalog = Record<string, Record<string, string>>;
type GameMessageKey = {
  [Group in keyof GameMessages]: `${Group}.${keyof GameMessages[Group] & string}`;
}[keyof GameMessages];

/** Local game copy alongside the shell's shared translator and regional number formatting. */
interface GameI18n extends Pick<Composer, 't' | 'n' | 'locale'> {
  /** Format a game message with optional named values, falling back to this game's English. */
  gameT(key: GameMessageKey, values?: Record<string, string | number>): string;
}

const RESOURCES = import.meta.glob<GameCatalog>('../i18n/locales/*.json', {
  eager: true,
  import: 'default',
});
const ENGLISH: GameCatalog = english;

/** Use the shell's live language selection without registering any game keys globally. */
export function useGameI18n(): GameI18n {
  const { t, n, locale, getLocaleMessage, rt } = useI18n({ useScope: 'global' });
  const messages = computed(() => {
    const id = activeCatalogId(locale.value, getLocaleMessage(locale.value));
    return RESOURCES[`../i18n/locales/${id}.json`] ?? ENGLISH;
  });

  function gameT(key: GameMessageKey, values?: Record<string, string | number>): string {
    const [group = '', entry = ''] = key.split('.');
    const message = messages.value[group]?.[entry] ?? ENGLISH[group]?.[entry];
    if (message === undefined) {
      throw new Error(`Missing English game message: ${key}`);
    }
    return values ? rt(message, values) : rt(message);
  }

  return { t, n, locale, gameT };
}
