/**
 * =============================================================================
 * MENU4D-CR · FACTURA / TIQUETE TÉRMICO DE 80MM (@media print)
 * Capa: Utilidades (src/utils/thermal-print.js)
 *
 * Genera una factura o comanda monocromática profesional de 80mm directamente
 * en el DOM (sin innerHTML, 100% seguro contra XSS y compatible con la CSP).
 * =============================================================================
 */

import { formatColonPrice } from '../components/ui/brand-theme.js';
import { el } from './dom.js';
import { cleanDisplayText } from './sanitize.js';
import { getOrderTaxAmounts, resolveTaxConfig } from './tax-calculator.js';

const PRINT_ROOT_ID = 'thermal-print-root';

const PAY_METHOD_TEXT = Object.freeze({
  card: 'Tarjeta',
  cash: 'Efectivo',
  sinpe: 'SINPE Móvil',
});

function formatRatePercent(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function formatTicketDateTime(isoDate) {
  const dt = isoDate ? new Date(isoDate) : new Date();
  return dt.toLocaleString('es-CR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * Imprime una factura / pre-cuenta o comanda de cocina en papel térmico de 80mm.
 *
 * @param {{
 *   restaurant?: any,
 *   restaurantName?: string,
 *   sinpePhone?: string | null,
 *   currency?: string,
 *   order: any,
 *   mode?: 'kitchen' | 'receipt'
 * }} params
 */
export function printThermalOrderTicket({
  restaurant = null,
  restaurantName,
  sinpePhone,
  currency,
  order,
  mode = 'receipt',
}) {
  if (!order || typeof document === 'undefined') return;

  const existing = document.getElementById(PRINT_ROOT_ID);
  if (existing) existing.remove();

  const resolvedName = cleanDisplayText(restaurantName || restaurant?.name) || 'Restaurante';
  const resolvedCurrency = currency || restaurant?.currency || 'CRC';
  const resolvedSinpe = cleanDisplayText(sinpePhone ?? restaurant?.sinpe_phone);
  const taxCfg = resolveTaxConfig(restaurant);

  const items = Array.isArray(order.items) ? order.items : [];
  const isDineIn = order.order_type === 'dine_in';
  const cleanTable = cleanDisplayText(order.table_number) || '-';
  const cleanOrderCode = cleanDisplayText(order.order_code) || '---';
  const cleanCustomerName = cleanDisplayText(order.customer_name);
  const cleanCustomerPhone = cleanDisplayText(order.customer_phone);
  const cleanCustomerAddress = cleanDisplayText(order.customer_address);
  const cleanOrderNotes = cleanDisplayText(order.notes);
  const originLine = isDineIn
    ? `MESA ${cleanTable}`
    : 'PEDIDO DESDE CASA';

  const taxTotals = getOrderTaxAmounts(order, restaurant);

  const paymentMethodLabel = order.payment_method
    ? PAY_METHOD_TEXT[order.payment_method] || String(order.payment_method)
    : null;

  const paymentStatusLine =
    order.payment_status === 'paid'
      ? `PAGADO · ${paymentMethodLabel || 'Cobrado'}`
      : paymentMethodLabel
        ? `MÉTODO: ${paymentMethodLabel} (Pendiente)`
        : 'ESTADO: PENDIENTE DE PAGO';

  const tableHead = el(
    'thead',
    {},
    el(
      'tr',
      {},
      el('th', { className: 'tp-col-qty', text: 'CANT' }),
      el('th', { className: 'tp-col-desc', text: 'DESCRIPCIÓN' }),
      mode === 'receipt'
        ? el('th', { className: 'tp-col-amt', text: 'TOTAL' })
        : null
    )
  );

  const tableBodyRows = items.map((item) => {
    const qty = Number(item.quantity) || 1;
    const unit = Number(item.unit_price ?? item.price) || 0;
    const lineAmount = Number(item.subtotal) || qty * unit;
    const itemNote = cleanDisplayText(item.notes);

    return el(
      'tr',
      {},
      el('td', { className: 'tp-col-qty num', text: String(qty) }),
      el(
        'td',
        { className: 'tp-col-desc' },
        el('div', { className: 'tp-item-name', text: cleanDisplayText(item.name) || 'Platillo' }),
        itemNote
          ? el('div', { className: 'tp-item-note', text: itemNote })
          : null
      ),
      mode === 'receipt'
        ? el('td', {
            className: 'tp-col-amt num',
            text: formatColonPrice(lineAmount, resolvedCurrency),
          })
        : null
    );
  });

  const totalsRows = [];
  if (mode === 'receipt') {
    totalsRows.push(
      el(
        'div',
        { className: 'tp-sum-row' },
        el('span', { text: 'Subtotal' }),
        el('span', {
          className: 'num',
          text: formatColonPrice(taxTotals.subtotal, resolvedCurrency),
        })
      )
    );

    if (taxTotals.iva > 0 || taxCfg.ivaRate > 0) {
      totalsRows.push(
        el(
          'div',
          { className: 'tp-sum-row' },
          el('span', {
            text: `${taxCfg.pricesIncludeTax ? 'IVA incl.' : 'IVA'} (${formatRatePercent(
              taxCfg.ivaRate
            )}%)`,
          }),
          el('span', {
            className: 'num',
            text: formatColonPrice(taxTotals.iva, resolvedCurrency),
          })
        )
      );
    }

    if (taxTotals.service > 0) {
      totalsRows.push(
        el(
          'div',
          { className: 'tp-sum-row' },
          el('span', {
            text: `${taxCfg.pricesIncludeTax ? 'Servicio incl.' : 'Servicio'} (${formatRatePercent(
              taxCfg.serviceRate
            )}%)`,
          }),
          el('span', {
            className: 'num',
            text: formatColonPrice(taxTotals.service, resolvedCurrency),
          })
        )
      );
    }

    totalsRows.push(
      el('hr', { className: 'tp-rule tp-rule--solid' }),
      el(
        'div',
        { className: 'tp-total-row' },
        el('strong', { text: 'TOTAL A PAGAR' }),
        el('strong', {
          className: 'num',
          text: formatColonPrice(taxTotals.total, resolvedCurrency),
        })
      ),
      el('p', { className: 'tp-payment', text: paymentStatusLine })
    );
  }

  const ticket = el(
    'section',
    { id: PRINT_ROOT_ID, className: 'thermal-ticket', 'aria-hidden': 'true' },
    el(
      'header',
      { className: 'tp-header' },
      el('h1', { className: 'tp-title', text: resolvedName }),
      el('p', {
        className: 'tp-sub',
        text:
          mode === 'kitchen'
            ? 'COMANDA DE COCINA'
            : 'COMPROBANTE DE CONSUMO / PRE-CUENTA',
      }),
      el('p', { className: 'tp-meta num', text: `Ticket #${cleanOrderCode}` }),
      el('p', { className: 'tp-meta num', text: formatTicketDateTime(order.created_at) })
    ),
    el('hr', { className: 'tp-rule tp-rule--solid' }),
    el(
      'div',
      { className: 'tp-origin-block' },
      el('strong', { className: 'tp-origin', text: originLine }),
      el('span', { className: 'tp-code num', text: `#${cleanOrderCode}` })
    ),
    cleanCustomerName
      ? el('p', { className: 'tp-customer', text: `Cliente: ${cleanCustomerName}` })
      : null,
    cleanCustomerPhone
      ? el('p', { className: 'tp-customer num', text: `Tel: ${cleanCustomerPhone}` })
      : null,
    cleanCustomerAddress
      ? el('p', { className: 'tp-customer', text: `Entrega: ${cleanCustomerAddress}` })
      : null,
    el('hr', { className: 'tp-rule' }),
    el(
      'table',
      { className: 'tp-table' },
      tableHead,
      el('tbody', {}, ...tableBodyRows)
    ),
    cleanOrderNotes
      ? el(
          'div',
          { className: 'tp-general-note' },
          el('strong', { text: 'Nota: ' }),
          el('span', { text: cleanOrderNotes })
        )
      : null,
    mode === 'receipt'
      ? el(
          'div',
          { className: 'tp-total-wrap' },
          el('hr', { className: 'tp-rule' }),
          ...totalsRows
        )
      : null,
    el('hr', { className: 'tp-rule' }),
    el(
      'footer',
      { className: 'tp-footer-block' },
      mode === 'receipt'
        ? el('p', { className: 'tp-thanks', text: 'Gracias por su visita' })
        : null,
      mode === 'receipt' && resolvedSinpe
        ? el('p', {
            className: 'tp-sinpe num',
            text: `SINPE Móvil: ${resolvedSinpe}`,
          })
        : null,
      el('p', { className: 'tp-footer', text: 'Menu4D-CR' })
    )
  );

  document.body.appendChild(ticket);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('afterprint', cleanup);
    ticket.remove();
  };

  window.addEventListener('afterprint', cleanup);
  window.print();
  // Respaldo por si el navegador no dispara afterprint
  setTimeout(cleanup, 2500);
}
