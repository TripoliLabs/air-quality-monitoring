/**
 * Atrigrid dashboard — entry point.
 * License: AGPL-3.0
 */

import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { applyLocale, initialLocale } from './composables/usePrefs';
import { installPwa } from './composables/usePwa';
import { installStableViewport } from './composables/useStableViewport';
import { createAppI18n } from './i18n';
import { createAppRouter } from './router';

import './style.css';

const locale = initialLocale();
applyLocale(locale);
installStableViewport();

const i18n = createAppI18n(locale);
const app = createApp(App);

app.use(createPinia());
app.use(i18n);
app.use(createAppRouter(i18n));
// Service worker, install prompt and online state. Before mount, so the first render
// already knows whether the app is installed; the worker itself registers in the background.
installPwa();
app.mount('#app');
