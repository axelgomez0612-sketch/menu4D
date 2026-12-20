/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE SUPABASE STORAGE
 * Capa: Acceso a Datos / Persistencia (src/repositories/storage.repository.js)
 *
 * Gestiona la subida de modelos 3D (.glb, .usdz) al bucket `menu-models` y de
 * fotografías 2D (.webp) al bucket `menu-images` respetando la jerarquía de
 * carpetas exigida por las políticas RLS de Storage:
 *   - menu-models: `{restaurant_id}/models/{archivo}.glb|usdz`
 *   - menu-images: `{restaurant_id}/products/{archivo}.webp`
 *                  `{restaurant_id}/branding/{archivo}.webp`
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { STORAGE_BUCKETS } from '../config/constants.js';
import { normalizeError } from '../utils/error-handler.js';

export const storageRepository = {
  /**
   * Sube un modelo 3D validado (.glb o .usdz) al bucket `menu-models`.
   * @param {{ path: string, file: File, contentType: string }} params
   * @returns {Promise<{ path: string, publicUrl: string }>}
   */
  async uploadModel({ path, file, contentType }) {
    const supabase = getSupabaseClient();
    const { error } = await supabase.storage
      .from(STORAGE_BUCKETS.MODELS)
      .upload(path, file, {
        contentType,
        cacheControl: '31536000',
        upsert: true,
      });

    if (error) {
      throw normalizeError(
        error,
        'No se pudo subir el modelo 3D al bucket menu-models.'
      );
    }

    const { data: urlData } = supabase.storage
      .from(STORAGE_BUCKETS.MODELS)
      .getPublicUrl(path);

    return {
      path,
      publicUrl: urlData.publicUrl,
    };
  },

  /**
   * Sube una imagen optimizada (.webp) al bucket `menu-images`.
   * @param {{ path: string, file: File }} params
   * @returns {Promise<{ path: string, publicUrl: string }>}
   */
  async uploadImage({ path, file }) {
    const supabase = getSupabaseClient();
    const { error } = await supabase.storage
      .from(STORAGE_BUCKETS.IMAGES)
      .upload(path, file, {
        contentType: 'image/webp',
        cacheControl: '31536000',
        upsert: true,
      });

    if (error) {
      throw normalizeError(
        error,
        'No se pudo subir la imagen WebP al bucket menu-images.'
      );
    }

    const { data: urlData } = supabase.storage
      .from(STORAGE_BUCKETS.IMAGES)
      .getPublicUrl(path);

    return {
      path,
      publicUrl: urlData.publicUrl,
    };
  },
};

