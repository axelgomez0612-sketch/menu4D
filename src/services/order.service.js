/**
 * =============================================================================
 * MENU3D · SERVICIO DE PEDIDOS (COMENSAL, SALÓN, PEDIDOS A CASA Y COCINA KDS)
 * Capa: Lógica de Negocio / Servicios (src/services/order.service.js)
 *
 * Flujo operativo estricto:
 *  1. Comensal envía pedido → entra SIEMPRE en estado `pending_acceptance`.
 *     - Si tiene `?mesa=N` → `order_type = 'dine_in'` → cae en `/salon`.
 *     - Si no tiene mesa   → `order_type = 'takeaway'` → cae en `/pedidos-casa`.
 *  2. En `/salon` o `/pedidos-casa` el personal acepta → pasa a `accepted`.
 *  3. En `/cocina` (KDS) SOLO aparecen pedidos `accepted` y `preparing`:
 *     - "Empezar a preparar" → `preparing`
 *     - "Marcar como listo"  → `ready`
 *  4. De vuelta en `/salon` o `/pedidos-casa`: "Marcar entregado" → `delivered`.
 * =============================================================================
 */

import { ROLES } from '../config/constants.js';
import { ENV } from '../config/env.js';
import { orderRepository } from '../repositories/order.repository.js';
import { AppError } from '../utils/error-handler.js';
import { notifyLiveSync } from '../utils/live-sync.js';
import {
  sanitizePlainText,
  sanitizeTableParam,
  validateUuid,
} from '../utils/sanitize.js';
import { authService } from './auth.service.js';

export const ORDER_STATUS = Object.freeze({
  PENDING_ACCEPTANCE: 'pending_acceptance',
  ACCEPTED: 'accepted',
  PREPARING: 'preparing',
  READY: 'ready',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled',
});

export const ORDER_TYPE = Object.freeze({
  DINE_IN: 'dine_in',
  TAKEAWAY: 'takeaway',
});

export const PAYMENT_STATUS = Object.freeze({
  UNPAID: 'unpaid',
  PAID: 'paid',
});

