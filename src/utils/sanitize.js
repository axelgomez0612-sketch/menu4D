/**
 * =============================================================================
 * MENU3D · SANITIZACIÓN Y VALIDACIÓN DE ENTRADAS
 * Capa: Utilidades (src/utils/sanitize.js)
 *
 * Previene XSS almacenado y reflejado, inyección de parámetros en URL y
 * discrepancias con los CHECK constraints de PostgreSQL.
 * =============================================================================
 */

import { RESERVED_SLUGS, SUPPORTED_CURRENCIES } from '../config/constants.js';
import { AppError } from './error-handler.js';

const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Normaliza y valida un nombre de usuario (`^[a-z0-9._-]{3,40}$`).
 * @param {string} rawUsername
 * @returns {string}
 */
export function validateUsername(rawUsername) {
  const normalized = sanitizePlainText(rawUsername, { maxLength: 60 }).toLowerCase();
  if (!USERNAME_REGEX.test(normalized)) {
    throw new AppError(
      'El nombre de usuario debe tener entre 3 y 40 caracteres (letras minúsculas, números, ".", "_" o "-").',
      'INVALID_USERNAME',
      422
    );
  }
  return normalized;
}

/**
 * Valida contraseña segura: mínimo 10 caracteres con mayúscula, minúscula y número.
 * @param {string} rawPassword
 * @returns {string}
 */
export function validateStrongPassword(rawPassword) {
  const password = typeof rawPassword === 'string' ? rawPassword : '';
  const hasMinLength = password.length >= 10 && password.length <= 128;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);

  if (!hasMinLength || !hasUpper || !hasLower || !hasNumber) {
    throw new AppError(
      'La contraseña debe tener al menos 10 caracteres e incluir mayúscula, minúscula y número.',
      'WEAK_PASSWORD',
      422
    );
  }
  return password;
}

/**
 * Normaliza un valor opcional para visualización en pantalla.
 * Garantiza que nunca se imprima literalmente "null", "undefined" o "NaN".
 * @param {unknown} value
 * @returns {string}
 */
export function cleanDisplayText(value) {
  if (value === null || value === undefined) return '';
  const trimmed = String(value).trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'nan') return '';
  return trimmed;
}

/**
 * Limpia texto libre eliminando caracteres de control y etiquetas HTML (< y >)
 * para cumplir tanto con la defensa anti-XSS como con los CHECK (!~ '[<>]') de SQL.
 * @param {unknown} input
 * @param {{ maxLength?: number, allowNewlines?: boolean }} [options]
 * @returns {string}
 */
export function sanitizePlainText(
  input,
  { maxLength = 600, allowNewlines = false } = {}
) {
  if (typeof input !== 'string') return '';
  const lowerTrimmed = input.trim().toLowerCase();
  if (lowerTrimmed === 'null' || lowerTrimmed === 'undefined' || lowerTrimmed === 'nan') {
    return '';
  }

  let cleaned = input
    // Elimina caracteres de control excepto salto de línea/tabulación
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Elimina paréntesis angulares (< >) para impedir inyección de etiquetas HTML
    .replace(/[<>]/g, '');

  if (!allowNewlines) {
    cleaned = cleaned.replace(/\s+/g, ' ');
  } else {
    cleaned = cleaned.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }

  return cleaned.trim().slice(0, maxLength);
}

/**
 * Normaliza un texto a formato slug (ej. "Burger Lab CDMX!" -> "burger-lab-cdmx")
 * @param {string} raw
 * @returns {string}
 */
export function slugify(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60);
}

/**
 * Valida que un slug cumpla las reglas del esquema SQL y no sea palabra reservada.
 * @param {string} rawSlug
 * @returns {string}
 */
export function validateSlug(rawSlug) {
  const normalized = slugify(rawSlug);
  if (normalized.length < 3 || normalized.length > 60 || !SLUG_REGEX.test(normalized)) {
    throw new AppError(
      'El slug debe tener entre 3 y 60 caracteres (solo letras minúsculas, números y guiones).',
      'INVALID_SLUG',
      422
    );
  }
  if (RESERVED_SLUGS.has(normalized)) {
    throw new AppError(
      `El identificador "${normalized}" está reservado por el sistema.`,
      'RESERVED_SLUG',
      422
    );
  }
  return normalized;
}

