/**
 * =============================================================================
 * MENU3D · SERVICIO DE SUBIDA DE LOGOS, FOTOS Y ESCANEO 3D AUTOMÁTICO
 * Capa: Lógica de Negocio / Servicios (src/services/model-upload.service.js)
 *
 * Permite:
 *   1. Subir el logotipo de un restaurante en cualquier formato de imagen
 *      (convertido automáticamente a .webp en `/{restaurant_id}/branding/`).
 *   2. Procesar las fotos tomadas por el cocinero desde varios ángulos,
 *      mejorar su calidad, generar automáticamente el modelo 3D `.glb`
 *      verificado con Magic Bytes (0x46546C67) y subir ambos a Supabase Storage.
 * =============================================================================
 */

import { ROLES } from '../config/constants.js';
import { storageRepository } from '../repositories/storage.repository.js';
import { authService } from './auth.service.js';
import {
  verifyGlbMagicBytes,
  verifyUsdzMagicBytes,
  verifyWebpMagicBytes,
} from '../utils/magic-bytes.js';
import { convertImageToOptimizedWebp } from '../utils/image-converter.js';
import { buildDish3DFromCapturedPhotos } from '../utils/auto-3d-builder.js';
import { cacheRestaurantLogo } from '../utils/live-sync.js';
import { slugify, validateUuid } from '../utils/sanitize.js';
import { AppError } from '../utils/error-handler.js';

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de logo.'));
    reader.readAsDataURL(blob);
  });
}

function buildSafeStorageFilename(baseLabel, extension, tag = '') {
  const cleanBase = slugify(baseLabel) || 'platillo';
  const suffix = Date.now().toString(36);
  const cleanTag = tag ? `-${slugify(tag)}` : '';
  return `${cleanBase}${cleanTag}-${suffix}.${extension}`;
}

/**
 * Resuelve el ID del restaurante según el usuario autenticado:
 * - Si es el cocinero (`restaurant_admin`), toma SIEMPRE el ID de su sesión.
 * - Si es el administrador general (`superadmin`), usa `targetRestaurantId`.
 */
async function resolveAuthorizedTenantId(targetRestaurantId) {
  const context = await authService.getCurrentUserContext({ forceRefresh: true });
  if (!context) {
    throw new AppError('Debes iniciar sesión para subir archivos.', 'UNAUTHENTICATED', 401);
  }

  if (context.role === ROLES.SUPERADMIN) {
    return validateUuid(targetRestaurantId || '', 'ID de restaurante');
  }

  return validateUuid(context.restaurant?.id || '', 'ID de restaurante de sesión');
}

