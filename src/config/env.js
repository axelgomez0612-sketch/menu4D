/**
 * =============================================================================
 * MENU3D · VALIDACIÓN DE VARIABLES DE ENTORNO
 * Capa: Configuración (src/config/env.js)
 *
 * Lee y valida de forma segura las variables expuestas por Vite (import.meta.env).
 * Garantiza que la URL de Supabase sea HTTPS válida y resuelve automáticamente
 * el origen público para los códigos QR cuando se trabaja en localhost.
 * =============================================================================
 */

const PLACEHOLDER_URLS = new Set([
  'https://your-project-ref.supabase.co',
  'https://tu-sitio.netlify.app',
]);

function cleanEnvValue(raw) {
  return typeof raw === 'string' ? raw.trim() : '';
}

function isValidHttpsUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

const rawSupabaseUrl = cleanEnvValue(import.meta.env.VITE_SUPABASE_URL);
const rawSupabaseAnonKey = cleanEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY);
const rawPublicSiteUrl = cleanEnvValue(import.meta.env.VITE_PUBLIC_SITE_URL);

const isSupabaseConfigured =
  Boolean(rawSupabaseUrl) &&
  Boolean(rawSupabaseAnonKey) &&
  !PLACEHOLDER_URLS.has(rawSupabaseUrl) &&
  rawSupabaseAnonKey !== 'your-anon-or-publishable-key' &&
  isValidHttpsUrl(rawSupabaseUrl);

function isLocalHostname(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

/**
 * Determina la URL base para la generación de códigos QR y enlaces copiables.
 * Cuando se ejecuta en local (`localhost` o `127.0.0.1`), SIEMPRE usa
 * `window.location.origin` para que las pruebas locales abran la versión local
 * y no un deploy anterior de producción.
 */
export function getActivePublicBaseUrl() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    if (isLocalHostname(window.location.hostname)) {
      return window.location.origin.replace(/\/+$/, '');
    }
  }
  if (
    rawPublicSiteUrl &&
    !PLACEHOLDER_URLS.has(rawPublicSiteUrl) &&
    isValidHttpsUrl(rawPublicSiteUrl)
  ) {
    return rawPublicSiteUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return 'http://localhost:5173';
}

export const ENV = Object.freeze({
  SUPABASE_URL: rawSupabaseUrl,
  SUPABASE_ANON_KEY: rawSupabaseAnonKey,
  PUBLIC_SITE_URL: getActivePublicBaseUrl(),
  IS_SUPABASE_CONFIGURED: isSupabaseConfigured,
  IS_DEV: Boolean(import.meta.env.DEV),
});

