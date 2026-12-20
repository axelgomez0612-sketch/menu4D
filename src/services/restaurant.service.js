/**
 * =============================================================================
 * MENU3D · SERVICIO DE GESTIÓN DE RESTAURANTES (SUPER ADMIN)
 * Capa: Lógica de Negocio / Servicios (src/services/restaurant.service.js)
 *
 * Permite al Administrador General:
 *   1. Crear restaurantes con su paleta de colores, logo y cuenta de acceso
 *      (correo + contraseña para el cocinero/dueño).
 *   2. Pausar o reactivar la membresía (`is_active`).
 *   3. Borrar permanentemente un restaurante que ya no trabaje con la plataforma.
 * =============================================================================
 */

import { DEFAULT_THEME, ROLES } from '../config/constants.js';
import { restaurantRepository } from '../repositories/restaurant.repository.js';
import { categoryRepository } from '../repositories/category.repository.js';
import { authService } from './auth.service.js';
import { AppError } from '../utils/error-handler.js';
import { notifyLiveSync } from '../utils/live-sync.js';
import {
  sanitizePlainText,
  validateCurrency,
  validateHexColor,
  validateHttpsAssetUrl,
  validateSlug,
  validateStrongPassword,
  validateUsername,
  validateUuid,
} from '../utils/sanitize.js';

