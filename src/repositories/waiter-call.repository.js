/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE LLAMADOS AL MOZO Y CUENTAS
 * Capa: Acceso a Datos / Persistencia (src/repositories/waiter-call.repository.js)
 *
 * - Comensales anónimos llaman al mozo o piden la cuenta vía RPC
 *   `create_public_waiter_call`.
 * - El panel `/salon` recibe alertas instantáneas por Supabase Realtime.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

const CALL_COLUMNS =
  'id, restaurant_id, table_number, call_type, payment_method, note, status, attended_at, created_at, updated_at';

export const waiterCallRepository = {
  async createPublicCall({
    restaurantId,
    tableNumber,
    callType,
    paymentMethod = null,
    note = '',
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('create_public_waiter_call', {
      p_restaurant_id: restaurantId,
      p_table_number: tableNumber,
      p_call_type: callType,
      p_payment_method: paymentMethod,
      p_note: note,
    });

    if (error) {
      console.error('[Menu3D] Error en RPC create_public_waiter_call:', error);
      throw normalizeError(error, 'No se pudo enviar tu solicitud al salón.');
    }
    return data;
  },

  async listByRestaurant({ restaurantId, status = 'pending', limit = 80 }) {
    const supabase = getSupabaseClient();
    let query = supabase
      .from('waiter_calls')
      .select(CALL_COLUMNS)
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (status) {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) {
      throw normalizeError(error, 'No se pudieron cargar las alertas de mesa.');
    }
    return data ?? [];
  },

  async updateCallStatus(callId, patch) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('waiter_calls')
      .update(patch)
      .eq('id', callId)
      .select(CALL_COLUMNS)
      .single();

    if (error) {
      throw normalizeError(error, 'No se pudo actualizar la alerta de mesa.');
    }
    return data;
  },

  subscribeToRestaurantCalls(restaurantId, onChange, onStatusChange) {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`waiter-calls-rt-${restaurantId}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'waiter_calls',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => onChange(payload)
      )
      .subscribe((status, err) => {
        if (err) {
          console.warn('[Menu3D Realtime] waiter_calls channel error:', status, err);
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
