/**
 * =============================================================================
 * MENU3D · SINCRONIZACIÓN INSTANTÁNEA EN TIEMPO REAL
 * Capa: Utilidades (src/utils/live-sync.js)
 *
 * Garantiza que cualquier cambio hecho desde el Panel Super Admin (colores,
 * logo, moneda, estado) o desde el Panel del Cocinero (nuevos platillos,
 * categorías, precios, fotos 3D, disponibilidad) se refleje DE INMEDIATO en
 * todas las pantallas abiertas usando:
 *   1. CustomEvent en `window`             -> 0 ms dentro de la misma pestaña
 *   2. BroadcastChannel ('menu3d_live_sync') -> 0 ms entre pestañas del navegador
 *   3. Supabase Realtime (postgres_changes)  -> entre distintos dispositivos
 * =============================================================================
 */

import { ENV } from '../config/env.js';
import { getSupabaseClient } from '../config/supabase.client.js';

const CHANNEL_NAME = 'menu3d_live_sync';
const WINDOW_EVENT_NAME = 'menu3d:live-sync';

const broadcastChannel =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel(CHANNEL_NAME)
    : null;

/**
 * Cache local de logos por ID y por slug para garantizar que el logo del
 * restaurante aparezca de inmediato en todos los paneles y en el menú del
 * cliente incluso si el bucket de Storage tarda o tiene caché.
 *
 * @param {{ restaurantId?: string, slug?: string, logoUrl: string }} params
 */
export function cacheRestaurantLogo({ restaurantId, slug, logoUrl }) {
  if (!logoUrl || typeof localStorage === 'undefined') return;
  try {
    if (restaurantId) {
      localStorage.setItem(`menu3d.logo.id.${restaurantId}`, logoUrl);
    }
    if (slug) {
      localStorage.setItem(`menu3d.logo.slug.${slug}`, logoUrl);
    }
  } catch {
    // Ignora límites de almacenamiento local
  }
}

/**
 * Obtiene la URL o Data URL del logo de un restaurante (desde la base de datos
 * o desde la caché local instantánea).
 *
 * @param {{ id?: string, slug?: string, logo_url?: string | null } | null | undefined} restaurant
 * @returns {string | null}
 */
export function resolveRestaurantLogo(restaurant) {
  if (!restaurant) return null;
  if (restaurant.logo_url && String(restaurant.logo_url).trim()) {
    return String(restaurant.logo_url).trim();
  }
  if (typeof localStorage === 'undefined') return null;
  try {
    if (restaurant.id) {
      const byId = localStorage.getItem(`menu3d.logo.id.${restaurant.id}`);
      if (byId) return byId;
    }
    if (restaurant.slug) {
      const bySlug = localStorage.getItem(`menu3d.logo.slug.${restaurant.slug}`);
      if (bySlug) return bySlug;
    }
  } catch {
    // Ignora si localStorage está bloqueado
  }
  return null;
}

/**
 * Notifica instantáneamente a la pestaña actual y a todas las pestañas abiertas
 * que hubo un cambio.
 * @param {{
 *   type: 'restaurant_updated' | 'catalog_updated' | 'orders_updated' | 'waiter_calls_updated' | 'reservations_updated',
 *   restaurantId?: string,
 *   slug?: string
 * }} eventPayload
 */
export function notifyLiveSync(eventPayload) {
  const payload = {
    ...eventPayload,
    timestamp: Date.now(),
  };

  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(WINDOW_EVENT_NAME, { detail: payload }));
    } catch {
      // Ignora fallos de eventos
    }
  }

  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage(payload);
    } catch {
      // Ignora errores si el canal fue cerrado
    }
  }
}

/**
 * Escucha cambios instantáneos tanto en la misma ventana, como entre pestañas
 * (BroadcastChannel) y entre dispositivos (Supabase Realtime).
 *
 * @param {{
 *   restaurantId?: string,
 *   slug?: string,
 *   onUpdate: () => void
 * }} params
 * @returns {() => void} Función para cancelar las suscripciones
 */
export function subscribeToLiveChanges({
  restaurantId,
  slug,
  types = ['restaurant_updated', 'catalog_updated'],
  onUpdate,
}) {
  let debounceTimer = null;
  const allowedTypes = Array.isArray(types) && types.length > 0 ? new Set(types) : null;

  function triggerDebouncedUpdate() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onUpdate();
    }, 80);
  }

  function matchesTarget(data) {
    if (!data) return false;
    if (allowedTypes && data.type && !allowedTypes.has(data.type)) return false;
    if (!restaurantId && !slug) return true; // Ej. SuperAdmin escucha todos los restaurantes
    if (!data.restaurantId && !data.slug) return true;
    if (restaurantId && data.restaurantId === restaurantId) return true;
    if (slug && data.slug === slug) return true;
    return false;
  }

  // 1. Escucha instantánea en la misma pestaña
  function handleWindowEvent(event) {
    if (matchesTarget(event?.detail)) {
      triggerDebouncedUpdate();
    }
  }

  // 2. Escucha instantánea entre pestañas del mismo navegador
  function handleBroadcast(event) {
    if (matchesTarget(event?.data)) {
      triggerDebouncedUpdate();
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(WINDOW_EVENT_NAME, handleWindowEvent);
  }

  if (broadcastChannel) {
    broadcastChannel.addEventListener('message', handleBroadcast);
  }

  // 3. Escucha por Supabase Realtime (tablas restaurants, categories y products)
  let removeSupabaseChannel = () => {};
  if (ENV.IS_SUPABASE_CONFIGURED) {
    try {
      const supabase = getSupabaseClient();
      const channelId = `live-sync-${restaurantId || 'all'}-${Date.now()}`;
      let rtChannel = supabase.channel(channelId);

      if (restaurantId) {
        rtChannel = rtChannel
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'restaurants',
              filter: `id=eq.${restaurantId}`,
            },
            () => triggerDebouncedUpdate()
          )
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'categories',
              filter: `restaurant_id=eq.${restaurantId}`,
            },
            () => triggerDebouncedUpdate()
          )
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'products',
              filter: `restaurant_id=eq.${restaurantId}`,
            },
            () => triggerDebouncedUpdate()
          );
      } else {
        rtChannel = rtChannel
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'restaurants',
            },
            () => triggerDebouncedUpdate()
          )
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'products',
            },
            () => triggerDebouncedUpdate()
          );
      }

      rtChannel.subscribe();

      removeSupabaseChannel = () => {
        supabase.removeChannel(rtChannel);
      };
    } catch {
      // Continúa con BroadcastChannel si Realtime no está disponible
    }
  }

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener(WINDOW_EVENT_NAME, handleWindowEvent);
    }
    if (broadcastChannel) {
      broadcastChannel.removeEventListener('message', handleBroadcast);
    }
    removeSupabaseChannel();
  };
}
