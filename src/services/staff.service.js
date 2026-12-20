/**
 * =============================================================================
 * MENU3D · SERVICIO DE EQUIPO OPERATIVO DEL RESTAURANTE (RBAC)
 * Capa: Lógica de Negocio / Servicios (src/services/staff.service.js)
 *
 * Exclusivo para `restaurant_admin`. Valida entradas, formato de usuario,
 * complejidad de contraseña y roles permitidos antes de invocar los RPCs.
 * =============================================================================
 */

import { ROLES } from '../config/constants.js';
import { staffRepository } from '../repositories/staff.repository.js';
import { AppError } from '../utils/error-handler.js';
import {
  sanitizePlainText,
  validateStrongPassword,
  validateUsername,
  validateUuid,
} from '../utils/sanitize.js';
import { authService } from './auth.service.js';

const OPERATIONAL_ROLES = new Set([ROLES.SALON, ROLES.KITCHEN, ROLES.TAKEAWAY]);

function validateOperationalRole(rawRole) {
  const clean = String(rawRole || '').trim().toLowerCase();
  if (!OPERATIONAL_ROLES.has(clean)) {
    throw new AppError(
      'Selecciona un rol válido: Mesero / Salón, Cocina KDS o Pedidos Casa.',
      'INVALID_STAFF_ROLE',
      422
    );
  }
  return clean;
}

export const staffService = {
  /** Lista todos los colaboradores operativos del restaurante actual. */
  async listMyStaff() {
    await authService.requireRole(ROLES.RESTAURANT_ADMIN);
    return staffRepository.listRestaurantStaff();
  },

  /** Crea una nueva cuenta de equipo con nombre de usuario y contraseña segura. */
  async createStaffMember({ fullName, username, password, role }) {
    await authService.requireRole(ROLES.RESTAURANT_ADMIN);

    const cleanName = sanitizePlainText(fullName, { maxLength: 120 });
    if (cleanName.length < 2) {
      throw new AppError(
        'Ingresa el nombre completo del colaborador (mínimo 2 caracteres).',
        'INVALID_FULL_NAME',
        422
      );
    }

    const validUsername = validateUsername(username);
    const validPassword = validateStrongPassword(password);
    const validRole = validateOperationalRole(role);

    return staffRepository.createStaffMember({
      fullName: cleanName,
      username: validUsername,
      password: validPassword,
      role: validRole,
    });
  },

  /** Actualiza los datos, rol, estado o contraseña de un miembro del equipo. */
  async updateStaffMember({ userId, fullName, role, isActive, newPassword = '' }) {
    await authService.requireRole(ROLES.RESTAURANT_ADMIN);

    const validId = validateUuid(userId, 'ID de colaborador');
    const cleanName = sanitizePlainText(fullName, { maxLength: 120 });
    if (cleanName.length < 2) {
      throw new AppError(
        'El nombre completo debe tener al menos 2 caracteres.',
        'INVALID_FULL_NAME',
        422
      );
    }

    const validRole = validateOperationalRole(role);
    const trimmedPass = typeof newPassword === 'string' ? newPassword.trim() : '';
    const validNewPassword = trimmedPass ? validateStrongPassword(trimmedPass) : null;

    return staffRepository.updateStaffMember({
      userId: validId,
      fullName: cleanName,
      role: validRole,
      isActive: Boolean(isActive),
      newPassword: validNewPassword,
    });
  },
};
