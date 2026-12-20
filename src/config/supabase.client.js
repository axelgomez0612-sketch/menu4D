/**
 * =============================================================================
 * MENU3D · CLIENTE SINGLETON DE SUPABASE
 * Capa: Configuración (src/config/supabase.client.js)
 *
 * Única instancia del cliente de Supabase en toda la aplicación.
 * REGLA ARQUITECTÓNICA: Solo los módulos de `src/repositories/` pueden importar
 * este cliente. Ninguna vista ni componente puede consultar Supabase directamente.
 * =============================================================================
 */

import { createClient } from '@supabase/supabase-js';
import { ENV } from './env.js';
import { AppError } from '../utils/error-handler.js';

let supabaseInstance = null;

if (ENV.IS_SUPABASE_CONFIGURED) {
  supabaseInstance = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'menu3d.auth.token',
    },
    global: {
      headers: {
        'x-application-name': 'menu3d-webar',
      },
    },
  });
}

/**
 * Devuelve la instancia activa de Supabase o lanza un AppError descriptivo
 * si las variables de entorno aún no están configuradas.
 * @returns {import('@supabase/supabase-js').SupabaseClient}
 */
export function getSupabaseClient() {
  if (!supabaseInstance) {
    throw new AppError(
      'Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY en el archivo .env.local.',
      'ENV_NOT_CONFIGURED',
      503
    );
  }
  return supabaseInstance;
}

export { supabaseInstance as supabase };

