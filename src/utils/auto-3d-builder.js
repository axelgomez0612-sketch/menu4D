/**
 * =============================================================================
 * MENU3D · MOTOR DE ESTUDIO 360° SIN FONDO Y EMPAQUETADO MULTI-ÁNGULO v9
 * Capa: Utilidades (src/utils/auto-3d-builder.js)
 *
 * Características principales v9:
 *   1. Detección Automática del Plato/Vaso y Eliminación Total del Fondo:
 *      Detecta únicamente el objeto central (plato, comida o vaso) y convierte
 *      todo el fondo exterior (paredes, mesas oscuras, luces, cajas o fondos
 *      blancos) en 100% transparente (`alpha = 0`) sin deformar la foto en un
 *      cilindro ni alterar sus ingredientes, bordes ni proporciones reales.
 *   2. Centrado y Escala Consistente entre Ángulos:
 *      Una vez eliminado el fondo, encuadra automáticamente el objeto sobre un
 *      lienzo transparente de alta definición para que al girar 360° entre
 *      Frente, Lado, Detrás y Arriba el movimiento sea fluido y centrado.
 *   3. Contenedor `.glb` Híbrido (360° Transparente + WebAR):
 *      Guarda dentro del archivo `.glb` (glTF 2.0 estándar) las vistas
 *      recortadas en `.webp` transparente (`menu3dStudioV9`) junto con la malla
 *      para proyección AR en mesas.
 * =============================================================================
 */

import { FILE_LIMITS } from '../config/constants.js';
import { canvasToBlobSafe } from './image-converter.js';
import { slugify } from './sanitize.js';

const GLB_TEXTURE_MAX_DIM = 512;

const ANGLE_META = [
  { key: 'front', slot: 0, label: '1. Vista de Frente (0°)' },
  { key: 'top', slot: 1, label: '2. Vista desde Arriba (Cenital)' },
  { key: 'side', slot: 2, label: '3. Vista de Lado (Perfil 90°)' },
  { key: 'back', slot: 3, label: '4. Vista por Detrás (180°)' },
];

/**
 * Decodifica un Blob/File de imagen en un elemento HTMLImageElement.
 * @param {Blob} blob
 * @returns {Promise<HTMLImageElement>}
 */
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer una de las fotografías seleccionadas.'));
    };
    img.src = url;
  });
}

/**
 * Filtro de nitidez fotográfica sutil (Unsharp Mask 3x3).
 */
function applySubtleNaturalSharpen(data, width, height, amount = 0.28) {
  const src = new Uint8ClampedArray(data);
  const w4 = width * 4;

  for (let y = 1; y < height - 1; y += 1) {
    const rowOffset = y * w4;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = rowOffset + x * 4;
      if (src[idx + 3] < 32) continue;
      for (let c = 0; c < 3; c += 1) {
        const center = src[idx + c];
        const neighbors =
          (src[idx - 4 + c] +
            src[idx + 4 + c] +
            src[idx - w4 + c] +
            src[idx + w4 + c]) *
          0.25;
        const sharpened = center + (center - neighbors) * amount;
        data[idx + c] =
          sharpened < 0 ? 0 : sharpened > 255 ? 255 : Math.round(sharpened);
      }
    }
  }
}

function rgbToBin(r, g, b) {
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
}

function smoothHistogram3D(grid) {
  const out = new Float32Array(32768);
  for (let r = 0; r < 32; r += 1) {
    for (let g = 0; g < 32; g += 1) {
      for (let b = 0; b < 32; b += 1) {
        let sum = 0;
        let count = 0;
        for (let dr = -1; dr <= 1; dr += 1) {
          const nr = r + dr;
          if (nr < 0 || nr >= 32) continue;
          for (let dg = -1; dg <= 1; dg += 1) {
            const ng = g + dg;
            if (ng < 0 || ng >= 32) continue;
            for (let db = -1; db <= 1; db += 1) {
              const nb = b + db;
              if (nb < 0 || nb >= 32) continue;
              const weight = dr === 0 && dg === 0 && db === 0 ? 4 : 1;
              sum += grid[(nr << 10) | (ng << 5) | nb] * weight;
              count += weight;
            }
          }
        }
        out[(r << 10) | (g << 5) | b] = sum / count;
      }
    }
  }
  return out;
}

/**
 * Detecta automáticamente el plato, comida o vaso en la fotografía y elimina
 * TODO el fondo (ya sea fondo blanco/estudio o una habitación/mesa real con
 * luces y objetos), devolviendo la imagen 2D intacta con fondo 100% transparente.
 *
 * @param {HTMLImageElement} img
 * @param {{ maxDim?: number }} [options]
 * @returns {Promise<{
 *   webpBlob: Blob,
 *   cardWebpBlob: Blob,
 *   bytes: Uint8Array,
 *   dataUrl: string,
 *   width: number,
 *   height: number,
 *   aspectRatio: number
 * }>}
 */
