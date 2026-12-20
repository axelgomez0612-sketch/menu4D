/**
 * =============================================================================
 * MENU3D · SERVICIO DE LLAMADOS AL MOZO Y SOLICITUDES DE CUENTA
 * Capa: Lógica de Negocio / Servicios (src/services/waiter-call.service.js)
 *
 * Soporta:
 *  - Llamar al mozo (`call_type = 'waiter'`)
 *  - Pedir la cuenta (`call_type = 'bill'`) eligiendo:
 *      · `card`  → Tarjeta (llevar datáfono)
 *      · `cash`  → Efectivo (cobrar en mesa)
 *      · `sinpe` → SINPE (verificar comprobante)
 * =============================================================================
 */

import { ROLES } from '../config/constants.js';
import { ENV } from '../config/env.js';
import { waiterCallRepository } from '../repositories/waiter-call.repository.js';
import { AppError } from '../utils/error-handler.js';
import { notifyLiveSync } from '../utils/live-sync.js';
import {
  sanitizePlainText,
  sanitizeTableParam,
  validateUuid,
} from '../utils/sanitize.js';
import { authService } from './auth.service.js';

export const PAYMENT_METHODS = Object.freeze({
  CARD: {
    code: 'card',
    label: 'Tarjeta',
    actionHint: 'Llevar datáfono a la mesa',
    shortAction: 'Llevar datáfono',
    icon: 'credit-card',
  },
  CASH: {
    code: 'cash',
    label: 'Efectivo',
    actionHint: 'Cobrar en efectivo en mesa',
    shortAction: 'Cobrar efectivo',
    icon: 'banknote',
  },
  SINPE: {
    code: 'sinpe',
    label: 'SINPE Móvil',
    actionHint: 'Verificar transferencia SINPE',
    shortAction: 'Verificar SINPE',
    icon: 'smartphone',
  },
});

export function describePaymentMethod(code) {
  const clean = String(code || '').toLowerCase();
  if (clean === 'card') return PAYMENT_METHODS.CARD;
  if (clean === 'cash') return PAYMENT_METHODS.CASH;
  if (clean === 'sinpe') return PAYMENT_METHODS.SINPE;
  return null;
}

export const waiterCallService = {
  /** El comensal en mesa llama al mozo. */
  async callWaiter({ restaurantId, tableNumber, note = '', isDemo = false }) {
    const cleanTable = sanitizeTableParam(tableNumber);
    if (!cleanTable) {
      throw new AppError(
        'Esta opción está disponible al escanear el código QR de una mesa.',
        'TABLE_REQUIRED',
        422
      );
    }

    const cleanNote = sanitizePlainText(note, { maxLength: 300 });

    if (!ENV.IS_SUPABASE_CONFIGURED) {
      throw new AppError(
        'Falta configurar Supabase en .env.local para enviar alertas reales al salón.',
        'ENV_NOT_CONFIGURED',
        503
      );
    }

    if (isDemo) {
      throw new AppError(
        'Este menú está en modo demostración local porque el restaurante aún no existe en Supabase.',
        'DEMO_NOT_IN_DB',
        422
      );
    }

    const validTenantId = validateUuid(restaurantId, 'ID de restaurante');
    const created = await waiterCallRepository.createPublicCall({
      restaurantId: validTenantId,
      tableNumber: cleanTable,
      callType: 'waiter',
      paymentMethod: null,
      note: cleanNote,
    });

    notifyLiveSync({ type: 'waiter_calls_updated', restaurantId: validTenantId });
    return created;
  },

  /** El comensal en mesa pide la cuenta seleccionando Tarjeta, Efectivo o SINPE. */
  async requestBill({ restaurantId, tableNumber, paymentMethod, note = '', isDemo = false }) {
    const cleanTable = sanitizeTableParam(tableNumber);
    if (!cleanTable) {
      throw new AppError(
        'Esta opción está disponible al escanear el código QR de una mesa.',
        'TABLE_REQUIRED',
        422
      );
    }

    const methodInfo = describePaymentMethod(paymentMethod);
    if (!methodInfo) {
      throw new AppError(
        'Elige un método de pago: Tarjeta, Efectivo o SINPE.',
        'INVALID_PAYMENT_METHOD',
        422
      );
    }

    const cleanNote = sanitizePlainText(note, { maxLength: 300 });

    if (!ENV.IS_SUPABASE_CONFIGURED) {
      throw new AppError(
        'Falta configurar Supabase en .env.local para enviar solicitudes reales de cuenta.',
        'ENV_NOT_CONFIGURED',
        503
      );
    }

    if (isDemo) {
      throw new AppError(
        'Este menú está en modo demostración local porque el restaurante aún no existe en Supabase.',
        'DEMO_NOT_IN_DB',
        422
      );
    }

    const validTenantId = validateUuid(restaurantId, 'ID de restaurante');
    const created = await waiterCallRepository.createPublicCall({
      restaurantId: validTenantId,
      tableNumber: cleanTable,
      callType: 'bill',
      paymentMethod: methodInfo.code,
      note: cleanNote,
    });

    notifyLiveSync({ type: 'waiter_calls_updated', restaurantId: validTenantId });
    return created;
  },

  /** Lista alertas activas (pendientes) del salón. */
  async listPendingCalls() {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.SALON]);
    return waiterCallRepository.listByRestaurant({
      restaurantId: context.restaurant.id,
      status: 'pending',
    });
  },

  /** Marca una alerta de mesa como atendida. */
  async markCallAttended(callId) {
    const context = await authService.requireRole([ROLES.RESTAURANT_ADMIN, ROLES.SALON]);
    const id = validateUuid(callId, 'ID de alerta');
    const updated = await waiterCallRepository.updateCallStatus(id, {
      status: 'attended',
      attended_at: new Date().toISOString(),
    });
    notifyLiveSync({ type: 'waiter_calls_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** Suscribe a cambios Realtime en `public.waiter_calls`. */
  subscribeToLiveCalls(restaurantId, onChange, onStatusChange) {
    if (!ENV.IS_SUPABASE_CONFIGURED || !restaurantId) return () => {};
    return waiterCallRepository.subscribeToRestaurantCalls(restaurantId, onChange, onStatusChange);
  },
};
