/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE RESERVAS DE MESA
 * Capa: Acceso a Datos / Persistencia (src/repositories/reservation.repository.js)
 *
 * - Comensales anónimos reservan vía RPC `create_public_reservation` (solo si
 *   el restaurante tiene `reservations_enabled = true`).
 * - `/admin` gestiona las reservas de su tenant con RLS y Realtime en vivo.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

const RESERVATION_COLUMNS =
  'id, restaurant_id, customer_name, customer_phone, party_size, reservation_date, reservation_time, notes, status, arrived_at, created_at, updated_at';

export const reservationRepository = {
  async createPublicReservation({
    restaurantId,
    customerName,
    customerPhone = '',
    partySize,
    reservationDate,
    reservationTime,
    notes = '',
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('create_public_reservation', {
      p_restaurant_id: restaurantId,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_party_size: partySize,
      p_reservation_date: reservationDate,
      p_reservation_time: reservationTime,
      p_notes: notes,
    });

    if (error) {
      console.error('[Menu3D] Error en RPC create_public_reservation:', error);
      throw normalizeError(error, 'No se pudo registrar tu reserva.');
    }
    return data;
  },

  async listByRestaurant(restaurantId) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('reservations')
      .select(RESERVATION_COLUMNS)
      .eq('restaurant_id', restaurantId)
      .order('reservation_date', { ascending: true })
      .order('reservation_time', { ascending: true })
      .limit(200);

    if (error) {
      throw normalizeError(error, 'No se pudieron cargar las reservas.');
    }
    return data ?? [];
  },

  async createReservation(payload) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('reservations')
      .insert(payload)
      .select(RESERVATION_COLUMNS)
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo crear la reserva.');
    }
    return data;
  },

  async updateReservation(reservationId, patch) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('reservations')
      .update(patch)
      .eq('id', reservationId)
      .select(RESERVATION_COLUMNS)
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo actualizar la reserva.');
    }
    return data;
  },

  subscribeToRestaurantReservations(restaurantId, onChange, onStatusChange) {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`reservations-rt-${restaurantId}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'reservations',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => onChange(payload)
      )
      .subscribe((status, err) => {
        if (err) {
          console.warn('[Menu3D Realtime] reservations channel error:', status, err);
        }
        if (typeof onStatusChange === 'function') {
          onStatusChange(status, err);
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  },
};
