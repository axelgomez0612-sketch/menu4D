/**
 * =============================================================================
 * MENU3D · VALIDADOR DE MAGIC BYTES PARA ARCHIVOS 3D E IMÁGENES
 * Capa: Utilidades (src/utils/magic-bytes.js)
 *
 * Verifica a nivel binario (ArrayBuffer + DataView) las cabeceras de los
 * archivos antes de enviarlos a Supabase Storage, bloqueando ejecutables,
 * scripts HTML/SVG o archivos corruptos renombrados como .glb, .usdz o .webp.
 * =============================================================================
 */

import { FILE_LIMITS, MAGIC_BYTES } from '../config/constants.js';
import { AppError } from './error-handler.js';

/**
 * Lee los primeros N bytes de un File o Blob como ArrayBuffer.
 * @param {Blob} file
 * @param {number} byteCount
 * @returns {Promise<DataView>}
 */
async function readHeaderView(file, byteCount) {
  const slice = file.slice(0, byteCount);
  const buffer = await slice.arrayBuffer();
  return new DataView(buffer);
}

/**
 * Convierte un número de 32 bits en su representación hexadecimal 0xXXXXXXXX.
 * @param {number} n
 * @returns {string}
 */
function toHex32(n) {
  return `0x${(n >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Valida de forma estricta un archivo .glb (Binary glTF 2.0):
 *  1. Extensión .glb y tamaño <= 5 MB.
 *  2. Magic Bytes [0..3] == 0x46546C67 ('glTF' en Little-Endian).
 *  3. Versión [4..7] == 2 (glTF 2.0).
 *  4. Longitud declarada en cabecera [8..11] coincide con file.size.
 *  5. Tipo del primer chunk [16..19] == 0x4E4F534A ('JSON').
 *
 * @param {File} file
 * @returns {Promise<{ valid: true, format: 'glb', version: number, byteLength: number, magicHex: string }>}
 */
export async function verifyGlbMagicBytes(file) {
  if (!(file instanceof Blob)) {
    throw new AppError('No se proporcionó un archivo .glb válido.', 'INVALID_FILE', 400);
  }

  const fileName = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  if (!fileName.endsWith('.glb')) {
    throw new AppError(
      'El archivo para Android/Web debe tener extensión .glb.',
      'INVALID_GLB_EXTENSION',
      422
    );
  }

  if (file.size < FILE_LIMITS.MIN_MODEL_BYTES) {
    throw new AppError('El archivo .glb está vacío o truncado.', 'GLB_TOO_SMALL', 422);
  }

  if (file.size > FILE_LIMITS.MAX_MODEL_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new AppError(
      `El modelo .glb pesa ${sizeMb} MB y supera el límite máximo permitido de 5.00 MB.`,
      'GLB_SIZE_EXCEEDED',
      413
    );
  }

  // Cabecera glTF binaria (12 bytes) + cabecera del primer chunk (8 bytes) = 20 bytes
  const view = await readHeaderView(file, 20);
  if (view.byteLength < 20) {
    throw new AppError('Cabecera binaria .glb incompleta.', 'GLB_HEADER_SHORT', 422);
  }

  const magic = view.getUint32(0, true); // Little-Endian
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  const firstChunkLength = view.getUint32(12, true);
  const firstChunkType = view.getUint32(16, true);

  if (magic !== MAGIC_BYTES.GLB_MAGIC_LE) {
    throw new AppError(
      `Firma binaria inválida (${toHex32(magic)}). Se esperaba cabecera glTF (0x46546C67). Archivo rechazado por seguridad.`,
      'GLB_INVALID_MAGIC',
      422
    );
  }

  if (version !== MAGIC_BYTES.GLB_VERSION_2) {
    throw new AppError(
      `Versión glTF no soportada (v${version}). Se requiere glTF 2.0.`,
      'GLB_UNSUPPORTED_VERSION',
      422
    );
  }

  if (declaredLength !== file.size) {
    throw new AppError(
      'El tamaño interno declarado en la cabecera .glb no coincide con el tamaño real del archivo.',
      'GLB_LENGTH_MISMATCH',
      422
    );
  }

  if (firstChunkType !== MAGIC_BYTES.GLB_CHUNK_JSON_LE || firstChunkLength === 0) {
    throw new AppError(
      'El archivo .glb no contiene un bloque JSON de escena válido en su primer chunk.',
      'GLB_INVALID_JSON_CHUNK',
      422
    );
  }

  return {
    valid: true,
    format: 'glb',
    version,
    byteLength: file.size,
    magicHex: toHex32(magic),
  };
}

/**
 * Valida un archivo .usdz (Universal Scene Description ejecutado por iOS Quick Look):
 *  1. Extensión .usdz y tamaño <= 5 MB.
 *  2. Cabecera ZIP Local File Header (0x04034B50 / 'PK\x03\x04').
 *  3. Compresión == 0 (especificación USDZ exige archivos sin comprimir dentro del paquete).
 *  4. Primer archivo empaquetado con extensión .usdc, .usda o .usd.
 *
 * @param {File} file
 * @returns {Promise<{ valid: true, format: 'usdz', byteLength: number, magicHex: string, entryName: string }>}
 */
export async function verifyUsdzMagicBytes(file) {
  if (!(file instanceof Blob)) {
    throw new AppError('No se proporcionó un archivo .usdz válido.', 'INVALID_FILE', 400);
  }

  const fileName = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  if (!fileName.endsWith('.usdz')) {
    throw new AppError(
      'El archivo para iOS AR Quick Look debe tener extensión .usdz.',
      'INVALID_USDZ_EXTENSION',
      422
    );
  }

  if (file.size < FILE_LIMITS.MIN_MODEL_BYTES) {
    throw new AppError('El archivo .usdz está vacío o truncado.', 'USDZ_TOO_SMALL', 422);
  }

  if (file.size > FILE_LIMITS.MAX_MODEL_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new AppError(
      `El modelo .usdz pesa ${sizeMb} MB y supera el límite máximo permitido de 5.00 MB.`,
      'USDZ_SIZE_EXCEEDED',
      413
    );
  }

  const view = await readHeaderView(file, 128);
  if (view.byteLength < 30) {
    throw new AppError('Cabecera binaria .usdz incompleta.', 'USDZ_HEADER_SHORT', 422);
  }

  const magic = view.getUint32(0, true);
  if (magic !== MAGIC_BYTES.USDZ_ZIP_MAGIC_LE) {
    throw new AppError(
      `Firma binaria inválida (${toHex32(magic)}). Un paquete .usdz válido debe iniciar con cabecera PK (0x04034B50).`,
      'USDZ_INVALID_MAGIC',
      422
    );
  }

  const compressionMethod = view.getUint16(8, true);
  if (compressionMethod !== 0) {
    throw new AppError(
      'El archivo .usdz utiliza compresión ZIP interna no permitida por Apple AR Quick Look (debe ser store/uncompressed).',
      'USDZ_COMPRESSED_NOT_ALLOWED',
      422
    );
  }

  const nameLen = Math.min(view.getUint16(26, true), view.byteLength - 30);
  const nameBytes = new Uint8Array(view.buffer, 30, nameLen);
  const entryName = new TextDecoder('utf-8').decode(nameBytes).toLowerCase();

  if (
    !entryName.endsWith('.usdc') &&
    !entryName.endsWith('.usda') &&
    !entryName.endsWith('.usd')
  ) {
    throw new AppError(
      'El contenedor .usdz no inicia con una escena USD válida (.usdc / .usda).',
      'USDZ_INVALID_ROOT_ENTRY',
      422
    );
  }

  return {
    valid: true,
    format: 'usdz',
    byteLength: file.size,
    magicHex: toHex32(magic),
    entryName,
  };
}

/**
 * Valida una imagen 2D en formato WebP:
 *  1. Extensión .webp y tamaño <= 2 MB.
 *  2. Bytes [0..3] == 'RIFF' (0x52494646) y bytes [8..11] == 'WEBP' (0x57454250).
 *
 * @param {File} file
 * @returns {Promise<{ valid: true, format: 'webp', byteLength: number }>}
 */
export async function verifyWebpMagicBytes(file) {
  if (!(file instanceof Blob)) {
    throw new AppError('Selecciona una imagen WebP válida.', 'INVALID_IMAGE', 400);
  }

  const fileName = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  if (!fileName.endsWith('.webp')) {
    throw new AppError(
      'Las fotografías del menú deben estar optimizadas en formato .webp.',
      'INVALID_WEBP_EXTENSION',
      422
    );
  }

  if (file.size < FILE_LIMITS.MIN_IMAGE_BYTES) {
    throw new AppError('El archivo .webp está vacío o dañado.', 'WEBP_TOO_SMALL', 422);
  }

  if (file.size > FILE_LIMITS.MAX_IMAGE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new AppError(
      `La imagen pesa ${sizeMb} MB y supera el límite máximo de 2.00 MB.`,
      'WEBP_SIZE_EXCEEDED',
      413
    );
  }

  const view = await readHeaderView(file, 16);
  const riff = view.getUint32(0, false); // Big-Endian
  const webp = view.getUint32(8, false);

  if (riff !== MAGIC_BYTES.WEBP_RIFF_BE || webp !== MAGIC_BYTES.WEBP_FOURCC_BE) {
    throw new AppError(
      'El archivo no tiene una firma binaria RIFF/WEBP auténtica.',
      'WEBP_INVALID_MAGIC',
      422
    );
  }

  return {
    valid: true,
    format: 'webp',
    byteLength: file.size,
  };
}

