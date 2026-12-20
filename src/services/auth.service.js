/**
 * =============================================================================
 * MENU3D · SERVICIO DE AUTENTICACIÓN, USERNAME LOGIN Y CONTROL RBAC
 * Capa: Lógica de Negocio / Servicios (src/services/auth.service.js)
 *
 * Coordina:
 *  - Inicio de sesión por Nombre de Usuario (`usuario` -> `usuario@menu3d.internal`)
 *    manteniendo compatibilidad temporal si un usuario legado ingresa con `@`.
 *  - Verificación en servidor del perfil y estado `is_active` vía `get_my_context()`.
 *  - Guardias estrictas de autorización por rol y resolución de ruta base.
 * =============================================================================
 */

import { INTERNAL_AUTH_DOMAIN, ROLES } from '../config/constants.js';
import { authRepository } from '../repositories/auth.repository.js';
import { AppError } from '../utils/error-handler.js';
import { sanitizePlainText, validateUsername } from '../utils/sanitize.js';

let cachedContext = null;
let cachedContextAt = 0;
const CONTEXT_CACHE_TTL_MS = 30_000;

const PROTECTED_ROUTE_ROLES = Object.freeze({
  '/superadmin': [ROLES.SUPERADMIN],
  '/admin': [ROLES.RESTAURANT_ADMIN],
  '/salon': [ROLES.RESTAURANT_ADMIN, ROLES.SALON],
  '/cocina': [ROLES.RESTAURANT_ADMIN, ROLES.KITCHEN],
  '/pedidos-casa': [ROLES.RESTAURANT_ADMIN, ROLES.TAKEAWAY],
});

/**
 * Normaliza el identificador de acceso:
 * - Si no contiene `@`, valida formato de nombre de usuario y lo mapea a `@menu3d.internal`.
 * - Si contiene `@`, permite compatibilidad temporal con cuentas legadas.
 * @param {string} rawIdentifier
 * @returns {string}
 */
function resolveAuthEmailFromIdentifier(rawIdentifier) {
  const clean = sanitizePlainText(rawIdentifier, { maxLength: 180 }).toLowerCase();
  if (!clean) {
    throw new AppError(
      'Ingresa tu nombre de usuario.',
      'INVALID_USERNAME',
      422
    );
  }

  if (clean.includes('@')) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) {
      throw new AppError(
        'Ingresa un nombre de usuario válido.',
        'INVALID_USERNAME',
        422
      );
    }
    return clean;
  }

  const validUsername = validateUsername(clean);
  return `${validUsername}@${INTERNAL_AUTH_DOMAIN}`;
}

