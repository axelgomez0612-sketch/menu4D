/**
 * =============================================================================
 * MENU3D · MANEJADOR DE ERRORES CENTRALIZADO
 * Capa: Utilidades (src/utils/error-handler.js)
 *
 * Normaliza errores de PostgreSQL/PostgREST, Supabase Auth, Storage y
 * validaciones de negocio sin filtrar detalles internos sensibles al usuario.
 * =============================================================================
 */

export class AppError extends Error {
  /**
   * @param {string} message Mensaje legible para el usuario final
   * @param {string} [code='APP_ERROR'] Código semántico interno
   * @param {number} [status=400] Código HTTP equivalente
   * @param {unknown} [cause=null] Error técnico subyacente
   */
  constructor(message, code = 'APP_ERROR', status = 400, cause = null) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.cause = cause;
  }
}

const PG_ERROR_MAP = Object.freeze({
  '23505': {
    code: 'DUPLICATE_RECORD',
    status: 409,
    message: 'Ya existe un registro con ese identificador o nombre.',
  },
  '23503': {
    code: 'FOREIGN_KEY_VIOLATION',
    status: 400,
    message: 'La referencia seleccionada (categoría o restaurante) no es válida.',
  },
  '23514': {
    code: 'CHECK_VIOLATION',
    status: 422,
    message:
      'Los datos no cumplen las reglas de validación (revisa formato de URLs, precios o que un plato Signature tenga modelo .glb).',
  },
  '42501': {
    code: 'FORBIDDEN_RLS',
    status: 403,
    message: 'No tienes permisos para realizar esta operación en este restaurante.',
  },
  PGRST116: {
    code: 'NOT_FOUND',
    status: 404,
    message: 'El recurso solicitado no existe o no está activo.',
  },
});

/**
 * Convierte cualquier error de Supabase o excepción nativa en un AppError seguro.
 * @param {unknown} err
 * @param {string} [fallbackMessage='Ocurrió un error inesperado. Intenta de nuevo.']
 * @returns {AppError}
 */
export function normalizeError(
  err,
  fallbackMessage = 'Ocurrió un error inesperado. Intenta de nuevo.'
) {
  if (err instanceof AppError) {
    return err;
  }

  if (err && typeof err === 'object') {
    const pgCode = 'code' in err && typeof err.code === 'string' ? err.code : '';
    const rawMsg =
      'message' in err && typeof err.message === 'string' ? err.message : '';

    if (pgCode && PG_ERROR_MAP[pgCode]) {
      const mapped = PG_ERROR_MAP[pgCode];
      // Si el trigger en Postgres emitió un mensaje explícito de autorización, lo respetamos:
      if (pgCode === '42501' && rawMsg.startsWith('No autorizado:')) {
        return new AppError(rawMsg, mapped.code, mapped.status, err);
      }
      return new AppError(mapped.message, mapped.code, mapped.status, err);
    }

    if (rawMsg.toLowerCase().includes('invalid login credentials')) {
      return new AppError(
        'Correo electrónico o contraseña incorrectos.',
        'AUTH_INVALID_CREDENTIALS',
        401,
        err
      );
    }

    if (rawMsg.toLowerCase().includes('jwt expired')) {
      return new AppError(
        'Tu sesión ha expirado. Por favor inicia sesión nuevamente.',
        'AUTH_SESSION_EXPIRED',
        401,
        err
      );
    }

    if (rawMsg) {
      return new AppError(rawMsg, pgCode || 'SUPABASE_ERROR', 400, err);
    }
  }

  return new AppError(fallbackMessage, 'UNKNOWN_ERROR', 500, err);
}

