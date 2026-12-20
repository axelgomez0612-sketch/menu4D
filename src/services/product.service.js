/**
 * =============================================================================
 * MENU3D · SERVICIO DE PLATILLOS Y CATEGORÍAS
 * Capa: Lógica de Negocio / Servicios (src/services/product.service.js)
 *
 * Permite que el Cocinero / Administrador del Restaurante:
 *   1. Agregue nuevos platillos (con o sin fotos iniciales) y los convierta a
 *      3D y Realidad Aumentada desde los 4 ángulos.
 *   2. Modifique precios, ingredientes, categoría, fotos y disponibilidad en vivo.
 *   3. Cree, actualice (renombre) y elimine categorías del menú.
 * =============================================================================
 */

import { ROLES } from '../config/constants.js';
import { categoryRepository } from '../repositories/category.repository.js';
import { productRepository } from '../repositories/product.repository.js';
import { AppError } from '../utils/error-handler.js';
import { notifyLiveSync, resolveRestaurantLogo } from '../utils/live-sync.js';
import {
  sanitizePlainText,
  validateHttpsAssetUrl,
  validatePrice,
  validateUuid,
} from '../utils/sanitize.js';
import { authService } from './auth.service.js';
import { modelUploadService } from './model-upload.service.js';

export const productService = {
  /** Métricas globales de platillos para el dashboard del Super Admin. */
  async getPlatformMetrics() {
    await authService.requireRole(ROLES.SUPERADMIN);
    return productRepository.getPlatformMetrics();
  },

  /**
   * Obtiene las categorías y platillos del restaurante asignado a la sesión
   * del cocinero (`restaurant_admin`).
   */
  async loadMyRestaurantCatalog() {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const tenantId = context.restaurant.id;

    let categories = await categoryRepository.listByRestaurant(tenantId);

    // Si el restaurante aún no tiene ninguna categoría activa, creamos una inicial automáticamente
    if (categories.length === 0) {
      try {
        const defaultCat = await categoryRepository.createCategory({
          restaurant_id: tenantId,
          name: 'Especialidades de la Casa',
          display_order: 1,
          is_active: true,
        });
        categories = [defaultCat];
      } catch {
        // Continúa si no se pudo crear automáticamente
      }
    }

    const products = await productRepository.listByRestaurant(tenantId);

    const restaurantWithLogo = {
      ...context.restaurant,
      logo_url: resolveRestaurantLogo(context.restaurant),
    };

    return {
      restaurant: restaurantWithLogo,
      categories,
      products,
    };
  },

  /**
   * Obtiene las categorías y platillos de cualquier restaurante para el Super Admin.
   * @param {string} restaurantId
   */
  async loadTenantCatalogForSuperAdmin(restaurantId) {
    await authService.requireRole(ROLES.SUPERADMIN);
    const tenantId = validateUuid(restaurantId, 'ID de restaurante');

    const [categories, products] = await Promise.all([
      categoryRepository.listByRestaurant(tenantId),
      productRepository.listByRestaurant(tenantId),
    ]);

    return { categories, products };
  },

  /**
   * Flujo completo para el Cocinero:
   * Recibe el nombre del platillo, categoría, precio, descripción y las fotos
   * opcionales capturadas con la cámara desde varios ángulos.
   *
   * @param {{
   *   categoryId: string,
   *   name: string,
   *   description?: string,
   *   price: number | string,
   *   photos: Blob[],
   *   make3D?: boolean
   * }} input
   */
  async createDishFromCamera({
    categoryId,
    name,
    description = '',
    descriptionEn = '',
    price,
    photos,
    make3D = true,
  }) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const tenantId = context.restaurant.id;

    const cleanCategoryId = validateUuid(categoryId, 'categoría');
    const cleanName = sanitizePlainText(name, { maxLength: 120 });
    if (cleanName.length < 2) {
      throw new AppError(
        'Escribe el nombre del platillo (mínimo 2 letras).',
        'INVALID_DISH_NAME',
        422
      );
    }

    const cleanDesc = sanitizePlainText(description, {
      maxLength: 600,
      allowNewlines: true,
    });
    const cleanDescEn = sanitizePlainText(descriptionEn, {
      maxLength: 600,
      allowNewlines: true,
    });
    const validPrice = validatePrice(price);

    let image2dUrl = null;
    let modelGlbUrl = null;

    if (Array.isArray(photos) && photos.some(Boolean)) {
      if (make3D) {
        const uploaded = await modelUploadService.processAndUploadDishFromCamera({
          dishName: cleanName,
          photos,
        });
        image2dUrl = uploaded.image2dUrl;
        modelGlbUrl = uploaded.modelGlbUrl;
      } else {
        const firstValidPhoto = photos.find(Boolean);
        if (firstValidPhoto) {
          const uploadedImg = await modelUploadService.uploadProductImageWebp({
            file: firstValidPhoto,
            productName: cleanName,
          });
          image2dUrl = uploadedImg.publicUrl;
        }
      }
    }

    const created = await productRepository.createProduct({
      restaurant_id: tenantId,
      category_id: cleanCategoryId,
      name: cleanName,
      description: cleanDesc,
      description_en: cleanDescEn || null,
      price: validPrice,
      image_2d_url: image2dUrl,
      model_glb_url: modelGlbUrl,
      model_usdz_url: null,
      is_signature: Boolean(modelGlbUrl),
      is_available: true,
    });

    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: tenantId,
    });

    return created;
  },

  /**
   * Crea un platillo 3D/2D como Super Admin para un restaurante específico.
   * @param {Record<string, any>} rawInput
   */
  async createProductAsSuperAdmin(rawInput) {
    await authService.requireRole(ROLES.SUPERADMIN);
    const tenantId = validateUuid(rawInput?.restaurant_id, 'ID de restaurante');
    const categoryId = validateUuid(rawInput?.category_id, 'categoría');
    const name = sanitizePlainText(rawInput?.name, { maxLength: 120 });
    if (name.length < 2) {
      throw new AppError('El nombre del platillo debe tener al menos 2 letras.', 'INVALID_NAME', 422);
    }
    const description = sanitizePlainText(rawInput?.description || '', {
      maxLength: 600,
      allowNewlines: true,
    });
    const price = validatePrice(rawInput?.price);
    const image2dUrl = validateHttpsAssetUrl(rawInput?.image_2d_url, {
      allowedExtensions: ['webp'],
      label: 'Fotografía 2D',
    });
    const modelGlbUrl = validateHttpsAssetUrl(rawInput?.model_glb_url, {
      allowedExtensions: ['glb'],
      label: 'Modelo .glb',
    });
    const modelUsdzUrl = validateHttpsAssetUrl(rawInput?.model_usdz_url, {
      allowedExtensions: ['usdz'],
      label: 'Modelo .usdz',
    });

    const created = await productRepository.createProduct({
      restaurant_id: tenantId,
      category_id: categoryId,
      name,
      description,
      price,
      image_2d_url: image2dUrl,
      model_glb_url: modelGlbUrl,
      model_usdz_url: modelUsdzUrl,
      is_signature: Boolean(rawInput?.is_signature && modelGlbUrl),
      is_available: rawInput?.is_available !== false,
    });

    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: tenantId,
    });

    return created;
  },

  /**
   * Actualiza los datos de un platillo del restaurante (nombre, categoría,
   * precio, descripción, fotografía o modelo 3D regenerado con la cámara).
   *
   * @param {string} productId
   * @param {{
   *   name?: string,
   *   category_id?: string,
   *   price?: number | string,
   *   description?: string,
   *   image_2d_url?: string | null,
   *   model_glb_url?: string | null,
   *   is_signature?: boolean,
   *   is_available?: boolean
   * }} rawInput
   */
  async updateOwnProductDetails(productId, rawInput) {
    await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const id = validateUuid(productId, 'ID de platillo');

    const safePatch = {};

    if (rawInput.name !== undefined) {
      const cleanName = sanitizePlainText(rawInput.name, { maxLength: 120 });
      if (cleanName.length < 2) {
        throw new AppError('El nombre del platillo es muy corto.', 'INVALID_NAME', 422);
      }
      safePatch.name = cleanName;
    }

    if (rawInput.category_id !== undefined) {
      safePatch.category_id = validateUuid(rawInput.category_id, 'categoría');
    }

    if (rawInput.price !== undefined) {
      safePatch.price = validatePrice(rawInput.price);
    }

    if (rawInput.description !== undefined) {
      safePatch.description = sanitizePlainText(rawInput.description, {
        maxLength: 600,
        allowNewlines: true,
      });
    }

    if (rawInput.description_en !== undefined) {
      const cleanDescEn = sanitizePlainText(rawInput.description_en, {
        maxLength: 600,
        allowNewlines: true,
      });
      safePatch.description_en = cleanDescEn || null;
    }

    if (rawInput.image_2d_url !== undefined) {
      safePatch.image_2d_url = validateHttpsAssetUrl(rawInput.image_2d_url, {
        allowedExtensions: ['webp'],
        label: 'Fotografía del platillo',
      });
    }

    if (rawInput.model_glb_url !== undefined) {
      safePatch.model_glb_url = validateHttpsAssetUrl(rawInput.model_glb_url, {
        allowedExtensions: ['glb'],
        label: 'Modelo 3D del platillo',
      });
      safePatch.is_signature = Boolean(safePatch.model_glb_url);
    }

    if (typeof rawInput.is_available === 'boolean') {
      safePatch.is_available = rawInput.is_available;
    }

    const updated = await productRepository.updateProduct(id, safePatch);
    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: updated.restaurant_id,
    });
    return updated;
  },

  /**
   * Elimina un platillo del restaurante.
   * @param {string} productId
   */
  async deleteOwnProduct(productId) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const id = validateUuid(productId, 'ID de platillo');
    await productRepository.deleteProduct(id);
    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: context.restaurant?.id,
    });
  },

  /**
   * Interruptor rápido de disponibilidad en tiempo real (`is_available`).
   * @param {string} productId
   * @param {boolean} isAvailable
   */
  async toggleProductAvailability(productId, isAvailable) {
    const context = await authService.getCurrentUserContext();
    if (!context) {
      throw new AppError('Sesión requerida.', 'UNAUTHENTICATED', 401);
    }
    const id = validateUuid(productId, 'ID de platillo');
    const updated = await productRepository.updateProduct(id, {
      is_available: Boolean(isAvailable),
    });
    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: updated.restaurant_id,
    });
    return updated;
  },

  /**
   * Crea una nueva categoría en un restaurante.
   * @param {{ restaurantId?: string, name: string, displayOrder?: number }} params
   */
  async createCategory({ restaurantId, name, displayOrder = 0 }) {
    const context = await authService.getCurrentUserContext({ forceRefresh: true });
    if (!context) {
      throw new AppError('Sesión requerida.', 'UNAUTHENTICATED', 401);
    }

    const cleanName = sanitizePlainText(name, { maxLength: 60 });
    if (!cleanName) {
      throw new AppError('Escribe el nombre de la categoría.', 'INVALID_CATEGORY', 422);
    }

    const resolvedTenantId =
      context.role === ROLES.SUPERADMIN
        ? validateUuid(restaurantId || '', 'ID de restaurante')
        : context.restaurant.id;

    const orderNum = Math.max(
      0,
      Math.min(9999, Number.parseInt(String(displayOrder), 10) || 0)
    );

    const created = await categoryRepository.createCategory({
      restaurant_id: resolvedTenantId,
      name: cleanName,
      display_order: orderNum,
      is_active: true,
    });

    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: resolvedTenantId,
    });

    return created;
  },

  /**
   * Actualiza (renombra) una categoría existente del restaurante.
   * @param {string} categoryId
   * @param {{ name: string, displayOrder?: number }} params
   */
  async updateCategory(categoryId, { name, displayOrder }) {
    const context = await authService.getCurrentUserContext();
    if (!context) {
      throw new AppError('Sesión requerida.', 'UNAUTHENTICATED', 401);
    }

    const id = validateUuid(categoryId, 'ID de categoría');
    const cleanName = sanitizePlainText(name, { maxLength: 60 });
    if (!cleanName) {
      throw new AppError(
        'El nombre de la categoría no puede estar vacío.',
        'INVALID_CATEGORY_NAME',
        422
      );
    }

    const patch = { name: cleanName };
    if (displayOrder !== undefined) {
      patch.display_order = Math.max(
        0,
        Math.min(9999, Number.parseInt(String(displayOrder), 10) || 0)
      );
    }

    const updated = await categoryRepository.updateCategory(id, patch);

    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: updated.restaurant_id,
    });

    return updated;
  },

  /**
   * Elimina una categoría del restaurante.
   * Si la categoría tenía platillos asignados, los mueve automáticamente a otra
   * categoría activa (o crea "Menú Principal" si era la única) para no perder platillos.
   * @param {string} categoryId
   */
  async deleteCategory(categoryId) {
    const context = await authService.getCurrentUserContext();
    if (!context) {
      throw new AppError('Sesión requerida.', 'UNAUTHENTICATED', 401);
    }

    const id = validateUuid(categoryId, 'ID de categoría');
    const tenantId = context.restaurant?.id;

    if (tenantId) {
      const [allCats, allProducts] = await Promise.all([
        categoryRepository.listByRestaurant(tenantId),
        productRepository.listByRestaurant(tenantId),
      ]);

      const affectedProducts = allProducts.filter((p) => p.category_id === id);
      const remainingCats = allCats.filter((c) => c.id !== id);

      if (affectedProducts.length > 0) {
        let fallbackCat = remainingCats[0] || null;
        if (!fallbackCat) {
          fallbackCat = await categoryRepository.createCategory({
            restaurant_id: tenantId,
            name: 'Menú General',
            display_order: 1,
            is_active: true,
          });
        }
        await Promise.all(
          affectedProducts.map((p) =>
            productRepository.updateProduct(p.id, { category_id: fallbackCat.id })
          )
        );
      }
    }

    await categoryRepository.deleteCategory(id);

    notifyLiveSync({
      type: 'catalog_updated',
      restaurantId: tenantId,
    });
  },
};