export const orderService = {
  /**
   * Envía un pedido desde la carta pública del comensal.
   * Valida disponibilidad local + recalcula precios en servidor mediante RPC.
   */
  async submitPublicOrder({
    restaurantId,
    isDemo = false,
    tableNumber = null,
    items = [],
    customerName = '',
    customerPhone = '',
    customerAddress = '',
    notes = '',
  }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError('Agrega al menos un platillo antes de enviar tu pedido.', 'EMPTY_ORDER', 422);
    }

    const cleanTable = sanitizeTableParam(tableNumber);
    const orderType = cleanTable ? ORDER_TYPE.DINE_IN : ORDER_TYPE.TAKEAWAY;
    const cleanName = sanitizePlainText(customerName, { maxLength: 120 });
    const cleanPhone = sanitizePlainText(customerPhone, { maxLength: 32 });
    const cleanAddress = sanitizePlainText(customerAddress, { maxLength: 300 });
    const cleanNotes = sanitizePlainText(notes, { maxLength: 500, allowNewlines: true });

    if (orderType === ORDER_TYPE.TAKEAWAY && cleanName.length < 2) {
      throw new AppError(
        'Escribe tu nombre para poder preparar tu pedido desde casa.',
        'MISSING_CUSTOMER_NAME',
        422
      );
    }

    const sanitizedItems = items.map((entry) => {
      const qty = Math.max(1, Math.min(50, Number.parseInt(String(entry.quantity || 1), 10) || 1));
      if (entry.is_available === false) {
        throw new AppError(
          `El platillo "${entry.name || 'seleccionado'}" está agotado.`,
          'DISH_UNAVAILABLE',
          422
        );
      }
      return {
        product_id: entry.product_id || entry.id,
        quantity: qty,
        notes: sanitizePlainText(entry.notes || '', { maxLength: 160 }),
        name: sanitizePlainText(entry.name || '', { maxLength: 120 }),
        unit_price: Number(entry.price ?? entry.unit_price ?? 0),
      };
    });

    if (!ENV.IS_SUPABASE_CONFIGURED) {
      throw new AppError(
        'Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para registrar pedidos reales.',
        'ENV_NOT_CONFIGURED',
        503
      );
    }

    if (isDemo) {
      throw new AppError(
        'Este menú está en modo demostración local porque el restaurante no existe todavía en Supabase. Registra el restaurante y sus platillos en la base de datos para enviar pedidos reales al salón.',
        'DEMO_NOT_IN_DB',
        422
      );
    }

    const validRestaurantId = validateUuid(restaurantId, 'ID de restaurante');
    const rpcItems = sanitizedItems.map((it) => ({
      product_id: validateUuid(it.product_id, 'ID de platillo'),
      quantity: it.quantity,
      notes: it.notes,
    }));

    const created = await orderRepository.createPublicOrder({
      restaurantId: validRestaurantId,
      orderType,
      items: rpcItems,
      tableNumber: cleanTable,
      customerName: cleanName,
      customerPhone: cleanPhone,
      customerAddress: cleanAddress,
      notes: cleanNotes,
    });

    notifyLiveSync({
      type: 'orders_updated',
      restaurantId: validRestaurantId,
    });

    return created;
  },

  /** Consulta el estado en vivo de un pedido público por su ID (sin exponer PII). */
  async getPublicOrderStatus({ orderId, restaurantId }) {
    if (!ENV.IS_SUPABASE_CONFIGURED || !orderId || !restaurantId) return null;
    const validOrderId = validateUuid(orderId, 'ID de pedido');
    const validTenantId = validateUuid(restaurantId, 'ID de restaurante');
    return orderRepository.fetchPublicOrderStatus({
      orderId: validOrderId,
      restaurantId: validTenantId,
    });
  },

  /** Lista los pedidos de salón (`dine_in`) para `/salon` incluyendo servidos pendientes de pago. */
  async listSalonOrders() {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.SALON]);
    const tenantId = context.restaurant.id;
    const allRecent = await orderRepository.listByRestaurant({
      restaurantId: tenantId,
      orderType: ORDER_TYPE.DINE_IN,
      statuses: [
        ORDER_STATUS.PENDING_ACCEPTANCE,
        ORDER_STATUS.ACCEPTED,
        ORDER_STATUS.PREPARING,
        ORDER_STATUS.READY,
        ORDER_STATUS.DELIVERED,
      ],
      limit: 120,
    });

    const orders = allRecent.filter((o) => {
      if (o.status !== ORDER_STATUS.DELIVERED) return true;
      // Mantiene visibles los pedidos ya servidos mientras sigan sin pagar (para cobrar mesa)
      if (o.payment_status !== PAYMENT_STATUS.PAID) return true;
      // O recién pagados en los últimos 20 minutos como confirmación visual
      if (o.paid_at && Date.now() - new Date(o.paid_at).getTime() < 20 * 60 * 1000) {
        return true;
      }
      return false;
    });

    return { restaurant: context.restaurant, user: context, orders };
  },

  /** Lista los pedidos desde casa (`takeaway`) para `/pedidos-casa`. */
  async listHomeOrders() {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.TAKEAWAY]);
    const tenantId = context.restaurant.id;
    const allRecent = await orderRepository.listByRestaurant({
      restaurantId: tenantId,
      orderType: ORDER_TYPE.TAKEAWAY,
      statuses: [
        ORDER_STATUS.PENDING_ACCEPTANCE,
        ORDER_STATUS.ACCEPTED,
        ORDER_STATUS.PREPARING,
        ORDER_STATUS.READY,
        ORDER_STATUS.DELIVERED,
      ],
      limit: 100,
    });

    const orders = allRecent.filter((o) => {
      if (o.status !== ORDER_STATUS.DELIVERED) return true;
      return o.payment_status !== PAYMENT_STATUS.PAID;
    });

    return { restaurant: context.restaurant, user: context, orders };
  },

  /**
   * Lista ÚNICAMENTE pedidos aceptados (`accepted`) o en preparación (`preparing`)
   * para la pantalla de cocina `/cocina` (KDS). Nunca incluye `pending_acceptance`.
   */
  async listKitchenQueue() {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.KITCHEN]);
    const tenantId = context.restaurant.id;
    const orders = await orderRepository.listByRestaurant({
      restaurantId: tenantId,
      statuses: [ORDER_STATUS.ACCEPTED, ORDER_STATUS.PREPARING],
    });
    // En cocina orden FIFO (más antiguo primero para respetar prioridad de despacho)
    const fifoOrders = [...orders].sort(
      (a, b) => new Date(a.accepted_at || a.created_at).getTime() - new Date(b.accepted_at || b.created_at).getTime()
    );
    return { restaurant: context.restaurant, user: context, orders: fifoOrders };
  },

  /** Resumen rápido para el dashboard de `/admin` y cierre de caja diario (excluye rechazados). */
  async listRecentOrdersForSummary() {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const orders = await orderRepository.listByRestaurant({
      restaurantId: context.restaurant.id,
      excludeStatuses: [ORDER_STATUS.CANCELLED],
      limit: 250,
    });
    return orders.filter((o) => String(o?.status || '').toLowerCase() !== ORDER_STATUS.CANCELLED);
  },

  /** Aceptar pedido en `/salon` o `/pedidos-casa` → envía al instante a `/cocina`. */
  async acceptOrder(orderId) {
    const context = await authService.requireRole([
      ROLES.RESTAURANT_ADMIN,
      ROLES.SALON,
      ROLES.TAKEAWAY,
    ]);
    const id = validateUuid(orderId, 'ID de pedido');
    const updated = await orderRepository.updateOrderStatus(id, {
      status: ORDER_STATUS.ACCEPTED,
      accepted_at: new Date().toISOString(),
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** Rechazar / cancelar pedido con motivo obligatorio para el comensal. */
  async cancelOrder(orderId, reason = '') {
    const context = await authService.requireRole([
      ROLES.RESTAURANT_ADMIN,
      ROLES.SALON,
      ROLES.TAKEAWAY,
    ]);
    const id = validateUuid(orderId, 'ID de pedido');
    const cleanReason = sanitizePlainText(reason, { maxLength: 300 });
    if (cleanReason.length < 3) {
      throw new AppError(
        'Indica un motivo de rechazo claro para avisar al cliente.',
        'MISSING_REJECTION_REASON',
        422
      );
    }
    const updated = await orderRepository.updateOrderStatus(id, {
      status: ORDER_STATUS.CANCELLED,
      rejection_reason: cleanReason,
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** En `/cocina`: pasar de `accepted` a `preparing`. */
  async startPreparingOrder(orderId) {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.KITCHEN]);
    const id = validateUuid(orderId, 'ID de pedido');
    const updated = await orderRepository.updateOrderStatus(id, {
      status: ORDER_STATUS.PREPARING,
      preparing_at: new Date().toISOString(),
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** En `/cocina`: marcar pedido como listo (`ready`). */
  async markOrderReady(orderId) {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.KITCHEN]);
    const id = validateUuid(orderId, 'ID de pedido');
    const updated = await orderRepository.updateOrderStatus(id, {
      status: ORDER_STATUS.READY,
      ready_at: new Date().toISOString(),
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** En `/salon` o `/pedidos-casa`: marcar pedido como entregado (`delivered`). */
  async markOrderDelivered(orderId) {
    const context = await authService.requireRole([
      ROLES.RESTAURANT_ADMIN,
      ROLES.SALON,
      ROLES.TAKEAWAY,
    ]);
    const id = validateUuid(orderId, 'ID de pedido');
    const updated = await orderRepository.updateOrderStatus(id, {
      status: ORDER_STATUS.DELIVERED,
      delivered_at: new Date().toISOString(),
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** En `/salon`: cobra y cierra todas las comandas pendientes de pago de una mesa. */
  async markTablePaid(tableNumber, paymentMethod) {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.SALON]);
    const cleanTable = sanitizeTableParam(tableNumber);
    const cleanMethod = String(paymentMethod || '').trim().toLowerCase();
    if (!cleanTable) {
      throw new AppError('Número de mesa inválido.', 'INVALID_TABLE', 422);
    }
    if (!['card', 'cash', 'sinpe'].includes(cleanMethod)) {
      throw new AppError('Elige Tarjeta, Efectivo o SINPE Móvil.', 'INVALID_PAYMENT_METHOD', 422);
    }

    const result = await orderRepository.markTablePaid({
      tableNumber: cleanTable,
      paymentMethod: cleanMethod,
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    notifyLiveSync({ type: 'waiter_calls_updated', restaurantId: context.restaurant.id });
    return result;
  },

  /** Registra el pago de un pedido individual (salón o pedidos casa). */
  async markOrderPaid(orderId, paymentMethod) {
    const context = await authService.requireRole([
      ROLES.RESTAURANT_ADMIN,
      ROLES.SALON,
      ROLES.TAKEAWAY,
    ]);
    const id = validateUuid(orderId, 'ID de pedido');
    const cleanMethod = String(paymentMethod || '').trim().toLowerCase();
    if (!['card', 'cash', 'sinpe'].includes(cleanMethod)) {
      throw new AppError('Elige Tarjeta, Efectivo o SINPE Móvil.', 'INVALID_PAYMENT_METHOD', 422);
    }

    const result = await orderRepository.markOrderPaid({
      orderId: id,
      paymentMethod: cleanMethod,
    });
    notifyLiveSync({ type: 'orders_updated', restaurantId: context.restaurant.id });
    return result;
  },

  /** Suscribe a cambios Realtime en `public.orders`. */
  subscribeToLiveOrders(restaurantId, onChange, onStatusChange) {
    if (!ENV.IS_SUPABASE_CONFIGURED || !restaurantId) return () => {};
    return orderRepository.subscribeToRestaurantOrders(restaurantId, onChange, onStatusChange);
  },
};
