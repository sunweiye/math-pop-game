import status from '../../shared/status-copy.json';
import base from './themes-penalties-copy.json';
import settings from '../../shared/settings-copy.json';

/** Compose expectations from the theme, status and settings fixtures without restart confirmation text. */
export function settingsCatalog(language: keyof typeof settings) {
  const previous = base.messages[language];
  const title = language === 'zh' ? 'MATH-POP · 数字消消乐' : previous.app.title;
  const game = Object.fromEntries(
    Object.entries(previous.game).filter(
      ([key]) => !['restartTitle', 'restartBody', 'keepRound'].includes(key),
    ),
  );
  const pwa = Object.fromEntries(
    Object.entries(previous.pwa).filter(([key]) => !['utilitiesLabel', 'updateHint'].includes(key)),
  );
  return {
    ...previous,
    game,
    pwa: { ...pwa, ...status[language].pwa },
    common: { ...previous.common, ...status[language].common },
    app: { ...previous.app, title },
    settings: settings[language],
  };
}
