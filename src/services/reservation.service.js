/**
 * =============================================================================
 * MENU3D · SERVICIO DE RESERVAS DE MESA
 * Capa: Lógica de Negocio / Servicios (src/services/reservation.service.js)
 *
 * Permite:
 *  - Comensales anónimos: crear reserva si el restaurante la tiene habilitada.
 *  - `/admin`: listar reservas, calcular los 3 KPIs dinámicos (Total, Cubiertas,
 *    Sin confirmar), registrar reservas manuales y marcar "Llegaron" (`arrived`).
 * =============================================================================
 */

import { ROLES } from '../config/constants.js';
import { ENV } from '../config/env.js';
import { reservationRepository } from '../repositories/reservation.repository.js';
import { AppError } from '../utils/error-handler.js';
import { notifyLiveSync } from '../utils/live-sync.js';
import { sanitizePlainText, validateUuid } from '../utils/sanitize.js';
import { authService } from './auth.service.js';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^\d{2}:\d{2}(:\d{2})?$/;

export const RESERVATION_STATUS = Object.freeze({
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  ARRIVED: 'arrived',
  CANCELLED: 'cancelled',
  NO_SHOW: 'no_show',
});

function validateReservationFields({
  customerName,
  customerPhone = '',
  partySize,
  reservationDate,
  reservationTime,
  notes = '',
}) {
  const cleanName = sanitizePlainText(customerName, { maxLength: 120 });
  if (cleanName.length < 2) {
    throw new AppError('Escribe el nombre para la reserva (mínimo 2 letras).', 'INVALID_NAME', 422);
  }

  const cleanPhone = sanitizePlainText(customerPhone, { maxLength: 32 });
  const parsedSize = Number.parseInt(String(partySize), 10);
  if (!Number.isFinite(parsedSize) || parsedSize < 1 || parsedSize > 50) {
    throw new AppError('Indica una cantidad válida de personas (1 a 50).', 'INVALID_PARTY_SIZE', 422);
  }

  const cleanDate = String(reservationDate || '').trim();
  if (!DATE_REGEX.test(cleanDate)) {
    throw new AppError('Selecciona una fecha válida.', 'INVALID_DATE', 422);
  }

  const cleanTime = String(reservationTime || '').trim();
  if (!TIME_REGEX.test(cleanTime)) {
    throw new AppError('Selecciona una hora válida.', 'INVALID_TIME', 422);
  }

  const cleanNotes = sanitizePlainText(notes, { maxLength: 400, allowNewlines: true });

  return {
    customerName: cleanName,
    customerPhone: cleanPhone,
    partySize: parsedSize,
    reservationDate: cleanDate,
    reservationTime: cleanTime.length === 5 ? `${cleanTime}:00` : cleanTime,
    notes: cleanNotes,
  };
}

export const reservationService = {
  /** Crea una reserva desde la carta pública del comensal. */
  async createPublicReservation({
    restaurantId,
    isDemo = false,
    customerName,
    customerPhone = '',
    partySize,
    reservationDate,
    reservationTime,
    notes = '',
  }) {
    const valid = validateReservationFields({
      customerName,
      customerPhone,
      partySize,
      reservationDate,
      reservationTime,
      notes,
    });

    if (!ENV.IS_SUPABASE_CONFIGURED) {
      throw new AppError(
        'Falta configurar Supabase en .env.local para registrar reservas reales.',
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
    const created = await reservationRepository.createPublicReservation({
      restaurantId: validTenantId,
      ...valid,
    });

    notifyLiveSync({ type: 'reservations_updated', restaurantId: validTenantId });
    return created;
  },

  /** Lista todas las reservas del restaurante en `/admin`. */
  async listMyReservations() {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    return reservationRepository.listByRestaurant(context.restaurant.id);
  },

  /** Crea una reserva manual desde `/admin`. */
  async createManualReservation(input) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const valid = validateReservationFields(input);
    const created = await reservationRepository.createReservation({
      restaurant_id: context.restaurant.id,
      customer_name: valid.customerName,
      customer_phone: valid.customerPhone,
      party_size: valid.partySize,
      reservation_date: valid.reservationDate,
      reservation_time: valid.reservationTime,
      notes: valid.notes,
      status: RESERVATION_STATUS.PENDING,
    });
    notifyLiveSync({ type: 'reservations_updated', restaurantId: context.restaurant.id });
    return created;
  },

  /** Marca la reserva como cubierta / "Llegaron" (`arrived`). */
  async markArrived(reservationId) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const id = validateUuid(reservationId, 'ID de reserva');
    const updated = await reservationRepository.updateReservation(id, {
      status: RESERVATION_STATUS.ARRIVED,
      arrived_at: new Date().toISOString(),
    });
    notifyLiveSync({ type: 'reservations_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** Confirma una reserva pendiente. */
  async markConfirmed(reservationId) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const id = validateUuid(reservationId, 'ID de reserva');
    const updated = await reservationRepository.updateReservation(id, {
      status: RESERVATION_STATUS.CONFIRMED,
    });
    notifyLiveSync({ type: 'reservations_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** Cancela una reserva. */
  async cancelReservation(reservationId) {
    const context = await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    const id = validateUuid(reservationId, 'ID de reserva');
    const updated = await reservationRepository.updateReservation(id, {
      status: RESERVATION_STATUS.CANCELLED,
    });
    notifyLiveSync({ type: 'reservations_updated', restaurantId: context.restaurant.id });
    return updated;
  },

  /** Calcula los 3 KPIs dinámicos solicitados: Total, Cubiertas, Sin confirmar. */
  computeKpis(reservations = []) {
    const active = reservations.filter((r) => r.status !== RESERVATION_STATUS.CANCELLED);
    const total = active.length;
    const covered = active.filter((r) => r.status === RESERVATION_STATUS.ARRIVED).length;
    const unconfirmed = active.filter((r) => r.status === RESERVATION_STATUS.PENDING).length;
    return { total, covered, unconfirmed };
  },

  /** Suscribe a cambios Realtime en `public.reservations`. */
  subscribeToLiveReservations(restaurantId, onChange, onStatusChange) {
    if (!ENV.IS_SUPABASE_CONFIGURED || !restaurantId) return () => {};
    return reservationRepository.subscribeToRestaurantReservations(
      restaurantId,
      onChange,
      onStatusChange
    );
  },
};
