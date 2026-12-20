/**
 * =============================================================================
 * MENU3D · SERVICIO DE GENERACIÓN Y DESCARGA DE QRs POR MESA
 * Capa: Lógica de Negocio / Servicios (src/services/qr.service.js)
 *
 * Construye las URLs canónicas `https://tudominio.netlify.app/?r=slug&mesa=N`
 * y coordina la creación de tarjetas listas para imprenta (PNG HD y SVG).
 * =============================================================================
 */

import { getActivePublicBaseUrl } from '../config/env.js';
import {
  generateQrDataUrl,
  generateQrSvgString,
  renderPrintableTableCardPng,
  triggerBlobDownload,
} from '../utils/qr-generator.js';
import { sanitizeTableParam, validateSlug } from '../utils/sanitize.js';
import { AppError } from '../utils/error-handler.js';

export const qrService = {
  /**
   * Construye la URL pública general (modo desde casa / externo) para un restaurante.
   * En localhost/127.0.0.1 usa siempre `window.location.origin`.
   * @param {string} restaurantSlug
   * @returns {string}
   */
  buildHomeMenuUrl(restaurantSlug) {
    const slug = validateSlug(restaurantSlug);
    const baseUrl = getActivePublicBaseUrl();
    return `${baseUrl}/?r=${encodeURIComponent(slug)}`;
  },

  /**
   * Construye la URL pública exacta que abrirá el comensal al escanear el QR.
   * @param {string} restaurantSlug
   * @param {string | number} tableNumber
   * @returns {string}
   */
  buildTableMenuUrl(restaurantSlug, tableNumber) {
    const slug = validateSlug(restaurantSlug);
    const mesa = sanitizeTableParam(String(tableNumber));
    if (!mesa) {
      throw new AppError('Ingresa un número o identificador de mesa válido.', 'INVALID_TABLE', 422);
    }

    const baseUrl = getActivePublicBaseUrl();
    return `${baseUrl}/?r=${encodeURIComponent(slug)}&mesa=${encodeURIComponent(mesa)}`;
  },

  /**
   * Genera un lote de códigos QR para un rango de mesas (ej. Mesa 1 a Mesa 12).
   * @param {{
   *   restaurantSlug: string,
   *   fromTable: number,
   *   toTable: number
   * }} params
   * @returns {Promise<Array<{ tableLabel: string, url: string, previewDataUrl: string }>>}
   */
  async generateTableQrBatch({ restaurantSlug, fromTable, toTable }) {
    const start = Math.max(1, Number.parseInt(String(fromTable), 10) || 1);
    const end = Math.max(start, Math.min(start + 49, Number.parseInt(String(toTable), 10) || start));

    const items = [];
    for (let tableNum = start; tableNum <= end; tableNum += 1) {
      const tableLabel = String(tableNum);
      const url = this.buildTableMenuUrl(restaurantSlug, tableLabel);
      const previewDataUrl = await generateQrDataUrl(url);
      items.push({
        tableLabel,
        url,
        previewDataUrl,
      });
    }
    return items;
  },

  /**
   * Descarga la tarjeta imprimible en formato PNG de alta resolución (1080x1360 px).
   * @param {{
   *   restaurantName: string,
   *   restaurantSlug: string,
   *   tableLabel: string,
   *   primaryColor?: string
   * }} params
   */
  async downloadTableCardPng({
    restaurantName,
    restaurantSlug,
    tableLabel,
    primaryColor,
  }) {
    const url = this.buildTableMenuUrl(restaurantSlug, tableLabel);
    const pngBlob = await renderPrintableTableCardPng({
      url,
      restaurantName,
      tableLabel,
      primaryColor,
    });
    const filename = `QR-${restaurantSlug}-mesa-${tableLabel}.png`;
    triggerBlobDownload(pngBlob, filename);
  },

  /**
   * Descarga el código QR vectorial (.svg) para diseño editorial o grabado láser.
   * @param {{ restaurantSlug: string, tableLabel: string }} params
   */
  async downloadTableQrSvg({ restaurantSlug, tableLabel }) {
    const url = this.buildTableMenuUrl(restaurantSlug, tableLabel);
    const svgString = await generateQrSvgString(url);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const filename = `QR-${restaurantSlug}-mesa-${tableLabel}.svg`;
    triggerBlobDownload(svgBlob, filename);
  },
};