export const modelUploadService = {
  /**
   * Inspecciona en local un archivo .glb o .usdz sin subirlo todavía.
   * @param {File} file
   * @param {'glb' | 'usdz'} format
   */
  async inspectModelFile(file, format) {
    if (format === 'glb') {
      return verifyGlbMagicBytes(file);
    }
    return verifyUsdzMagicBytes(file);
  },

  /**
   * Convierte cualquier imagen (JPG, PNG, WebP) en el logotipo `.webp` del
   * restaurante, lo guarda en caché instantánea y lo sube a Supabase Storage.
   * @param {{ restaurantId?: string, restaurantName: string, restaurantSlug?: string, file: File }} params
   */
  async uploadRestaurantLogo({ restaurantId, restaurantName, restaurantSlug, file }) {
    const tenantId = await resolveAuthorizedTenantId(restaurantId);

    const optimizedLogo = await convertImageToOptimizedWebp(file, {
      maxDimension: 360,
      quality: 0.88,
    });
    await verifyWebpMagicBytes(optimizedLogo);

    const dataUrl = await blobToDataUrl(optimizedLogo);
    const derivedSlug = restaurantSlug || slugify(restaurantName);

    // Guardamos de inmediato en la caché local para que se vea al instante
    cacheRestaurantLogo({
      restaurantId: tenantId,
      slug: derivedSlug,
      logoUrl: dataUrl,
    });

    const filename = buildSafeStorageFilename(`logo-${restaurantName}`, 'webp');
    const brandingPath = `${tenantId}/branding/${filename}`;
    const productsFallbackPath = `${tenantId}/products/${filename}`;

    try {
      const uploaded = await storageRepository.uploadImage({
        path: brandingPath,
        file: optimizedLogo,
      });
      cacheRestaurantLogo({
        restaurantId: tenantId,
        slug: derivedSlug,
        logoUrl: uploaded.publicUrl,
      });
      return { ...uploaded, dataUrl };
    } catch {
      try {
        const uploadedFallback = await storageRepository.uploadImage({
          path: productsFallbackPath,
          file: optimizedLogo,
        });
        cacheRestaurantLogo({
          restaurantId: tenantId,
          slug: derivedSlug,
          logoUrl: uploadedFallback.publicUrl,
        });
        return { ...uploadedFallback, dataUrl };
      } catch {
        // Si Storage no tiene política para branding, aún conservamos el dataUrl en caché
        return { path: brandingPath, publicUrl: null, dataUrl };
      }
    }
  },

  /**
   * Toma las fotos capturadas por el cocinero desde varios ángulos, mejora la
   * calidad, genera automáticamente el modelo 3D `.glb` y sube tanto la foto
   * mejorada como el modelo 3D a las carpetas del restaurante en Supabase.
   *
   * @param {{ dishName: string, photos: (Blob | null)[], targetRestaurantId?: string, isolateRoomBg?: boolean }} params
   * @returns {Promise<{ image2dUrl: string, modelGlbUrl: string }>}
   */
  async processAndUploadDishFromCamera({
    dishName,
    photos,
    targetRestaurantId,
    isolateRoomBg = false,
  }) {
    const tenantId = await resolveAuthorizedTenantId(targetRestaurantId);

    // 1. Generar foto mejorada (.webp) + contenedor 360°/AR (.glb) a partir de las capturas
    const { webpFile, glbFile } = await buildDish3DFromCapturedPhotos({
      photos,
      dishName,
      isolateRoomBg,
    });

    // 2. Verificar Magic Bytes de ambos archivos generados
    await verifyWebpMagicBytes(webpFile);
    await verifyGlbMagicBytes(glbFile);

    // 3. Subir en paralelo a los buckets correspondientes del restaurante
    const imgPath = `${tenantId}/products/${buildSafeStorageFilename(dishName, 'webp')}`;
    const glbPath = `${tenantId}/models/${buildSafeStorageFilename(dishName, 'glb', 'studio')}`;

    const [uploadedImg, uploadedGlb] = await Promise.all([
      storageRepository.uploadImage({
        path: imgPath,
        file: webpFile,
      }),
      storageRepository.uploadModel({
        path: glbPath,
        file: glbFile,
        contentType: 'model/gltf-binary',
      }),
    ]);

    return {
      image2dUrl: uploadedImg.publicUrl,
      modelGlbUrl: uploadedGlb.publicUrl,
    };
  },

  /**
   * Valida y sube un archivo .glb al bucket `menu-models`.
   * @param {{ restaurantId?: string, productName: string, file: File }} params
   */
  async uploadGlbModel({ restaurantId, productName, file }) {
    const tenantId = await resolveAuthorizedTenantId(restaurantId);
    const inspection = await verifyGlbMagicBytes(file);

    const filename = buildSafeStorageFilename(productName, 'glb');
    const path = `${tenantId}/models/${filename}`;

    const uploaded = await storageRepository.uploadModel({
      path,
      file,
      contentType: 'model/gltf-binary',
    });

    return {
      ...uploaded,
      inspection,
    };
  },

  /**
   * Valida y sube un archivo .usdz al bucket `menu-models`.
   * @param {{ restaurantId?: string, productName: string, file: File }} params
   */
  async uploadUsdzModel({ restaurantId, productName, file }) {
    const tenantId = await resolveAuthorizedTenantId(restaurantId);
    const inspection = await verifyUsdzMagicBytes(file);

    const filename = buildSafeStorageFilename(productName, 'usdz');
    const path = `${tenantId}/models/${filename}`;

    const uploaded = await storageRepository.uploadModel({
      path,
      file,
      contentType: 'model/vnd.usdz+zip',
    });

    return {
      ...uploaded,
      inspection,
    };
  },

  /**
   * Recibe una fotografía en cualquier formato común (.jpg, .png, .webp),
   * la convierte a `.webp` y la sube a `{restaurant_id}/products/`.
   *
   * @param {{ file: File, productName: string, targetRestaurantId?: string }} params
   */
  async uploadProductImageWebp({ file, productName, targetRestaurantId }) {
    const tenantId = await resolveAuthorizedTenantId(targetRestaurantId);

    const optimizedWebpFile = await convertImageToOptimizedWebp(file);
    await verifyWebpMagicBytes(optimizedWebpFile);

    const filename = buildSafeStorageFilename(productName, 'webp');
    const path = `${tenantId}/products/${filename}`;

    return storageRepository.uploadImage({
      path,
      file: optimizedWebpFile,
    });
  },
};
