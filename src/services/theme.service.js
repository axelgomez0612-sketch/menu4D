/**
 * =============================================================================
 * MENU3D · SERVICIO DE TEMA Y WHITE-LABELING DINÁMICO
 * Capa: Lógica de Negocio / Servicios (src/services/theme.service.js)
 *
 * Inyecta los colores del restaurante en las 4 variables raíz de `tokens.css`:
 *   --primary-color · --bg-color · --text-color · --on-primary
 * El resto de superficies (--surface-1..3, --glass-bg, --accent-soft, etc.)
 * se recalculan automáticamente en CSS mediante `color-mix(in oklab, ...)`.
 * =============================================================================
 */

import { DEFAULT_THEME } from '../config/constants.js';

const HEX_6 = /^#[0-9A-Fa-f]{6}$/;

function safeHex(candidate, fallback) {
  if (typeof candidate === 'string' && HEX_6.test(candidate.trim())) {
    return candidate.trim().toUpperCase();
  }
  return fallback;
}

/**
 * Calcula la luminancia relativa WCAG 2.1 de un color #RRGGBB
 * para elegir automáticamente un color de texto (`--on-primary`) con
 * contraste óptimo sobre botones de acento.
 * @param {string} hex
 * @returns {number}
 */
function getRelativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;

  const toLinear = (c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export const themeService = {
  /**
   * Aplica la identidad visual del restaurante al documento.
   * @param {{
   *   primary_color?: string,
   *   bg_color?: string,
   *   text_color?: string,
   *   name?: string
   * } | null} restaurant
   */
  applyRestaurantTheme(restaurant) {
    const root = document.documentElement;

    const primary = safeHex(
      restaurant?.primary_color,
      DEFAULT_THEME.primaryColor
    );
    const bg = safeHex(restaurant?.bg_color, DEFAULT_THEME.bgColor);
    const text = safeHex(restaurant?.text_color, DEFAULT_THEME.textColor);

    const primaryLum = getRelativeLuminance(primary);
    const onPrimary = primaryLum > 0.34 ? '#14110C' : '#F8F4EC';

    root.style.setProperty('--primary-color', primary);
    root.style.setProperty('--bg-color', bg);
    root.style.setProperty('--text-color', text);
    root.style.setProperty('--on-primary', onPrimary);
    // El visor y el escenario de carga deben seguir el fondo elegido por cada
    // restaurante; nunca deben quedarse con el verde editorial por defecto.
    root.style.setProperty('--viewer-stage', bg);

    const metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) {
      metaTheme.setAttribute('content', bg);
    }

    if (restaurant?.name) {
      document.title = `${restaurant.name} · Menu4D-CR`;
    }
  },

  /**
   * Restaura el tema editorial base (carbón #121212 y latón #D4A35C)
   * cuando se navega a las vistas administrativas o de login.
   * @param {string} [pageTitle]
   */
  resetToPlatformTheme(pageTitle = 'Menu4D-CR') {
    this.applyRestaurantTheme({
      primary_color: DEFAULT_THEME.primaryColor,
      bg_color: DEFAULT_THEME.bgColor,
      text_color: DEFAULT_THEME.textColor,
    });
    document.title = pageTitle;
  },
};