export async function prepareAuthenticAnglePhoto(img, { maxDim = 960 } = {}) {
  const workSize = 768;
  const pad = 14;
  const innerSize = workSize - pad * 2;

  const natW = img.naturalWidth || innerSize;
  const natH = img.naturalHeight || innerSize;
  const scale = Math.min(innerSize / natW, innerSize / natH);
  const drawW = Math.max(32, Math.round(natW * scale));
  const drawH = Math.max(32, Math.round(natH * scale));
  const dx = Math.round((workSize - drawW) * 0.5);
  const dy = Math.round((workSize - drawH) * 0.5);

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workSize;
  workCanvas.height = workSize;
  const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

  // Limpiamos en transparente y dibujamos la foto centrada
  workCtx.clearRect(0, 0, workSize, workSize);
  workCtx.drawImage(img, 0, 0, natW, natH, dx, dy, drawW, drawH);

  const imgData = workCtx.getImageData(0, 0, workSize, workSize);
  const data = imgData.data;

  applySubtleNaturalSharpen(data, workSize, workSize, 0.28);
  const cleanRgb = new Uint8ClampedArray(data);

  const imgLeft = Math.max(0, dx + 1);
  const imgRight = Math.min(workSize - 1, dx + drawW - 2);
  const imgTop = Math.max(0, dy + 1);
  const imgBottom = Math.min(workSize - 1, dy + drawH - 2);

  // ===========================================================================
  // 1. ANALIZAR COLUMNA CENTRAL (SPINE) vs. MARCO EXTERIOR DE LA FOTO
  // ===========================================================================
  const rawBgHist = new Float32Array(32768);
  const rawSpineHist = new Float32Array(32768);
  let bgSamples = 0;
  let spineSamples = 0;

  const half = workSize * 0.5;
  const marginX = Math.max(8, Math.floor(drawW * 0.12));
  const marginY = Math.max(8, Math.floor(drawH * 0.11));
  const spineHalfW = Math.max(14, drawW * 0.13);
  const spineTop = imgTop + Math.floor(drawH * 0.24);
  const spineBot = imgBottom - Math.floor(drawH * 0.24);

  let whiteBorderPixels = 0;
  let transparentBorderPixels = 0;
  let totalBorderPixels = 0;

  for (let y = imgTop; y <= imgBottom; y += 2) {
    for (let x = imgLeft; x <= imgRight; x += 2) {
      const o = (y * workSize + x) * 4;
      const r = cleanRgb[o];
      const g = cleanRgb[o + 1];
      const b = cleanRgb[o + 2];
      const a = cleanRgb[o + 3];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      const bin = rgbToBin(r, g, b);

      const isBorder =
        x <= imgLeft + 4 ||
        x >= imgRight - 4 ||
        y <= imgTop + 4 ||
        y >= imgBottom - 4;

      if (isBorder) {
        totalBorderPixels += 1;
        if (a < 40) {
          transparentBorderPixels += 1;
        } else if (minC >= 205 && sat <= 30) {
          whiteBorderPixels += 1;
        }
      }

      if (
        x < imgLeft + marginX ||
        x > imgRight - marginX ||
        y < imgTop + marginY ||
        y > imgBottom - marginY
      ) {
        if (a >= 40) {
          rawBgHist[bin] += 1;
          bgSamples += 1;
        }
      }

      if (
        Math.abs(x - half) <= spineHalfW &&
        y >= spineTop &&
        y <= spineBot &&
        a >= 120 &&
        !(minC > 220 && sat < 22)
      ) {
        rawSpineHist[bin] += 1;
        spineSamples += 1;
      }
    }
  }

  const isLightStudioBg =
    totalBorderPixels > 0 &&
    (whiteBorderPixels + transparentBorderPixels) / totalBorderPixels >= 0.52;

  if (bgSamples > 0) {
    for (let i = 0; i < 32768; i += 1) rawBgHist[i] /= bgSamples;
  }
  if (spineSamples > 0) {
    for (let i = 0; i < 32768; i += 1) rawSpineHist[i] /= spineSamples;
  }

  const bgHist = smoothHistogram3D(rawBgHist);
  const spineHist = smoothHistogram3D(rawSpineHist);

  const spineProb = new Float32Array(workSize * workSize);
  for (let i = 0; i < workSize * workSize; i += 1) {
    const o = i * 4;
    if (cleanRgb[o + 3] < 40) {
      spineProb[i] = 0;
      continue;
    }
    const bin = rgbToBin(cleanRgb[o], cleanRgb[o + 1], cleanRgb[o + 2]);
    const pFg = spineHist[bin];
    const pBg = bgHist[bin];
    spineProb[i] = pFg / (pFg + pBg * 2.6 + 1e-6);
  }

  // ===========================================================================
  // 2. FLOOD-FILL DESDE EL EXTERIOR PARA MARCAR FONDO (`isBg = 1`)
  // ===========================================================================
  const isBg = new Uint8Array(workSize * workSize);
  const queue = new Int32Array(workSize * workSize);
  let qHead = 0;
  let qTail = 0;

  const seedR = new Uint8Array(workSize * workSize);
  const seedG = new Uint8Array(workSize * workSize);
  const seedB = new Uint8Array(workSize * workSize);

  function enqueueBg(x, y) {
    if (x < 0 || x >= workSize || y < 0 || y >= workSize) return;
    const idx = y * workSize + x;
    if (isBg[idx]) return;
    const o = idx * 4;
    isBg[idx] = 1;
    seedR[idx] = cleanRgb[o];
    seedG[idx] = cleanRgb[o + 1];
    seedB[idx] = cleanRgb[o + 2];
    queue[qTail++] = idx;
  }

  // Todo el margen exterior al rectángulo dibujado es fondo
  for (let y = 0; y < workSize; y += 1) {
    for (let x = 0; x < workSize; x += 1) {
      if (x <= imgLeft || x >= imgRight || y <= imgTop || y >= imgBottom) {
        enqueueBg(x, y);
      } else if (
        !isLightStudioBg &&
        (x < imgLeft + marginX ||
          x > imgRight - marginX ||
          y < imgTop + marginY ||
          y > imgBottom - marginY) &&
        spineProb[y * workSize + x] < 0.5
      ) {
        enqueueBg(x, y);
      }
    }
  }

  function tryFloodBg(currIdx, nx, ny) {
    if (nx < 0 || nx >= workSize || ny < 0 || ny >= workSize) return;
    const nIdx = ny * workSize + nx;
    if (isBg[nIdx]) return;

    const cO = currIdx * 4;
    const nO = nIdx * 4;
    const r = cleanRgb[nO];
    const g = cleanRgb[nO + 1];
    const b = cleanRgb[nO + 2];
    const a = cleanRgb[nO + 3];

    if (a < 45) {
      isBg[nIdx] = 1;
      queue[qTail++] = nIdx;
      return;
    }

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;

    // Fondo blanco/claro o sombra gris neutra de piso
    if (minC >= 205 && sat <= 32) {
      isBg[nIdx] = 1;
      seedR[nIdx] = r;
      seedG[nIdx] = g;
      seedB[nIdx] = b;
      queue[qTail++] = nIdx;
      return;
    }
    if (minC >= 132 && sat <= 20 && Math.abs(r - b) <= 16) {
      isBg[nIdx] = 1;
      seedR[nIdx] = r;
      seedG[nIdx] = g;
      seedB[nIdx] = b;
      queue[qTail++] = nIdx;
      return;
    }

    if (!isLightStudioBg) {
      const drStep = r - cleanRgb[cO];
      const dgStep = g - cleanRgb[cO + 1];
      const dbStep = b - cleanRgb[cO + 2];
      const stepDistSq = drStep * drStep + dgStep * dgStep + dbStep * dbStep;

      const drSeed = r - seedR[currIdx];
      const dgSeed = g - seedG[currIdx];
      const dbSeed = b - seedB[currIdx];
      const seedDistSq = drSeed * drSeed + dgSeed * dgSeed + dbSeed * dbSeed;

      const prob = spineProb[nIdx];
      if (
        (stepDistSq <= 34 * 34 && seedDistSq <= 64 * 64 && prob < 0.65) ||
        (prob < 0.42 && stepDistSq <= 54 * 54)
      ) {
        isBg[nIdx] = 1;
        seedR[nIdx] = (seedR[currIdx] * 3 + r) >> 2;
        seedG[nIdx] = (seedG[currIdx] * 3 + g) >> 2;
        seedB[nIdx] = (seedB[currIdx] * 3 + b) >> 2;
        queue[qTail++] = nIdx;
      }
    }
  }

  while (qHead < qTail) {
    const curr = queue[qHead++];
    const cx = curr % workSize;
    const cy = (curr - cx) / workSize;
    tryFloodBg(curr, cx - 1, cy);
    tryFloodBg(curr, cx + 1, cy);
    tryFloodBg(curr, cx, cy - 1);
    tryFloodBg(curr, cx, cy + 1);
  }

  // ===========================================================================
  // 3. AISLAR LA COMPONENTE CONEXA CENTRAL (EL PLATO, HAMBURGUESA O VASO)
  // ===========================================================================
  const isMainObject = new Uint8Array(workSize * workSize);
  let fgHead = 0;
  let fgTail = 0;
  const center = Math.floor(workSize * 0.5);
  const seedRx = Math.floor(drawW * 0.16);
  const seedRy = Math.floor(drawH * 0.22);

  for (let y = center - seedRy; y <= center + seedRy; y += 1) {
    for (let x = center - seedRx; x <= center + seedRx; x += 1) {
      if (x < 0 || x >= workSize || y < 0 || y >= workSize) continue;
      const idx = y * workSize + x;
      if (!isBg[idx] && !isMainObject[idx] && spineProb[idx] >= 0.35) {
        isMainObject[idx] = 1;
        queue[fgTail++] = idx;
      }
    }
  }

  if (fgTail === 0) {
    for (let y = center - seedRy; y <= center + seedRy; y += 1) {
      for (let x = center - seedRx; x <= center + seedRx; x += 1) {
        if (x < 0 || x >= workSize || y < 0 || y >= workSize) continue;
        const idx = y * workSize + x;
        if (!isBg[idx] && !isMainObject[idx]) {
          isMainObject[idx] = 1;
          queue[fgTail++] = idx;
        }
      }
    }
  }

  function tryGrowObject(currIdx, nx, ny) {
    if (nx < 0 || nx >= workSize || ny < 0 || ny >= workSize) return;
    const nIdx = ny * workSize + nx;
    if (isBg[nIdx] || isMainObject[nIdx]) return;

    if (isLightStudioBg) {
      isMainObject[nIdx] = 1;
      queue[fgTail++] = nIdx;
      return;
    }

    const cO = currIdx * 4;
    const nO = nIdx * 4;
    const dr = cleanRgb[nO] - cleanRgb[cO];
    const dg = cleanRgb[nO + 1] - cleanRgb[cO + 1];
    const db = cleanRgb[nO + 2] - cleanRgb[cO + 2];
    const stepSq = dr * dr + dg * dg + db * db;

    const bin = rgbToBin(cleanRgb[nO], cleanRgb[nO + 1], cleanRgb[nO + 2]);
    const inSpinePalette = spineHist[bin] > 0.00022 && spineProb[nIdx] >= 0.48;

    if (inSpinePalette || (stepSq <= 24 * 24 && spineProb[nIdx] >= 0.52)) {
      isMainObject[nIdx] = 1;
      queue[fgTail++] = nIdx;
    }
  }

  while (fgHead < fgTail) {
    const curr = queue[fgHead++];
    const cx = curr % workSize;
    const cy = (curr - cx) / workSize;
    tryGrowObject(curr, cx - 1, cy);
    tryGrowObject(curr, cx + 1, cy);
    tryGrowObject(curr, cx, cy - 1);
    tryGrowObject(curr, cx, cy + 1);
  }

  // Rellenar brillos/semillas internos rodeados por el objeto
  const isExteriorBg = new Uint8Array(workSize * workSize);
  let extHead = 0;
  let extTail = 0;

  for (let i = 0; i < workSize; i += 1) {
    const top = i;
    const bot = (workSize - 1) * workSize + i;
    const left = i * workSize;
    const right = i * workSize + (workSize - 1);
    if (!isMainObject[top] && !isExteriorBg[top]) {
      isExteriorBg[top] = 1;
      queue[extTail++] = top;
    }
    if (!isMainObject[bot] && !isExteriorBg[bot]) {
      isExteriorBg[bot] = 1;
      queue[extTail++] = bot;
    }
    if (!isMainObject[left] && !isExteriorBg[left]) {
      isExteriorBg[left] = 1;
      queue[extTail++] = left;
    }
    if (!isMainObject[right] && !isExteriorBg[right]) {
      isExteriorBg[right] = 1;
      queue[extTail++] = right;
    }
  }

  while (extHead < extTail) {
    const curr = queue[extHead++];
    const cx = curr % workSize;
    const cy = (curr - cx) / workSize;

    if (cx > 0 && !isMainObject[curr - 1] && !isExteriorBg[curr - 1]) {
      isExteriorBg[curr - 1] = 1;
      queue[extTail++] = curr - 1;
    }
    if (cx < workSize - 1 && !isMainObject[curr + 1] && !isExteriorBg[curr + 1]) {
      isExteriorBg[curr + 1] = 1;
      queue[extTail++] = curr + 1;
    }
    if (cy > 0 && !isMainObject[curr - workSize] && !isExteriorBg[curr - workSize]) {
      isExteriorBg[curr - workSize] = 1;
      queue[extTail++] = curr - workSize;
    }
    if (
      cy < workSize - 1 &&
      !isMainObject[curr + workSize] &&
      !isExteriorBg[curr + workSize]
    ) {
      isExteriorBg[curr + workSize] = 1;
      queue[extTail++] = curr + workSize;
    }
  }

  for (let i = 0; i < workSize * workSize; i += 1) {
    isBg[i] = isExteriorBg[i];
  }

  // ===========================================================================
  // 4. RAYCASTING DESDE EL CENTRO HACIA AFUERA EN FOTOS CON FONDO DE HABITACIÓN
  // (Corta cualquier franja de pared/mesa pegada al borde del vaso o plato)
  // ===========================================================================
  if (!isLightStudioBg) {
    for (let y = 0; y < workSize; y += 1) {
      const rowOff = y * workSize;
      const midX = Math.floor(workSize * 0.5);

      let cR = 0;
      let cG = 0;
      let cB = 0;
      let cCount = 0;
      const sampleSpan = Math.floor(workSize * 0.07);
      for (let x = midX - sampleSpan; x <= midX + sampleSpan; x += 2) {
        if (!isBg[rowOff + x]) {
          const o = (rowOff + x) * 4;
          cR += cleanRgb[o];
          cG += cleanRgb[o + 1];
          cB += cleanRgb[o + 2];
          cCount += 1;
        }
      }

      if (cCount === 0) continue;
      cR /= cCount;
      cG /= cCount;
      cB /= cCount;

      let validLeft = midX;
      let badStreakL = 0;

      for (let x = midX; x >= 0; x -= 1) {
        const idx = rowOff + x;
        if (isBg[idx]) {
          badStreakL += 1;
          if (badStreakL >= 2) break;
          continue;
        }
        const o = idx * 4;
        const pr = cleanRgb[o];
        const pg = cleanRgb[o + 1];
        const pb = cleanRgb[o + 2];
        const distCenterSq =
          (pr - cR) * (pr - cR) + (pg - cG) * (pg - cG) + (pb - cB) * (pb - cB);

        const isForeignFlange =
          distCenterSq > 66 * 66 && spineProb[idx] < 0.56;

        if (isForeignFlange) {
          badStreakL += 1;
          if (badStreakL >= 2) break;
        } else {
          badStreakL = 0;
          validLeft = x;
        }
      }

      let validRight = midX;
      let badStreakR = 0;

      for (let x = midX; x < workSize; x += 1) {
        const idx = rowOff + x;
        if (isBg[idx]) {
          badStreakR += 1;
          if (badStreakR >= 2) break;
          continue;
        }
        const o = idx * 4;
        const pr = cleanRgb[o];
        const pg = cleanRgb[o + 1];
        const pb = cleanRgb[o + 2];
        const distCenterSq =
          (pr - cR) * (pr - cR) + (pg - cG) * (pg - cG) + (pb - cB) * (pb - cB);

        const isForeignFlange =
          distCenterSq > 66 * 66 && spineProb[idx] < 0.56;

        if (isForeignFlange) {
          badStreakR += 1;
          if (badStreakR >= 2) break;
        } else {
          badStreakR = 0;
          validRight = x;
        }
      }

      for (let x = 0; x < validLeft; x += 1) {
        isBg[rowOff + x] = 1;
      }
      for (let x = validRight + 1; x < workSize; x += 1) {
        isBg[rowOff + x] = 1;
      }
    }
  }

  // ===========================================================================
  // 5. APLICAR MÁSCARA TRANSPARENTE CON BORDE ANTIALIASING Y ENCUADRAR EL OBJETO
  // ===========================================================================
  let minX = workSize;
  let maxX = 0;
  let minY = workSize;
  let maxY = 0;
  let fgCount = 0;

  for (let y = 0; y < workSize; y += 1) {
    let rowFg = 0;
    for (let x = 0; x < workSize; x += 1) {
      if (!isBg[y * workSize + x]) rowFg += 1;
    }
    if (rowFg < 5) {
      for (let x = 0; x < workSize; x += 1) {
        isBg[y * workSize + x] = 1;
      }
      continue;
    }
    for (let x = 0; x < workSize; x += 1) {
      if (!isBg[y * workSize + x]) {
        fgCount += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Si por algún motivo extremo la foto entera era textura del plato, conservamos el área central
  if (fgCount < workSize * workSize * 0.025 || maxX <= minX || maxY <= minY) {
    minX = imgLeft;
    maxX = imgRight;
    minY = imgTop;
    maxY = imgBottom;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        isBg[y * workSize + x] = 0;
      }
    }
  }

  // Si el fondo era de habitación (no estudio), suavizamos con mediana los bordes
  // izquierdo/derecho para que no queden picos de fondo en vasos o platos
  if (!isLightStudioBg) {
    const boxH = maxY - minY + 1;
    const rowL = new Int32Array(boxH);
    const rowR = new Int32Array(boxH);
    for (let r = 0; r < boxH; r += 1) {
      const y = minY + r;
      let l = minX;
      let rt = maxX;
      while (l <= maxX && isBg[y * workSize + l]) l += 1;
      while (rt >= l && isBg[y * workSize + rt]) rt -= 1;
      rowL[r] = l;
      rowR[r] = rt;
    }

    const medWin = Math.max(14, Math.floor(boxH * 0.095));
    const bufL = [];
    const bufR = [];
    for (let r = 0; r < boxH; r += 1) {
      bufL.length = 0;
      bufR.length = 0;
      for (let k = -medWin; k <= medWin; k += 1) {
        const nr = Math.min(boxH - 1, Math.max(0, r + k));
        bufL.push(rowL[nr]);
        bufR.push(rowR[nr]);
      }
      bufL.sort((a, b) => a - b);
      bufR.sort((a, b) => a - b);
      const mid = bufL.length >> 1;
      const mL = bufL[mid] + 2;
      const mR = bufR[mid] - 2;
      const y = minY + r;
      for (let x = 0; x < mL && x < workSize; x += 1) {
        isBg[y * workSize + x] = 1;
      }
      for (let x = Math.max(0, mR + 1); x < workSize; x += 1) {
        isBg[y * workSize + x] = 1;
      }
    }
  }

  // Aplicar canal alfa transparente (0 en el fondo, antialiasing suave en el borde)
  for (let y = 0; y < workSize; y += 1) {
    for (let x = 0; x < workSize; x += 1) {
      const idx = y * workSize + x;
      const o = idx * 4;
      if (isBg[idx]) {
        data[o + 3] = 0;
      } else {
        const bgNeighbors =
          (x > 0 && isBg[idx - 1] ? 1 : 0) +
          (x < workSize - 1 && isBg[idx + 1] ? 1 : 0) +
          (y > 0 && isBg[idx - workSize] ? 1 : 0) +
          (y < workSize - 1 && isBg[idx + workSize] ? 1 : 0);

        data[o] = cleanRgb[o];
        data[o + 1] = cleanRgb[o + 1];
        data[o + 2] = cleanRgb[o + 2];
        data[o + 3] = bgNeighbors > 0 ? Math.max(90, 255 - bgNeighbors * 45) : 255;
      }
    }
  }

  workCtx.putImageData(imgData, 0, 0);

  // Recortar la caja exacta del objeto sin fondo y centrarla en el lienzo de salida
  const subjW = Math.max(32, maxX - minX + 1);
  const subjH = Math.max(32, maxY - minY + 1);

  const outSize = maxDim;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const outCtx = outCanvas.getContext('2d');
  outCtx.clearRect(0, 0, outSize, outSize);

  const fitScale = Math.min((outSize * 0.84) / subjW, (outSize * 0.84) / subjH);
  const fitW = Math.round(subjW * fitScale);
  const fitH = Math.round(subjH * fitScale);
  const fitX = Math.round((outSize - fitW) * 0.5);
  const fitY = Math.round((outSize - fitH) * 0.5);

  outCtx.drawImage(
    workCanvas,
    minX,
    minY,
    subjW,
    subjH,
    fitX,
    fitY,
    fitW,
    fitH
  );

  // Textura glTF 2.0 estándar en PNG (<= 512x512, nunca WebP sin extensión)
  const encodePngTextureAt = async (texSize) => {
    const clampedSize = Math.min(GLB_TEXTURE_MAX_DIM, Math.max(128, texSize));
    const pngCanvas = document.createElement('canvas');
    pngCanvas.width = clampedSize;
    pngCanvas.height = clampedSize;
    const pngCtx = pngCanvas.getContext('2d');
    pngCtx.imageSmoothingEnabled = true;
    pngCtx.imageSmoothingQuality = 'high';
    pngCtx.clearRect(0, 0, clampedSize, clampedSize);
    pngCtx.drawImage(outCanvas, 0, 0, outSize, outSize, 0, 0, clampedSize, clampedSize);
    const pngBlob = await canvasToBlobSafe(pngCanvas, 'image/png', 0.92);
    return {
      bytes: new Uint8Array(await pngBlob.arrayBuffer()),
      width: clampedSize,
      height: clampedSize,
    };
  };

  const webpBlob = await canvasToBlobSafe(outCanvas, 'image/webp', 0.9);
  const pngTex = await encodePngTextureAt(GLB_TEXTURE_MAX_DIM);
  const dataUrl = outCanvas.toDataURL('image/png');

  return {
    webpBlob,
    cardWebpBlob: webpBlob,
    bytes: pngTex.bytes,
    pngWidth: pngTex.width,
    pngHeight: pngTex.height,
    reencodePngAt: encodePngTextureAt,
    dataUrl,
    width: outSize,
    height: outSize,
    aspectRatio: subjH / subjW,
  };
}

/**
 * Analiza las fotografías proporcionadas para el platillo.
 */
export function analyzePhotographicSet(photoSlots = []) {
  const providedAngles = {
    front: Boolean(photoSlots[0]),
    top: Boolean(photoSlots[1]),
    side: Boolean(photoSlots[2]),
    back: Boolean(photoSlots[3]),
  };

  const capturedList = ANGLE_META.filter((m) => Boolean(photoSlots[m.slot])).map(
    (m) => m.label
  );
  const missingList = ANGLE_META.filter((m) => !photoSlots[m.slot]).map(
    (m) => m.label
  );

  let recommendation = '';
  if (missingList.length === 0) {
    recommendation =
      '¡Set fotográfico 360° completo (4/4)! El platillo girará automáticamente mostrando todos sus ángulos sin fondo.';
  } else if (capturedList.length === 1) {
    recommendation = `Has cargado 1 fotografía (${capturedList[0]}). El sistema eliminó el fondo automáticamente. Para el giro completo de 360° puedes agregar: ${missingList.join(
      ', '
    )}.`;
  } else {
    recommendation = `Tienes ${capturedList.length}/4 ángulos sin fondo listos. Para completar todos los ángulos agrega: ${missingList.join(
      ', '
    )}.`;
  }

  return {
    providedAngles,
    capturedCount: capturedList.length,
    capturedList,
    missingList,
    isComplete360: missingList.length === 0,
    recommendation,
  };
}

/**
 * Construye una malla 3D multi-ángulo PBR con 4 primitivas orientadas:
 *   - Primitiva 0 (Frente, +Z): para camera-orbit="0deg 75deg 105%"
 *   - Primitiva 1 (Arriba, +Y): para camera-orbit="0deg 15deg 105%"
 *   - Primitiva 2 (Lado, +X/-X): para camera-orbit="90deg 75deg 105%"
 *   - Primitiva 3 (Detrás, -Z): para camera-orbit="180deg 75deg 105%"
 */
function buildReliefMeshForAR(aspectRatio = 1.0) {
  const cols = 28;
  const rows = 28;
  const widthMeters = 0.22;
  const heightMeters = widthMeters * Math.min(1.4, Math.max(0.65, aspectRatio));
  const depthMeters = 0.032;

  function buildOrientedSurface(transformVertex) {
    const positions = [];
    const norms = [];
    const uvs = [];
    const indices = [];

    for (let r = 0; r <= rows; r += 1) {
      const v = r / rows;
      const ny = (0.5 - v) * 2;

      for (let c = 0; c <= cols; c += 1) {
        const u = c / cols;
        const nx = (u - 0.5) * 2;

        const radialSq = Math.min(1, nx * nx + ny * ny);
        const dome = Math.cos(radialSq * Math.PI * 0.5) * depthMeters;

        const lx = nx * (widthMeters * 0.5);
        const ly = (0.5 - v) * heightMeters + heightMeters * 0.5;
        const lz = dome;

        const { px, py, pz, nrx, nry, nrz } = transformVertex(
          lx,
          ly,
          lz,
          nx * 0.22,
          ny * 0.22,
          1
        );

        positions.push(px, py, pz);
        norms.push(nrx, nry, nrz);
        uvs.push(u, v);
      }
    }

    const stride = cols + 1;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const a = r * stride + c;
        const b = (r + 1) * stride + c;
        const d = r * stride + (c + 1);
        const e = (r + 1) * stride + (c + 1);

        indices.push(a, b, e);
        indices.push(a, e, d);
      }
    }

    return {
      posArr: new Float32Array(positions),
      normArr: new Float32Array(norms),
      uvArr: new Float32Array(uvs),
      idxArr: new Uint16Array(indices),
    };
  }

  // 0. Frente (+Z -> 0deg 75deg)
  const frontSurf = buildOrientedSurface((lx, ly, lz, nx, ny, nz) => ({
    px: lx,
    py: ly,
    pz: lz,
    nrx: nx,
    nry: ny,
    nrz: nz,
  }));

  // 1. Arriba (+Y cenital -> 0deg 15deg)
  const topCenterY = heightMeters * 0.5;
  const topSurf = buildOrientedSurface((lx, ly, lz, nx, ny, nz) => {
    const centeredY = ly - topCenterY;
    return {
      px: lx,
      py: topCenterY + lz,
      pz: -centeredY,
      nrx: nx,
      nry: nz,
      nrz: -ny,
    };
  });

  // 2. Lado (+X perfil -> 90deg 75deg)
  const sideSurf = buildOrientedSurface((lx, ly, lz, nx, ny, nz) => ({
    px: lz,
    py: ly,
    pz: -lx,
    nrx: nz,
    nry: ny,
    nrz: -nx,
  }));

  // 3. Detrás (-Z -> 180deg 75deg)
  const backSurf = buildOrientedSurface((lx, ly, lz, nx, ny, nz) => ({
    px: -lx,
    py: ly,
    pz: -lz,
    nrx: -nx,
    nry: ny,
    nrz: -nz,
  }));

  return {
    surfaces: [frontSurf, topSurf, sideSurf, backSurf],
  };
}

