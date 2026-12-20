/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE AUTENTICACIÓN Y PERFIL
 * Capa: Acceso a Datos / Persistencia (src/repositories/auth.repository.js)
 *
 * Única puerta hacia Supabase Auth y la función RPC `public.get_my_context()`.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

export const authRepository = {
  /**
   * Inicia sesión con el identificador interno de Auth (correo interno o legado) y contraseña.
   * @param {string} authEmail
   * @param {string} password
   */
  async signInWithPassword(authEmail, password) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: authEmail,
      password,
    });
    if (error) {
      throw normalizeError(error, 'Usuario o contraseña incorrectos.');
    }
    return data;
  },

  /**
   * Cierra la sesión actual del usuario.
   */
  async signOut() {
    const supabase = getSupabaseClient();
    const { error } = await supabase.auth.signOut();
    if (error) {
      throw normalizeError(error, 'Error al cerrar la sesión.');
    }
  },

  /**
   * Obtiene la sesión activa en el navegador.
   */
  async getSession() {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      throw normalizeError(error, 'No se pudo verificar la sesión.');
    }
    return data.session;
  },

  /**
   * Consulta el contexto del usuario autenticado (`user_id`, `username`,
   * `full_name`, `role`, `is_active` y `restaurant`) mediante `public.get_my_context()`.
   */
  async fetchMyContext() {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_my_context');
    if (error) {
      throw normalizeError(error, 'No se pudo obtener el perfil de usuario.');
    }
    return data;
  },

  /**
   * Escucha cambios en el estado de autenticación.
   * @param {(event: string, session: any) => void} callback
   * @returns {() => void} Función para cancelar la suscripción
   */
  onAuthStateChange(callback) {
    const supabase = getSupabaseClient();
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      callback(event, session);
    });
    return () => data.subscription.unsubscribe();
  },
};
