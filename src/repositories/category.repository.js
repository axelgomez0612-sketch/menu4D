/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE CATEGORÍAS
 * Capa: Acceso a Datos / Persistencia (src/repositories/category.repository.js)
 *
 * Operaciones sobre `public.categories`. El trigger `trg_10_categories_tenant`
 * y las políticas RLS aseguran el aislamiento por restaurante.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

export const categoryRepository = {
  /**
   * Lista las categorías activas de un restaurante ordenadas por `display_order`.
   * @param {string} restaurantId
   */
  async listByRestaurant(restaurantId) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('categories')
      .select('id, restaurant_id, name, display_order, is_active, created_at')
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true)
      .order('display_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      throw normalizeError(error, 'No se pudieron cargar las categorías.');
    }
    return data ?? [];
  },

  /**
   * Crea una categoría. Si el usuario es `restaurant_admin`, PostgreSQL ignora
   * cualquier `restaurant_id` externo y asigna `private.current_restaurant_id()`.
   * @param {{ restaurant_id: string, name: string, display_order: number, is_active?: boolean }} payload
   */
  async createCategory(payload) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('categories')
      .insert(payload)
      .select()
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo crear la categoría.');
    }
    return data;
  },

  /**
   * Actualiza nombre, orden o estado (`is_active`) de una categoría.
   * @param {string} categoryId
   * @param { Partial<{ name: string, display_order: number, is_active: boolean }> } patch
   */
  async updateCategory(categoryId, patch) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('categories')
      .update(patch)
      .eq('id', categoryId)
      .select()
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo actualizar la categoría.');
    }
    return data;
  },

  /**
   * Elimina una categoría (intenta borrado físico y, si RLS del esquema previo
   * requiere borrado lógico, desactiva la categoría y libera su nombre).
   * @param {string} categoryId
   */
  async deleteCategory(categoryId) {
    const supabase = getSupabaseClient();

    const { data, error } = await supabase
      .from('categories')
      .delete()
      .eq('id', categoryId)
      .select();

    if (!error && Array.isArray(data) && data.length > 0) {
      return;
    }

    // Fallback a borrado lógico (compatible con esquemas sin política DELETE en categories)
    const archivedName = `cat-eliminada-${Date.now().toString(36)}`.slice(0, 58);
    const { error: updateErr } = await supabase
      .from('categories')
      .update({
        is_active: false,
        name: archivedName,
      })
      .eq('id', categoryId);

    if (updateErr) {
      throw normalizeError(updateErr, 'No se pudo eliminar la categoría.');
    }
  },
};
