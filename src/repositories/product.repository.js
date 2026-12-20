/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE PLATILLOS (PRODUCTS)
 * Capa: Acceso a Datos / Persistencia (src/repositories/product.repository.js)
 *
 * Gestiona lecturas, escrituras y suscripción Realtime a `public.products`.
 * Respeta las políticas RLS y el trigger `enforce_product_admin_columns`.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

const PRODUCT_COLUMNS_I18N =
  'id, restaurant_id, category_id, name, name_en, description, description_en, price, image_2d_url, model_glb_url, model_usdz_url, is_signature, is_available, created_at, updated_at';

const PRODUCT_COLUMNS_LEGACY =
  'id, restaurant_id, category_id, name, description, price, image_2d_url, model_glb_url, model_usdz_url, is_signature, is_available, created_at, updated_at';

let i18nProductColumnsSupported = true;

function isMissingI18nProductColumn(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return code === '42703' || msg.includes('description_en') || msg.includes('name_en');
}

export const productRepository = {
  /**
   * Métricas agregadas para el dashboard global del Super Admin.
   */
  async getPlatformMetrics() {
    const supabase = getSupabaseClient();
    const [dishesResult, dishes3DResult] = await Promise.all([
      supabase.from('products').select('id', { count: 'exact', head: true }),
      supabase
        .from('products')
        .select('id', { count: 'exact', head: true })
        .not('model_glb_url', 'is', null),
    ]);

    if (dishesResult.error) {
      throw normalizeError(dishesResult.error, 'No se pudieron cargar las métricas de platillos.');
    }
    if (dishes3DResult.error) {
      throw normalizeError(dishes3DResult.error, 'No se pudieron cargar las métricas 3D.');
    }

    return {
      dishCount: dishesResult.count ?? 0,
      dishes3DCount: dishes3DResult.count ?? 0,
    };
  },

  /**
   * Lista todos los platillos de un restaurante para su backoffice.
   * @param {string} restaurantId
   */
  async listByRestaurant(restaurantId) {
    const supabase = getSupabaseClient();
    const cols = i18nProductColumnsSupported ? PRODUCT_COLUMNS_I18N : PRODUCT_COLUMNS_LEGACY;

    let { data, error } = await supabase
      .from('products')
      .select(cols)
      .eq('restaurant_id', restaurantId)
      .order('is_signature', { ascending: false })
      .order('name', { ascending: true });

    if (error && i18nProductColumnsSupported && isMissingI18nProductColumn(error)) {
      i18nProductColumnsSupported = false;
      ({ data, error } = await supabase
        .from('products')
        .select(PRODUCT_COLUMNS_LEGACY)
        .eq('restaurant_id', restaurantId)
        .order('is_signature', { ascending: false })
        .order('name', { ascending: true }));
    }

    if (error) {
      throw normalizeError(error, 'No se pudieron cargar los platillos.');
    }
    return data ?? [];
  },

  /**
   * Crea un nuevo platillo.
   * @param {Record<string, any>} payload
   */
  async createProduct(payload) {
    const supabase = getSupabaseClient();
    const cols = i18nProductColumnsSupported ? PRODUCT_COLUMNS_I18N : PRODUCT_COLUMNS_LEGACY;
    const safePayload = i18nProductColumnsSupported
      ? payload
      : Object.fromEntries(
          Object.entries(payload).filter(([k]) => k !== 'name_en' && k !== 'description_en')
        );

    let { data, error } = await supabase
      .from('products')
      .insert(safePayload)
      .select(cols)
      .single();

    if (error && i18nProductColumnsSupported && isMissingI18nProductColumn(error)) {
      i18nProductColumnsSupported = false;
      const legacyPayload = { ...payload };
      delete legacyPayload.name_en;
      delete legacyPayload.description_en;
      ({ data, error } = await supabase
        .from('products')
        .insert(legacyPayload)
        .select(PRODUCT_COLUMNS_LEGACY)
        .single());
    }

    if (error) {
      throw normalizeError(error, 'No se pudo crear el platillo.');
    }
    return data;
  },

  /**
   * Actualiza un platillo por su ID.
   *
   * @param {string} productId
   * @param {Record<string, any>} patch
   */
  async updateProduct(productId, patch) {
    const supabase = getSupabaseClient();
    const cols = i18nProductColumnsSupported ? PRODUCT_COLUMNS_I18N : PRODUCT_COLUMNS_LEGACY;
    const safePatch = i18nProductColumnsSupported
      ? patch
      : Object.fromEntries(
          Object.entries(patch).filter(([k]) => k !== 'name_en' && k !== 'description_en')
        );

    let { data, error } = await supabase
      .from('products')
      .update(safePatch)
      .eq('id', productId)
      .select(cols)
      .single();

    if (error && i18nProductColumnsSupported && isMissingI18nProductColumn(error)) {
      i18nProductColumnsSupported = false;
      const legacyPatch = { ...patch };
      delete legacyPatch.name_en;
      delete legacyPatch.description_en;
      ({ data, error } = await supabase
        .from('products')
        .update(legacyPatch)
        .eq('id', productId)
        .select(PRODUCT_COLUMNS_LEGACY)
        .single());
    }

    if (error) {
      throw normalizeError(error, 'No se pudo guardar los cambios del platillo.');
    }
    return data;
  },

  /**
   * Elimina un platillo (permitido únicamente para Super Admin por RLS).
   * @param {string} productId
   */
  async deleteProduct(productId) {
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('products').delete().eq('id', productId);
    if (error) {
      throw normalizeError(error, 'No se pudo eliminar el platillo.');
    }
  },

  /**
   * Suscribe a cambios en tiempo real sobre los platillos de un restaurante
   * (ej. cuando el dueño apaga `is_available` o cambia un precio mientras
   * los comensales tienen la carta abierta).
   *
   * @param {string} restaurantId
   * @param {(payload: any) => void} onChange
   * @returns {() => void} Función para cerrar el canal Realtime
   */
  subscribeToRestaurantProducts(restaurantId, onChange) {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`menu-products-${restaurantId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'products',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => {
          onChange(payload);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },
};

