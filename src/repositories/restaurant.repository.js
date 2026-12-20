/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE RESTAURANTES (TENANTS)
 * Capa: Acceso a Datos / Persistencia (src/repositories/restaurant.repository.js)
 *
 * Encapsula todas las consultas a `public.restaurants`, los RPCs públicos y
 * la asignación de cuenta (correo y contraseña) del dueño/cocinero.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

export const restaurantRepository = {
  /**
   * Obtiene el menú público completo en UNA sola petición mediante el RPC `get_public_menu`.
   * @param {string} slug
   */
  async fetchPublicMenuBySlug(slug) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_public_menu', {
      p_slug: slug,
    });
    if (error) {
      throw normalizeError(error, 'No se pudo cargar el menú del restaurante.');
    }
    return data;
  },

  /**
   * Lista todos los restaurantes incluyendo el correo del dueño/cocinero si existe.
   */
  async listAllRestaurants() {
    const supabase = getSupabaseClient();

    // Intentamos primero con el RPC que incluye owner_email
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'get_restaurants_with_owners'
    );
    if (!rpcError && Array.isArray(rpcData)) {
      return rpcData;
    }

    // Fallback directo a la tabla si aún no se ha corrido la última actualización de schema.sql
    const { data, error } = await supabase
      .from('restaurants')
      .select(
        'id, slug, name, logo_url, primary_color, bg_color, text_color, currency, is_active, table_count, reservations_enabled, sinpe_phone, description, created_at, updated_at'
      )
      .order('created_at', { ascending: false });

    if (error) {
      throw normalizeError(error, 'No se pudo listar los restaurantes.');
    }
    return data ?? [];
  },

  /**
   * Crea un nuevo restaurante.
   * @param {Record<string, any>} payload
   */
  async createRestaurant(payload) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('restaurants')
      .insert(payload)
      .select()
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo crear el restaurante.');
    }
    return data;
  },

  /**
   * Actualiza los datos o estado (`is_active`) de un restaurante.
   * @param {string} restaurantId
   * @param {Record<string, any>} patch
   */
  async updateRestaurant(restaurantId, patch) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('restaurants')
      .update(patch)
      .eq('id', restaurantId)
      .select()
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo actualizar el restaurante.');
    }
    return data;
  },

  /**
   * Elimina permanentemente un restaurante y todo su catálogo (categorías y platillos).
   * @param {string} restaurantId
   */
  async deleteRestaurant(restaurantId) {
    const supabase = getSupabaseClient();

    // Borramos primero platillos y categorías del restaurante por compatibilidad con cualquier versión del FK
    await supabase.from('products').delete().eq('restaurant_id', restaurantId);
    await supabase.from('categories').delete().eq('restaurant_id', restaurantId);

    const { error } = await supabase
      .from('restaurants')
      .delete()
      .eq('id', restaurantId);

    if (error) {
      throw normalizeError(error, 'No se pudo eliminar el restaurante.');
    }
  },

  /**
   * Crea o actualiza la cuenta de acceso del administrador de un restaurante
   * por Nombre de Usuario (`username@menu3d.internal` en Auth).
   * @param {{ restaurantId: string, username: string, fullName?: string, password: string }} params
   */
  async assignOwnerCredentials({ restaurantId, username, fullName = '', password }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('assign_restaurant_owner', {
      p_restaurant_id: restaurantId,
      p_username: username,
      p_full_name: fullName,
      p_password: password,
    });

    if (error) {
      throw normalizeError(
        error,
        'No se pudo asignar el usuario y contraseña. Verifica que la migración de roles esté aplicada en Supabase.'
      );
    }
    return data;
  },
};
