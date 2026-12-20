/**
 * =============================================================================
 * MENU3D · SERVICIO DEL MENÚ PÚBLICO Y FORMATEO GASTRONÓMICO
 * Capa: Lógica de Negocio / Servicios (src/services/menu.service.js)
 *
 * Orquesta la carga de la carta pública según el parámetro `?r=slug&mesa=N`,
 * aplica el formateo de divisas ISO 4217 y gestiona actualizaciones en vivo.
 * =============================================================================
 */

import { DEMO_RESTAURANT_MENU, SUPPORTED_CURRENCIES } from '../config/constants.js';
import { ENV } from '../config/env.js';
import { productRepository } from '../repositories/product.repository.js';
import { restaurantRepository } from '../repositories/restaurant.repository.js';
import { AppError } from '../utils/error-handler.js';
import { resolveRestaurantLogo } from '../utils/live-sync.js';
import { sanitizeTableParam, validateSlug } from '../utils/sanitize.js';

/**
 * Obtiene el símbolo monetario correspondiente al código ISO 4217.
 * @param {string} [currencyCode='CRC']
 * @returns {string}
 */
export function getCurrencySymbol(currencyCode = 'CRC') {
  const code = String(currencyCode || 'CRC').trim().toUpperCase();
  const match = SUPPORTED_CURRENCIES.find((c) => c.code === code);
  return match ? match.symbol : '₡';
}

/**
 * Formatea un precio numérico según la moneda seleccionada para el restaurante
 * (ej. "₡ 3 600" para CRC, "$ 12.50" para USD, "€ 15" para EUR, etc.).
 * @param {number} amount
 * @param {string} [currencyCode='CRC']
 * @returns {{ formatted: string, currencyCode: string, symbol: string }}
 */
export function formatMenuPrice(amount, currencyCode = 'CRC') {
  const rawCode = String(currencyCode || 'CRC').trim().toUpperCase();
  const matchedCurrency =
    SUPPORTED_CURRENCIES.find((c) => c.code === rawCode) || SUPPORTED_CURRENCIES[0];

  const code = matchedCurrency.code;
  const symbol = matchedCurrency.symbol;
  const locale = matchedCurrency.locale || 'es-CR';
  const numericAmount = Number.isFinite(Number(amount)) ? Number(amount) : 0;

  const isZeroDecimal = code === 'CRC' || code === 'COP';
  const hasCents = !isZeroDecimal && numericAmount % 1 !== 0;

  const numberPart = new Intl.NumberFormat(locale, {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: isZeroDecimal ? 0 : 2,
  }).format(isZeroDecimal ? Math.round(numericAmount) : numericAmount);

  return {
    formatted: `${symbol} ${numberPart}`,
    currencyCode: code,
    symbol,
  };
}

function cleanDescription(rawDesc) {
  if (!rawDesc || typeof rawDesc !== 'string') return '';
  const trimmed = rawDesc.trim();
  if (trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return '';
  }
  return trimmed;
}

export const menuService = {
  /**
   * Carga el menú público del restaurante indicado en la URL (`?r=slug`).
   * Si no se proporciona `?r=` o si el slug es `ferrettos-rest` y aún no existe
   * en la base de datos, ofrece la carta interactiva de demostración para poder
   * probar la experiencia 3D y AR desde el primer segundo.
   *
   * @param {{ slugParam?: string | null, tableParam?: string | null }} params
   */
  async loadPublicMenu({ slugParam, tableParam }) {
    const tableNumber = sanitizeTableParam(tableParam);

    // Si no se especificó ?r=slug, mostramos el restaurante demo Ferretto's Rest.
    if (!slugParam || !String(slugParam).trim()) {
      return {
        ...structuredClone(DEMO_RESTAURANT_MENU),
        tableNumber,
      };
    }

    const cleanSlug = validateSlug(slugParam);

    if (!ENV.IS_SUPABASE_CONFIGURED) {
      if (cleanSlug === DEMO_RESTAURANT_MENU.restaurant.slug) {
        return {
          ...structuredClone(DEMO_RESTAURANT_MENU),
          tableNumber,
        };
      }
      throw new AppError(
        'Supabase no está configurado todavía. Prueba el menú interactivo de demostración.',
        'SUPABASE_UNCONFIGURED',
        503
      );
    }

    const payload = await restaurantRepository.fetchPublicMenuBySlug(cleanSlug);

    if (!payload || !payload.restaurant) {
      // Solo usa el demo local si el slug demo aún NO existe en Supabase.
      if (cleanSlug === DEMO_RESTAURANT_MENU.restaurant.slug) {
        return {
          ...structuredClone(DEMO_RESTAURANT_MENU),
          tableNumber,
        };
      }

      throw new AppError(
        `El restaurante "${cleanSlug}" no se encontró o su suscripción no está activa.`,
        'RESTAURANT_NOT_FOUND',
        404
      );
    }

    const resolvedLogo = resolveRestaurantLogo(payload.restaurant);
    const restaurant = {
      ...payload.restaurant,
      logo_url: resolvedLogo,
      table_count: Number(payload.restaurant.table_count ?? 0),
      reservations_enabled: Boolean(payload.restaurant.reservations_enabled),
      sinpe_phone: payload.restaurant.sinpe_phone || null,
      description: payload.restaurant.description || '',
    };

    const categories = Array.isArray(payload.categories)
      ? payload.categories.map((cat) => ({
          id: cat.id,
          name: cat.name,
          display_order: Number(cat.display_order ?? 0),
          products: Array.isArray(cat.products)
            ? cat.products.map((prod) => ({
                id: prod.id,
                name: prod.name,
                description: cleanDescription(prod.description),
                price: Number(prod.price ?? 0),
                image_2d_url: prod.image_2d_url || null,
                model_glb_url: prod.model_glb_url || null,
                model_usdz_url: prod.model_usdz_url || null,
                is_signature: Boolean(prod.is_signature && prod.model_glb_url),
                is_available: prod.is_available !== false,
              }))
            : [],
        }))
      : [];

    return {
      isDemo: false,
      restaurant,
      categories,
      tableNumber,
    };
  },

  /**
   * Suscribe la vista pública a cambios en tiempo real de disponibilidad o precios.
   * @param {string} restaurantId
   * @param {() => void} onMenuUpdated
   * @returns {() => void}
   */
  subscribeToLiveMenuUpdates(restaurantId, onMenuUpdated) {
    if (!ENV.IS_SUPABASE_CONFIGURED || !restaurantId) {
      return () => {};
    }
    return productRepository.subscribeToRestaurantProducts(restaurantId, () => {
      onMenuUpdated();
    });
  },
};
