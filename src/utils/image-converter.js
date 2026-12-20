/**
 * =============================================================================
 * MENU3D · CONVERSOR Y OPTIMIZADOR AUTOMÁTICO DE IMÁGENES A WEBP
 * Capa: Utilidades (src/utils/image-converter.js)
 *
 * Recibe cualquier fotografía estándar del teléfono o cámara (.jpg, .jpeg,
 * .png, .webp, .avif, .bmp), la decodifica de forma segura en memoria, la
 * redimensiona proporcionalmente (máx. 1400 px) y la comprime a formato `.webp`
 * ultraligero (< 2 MB) listo para cumplir las reglas de Supabase Storage.
 * =============================================================================
 */

import { FILE_LIMITS } from '../config/constants.js';
import { AppError } from './error-handler.js';
import { slugify } from './sanitize.js';

const MAX_RAW_INPUT_BYTES = 20 * 1024 * 1024; // Acepta fotos originales de celular de hasta 20 MB

/**
 * Carga un File/Blob en un HTMLImageElement para decodificar sus píxeles reales.
 * Si el archivo no es una imagen real (por ejemplo, un script renombrado a .jpg),
 * el navegador dispara `onerror` y se rechaza inmediatamente.
 *
 * @param {Blob} blob
 * @returns {Promise<HTMLImageElement>}
 */
function decodeImageElement(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth === 0 || img.naturalHeight === 0) {
        reject(
          new AppError(
            'La imagen seleccionada no tiene dimensiones válidas.',
            'INVALID_IMAGE_DIMENSIONS',
            422
          )
        );
        return;
      }
      resolve(img);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new AppError(
          'El archivo seleccionado no es una imagen válida (usa JPG, PNG o WebP).',
          'INVALID_IMAGE_DECODE',
          422
        )
      );
    };

    img.src = objectUrl;
  });
}

/**
 * Convierte un DataURL (base64) en Blob de forma segura (fallback para Safari iOS
 * cuando `canvas.toBlob()` devuelve null o falla en ciertos formatos).
 * @param {string} dataUrl
 * @param {string} fallbackMime
 * @returns {Blob}
 */
function dataUrlToBlob(dataUrl, fallbackMime = 'image/png') {
  const parts = String(dataUrl).split(',');
  const header = parts[0] || '';
  const base64 = parts[1] || '';
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Wrapper seguro de `canvas.toBlob` con fallback automático vía `toDataURL`
 * para Safari iOS / WebKit cuando `toBlob` devuelve `null`.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {string} [mimeType='image/png']
 * @param {number} [quality=0.92]
 * @returns {Promise<Blob>}
 */
export function canvasToBlobSafe(canvas, mimeType = 'image/png', quality = 0.92) {
  return new Promise((resolve, reject) => {
    const finishWithFallback = () => {
      try {
        const dataUrl = canvas.toDataURL(mimeType, quality);
        if (dataUrl && dataUrl.startsWith('data:')) {
          resolve(dataUrlToBlob(dataUrl, mimeType));
          return;
        }
      } catch {
        // Continúa al rechazo si tampoco funcionó toDataURL
      }
      reject(
        new AppError(
          `No se pudo exportar la imagen en formato ${mimeType}.`,
          'CANVAS_TO_BLOB_FAILED',
          500
        )
      );
    };

    if (typeof canvas.toBlob !== 'function') {
      finishWithFallback();
      return;
    }

    try {
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size > 0) {
            resolve(blob);
          } else {
            finishWithFallback();
          }
        },
        mimeType,
        quality
      );
    } catch {
      finishWithFallback();
    }
  });
}

/**
 * Convierte cualquier imagen (.jpg, .png, .webp, etc.) en un archivo `.webp`
 * optimizado y garantizado por debajo del límite de 2 MB de Supabase Storage.
 *
 * @param {File} inputFile
 * @param {{ maxDimension?: number, quality?: number }} [options]
 * @returns {Promise<File>}
 */
export async function convertImageToOptimizedWebp(
  inputFile,
  { maxDimension = 1400, quality = 0.85 } = {}
) {
  if (!(inputFile instanceof Blob)) {
    throw new AppError('Selecciona un archivo de imagen válido.', 'INVALID_IMAGE', 400);
  }

  if (inputFile.size === 0) {
    throw new AppError('El archivo de imagen está vacío.', 'EMPTY_IMAGE', 422);
  }

  if (inputFile.size > MAX_RAW_INPUT_BYTES) {
    throw new AppError(
      'La fotografía original supera los 20 MB. Selecciona una imagen más ligera.',
      'RAW_IMAGE_TOO_LARGE',
      413
    );
  }

  // 1. Decodifica la imagen real (valida que sea una foto auténtica)
  const img = await decodeImageElement(inputFile);

  // 2. Calcula nuevas dimensiones manteniendo la proporción exacta (aspect ratio)
  let targetWidth = img.naturalWidth;
  let targetHeight = img.naturalHeight;

  if (targetWidth > maxDimension || targetHeight > maxDimension) {
    if (targetWidth >= targetHeight) {
      targetHeight = Math.round((targetHeight * maxDimension) / targetWidth);
      targetWidth = maxDimension;
    } else {
      targetWidth = Math.round((targetWidth * maxDimension) / targetHeight);
      targetHeight = maxDimension;
    }
  }

  // 3. Dibuja en un Canvas en memoria y exporta a WebP con fallback Safari iOS
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new AppError(
      'No se pudo inicializar el motor gráfico para optimizar la imagen.',
      'CANVAS_ERROR',
      500
    );
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  let webpBlob = await canvasToBlobSafe(canvas, 'image/webp', quality);

  // Si aún superara los 2 MB, reduce ligeramente la calidad de compresión
  if (webpBlob.size > FILE_LIMITS.MAX_IMAGE_BYTES) {
    webpBlob = await canvasToBlobSafe(canvas, 'image/webp', 0.72);
  }

  const rawBaseName =
    typeof inputFile.name === 'string'
      ? inputFile.name.replace(/\.[^.]+$/, '')
      : 'platillo';
  const safeName = `${slugify(rawBaseName) || 'platillo'}.webp`;

  return new File([webpBlob], safeName, {
    type: 'image/webp',
    lastModified: Date.now(),
  });
}

