import { createApp } from 'vue';
import { catalogs } from '@/i18n/catalogs';
import { languagePreference } from '@/i18n/preference';
import { getRecoveryCopy } from '@/i18n/recovery-messages';
import RecoveryMessage from '@/pwa/recovery/RecoveryMessage.vue';
import { readPreferences } from '@/services/preferences';

const host = document.getElementById('recovery-app');
/** Keep the native retry form visible until Vue has rendered a usable replacement. */
const fallback = document.getElementById('recovery-static');

const english = catalogs.en;
if (host && fallback && english) {
  const language = languagePreference(readPreferences().language);
  // In automatic mode reuse the document language already validated by the worker.
  const selected =
    language === 'auto'
      ? Object.values(catalogs).find(
          (candidate) => candidate.lang === document.documentElement.lang,
        )
      : catalogs[language];
  const catalog = selected ?? english;
  const copy = getRecoveryCopy({ catalog });
  document.documentElement.lang = catalog.lang;
  document.title = copy.title;

  const app = createApp(RecoveryMessage, { copy });
  let hasMountFailed = false;
  app.config.errorHandler = () => {
    hasMountFailed = true;
  };
  try {
    app.mount(host);
    if (hasMountFailed || !host.querySelector('section')) {
      app.unmount();
    } else {
      host.hidden = false;
      fallback.hidden = true;
    }
  } catch {
    app.unmount();
  }
}
