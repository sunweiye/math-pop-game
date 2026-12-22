import '@/styles/app.css';
import { createApp } from 'vue';
import App from '@/app/App.vue';
import { applyDocumentLocale, createAppI18n, preferredLocale } from '@/i18n';
import { readPreferences } from '@/services/preferences';

/** Resolve preferences once so the document and Vue share the same translation catalog. */
const locale = preferredLocale(readPreferences().language);
const i18n = createAppI18n(locale);
applyDocumentLocale(locale);
createApp(App).use(i18n).mount('#app');