export const authService = {
  /**
   * Inicia sesión con Nombre de Usuario (o correo legado) y contraseña,
   * validando de inmediato el perfil activo en servidor.
   * @param {string} rawIdentifier
   * @param {string} rawPassword
   */
  async login(rawIdentifier, rawPassword) {
    const authEmail = resolveAuthEmailFromIdentifier(rawIdentifier);
    const password = typeof rawPassword === 'string' ? rawPassword : '';

    if (password.length < 6) {
      throw new AppError(
        'Ingresa tu contraseña para continuar.',
        'INVALID_PASSWORD',
        422
      );
    }

    await authRepository.signInWithPassword(authEmail, password);

    let context = null;
    try {
      context = await this.getCurrentUserContext({ forceRefresh: true });
    } catch (err) {
      await this.logout().catch(() => {});
      throw err;
    }

    if (!context || !context.role || context.is_active === false) {
      await this.logout().catch(() => {});
      throw new AppError(
        'Tu cuenta está desactivada o no tiene un perfil asignado. Comunícate con el administrador.',
        'INACTIVE_OR_MISSING_PROFILE',
        403
      );
    }

    if (
      context.role !== ROLES.SUPERADMIN &&
      context.restaurant &&
      context.restaurant.is_active === false
    ) {
      await this.logout().catch(() => {});
      throw new AppError(
        'La suscripción de este restaurante se encuentra pausada temporalmente.',
        'TENANT_INACTIVE',
        403
      );
    }

    return context;
  },

  /**
   * Cierra la sesión actual y limpia el contexto en memoria.
   */
  async logout() {
    cachedContext = null;
    cachedContextAt = 0;
    await authRepository.signOut();
  },

  /**
   * Obtiene el contexto del usuario autenticado desde el servidor.
   * Reutiliza caché corta (30s) salvo cuando `forceRefresh: true`, eliminando
   * latencia innecesaria en clics y actualizaciones Realtime (RLS valida siempre en BD).
   * @param {{ forceRefresh?: boolean }} [options]
   */
  async getCurrentUserContext({ forceRefresh = false } = {}) {
    const isCacheFresh =
      cachedContext && Date.now() - cachedContextAt < CONTEXT_CACHE_TTL_MS;
    if (isCacheFresh && !forceRefresh) {
      return cachedContext;
    }

    const session = await authRepository.getSession();
    if (!session?.user) {
      cachedContext = null;
      cachedContextAt = 0;
      return null;
    }

    let context = null;
    try {
      context = await authRepository.fetchMyContext();
    } catch (err) {
      cachedContext = null;
      cachedContextAt = 0;
      await authRepository.signOut().catch(() => {});
      throw err;
    }

    if (!context || !context.user_id || context.is_active === false) {
      cachedContext = null;
      cachedContextAt = 0;
      await authRepository.signOut().catch(() => {});
      return null;
    }

    cachedContext = context;
    cachedContextAt = Date.now();
    return context;
  },

  /**
   * Verifica que el usuario actual posea alguno de los roles permitidos y siga activo.
   * @param {string | string[]} allowedRoles
   * @param {{ forceRefresh?: boolean }} [options]
   */
  async requireRole(allowedRoles, { forceRefresh = false } = {}) {
    const allowedList = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];

    let context = null;
    try {
      context = await this.getCurrentUserContext({ forceRefresh });
    } catch (err) {
      throw new AppError(
        err?.message || 'Tu sesión no es válida o la cuenta fue desactivada.',
        'UNAUTHENTICATED',
        401
      );
    }

    if (!context || context.is_active === false) {
      throw new AppError(
        'Debes iniciar sesión con una cuenta activa para acceder a este panel.',
        'UNAUTHENTICATED',
        401
      );
    }

    if (!allowedList.includes(context.role)) {
      throw new AppError(
        'No tienes permiso para acceder a esta sección.',
        'FORBIDDEN_ROLE',
        403
      );
    }

    if (context.role !== ROLES.SUPERADMIN && !context.restaurant?.id) {
      throw new AppError(
        'No tienes un restaurante asignado a tu perfil.',
        'TENANT_MISSING',
        403
      );
    }

    return context;
  },

  /**
   * Indica si una ruta protegida puede ser accedida por un rol concreto.
   * @param {string} role
   * @param {string} pathname
   * @returns {boolean}
   */
  canRoleAccessRoute(role, pathname) {
    const allowed = PROTECTED_ROUTE_ROLES[pathname];
    if (!allowed) return true;
    return allowed.includes(role);
  },

  /**
   * Indica si el pathname corresponde a una ruta protegida por sesión y rol.
   * @param {string} pathname
   * @returns {boolean}
   */
  isProtectedRoute(pathname) {
    return Object.prototype.hasOwnProperty.call(PROTECTED_ROUTE_ROLES, pathname);
  },

  /**
   * Devuelve la ruta base correspondiente al rol del usuario autenticado.
   * @param {{ role?: string } | null} context
   * @returns {string}
   */
  resolveHomeRouteForContext(context) {
    switch (context?.role) {
      case ROLES.SUPERADMIN:
        return '/superadmin';
      case ROLES.RESTAURANT_ADMIN:
        return '/admin';
      case ROLES.SALON:
        return '/salon';
      case ROLES.KITCHEN:
        return '/cocina';
      case ROLES.TAKEAWAY:
        return '/pedidos-casa';
      default:
        return '/login';
    }
  },
};
