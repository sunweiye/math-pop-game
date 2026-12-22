import { shallowRef, type ShallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { applyDocumentLocale, messagesForSelection, preferredLocale } from '@/i18n';
import { languagePreference } from '@/i18n/preference';
import { readPreferences, savePreferences } from '@/services/preferences';
import { DEFAULT_DIFFICULTY_ID, DIFFICULTY_IDS, type AppSettings } from '@/contracts/settings';

/** Preferences committed by the player and the operation that replaces them. */
interface UseSettingsApi {
  /** Current session settings, updated even when persistent storage is blocked. */
  settings: ShallowRef<AppSettings>;
  /** Apply all fields and report whether they survived a storage write. */
  save: (draft: AppSettings) => boolean;
}

/** Prefer the shared level, then the legacy value, without migrating storage on read. */
function readDifficulty(stored: Record<string, unknown>): AppSettings['difficulty'] {
  for (const value of [stored.difficulty, stored.numberQueueDifficulty]) {
    const level = DIFFICULTY_IDS.find((id) => id === value);
    if (level !== undefined) {
      return level;
    }
  }
  return DEFAULT_DIFFICULTY_ID;
}

/** Restore preferences without trusting storage and apply confirmed changes without remounting. */
export function useSettings(): UseSettingsApi {
  const { locale, setLocaleMessage } = useI18n({ useScope: 'global' });
  const stored = readPreferences();
  const settings = shallowRef<AppSettings>({
    difficulty: readDifficulty(stored),
    language: languagePreference(stored.language),
    sound: stored.sound !== false,
  });

  /** Apply language and number formatting immediately, then attempt one storage write. */
  function save(draft: AppSettings): boolean {
    settings.value = { ...draft };
    const selection = preferredLocale(draft.language);
    // A regional browser tag may use a catalog from a later language preference.
    setLocaleMessage(selection.tag, messagesForSelection(selection));
    locale.value = selection.tag;
    applyDocumentLocale(selection);
    return savePreferences({
      language: draft.language,
      sound: draft.sound,
      difficulty: draft.difficulty,
    });
  }

  return { settings, save };
}
