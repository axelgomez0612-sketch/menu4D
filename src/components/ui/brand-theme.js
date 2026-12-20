/**
 * =============================================================================
 * MENU3D · TEMA ATRIO, WHITE-LABEL WCAG AA Y FORMATEO DE MONEDA (COSTA RICA)
 * Capa: Presentación / Componentes UI (src/components/ui/brand-theme.js)
 *
 * - Gestiona los 3 estilos visuales (`editorial`, `bistro`, `mate`) en
 *   `document.documentElement.dataset.theme` sin modificar `src/services/`.
 * - Inyecta `--brand` y `--brand-fg` desde la configuración White-Label del
 *   restaurante garantizando contraste legible (WCAG AA).
 * - Formatea precios en colones costarricenses (`₡12 500`) por defecto
 *   respetando el campo `currency` de cada restaurante.
 * =============================================================================
 */

import { SUPPORTED_CURRENCIES } from '../../config/constants.js';

const THEME_STORAGE_KEY = 'atrio.visual.theme';
const VALID_THEMES = new Set(['editorial', 'bistro', 'mate']);

export const ATRIO_THEMES = Object.freeze([
  { id: 'editorial', label: 'Claro Editorial' },
  { id: 'bistro', label: 'Bistró Estructurado' },
  { id: 'mate', label: 'Oscuro Mate' },
]);

export const BRAND_SWATCHES = Object.freeze([
  { hex: '#8A3A13', label: 'Terracota Editorial' },
  { hex: '#1F4A3A', label: 'Verde Bistró' },
  { hex: '#235328', label: 'Verde Bosque' },
  { hex: '#1E3A5F', label: 'Azul Marino' },
  { hex: '#6B2D3E', label: 'Borgoña' },
  { hex: '#3E362E', label: 'Espresso' },
]);

function luminance(hex) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(hexA, hexB) {
  const [l1, l2] = [luminance(hexA), luminance(hexB)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

export function pickReadableText(bgHex) {
  return getContrastRatio(bgHex, '#FFFFFF') >= 4.5 ? '#FFFFFF' : '#1F1A16';
}

export function passesAA(bgHex, fgHex) {
  return getContrastRatio(bgHex, fgHex) >= 4.5;
}

export function getSavedTheme() {
  try {
    const stored = window.localStorage?.getItem(THEME_STORAGE_KEY);
    if (stored && VALID_THEMES.has(stored)) return stored;
  } catch {
    // Ignora si localStorage no esta disponible
  }
  return 'editorial';
}

export function applyVisualTheme(themeId) {
  const safeTheme = VALID_THEMES.has(themeId) ? themeId : 'editorial';
  document.documentElement.dataset.theme = safeTheme;
  try {
    window.localStorage?.setItem(THEME_STORAGE_KEY, safeTheme);
  } catch {
    // Ignora limites de almacenamiento
  }
  return safeTheme;
}

export function initVisualTheme() {
  const theme = getSavedTheme();
  document.documentElement.dataset.theme = theme;
  return theme;
}

/**
 * Aplica el color de marca White-Label del restaurante sobre los tokens Atrio.
 * Si no se pasa un color valido, restaura el acento del tema actual.
 * @param {{ brandColor?: string | null, logoUrl?: string | null }} [options]
 */
export function applyBrand({ brandColor, logoUrl } = {}) {
  const root = document.documentElement;
  if (brandColor && /^#[0-9a-f]{6}$/i.test(brandColor.trim())) {
    const hex = brandColor.trim().toUpperCase();
    root.style.setProperty('--brand', hex);
    root.style.setProperty('--brand-fg', pickReadableText(hex));
  } else {
    root.style.removeProperty('--brand');
    root.style.removeProperty('--brand-fg');
  }

  if (logoUrl) {
    root.dataset.hasLogo = 'true';
  } else {
    delete root.dataset.hasLogo;
  }
}

export function resetBrandToThemeDefault() {
  const root = document.documentElement;
  root.style.removeProperty('--brand');
  root.style.removeProperty('--brand-fg');
  delete root.dataset.hasLogo;
}

/**
 * Devuelve las iniciales del restaurante (maximo 2 letras) para el monograma.
 * @param {string} name
 * @returns {string}
 */
export function getRestaurantInitials(name) {
  const clean = String(name || 'AT').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'AT';
}

/**
 * Formatea precios en colones costarricenses con espacio fino (`₡12 500`)
 * por defecto, respetando la moneda configurada en cada restaurante.
 * @param {number | string} amount
 * @param {string} [currencyCode='CRC']
 * @returns {string}
 */
export function formatColonPrice(amount, currencyCode = 'CRC') {
  const code = String(currencyCode || 'CRC').trim().toUpperCase();
  const matched =
    SUPPORTED_CURRENCIES.find((c) => c.code === code) || SUPPORTED_CURRENCIES[0];
  const numeric = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const isZeroDecimal = matched.code === 'CRC' || matched.code === 'COP';
  const hasCents = !isZeroDecimal && numeric % 1 !== 0;

  const formattedNumber = new Intl.NumberFormat(matched.locale || 'es-CR', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: isZeroDecimal ? 0 : 2,
  })
    .format(isZeroDecimal ? Math.round(numeric) : numeric)
    .replace(/[\u00A0\s.,](?=\d{3}(?:\D|$))/g, '\u202F');

  if (matched.code === 'CRC') {
    return `₡${formattedNumber}`;
  }
  return `${matched.symbol}\u202F${formattedNumber}`;
}
