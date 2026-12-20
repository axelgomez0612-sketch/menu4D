/**
 * =============================================================================
 * MENU3D · PUNTO DE ENTRADA DE LA APLICACIÓN (SISTEMA DE DISEÑO ATRIO)
 * Capa: Presentación (src/main.js)
 *
 * Carga las fuentes autoalojadas Cormorant Garamond + Plus Jakarta Sans Variable
 * (compatibles con CSP estricta sin peticiones externas), aplica el tema visual
 * guardado e inicia el enrutador SPA.
 * =============================================================================
 */

import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/700.css';
import '@fontsource-variable/plus-jakarta-sans';
import './assets/styles/main.css';
import { initVisualTheme } from './components/ui/brand-theme.js';
import { createRouter } from './router.js';

function bootstrapApp() {
  initVisualTheme();

  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('No se encontró el contenedor raíz #app en index.html.');
  }

  const router = createRouter(appRoot);
  router.start();
}

bootstrapApp();