/**
 * Empaqueta en un archivo `.glb` (glTF 2.0 PBR estándar, sin tintes de color ni
 * shaders corruptos) las 4 vistas PBR (`Frente`, `Arriba`, `Lado`, `Detrás`)
 * para `<model-viewer>` y WebAR.
 */
function packStudio360Glb({
  mesh,
  preparedAngles,
  providedAngles,
  dishName,
}) {
  const align4 = (n) => (n + 3) & ~3;

  const bufferViews = [];
  const accessors = [];
  const chunks = [];
  let currentOffset = 0;

  function appendChunk(bytes, target) {
    const offset = currentOffset;
    const length = bytes.byteLength;
    const viewEntry = { buffer: 0, byteOffset: offset, byteLength: length };
    if (target) viewEntry.target = target;
    const viewIndex = bufferViews.length;
    bufferViews.push(viewEntry);
    chunks.push({ offset, bytes });
    currentOffset = align4(offset + length);
    return viewIndex;
  }

  function addSurfaceAccessors(surf) {
    const { posArr, normArr, uvArr, idxArr } = surf;
    const minPos = [Infinity, Infinity, Infinity];
    const maxPos = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < posArr.length; i += 3) {
      minPos[0] = Math.min(minPos[0], posArr[i]);
      minPos[1] = Math.min(minPos[1], posArr[i + 1]);
      minPos[2] = Math.min(minPos[2], posArr[i + 2]);
      maxPos[0] = Math.max(maxPos[0], posArr[i]);
      maxPos[1] = Math.max(maxPos[1], posArr[i + 1]);
      maxPos[2] = Math.max(maxPos[2], posArr[i + 2]);
    }

    const posView = appendChunk(new Uint8Array(posArr.buffer), 34962);
    const normView = appendChunk(new Uint8Array(normArr.buffer), 34962);
    const uvView = appendChunk(new Uint8Array(uvArr.buffer), 34962);
    const idxView = appendChunk(new Uint8Array(idxArr.buffer), 34963);

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126,
      count: posArr.length / 3,
      type: 'VEC3',
      min: minPos,
      max: maxPos,
    });

    const normAcc = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126,
      count: normArr.length / 3,
      type: 'VEC3',
    });

    const uvAcc = accessors.length;
    accessors.push({
      bufferView: uvView,
      componentType: 5126,
      count: uvArr.length / 2,
      type: 'VEC2',
    });

    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5123,
      count: idxArr.length,
      type: 'SCALAR',
    });

    return { posAcc, normAcc, uvAcc, idxAcc };
  }

  const primitives = [];
  const surfaces = mesh.surfaces || [];
  for (let i = 0; i < surfaces.length; i += 1) {
    const acc = addSurfaceAccessors(surfaces[i]);
    primitives.push({
      attributes: {
        POSITION: acc.posAcc,
        NORMAL: acc.normAcc,
        TEXCOORD_0: acc.uvAcc,
      },
      indices: acc.idxAcc,
      material: i,
    });
  }

  const angleViewsMeta = {};
  for (const key of ['front', 'top', 'side', 'back']) {
    const item = preparedAngles[key];
    if (item && item.bytes) {
      const bViewIdx = appendChunk(item.bytes);
      angleViewsMeta[key] = {
        bufferView: bViewIdx,
        mimeType: 'image/png',
        width: item.pngWidth || GLB_TEXTURE_MAX_DIM,
        height: item.pngHeight || GLB_TEXTURE_MAX_DIM,
      };
    }
  }

  const frontBv = angleViewsMeta.front
    ? angleViewsMeta.front.bufferView
    : appendChunk(preparedAngles.front.bytes);
  const topBv = angleViewsMeta.top ? angleViewsMeta.top.bufferView : frontBv;
  const sideBv = angleViewsMeta.side ? angleViewsMeta.side.bufferView : frontBv;
  const backBv = angleViewsMeta.back
    ? angleViewsMeta.back.bufferView
    : angleViewsMeta.side
      ? angleViewsMeta.side.bufferView
      : frontBv;

  const totalBinLength = align4(currentOffset);
  const binChunkData = new Uint8Array(totalBinLength);
  for (const ch of chunks) {
    binChunkData.set(ch.bytes, ch.offset);
  }

  const matNames = [
    'CarteFrontMat',
    'CarteTopMat',
    'CarteSideMat',
    'CarteBackMat',
  ];

  const materials = matNames.map((name, idx) => ({
    name,
    alphaMode: 'BLEND',
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: idx === 0 ? [1, 1, 1, 1] : [1, 1, 1, 0],
      baseColorTexture: { index: idx },
      metallicFactor: 0.02,
      roughnessFactor: 0.78,
    },
  }));

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'Menu3D CarteAR PBR Studio Engine v10',
      extras: {
        menu3dStudioV9: {
          version: 10,
          dishName: dishName || 'Platillo',
          providedAngles,
          angleViews: angleViewsMeta,
        },
      },
    },
    scene: 0,
    scenes: [{ name: dishName || 'Platillo 3D', nodes: [0] }],
    nodes: [{ name: dishName || 'Platillo', mesh: 0 }],
    meshes: [
      {
        name: 'CarteDishPbrMesh',
        primitives,
      },
    ],
    materials,
    textures: [
      { sampler: 0, source: 0 },
      { sampler: 0, source: 1 },
      { sampler: 0, source: 2 },
      { sampler: 0, source: 3 },
    ],
    samplers: [
      {
        magFilter: 9729,
        minFilter: 9987,
        wrapS: 33071,
        wrapT: 33071,
      },
    ],
    images: [
      { bufferView: frontBv, mimeType: 'image/png' },
      { bufferView: topBv, mimeType: 'image/png' },
      { bufferView: sideBv, mimeType: 'image/png' },
      { bufferView: backBv, mimeType: 'image/png' },
    ],
    buffers: [{ byteLength: totalBinLength }],
    bufferViews,
    accessors,
  };

  const jsonBytesRaw = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPaddedLen = align4(jsonBytesRaw.byteLength);
  const jsonChunkData = new Uint8Array(jsonPaddedLen);
  jsonChunkData.fill(0x20);
  jsonChunkData.set(jsonBytesRaw, 0);

  const totalFileByteLength = 12 + 8 + jsonPaddedLen + 8 + totalBinLength;
  const glbBuffer = new ArrayBuffer(totalFileByteLength);
  const view = new DataView(glbBuffer);
  const outBytes = new Uint8Array(glbBuffer);

  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalFileByteLength, true);

  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  outBytes.set(jsonChunkData, 20);

  const binHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOffset, totalBinLength, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true);
  outBytes.set(binChunkData, binHeaderOffset + 8);

  const cleanSlug = slugify(dishName) || 'platillo-360';
  return new File([glbBuffer], `${cleanSlug}.glb`, {
    type: 'model/gltf-binary',
    lastModified: Date.now(),
  });
}

