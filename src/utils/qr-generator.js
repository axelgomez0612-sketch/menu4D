/**
 * =============================================================================
 * MENU3D · GENERADOR DE CÓDIGOS QR PARA MESAS
 * Capa: Utilidades (src/utils/qr-generator.js)
 *
 * Genera códigos QR de alta precisión (nivel de corrección H/Q) tanto en
 * formato SVG como en tarjetas PNG de alta resolución (1200x1500 px) listas
 * para imprimir y colocar en las mesas del restaurante.
 * =============================================================================
 */

import QRCode from 'qrcode';
import { canvasToBlobSafe } from './image-converter.js';

/**
 * Genera un Data URL PNG del código QR simple para previsualización en pantalla.
 * @param {string} targetUrl
 * @param {{ dark?: string, light?: string, width?: number }} [options]
 * @returns {Promise<string>}
 */
export async function generateQrDataUrl(
  targetUrl,
  { dark = '#121212', light = '#F3EEE6', width = 320 } = {}
) {
  return QRCode.toDataURL(targetUrl, {
    errorCorrectionLevel: 'Q',
    margin: 2,
    width,
    color: {
      dark,
      light,
    },
  });
}

/**
 * Genera el código QR en formato SVG vectorial listo para imprenta.
 * @param {string} targetUrl
 * @param {{ dark?: string, light?: string }} [options]
 * @returns {Promise<string>}
 */
export async function generateQrSvgString(
  targetUrl,
  { dark = '#121212', light = '#F3EEE6' } = {}
) {
  return QRCode.toString(targetUrl, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 2,
    color: {
      dark,
      light,
    },
  });
}

/**
 * Renderiza una tarjeta imprimible de alta resolución en Canvas (1080x1360 px)
 * con estética editorial oscura, acento del restaurante y número de mesa.
 *
 * @param {{
 *   url: string,
 *   restaurantName: string,
 *   tableLabel: string,
 *   primaryColor?: string
 * }} params
 * @returns {Promise<Blob>}
 */
export async function renderPrintableTableCardPng({
  url,
  restaurantName,
  tableLabel,
  primaryColor = '#D4A35C',
}) {
  const width = 1080;
  const height = 1360;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // 1. Fondo carbón profundo
  ctx.fillStyle = '#121212';
  ctx.fillRect(0, 0, width, height);

  // 2. Marco interior fino en color de marca
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = 3;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  // 3. Eyebrow superior: solo "MENÚ"
  ctx.fillStyle = primaryColor;
  ctx.font = '700 34px "Manrope Variable", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MENÚ', width / 2, 145);

  // 4. Nombre del restaurante
  ctx.fillStyle = '#F3EEE6';
  ctx.font = '600 64px "Fraunces Variable", Georgia, serif';
  ctx.fillText(String(restaurantName).slice(0, 28), width / 2, 235);

  // 5. Píldora de número de mesa
  const pillWidth = 320;
  const pillHeight = 74;
  const pillX = (width - pillWidth) / 2;
  const pillY = 285;

  ctx.fillStyle = '#1E1D1B';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillWidth, pillHeight, 37);
  ctx.fill();
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#F3EEE6';
  ctx.font = '700 34px "Manrope Variable", system-ui, sans-serif';
  ctx.fillText(`MESA ${tableLabel}`, width / 2, pillY + 49);

  // 6. Lienzo marfil del QR
  const qrBoxSize = 680;
  const qrBoxX = (width - qrBoxSize) / 2;
  const qrBoxY = 415;

  ctx.fillStyle = '#F3EEE6';
  ctx.beginPath();
  ctx.roundRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 36);
  ctx.fill();

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, url, {
    errorCorrectionLevel: 'H',
    margin: 2,
    width: qrBoxSize - 56,
    color: {
      dark: '#121212',
      light: '#F3EEE6',
    },
  });
  ctx.drawImage(qrCanvas, qrBoxX + 28, qrBoxY + 28);

  // 7. Pie de instrucciones limpio (sin mostrar URL ni localhost)
  ctx.fillStyle = '#F3EEE6';
  ctx.font = '500 32px "Manrope Variable", system-ui, sans-serif';
  ctx.fillText('Escanea con tu cámara para ver el menú', width / 2, 1200);

  return canvasToBlobSafe(canvas, 'image/png', 0.96);
}

/**
 * Dispara la descarga de un Blob o texto en el navegador.
 * @param {Blob} blob
 * @param {string} filename
 */
export function triggerBlobDownload(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