/**
 * Valida un color hexadecimal de 6 dígitos (#RRGGBB).
 * @param {string} rawColor
 * @param {string} fieldName
 * @returns {string}
 */
export function validateHexColor(rawColor, fieldName = 'color') {
  const value = typeof rawColor === 'string' ? rawColor.trim().toUpperCase() : '';
  if (!HEX_COLOR_REGEX.test(value)) {
    throw new AppError(
      `El campo ${fieldName} debe ser un color hexadecimal válido (ej. #D4A35C).`,
      'INVALID_HEX_COLOR',
      422
    );
  }
  return value;
}

/**
 * Valida código de moneda ISO 4217.
 * @param {string} rawCurrency
 * @returns {string}
 */
export function validateCurrency(rawCurrency) {
  const code = typeof rawCurrency === 'string' ? rawCurrency.trim().toUpperCase() : '';
  const validCodes = new Set(SUPPORTED_CURRENCIES.map((c) => c.code));
  if (!validCodes.has(code)) {
    throw new AppError(
      `Moneda no soportada. Usa una de: ${Array.from(validCodes).join(', ')}.`,
      'INVALID_CURRENCY',
      422
    );
  }
  return code;
}

/**
 * Valida y redondea un precio a 2 decimales dentro del rango permitido por SQL.
 * @param {string | number} rawPrice
 * @returns {number}
 */
export function validatePrice(rawPrice) {
  const parsed = typeof rawPrice === 'number' ? rawPrice : Number.parseFloat(String(rawPrice));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999999.99) {
    throw new AppError(
      'El precio debe ser un número válido entre 0.00 y 999,999.99.',
      'INVALID_PRICE',
      422
    );
  }
  return Math.round(parsed * 100) / 100;
}

/**
 * Valida un UUIDv4.
 * @param {string} id
 * @param {string} [label='identificador']
 * @returns {string}
 */
export function validateUuid(id, label = 'identificador') {
  const clean = typeof id === 'string' ? id.trim() : '';
  if (!UUID_V4_REGEX.test(clean)) {
    throw new AppError(`El ${label} no tiene un formato UUID válido.`, 'INVALID_UUID', 422);
  }
  return clean;
}

/**
 * Sanitiza el parámetro ?mesa= de la URL (admite números 1..999 o etiquetas cortas tipo "Terraza-2").
 * @param {string | null | undefined} rawMesa
 * @returns {string | null}
 */
export function sanitizeTableParam(rawMesa) {
  if (!rawMesa || typeof rawMesa !== 'string') return null;
  const cleaned = rawMesa.trim().replace(/[^a-zA-Z0-9 -]/g, '').slice(0, 14);
  return cleaned || null;
}

/**
 * Valida una URL HTTPS opcional (y su extensión si se especifica).
 * @param {string | null | undefined} rawUrl
 * @param {{ allowedExtensions?: string[], label?: string }} [options]
 * @returns {string | null}
 */
export function validateHttpsAssetUrl(
  rawUrl,
  { allowedExtensions = [], label = 'URL del archivo' } = {}
) {
  if (rawUrl === null || rawUrl === undefined || String(rawUrl).trim() === '') {
    return null;
  }
  const trimmed = String(rawUrl).trim();
  if (trimmed.length > 1024) {
    throw new AppError(`La ${label} excede los 1024 caracteres.`, 'URL_TOO_LONG', 422);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(`La ${label} no es una URL válida.`, 'INVALID_URL', 422);
  }

  if (parsed.protocol !== 'https:') {
    throw new AppError(`La ${label} debe utilizar protocolo seguro HTTPS.`, 'INSECURE_URL', 422);
  }

  if (allowedExtensions.length > 0) {
    const pathname = parsed.pathname.toLowerCase();
    const matchesExt = allowedExtensions.some((ext) =>
      pathname.endsWith(`.${ext.toLowerCase().replace(/^\./, '')}`)
    );
    if (!matchesExt) {
      throw new AppError(
        `La ${label} debe terminar en: ${allowedExtensions.map((e) => `.${e}`).join(', ')}.`,
        'INVALID_ASSET_EXTENSION',
        422
      );
    }
  }

  return parsed.toString();
}