/**
 * Extrae las fotografías sin fondo (`front`, `top`, `side`, `back`)
 * incrustadas dentro de un archivo `.glb` v9 descargado desde Supabase Storage.
 *
 * @param {ArrayBuffer} glbBuffer
 */
export function extractAnglesFromGlbBuffer(glbBuffer) {
  try {
    if (!glbBuffer || glbBuffer.byteLength < 28) return null;
    const view = new DataView(glbBuffer);
    const magic = view.getUint32(0, true);
    if (magic !== 0x46546c67) return null;

    const jsonLen = view.getUint32(12, true);
    const jsonType = view.getUint32(16, true);
    if (jsonType !== 0x4e4f534a) return null;

    const jsonBytes = new Uint8Array(glbBuffer, 20, jsonLen);
    const gltf = JSON.parse(new TextDecoder().decode(jsonBytes));

    const isV9 = Boolean(gltf?.asset?.extras?.menu3dStudioV9);
    const studioMeta =
      gltf?.asset?.extras?.menu3dStudioV9 || gltf?.asset?.extras?.menu3dStudioV8;
    if (!studioMeta || !studioMeta.angleViews) return null;

    const binHeaderOffset = 20 + jsonLen;
    if (glbBuffer.byteLength < binHeaderOffset + 8) return null;
    const binStart = binHeaderOffset + 8;

    const bufferViews = gltf.bufferViews || [];
    const angles = { front: null, top: null, side: null, back: null };
    const angleBlobs = { front: null, top: null, side: null, back: null };
    const objectUrls = [];

    for (const key of ['front', 'top', 'side', 'back']) {
      const info = studioMeta.angleViews[key];
      if (!info || typeof info.bufferView !== 'number') continue;
      const bv = bufferViews[info.bufferView];
      if (!bv) continue;

      const slice = glbBuffer.slice(
        binStart + (bv.byteOffset || 0),
        binStart + (bv.byteOffset || 0) + bv.byteLength
      );
      const blob = new Blob([slice], { type: info.mimeType || 'image/webp' });
      angleBlobs[key] = blob;
      const url = URL.createObjectURL(blob);
      angles[key] = url;
      objectUrls.push(url);
    }

    if (!angles.front) return null;

    return {
      isStudioV9: isV9,
      angles,
      angleBlobs,
      objectUrls,
    };
  } catch {
    return null;
  }
}