export const restaurantService = {
  /**
   * Lista todos los restaurantes registrados (requiere rol `superadmin`).
   */
  async listAllTenants() {
    await authService.requireRole(ROLES.SUPERADMIN);
    return restaurantRepository.listAllRestaurants();
  },

  /**
   * Crea un nuevo restaurante, su categoría inicial y opcionalmente su cuenta
   * de usuario (correo y contraseña) para que el dueño/cocinero entre a `/login`.
   *
   * @param {{
   *   name: string,
   *   slug: string,
   *   logo_url?: string | null,
   *   primary_color?: string,
   *   bg_color?: string,
   *   text_color?: string,
   *   currency?: string,
   *   is_active?: boolean,
   *   owner_email?: string,
   *   owner_password?: string
   * }} rawInput
   */
  async createTenant(rawInput) {
    await authService.requireRole(ROLES.SUPERADMIN);

    const name = sanitizePlainText(rawInput?.name, { maxLength: 120 });
    if (name.length < 2) {
      throw new AppError(
        'El nombre del restaurante debe tener al menos 2 letras.',
        'INVALID_RESTAURANT_NAME',
        422
      );
    }

    const slug = validateSlug(rawInput?.slug || name);
    const logoUrl = validateHttpsAssetUrl(rawInput?.logo_url, {
      label: 'URL del logotipo',
    });

    const primaryColor = validateHexColor(
      rawInput?.primary_color || DEFAULT_THEME.primaryColor,
      'Color principal'
    );
    const bgColor = validateHexColor(
      rawInput?.bg_color || DEFAULT_THEME.bgColor,
      'Color de fondo'
    );
    const textColor = validateHexColor(
      rawInput?.text_color || DEFAULT_THEME.textColor,
      'Color de letras'
    );
    const currency = validateCurrency(
      rawInput?.currency || DEFAULT_THEME.currency
    );

    const created = await restaurantRepository.createRestaurant({
      name,
      slug,
      logo_url: logoUrl,
      primary_color: primaryColor,
      bg_color: bgColor,
      text_color: textColor,
      currency,
      is_active: rawInput?.is_active !== false,
    });

    // Crea categoría inicial por defecto
    try {
      await categoryRepository.createCategory({
        restaurant_id: created.id,
        name: 'Menú Principal',
        display_order: 1,
        is_active: true,
      });
    } catch {
      // No bloquea si ya existía
    }

    // Si se proporcionaron nombre de usuario y contraseña para el administrador, los asigna
    const ownerUsername = sanitizePlainText(rawInput?.owner_username || '', {
      maxLength: 60,
    }).toLowerCase();
    const ownerFullName = sanitizePlainText(rawInput?.owner_full_name || name, {
      maxLength: 120,
    });
    const ownerPassword =
      typeof rawInput?.owner_password === 'string'
        ? rawInput.owner_password.trim()
        : '';

    if (ownerUsername && ownerPassword) {
      await this.assignTenantOwner({
        restaurantId: created.id,
        username: ownerUsername,
        fullName: ownerFullName,
        password: ownerPassword,
      });
      created.owner_username = ownerUsername;
      created.owner_full_name = ownerFullName;
    }

    return created;
  },

  /**
   * Asigna o cambia el nombre de usuario y contraseña segura del administrador de un restaurante.
   * @param {{ restaurantId: string, username: string, fullName?: string, password: string }} params
   */
  async assignTenantOwner({ restaurantId, username, fullName = '', password }) {
    await authService.requireRole(ROLES.SUPERADMIN);
    const id = validateUuid(restaurantId, 'ID de restaurante');
    const validUsername = validateUsername(username);
    const cleanFullName = sanitizePlainText(fullName, { maxLength: 120 }) || validUsername;
    const validPassword = validateStrongPassword(password);

    return restaurantRepository.assignOwnerCredentials({
      restaurantId: id,
      username: validUsername,
      fullName: cleanFullName,
      password: validPassword,
    });
  },

  /**
   * Actualiza los datos de un restaurante.
   * @param {string} restaurantId
   * @param {Record<string, any>} rawPatch
   */
  async updateTenant(restaurantId, rawPatch) {
    await authService.requireRole(ROLES.SUPERADMIN);
    const id = validateUuid(restaurantId, 'ID de restaurante');

    const patch = {};

    if (rawPatch.name !== undefined) {
      const name = sanitizePlainText(rawPatch.name, { maxLength: 120 });
      if (name.length < 2) {
        throw new AppError('El nombre debe tener al menos 2 letras.', 'INVALID_NAME', 422);
      }
      patch.name = name;
    }

    if (rawPatch.slug !== undefined) {
      patch.slug = validateSlug(rawPatch.slug);
    }

    if (rawPatch.logo_url !== undefined) {
      patch.logo_url = validateHttpsAssetUrl(rawPatch.logo_url, {
        label: 'URL del logotipo',
      });
    }

    if (rawPatch.primary_color !== undefined) {
      patch.primary_color = validateHexColor(rawPatch.primary_color, 'Color principal');
    }

    if (rawPatch.bg_color !== undefined) {
      patch.bg_color = validateHexColor(rawPatch.bg_color, 'Color de fondo');
    }

    if (rawPatch.text_color !== undefined) {
      patch.text_color = validateHexColor(rawPatch.text_color, 'Color de letras');
    }

    if (rawPatch.currency !== undefined) {
      patch.currency = validateCurrency(rawPatch.currency);
    }

    if (typeof rawPatch.is_active === 'boolean') {
      patch.is_active = rawPatch.is_active;
    }

    const updated = await restaurantRepository.updateRestaurant(id, patch);
    notifyLiveSync({
      type: 'restaurant_updated',
      restaurantId: id,
      slug: updated.slug,
    });
    return updated;
  },

  /**
   * Activa o pausa la membresía de un restaurante (`is_active`).
   * @param {string} restaurantId
   * @param {boolean} isActive
   */
  async setSubscriptionStatus(restaurantId, isActive) {
    await authService.requireRole(ROLES.SUPERADMIN);
    const id = validateUuid(restaurantId, 'ID de restaurante');
    const updated = await restaurantRepository.updateRestaurant(id, {
      is_active: Boolean(isActive),
    });
    notifyLiveSync({
      type: 'restaurant_updated',
      restaurantId: id,
      slug: updated.slug,
    });
    return updated;
  },

  /**
   * Permite al dueño/administrador del restaurante (`restaurant_admin`) editar
   * únicamente los datos permitidos de SU propio restaurante (logo, colores,
   * moneda, nombre, descripción, teléfono SINPE, cantidad de mesas y reservas).
   * El `restaurant_id` siempre proviene de la sesión en servidor (anti-IDOR).
   *
   * @param {Record<string, any>} rawPatch
   */
  async updateMyRestaurant(rawPatch) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const tenantId = validateUuid(context.restaurant?.id, 'ID de restaurante');

    const patch = {};

    if (rawPatch.name !== undefined) {
      const name = sanitizePlainText(rawPatch.name, { maxLength: 120 });
      if (name.length < 2) {
        throw new AppError('El nombre del restaurante debe tener al menos 2 letras.', 'INVALID_NAME', 422);
      }
      patch.name = name;
    }

    if (rawPatch.description !== undefined) {
      patch.description = sanitizePlainText(rawPatch.description, {
        maxLength: 400,
        allowNewlines: true,
      });
    }

    if (rawPatch.sinpe_phone !== undefined) {
      const cleanPhone = sanitizePlainText(rawPatch.sinpe_phone, { maxLength: 32 });
      patch.sinpe_phone = cleanPhone.length >= 4 ? cleanPhone : null;
    }

    if (rawPatch.logo_url !== undefined) {
      patch.logo_url = validateHttpsAssetUrl(rawPatch.logo_url, {
        label: 'URL del logotipo',
      });
    }

    if (rawPatch.primary_color !== undefined) {
      patch.primary_color = validateHexColor(rawPatch.primary_color, 'Color principal');
    }

    if (rawPatch.bg_color !== undefined) {
      patch.bg_color = validateHexColor(rawPatch.bg_color, 'Color de fondo');
    }

    if (rawPatch.text_color !== undefined) {
      patch.text_color = validateHexColor(rawPatch.text_color, 'Color de letras');
    }

    if (rawPatch.currency !== undefined) {
      patch.currency = validateCurrency(rawPatch.currency);
    }

    if (rawPatch.table_count !== undefined) {
      const parsedCount = Number.parseInt(String(rawPatch.table_count), 10);
      if (!Number.isFinite(parsedCount) || parsedCount < 0 || parsedCount > 200) {
        throw new AppError('La cantidad de mesas debe estar entre 0 y 200.', 'INVALID_TABLE_COUNT', 422);
      }
      patch.table_count = parsedCount;
    }

    if (typeof rawPatch.reservations_enabled === 'boolean') {
      patch.reservations_enabled = rawPatch.reservations_enabled;
    }

    if (rawPatch.iva_rate !== undefined) {
      const parsedIva = Number.parseFloat(String(rawPatch.iva_rate));
      if (!Number.isFinite(parsedIva) || parsedIva < 0 || parsedIva > 50) {
        throw new AppError('El porcentaje de IVA debe estar entre 0% y 50%.', 'INVALID_IVA_RATE', 422);
      }
      patch.iva_rate = Math.round(parsedIva * 100) / 100;
    }

    if (rawPatch.service_charge_rate !== undefined) {
      const parsedService = Number.parseFloat(String(rawPatch.service_charge_rate));
      if (!Number.isFinite(parsedService) || parsedService < 0 || parsedService > 50) {
        throw new AppError(
          'El porcentaje de servicio en mesa debe estar entre 0% y 50%.',
          'INVALID_SERVICE_RATE',
          422
        );
      }
      patch.service_charge_rate = Math.round(parsedService * 100) / 100;
    }

    if (typeof rawPatch.prices_include_tax === 'boolean') {
      patch.prices_include_tax = rawPatch.prices_include_tax;
    }

    if (rawPatch.exchange_rate_usd !== undefined) {
      const parsedRate = Number.parseFloat(String(rawPatch.exchange_rate_usd));
      if (!Number.isFinite(parsedRate) || parsedRate <= 0 || parsedRate > 100000) {
        throw new AppError(
          'El tipo de cambio USD debe ser un monto válido mayor a 0.',
          'INVALID_EXCHANGE_RATE',
          422
        );
      }
      patch.exchange_rate_usd = Math.round(parsedRate * 100) / 100;
    }

    const updated = await restaurantRepository.updateRestaurant(tenantId, patch);
    await authService.getCurrentUserContext({ forceRefresh: true });
    notifyLiveSync({
      type: 'restaurant_updated',
      restaurantId: tenantId,
      slug: updated.slug,
    });
    return updated;
  },

  /**
   * Elimina por completo un restaurante que ya no trabaja contigo.
   * @param {string} restaurantId
   */
  async deleteTenant(restaurantId) {
    await authService.requireRole(ROLES.SUPERADMIN);
    const id = validateUuid(restaurantId, 'ID de restaurante');
    await restaurantRepository.deleteRestaurant(id);
    notifyLiveSync({
      type: 'restaurant_updated',
      restaurantId: id,
    });
  },
};
