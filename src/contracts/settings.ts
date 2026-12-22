import type { DefineComponent, InjectionKey, Ref } from 'vue';

/** Available difficulty levels in settings display order. */
export const DIFFICULTY_IDS = ['easy', 'medium', 'hard'] as const;
/** Initial level when neither the current nor the legacy preference is usable. */
export const DEFAULT_DIFFICULTY_ID = 'medium' satisfies AppSettings['difficulty'];

/** Preferences shared by all games, independent of any particular game's rules. */
export interface AppSettings {
  /** The game maps this level to its own difficulty parameters. */
  difficulty: (typeof DIFFICULTY_IDS)[number];
  /** Translation catalog ID or the automatic browser preference. */
  language: string;
  /** Whether game events may produce short sounds. */
  sound: boolean;
}

/** Optional fields mounted without props inside the shell's settings dialog. */
export type SettingsExtension = new () => {
  /** Require a Vue component whose setup accepts an empty set of props. */
  readonly $options: Pick<DefineComponent, 'setup'>;
  /** Commit this component's local draft synchronously on explicit save. */
  save(): void;
};

/** Application preferences and the request to edit them from a game. */
export interface AppSettingsApi {
  /** The current committed values, including changes kept only for this session. */
  readonly settings: Readonly<Ref<Readonly<AppSettings>>>;
  /** Whether the shared settings dialog currently owns interaction. */
  readonly isOpen: boolean;
  /** Open the shared dialog with optional game fields, returning false if the host is busy. */
  openSettings(extension?: SettingsExtension): boolean;
}

/** Games consume the shell's settings without importing its implementation. */
export const APP_SETTINGS_KEY: InjectionKey<AppSettingsApi> = Symbol('app-settings');