/**
 * Detecta si un archivo `.glb` contiene atributos de vértice `COLOR_0`
 * (que teñían el modelo de color azul sólido en versiones de prueba previas)
 * o carece de texturas PBR válidas.
 * @param {ArrayBuffer} glbBuffer
 * @returns {boolean}
 */
export function hasCorruptedGlbColorAttributes(glbBuffer) {
  try {
    if (!glbBuffer || glbBuffer.byteLength < 28) return true;
    const view = new DataView(glbBuffer);
    if (view.getUint32(0, true) !== 0x46546c67) return true;
    const jsonLen = view.getUint32(12, true);
    if (view.getUint32(16, true) !== 0x4e4f534a) return true;
    const jsonStr = new TextDecoder().decode(
      new Uint8Array(glbBuffer, 20, jsonLen)
    );
    if (jsonStr.includes('"COLOR_0"')) return true;
    const gltf = JSON.parse(jsonStr);
    if (!Array.isArray(gltf.textures) || gltf.textures.length === 0) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Detecta si una imagen de prueba está dominada casi uniformemente por un
 * azul eléctrico sintético sin textura gastronómica real (evita falsos
 * positivos con vajilla azul, bebidas azules o iluminación fría).
 * @param {Blob} blob
 * @returns {Promise<boolean>}
 */
export async function isBlueCorruptedTestBlob(blob) {
  try {
    const img = await loadImage(blob);
    const size = 96;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    const d = ctx.getImageData(20, 18, 56, 60).data;

    let opaqueCount = 0;
    let electricBlueCount = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumSqLum = 0;
    let sumLum = 0;

    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      if (a < 128) continue;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      opaqueCount += 1;
      sumR += r;
      sumG += g;
      sumB += b;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumLum += lum;
      sumSqLum += lum * lum;

      if (b > 185 && r < 65 && g < 115 && b - r > 120) {
        electricBlueCount += 1;
      }
    }

    if (opaqueCount < 100) return false;

    const blueRatio = electricBlueCount / opaqueCount;
    const avgLum = sumLum / opaqueCount;
    const lumVariance = Math.max(0, sumSqLum / opaqueCount - avgLum * avgLum);
    const avgR = sumR / opaqueCount;
    const avgG = sumG / opaqueCount;
    const avgB = sumB / opaqueCount;

    // Solo rechaza cuando más del 65% de los píxeles visibles son azul eléctrico
    // sintético con baja variación de luminosidad (shader/textura corrupta).
    return blueRatio > 0.65 && avgB > 175 && avgB - avgR > 105 && avgB - avgG > 65 && lumVariance < 1400;
  } catch {
    return false;
  }
}

/**
 * Recorta el fondo de cualquier Blob de imagen individual y devuelve una URL
 * temporal con el objeto aislado sobre fondo transparente.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
export async function isolateSinglePhotoBlobToUrl(blob) {
  const img = await loadImage(blob);
  const prepared = await prepareAuthenticAnglePhoto(img, { maxDim: 960 });
  return URL.createObjectURL(prepared.webpBlob);
}

/**
 * Función principal: recibe las fotografías en sus 4 ranuras `[frente, arriba, lado, detrás]`,
 * detecta automáticamente solo el plato/vaso eliminando todo el fondo, y genera
 * los archivos listos para el menú y el visualizador 360°.
 */
export async function buildDish3DFromCapturedPhotos({ photos, dishName }) {
  if (!Array.isArray(photos) || !photos.some(Boolean)) {
    throw new Error('Toma o selecciona al menos una fotografía del platillo.');
  }

  const diagnostics = analyzePhotographicSet(photos);

  const loadedSlots = await Promise.all(
    [0, 1, 2, 3].map(async (idx) => {
      const b = photos[idx];
      if (!b) return null;
      return loadImage(b);
    })
  );

  const firstImg = loadedSlots.find(Boolean);
  if (!firstImg) {
    throw new Error('No se pudo procesar ninguna fotografía.');
  }

  const preparedAngles = {
    front: await prepareAuthenticAnglePhoto(loadedSlots[0] || firstImg, {
      maxDim: 960,
    }),
    top: loadedSlots[1]
      ? await prepareAuthenticAnglePhoto(loadedSlots[1], { maxDim: 960 })
      : null,
    side: loadedSlots[2]
      ? await prepareAuthenticAnglePhoto(loadedSlots[2], { maxDim: 960 })
      : null,
    back: loadedSlots[3]
      ? await prepareAuthenticAnglePhoto(loadedSlots[3], { maxDim: 960 })
      : null,
  };

  const cleanSlug = slugify(dishName) || 'platillo';
  const webpFile = new File(
    [preparedAngles.front.cardWebpBlob],
    `${cleanSlug}.webp`,
    {
      type: 'image/webp',
      lastModified: Date.now(),
    }
  );

  const mesh = buildReliefMeshForAR(preparedAngles.front.aspectRatio);
  let glbFile = packStudio360Glb({
    mesh,
    preparedAngles,
    providedAngles: diagnostics.providedAngles,
    dishName,
  });

  // Garantiza respeto estricto al límite de 5 MB de Supabase Storage reduciendo
  // progresivamente las texturas PNG embebidas si el set de 4 ángulos pesa mucho.
  for (const fallbackDim of [384, 320, 256]) {
    if (glbFile.size <= FILE_LIMITS.MAX_MODEL_BYTES - 128 * 1024) break;
    for (const key of ['front', 'top', 'side', 'back']) {
      const item = preparedAngles[key];
      if (item && typeof item.reencodePngAt === 'function') {
        const smaller = await item.reencodePngAt(fallbackDim);
        item.bytes = smaller.bytes;
        item.pngWidth = smaller.width;
        item.pngHeight = smaller.height;
      }
    }
    glbFile = packStudio360Glb({
      mesh,
      preparedAngles,
      providedAngles: diagnostics.providedAngles,
      dishName,
    });
  }

  const previewGlbUrl = URL.createObjectURL(glbFile);

  const anglesDataUrls = {
    front: preparedAngles.front.dataUrl,
    top: preparedAngles.top ? preparedAngles.top.dataUrl : null,
    side: preparedAngles.side ? preparedAngles.side.dataUrl : null,
    back: preparedAngles.back ? preparedAngles.back.dataUrl : null,
  };

  return {
    webpFile,
    glbFile,
    previewGlbUrl,
    anglesDataUrls,
    diagnostics,
  };
}
