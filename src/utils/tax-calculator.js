/**
 * =============================================================================
 * MENU4D-CR · CÁLCULO FISCAL COSTA RICA (IVA 13% + SERVICIO 10% EN MESA)
 * Capa: Utilidades (src/utils/tax-calculator.js)
 *
 * Replica exactamente la lógica del servidor (`public.create_public_order`)
 * para previsualizaciones del carrito, facturas térmicas de 80mm y cierre de caja.
 * =============================================================================
 */

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Normaliza la configuración fiscal de un restaurante con valores por defecto CR.
 * @param {any} restaurant
 */
export function resolveTaxConfig(restaurant) {
  const ivaRate = Number.isFinite(Number(restaurant?.iva_rate))
    ? Math.max(0, Math.min(50, Number(restaurant.iva_rate)))
    : 13;
  const serviceRate = Number.isFinite(Number(restaurant?.service_charge_rate))
    ? Math.max(0, Math.min(50, Number(restaurant.service_charge_rate)))
    : 0;
  const pricesIncludeTax = Boolean(restaurant?.prices_include_tax);
  const exchangeRateUsd = Number.isFinite(Number(restaurant?.exchange_rate_usd)) &&
    Number(restaurant.exchange_rate_usd) > 0
      ? Number(restaurant.exchange_rate_usd)
      : 510;

  return {
    ivaRate,
    serviceRate,
    pricesIncludeTax,
    exchangeRateUsd,
  };
}

/**
 * Calcula subtotal, IVA, servicio (solo en mesa) y total final.
 *
 * @param {{
 *   itemsSum: number,
 *   isDineIn: boolean,
 *   restaurant: any
 * }} params
 * @returns {{
 *   subtotal: number,
 *   ivaAmount: number,
 *   serviceAmount: number,
 *   total: number,
 *   ivaRate: number,
 *   serviceRate: number,
 *   pricesIncludeTax: boolean
 * }}
 */
export function computeTaxBreakdown({ itemsSum, isDineIn, restaurant }) {
  const cfg = resolveTaxConfig(restaurant);
  const baseSum = Math.max(0, Number(itemsSum) || 0);
  const effIvaRate = cfg.ivaRate;
  const effServiceRate = isDineIn ? cfg.serviceRate : 0;

  if (baseSum === 0) {
    return {
      subtotal: 0,
      ivaAmount: 0,
      serviceAmount: 0,
      total: 0,
      ivaRate: effIvaRate,
      serviceRate: effServiceRate,
      pricesIncludeTax: cfg.pricesIncludeTax,
    };
  }

  if (cfg.pricesIncludeTax) {
    const total = round2(baseSum);
    const divisor = 1 + (effIvaRate + effServiceRate) / 100;
    const subtotal = round2(total / divisor);
    let ivaAmount = 0;
    let serviceAmount = 0;

    if (effServiceRate > 0) {
      ivaAmount = round2((subtotal * effIvaRate) / 100);
      serviceAmount = Math.max(0, round2(total - subtotal - ivaAmount));
    } else {
      ivaAmount = Math.max(0, round2(total - subtotal));
      serviceAmount = 0;
    }

    return {
      subtotal,
      ivaAmount,
      serviceAmount,
      total,
      ivaRate: effIvaRate,
      serviceRate: effServiceRate,
      pricesIncludeTax: true,
    };
  }

  const subtotal = round2(baseSum);
  const ivaAmount = round2((subtotal * effIvaRate) / 100);
  const serviceAmount = round2((subtotal * effServiceRate) / 100);
  const total = round2(subtotal + ivaAmount + serviceAmount);

  return {
    subtotal,
    ivaAmount,
    serviceAmount,
    total,
    ivaRate: effIvaRate,
    serviceRate: effServiceRate,
    pricesIncludeTax: false,
  };
}

/**
 * Extrae el desglose fiscal real de una orden guardada (o lo deriva si es histórica).
 * @param {any} order
 * @param {any} [restaurant]
 */
export function getOrderTaxAmounts(order, restaurant = null) {
  const total = round2(order?.total ?? order?.total_amount ?? 0);
  const hasStoredBreakdown =
    Number(order?.subtotal_amount) > 0 ||
    Number(order?.iva_amount) > 0 ||
    Number(order?.service_amount) > 0;

  if (hasStoredBreakdown) {
    const subtotal = round2(order.subtotal_amount);
    const iva = round2(order.iva_amount);
    const service = round2(order.service_amount);
    return {
      subtotal,
      iva,
      service,
      ivaAmount: iva,
      serviceAmount: service,
      total,
    };
  }

  // Fallback limpio para órdenes anteriores a la migración fiscal
  return {
    subtotal: total,
    iva: 0,
    service: 0,
    ivaAmount: 0,
    serviceAmount: 0,
    total,
  };
}
