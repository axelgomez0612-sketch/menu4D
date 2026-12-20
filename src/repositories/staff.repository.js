/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE EQUIPO OPERATIVO DEL RESTAURANTE (RBAC)
 * Capa: Acceso a Datos / Persistencia (src/repositories/staff.repository.js)
 *
 * Opera exclusivamente a través de los RPCs SECURITY DEFINER:
 *  - `public.get_restaurant_staff()`
 *  - `public.create_restaurant_staff(p_full_name, p_username, p_password, p_role)`
 *  - `public.update_restaurant_staff(p_user_id, p_full_name, p_role, p_is_active, p_new_password)`
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

export const staffRepository = {
  /** Lista el personal operativo del restaurante del administrador autenticado. */
  async listRestaurantStaff() {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_restaurant_staff');
    if (error) {
      throw normalizeError(error, 'No se pudo cargar el equipo del restaurante.');
    }
    return Array.isArray(data) ? data : [];
  },

  /** Crea una cuenta operativa (`salon`, `kitchen` o `takeaway`). */
  async createStaffMember({ fullName, username, password, role }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('create_restaurant_staff', {
      p_full_name: fullName,
      p_username: username,
      p_password: password,
      p_role: role,
    });
    if (error) {
      throw normalizeError(error, 'No se pudo crear la cuenta del colaborador.');
    }
    return data;
  },

  /** Actualiza nombre, rol, estado activo y contraseña opcional de un colaborador. */
  async updateStaffMember({ userId, fullName, role, isActive, newPassword = null }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('update_restaurant_staff', {
      p_user_id: userId,
      p_full_name: fullName,
      p_role: role,
      p_is_active: isActive,
      p_new_password: newPassword || null,
    });
    if (error) {
      throw normalizeError(error, 'No se pudo actualizar la cuenta del colaborador.');
    }
    return data;
  },
};
