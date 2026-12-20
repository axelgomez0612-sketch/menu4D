/**
 * =============================================================================
 * MENU3D · REPOSITORIO DE PEDIDOS EN TIEMPO REAL Y COBRO POR MESA
 * Capa: Acceso a Datos / Persistencia (src/repositories/order.repository.js)
 *
 * - Comensales anónimos crean pedidos EXCLUSIVAMENTE vía RPC `create_public_order`.
 * - El personal autenticado lee/actualiza los pedidos de SU tenant con RLS y
 *   registra pagos vía `mark_table_paid` y `mark_order_paid`.
 * =============================================================================
 */

import { getSupabaseClient } from '../config/supabase.client.js';
import { normalizeError } from '../utils/error-handler.js';

const ORDER_COLUMNS_WITH_BILLING =
  'id, restaurant_id, order_code, order_type, table_number, customer_name, customer_phone, customer_address, notes, items, subtotal_amount, iva_amount, service_amount, total, status, rejection_reason, payment_status, payment_method, paid_at, accepted_at, preparing_at, ready_at, delivered_at, created_at, updated_at';

const ORDER_COLUMNS_LEGACY =
  'id, restaurant_id, order_code, order_type, table_number, customer_name, customer_phone, customer_address, notes, items, total, status, accepted_at, preparing_at, ready_at, delivered_at, created_at, updated_at';

let billingColumnsSupported = true;

function isMissingColumnError(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42703' ||
    msg.includes('payment_status') ||
    msg.includes('paid_at') ||
    msg.includes('subtotal_amount') ||
    msg.includes('iva_amount') ||
    msg.includes('service_amount') ||
    msg.includes('rejection_reason')
  );
}

function normalizeBillingDefaults(row) {
  if (!row) return row;
  const total = Number(row.total) || 0;
  return {
    ...row,
    subtotal_amount:
      row.subtotal_amount !== undefined && row.subtotal_amount !== null
        ? Number(row.subtotal_amount)
        : total,
    iva_amount:
      row.iva_amount !== undefined && row.iva_amount !== null
        ? Number(row.iva_amount)
        : 0,
    service_amount:
      row.service_amount !== undefined && row.service_amount !== null
        ? Number(row.service_amount)
        : 0,
    rejection_reason: row.rejection_reason || null,
    payment_status: row.payment_status || 'unpaid',
    payment_method: row.payment_method || null,
    paid_at: row.paid_at || null,
  };
}

export const orderRepository = {
  /**
   * Crea un pedido público seguro mediante RPC `SECURITY DEFINER`.
   * Siempre entra en estado `pending_acceptance`.
   */
  async createPublicOrder({
    restaurantId,
    orderType,
    items,
    tableNumber = null,
    customerName = '',
    customerPhone = '',
    customerAddress = '',
    notes = '',
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('create_public_order', {
      p_restaurant_id: restaurantId,
      p_order_type: orderType,
      p_items: items,
      p_table_number: tableNumber,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_customer_address: customerAddress,
      p_notes: notes,
    });

    if (error) {
      console.error('[Menu3D] Error en RPC create_public_order:', error);
      throw normalizeError(error, 'No se pudo enviar tu pedido. Intenta de nuevo.');
    }
    return data;
  },

  /**
   * Consulta el estado de un pedido público sin exponer datos personales.
   */
  async fetchPublicOrderStatus({ orderId, restaurantId }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_public_order_status', {
      p_order_id: orderId,
      p_restaurant_id: restaurantId,
    });
    if (error) {
      throw normalizeError(error, 'No se pudo consultar el estado del pedido.');
    }
    return data;
  },

  /**
   * Lista pedidos del restaurante filtrados opcionalmente por tipo y/o estados.
   */
  async listByRestaurant({
    restaurantId,
    orderType = null,
    statuses = null,
    excludeStatuses = null,
    limit = 120,
  }) {
    const supabase = getSupabaseClient();

    async function runQuery(columns) {
      let query = supabase
        .from('orders')
        .select(columns)
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (orderType) {
        query = query.eq('order_type', orderType);
      }
      if (Array.isArray(statuses) && statuses.length > 0) {
        query = query.in('status', statuses);
      }
      if (Array.isArray(excludeStatuses) && excludeStatuses.length > 0) {
        for (const excluded of excludeStatuses) {
          query = query.neq('status', excluded);
        }
      }
      return query;
    }

    let { data, error } = await runQuery(
      billingColumnsSupported ? ORDER_COLUMNS_WITH_BILLING : ORDER_COLUMNS_LEGACY
    );

    if (error && billingColumnsSupported && isMissingColumnError(error)) {
      billingColumnsSupported = false;
      ({ data, error } = await runQuery(ORDER_COLUMNS_LEGACY));
    }

    if (error) {
      throw normalizeError(error, 'No se pudieron cargar los pedidos.');
    }
    return (data ?? []).map(normalizeBillingDefaults);
  },

  /**
   * Actualiza el estado y marcas de tiempo de un pedido.
   */
  async updateOrderStatus(orderId, patch) {
    const supabase = getSupabaseClient();
    const cols = billingColumnsSupported ? ORDER_COLUMNS_WITH_BILLING : ORDER_COLUMNS_LEGACY;

    let { data, error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', orderId)
      .select(cols)
      .single();

    if (error && billingColumnsSupported && isMissingColumnError(error)) {
      billingColumnsSupported = false;
      const legacyPatch = { ...patch };
      delete legacyPatch.rejection_reason;
      ({ data, error } = await supabase
        .from('orders')
        .update(legacyPatch)
        .eq('id', orderId)
        .select(ORDER_COLUMNS_LEGACY)
        .single());
    }

    if (error) {
      throw normalizeError(error, 'No se pudo actualizar el estado del pedido.');
    }
    return normalizeBillingDefaults(data);
  },

  /**
   * Marca como pagadas todas las comandas abiertas de una mesa y cierra
   * automáticamente sus alertas de "Pedir cuenta".
   */
  async markTablePaid({ tableNumber, paymentMethod }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('mark_table_paid', {
      p_table_number: String(tableNumber),
      p_payment_method: paymentMethod,
    });
    if (error) {
      throw normalizeError(
        error,
        'No se pudo registrar el cobro de la mesa. Ejecuta la migración de cobros en Supabase.'
      );
    }
    return data;
  },

  /**
   * Marca un pedido individual como pagado con el método elegido.
   */
  async markOrderPaid({ orderId, paymentMethod }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('mark_order_paid', {
      p_order_id: orderId,
      p_payment_method: paymentMethod,
    });
    if (error) {
      throw normalizeError(
        error,
        'No se pudo registrar el pago del pedido. Ejecuta la migración de cobros en Supabase.'
      );
    }
    return data;
  },

  /**
   * Suscripción en vivo a `public.orders` del restaurante vía Supabase Realtime.
   */
  subscribeToRestaurantOrders(restaurantId, onChange, onStatusChange) {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`orders-rt-${restaurantId}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => onChange(payload)
      )
      .subscribe((status, err) => {
        if (err) {
          console.warn('[Menu3D Realtime] orders channel error:', status, err);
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
