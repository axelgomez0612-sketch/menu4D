/**
 * =============================================================================
 * MENU3D · PANEL 2 — SALÓN EN VIVO Y COBRO POR MESA (/salon · DISEÑO ATRIO)
 * Capa: Presentación / Vistas (src/views/SalonView.js)
 *
 * - 3 columnas: Alertas de mesa en vivo | Comandas por aceptar | Listos para servir.
 * - Módulo de Cuentas Abiertas por Mesa con validación de pago (Tarjeta / Efectivo / SINPE).
 * - Actualizaciones optimistas + refresco Realtime con debounce de 150ms (cero lag).
 * - Suscrito a Supabase Realtime (`public.orders` y `public.waiter_calls`) con
 *   fallback cada 10 s solo si se desconecta.
 * =============================================================================
 */

import {
  applyBrand,
  formatColonPrice,
  initVisualTheme,
} from '../components/ui/brand-theme.js';
import { createIcon } from '../components/ui/icons.js';
import { createOpsTopbar } from '../components/ui/OpsTopbar.js';
import { openRejectOrderModal } from '../components/ui/RejectOrderModal.js';
import { showToast } from '../components/ui/Toast.js';
import { authService } from '../services/auth.service.js';
import {
  ORDER_STATUS,
  PAYMENT_STATUS,
  orderService,
} from '../services/order.service.js';
import { waiterCallService } from '../services/waiter-call.service.js';
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';
import { subscribeToLiveChanges } from '../utils/live-sync.js';
import { cleanDisplayText } from '../utils/sanitize.js';
import { playNewOrderAlert, playWaiterAlert } from '../utils/sound-alerts.js';
import { printThermalOrderTicket } from '../utils/thermal-print.js';

const PAYMENT_METHOD_LABELS = Object.freeze({
  card: 'Tarjeta',
  cash: 'Efectivo',
  sinpe: 'SINPE',
});

function formatElapsed(isoDate) {
  const diffMs = Math.max(0, Date.now() - new Date(isoDate).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'ahora';
  if (mins === 1) return 'hace 1 min';
  return `hace ${mins} min`;
}

function describeAlertMeta(call, unpaidTotalFormatted = null) {
  const totalSuffix = unpaidTotalFormatted ? ` · Total: ${unpaidTotalFormatted}` : '';
  const cleanNote = cleanDisplayText(call.note);
  const cleanTable = cleanDisplayText(call.table_number) || '-';
  if (call.call_type !== 'bill') {
    return {
      icon: 'bell',
      title: `Mesa ${cleanTable} · Llamado al mesero`,
      detail: cleanNote || 'Solicita atención en su mesa',
    };
  }
  const method = String(call.payment_method || '').toLowerCase();
  if (method === 'card') {
    return {
      icon: 'credit-card',
      title: `Mesa ${cleanTable} · Pago con tarjeta`,
      detail: `${cleanNote ? `Llevar datáfono · ${cleanNote}` : 'Llevar datáfono a la mesa'}${totalSuffix}`,
    };
  }
  if (method === 'sinpe') {
    return {
      icon: 'smartphone',
      title: `Mesa ${cleanTable} · Verificar SINPE`,
      detail: `${cleanNote ? `Comprobante pendiente · ${cleanNote}` : 'Comprobante SINPE pendiente'}${totalSuffix}`,
    };
  }
  return {
    icon: 'banknote',
    title: `Mesa ${cleanTable} · Pago en efectivo`,
    detail: `${cleanNote ? `Paga en efectivo · ${cleanNote}` : 'Cobrar en efectivo en mesa'}${totalSuffix}`,
  };
}

export async function renderSalonView({ container, navigate, userContext = null }) {
  initVisualTheme();
  clearNode(container);

  let restaurant = null;
  let activeUser = userContext;
  let orders = [];
  let calls = [];

  try {
    const [salonData, pendingCalls] = await Promise.all([
      orderService.listSalonOrders(),
      waiterCallService.listPendingCalls(),
    ]);
    restaurant = salonData.restaurant;
    activeUser = salonData.user || activeUser;
    orders = salonData.orders;
    calls = pendingCalls;
  } catch (err) {
    showToast(normalizeError(err).message, 'error');
    navigate('/login');
    return () => {};
  }

  applyBrand({
    brandColor: restaurant.primary_color,
    logoUrl: restaurant.logo_url,
  });
  document.title = `Salón · ${restaurant.name}`;

  const topbar = createOpsTopbar({
    activePanel: 'salon',
    role: activeUser?.role || 'salon',
    restaurantSlug: restaurant.slug,
    restaurantName: restaurant.name,
    userName: activeUser?.full_name || activeUser?.username || '',
    showSoundToggle: true,
    navigate,
    onLogout: async () => {
      await authService.logout();
      navigate('/login');
    },
  });

  const pageMain = el('main', { id: 'main-content', className: 'op-page panel-enter' });
  container.append(topbar, pageMain);

  const selectedMethodByTable = new Map();
  let ordersRtStatus = 'CONNECTING';
  let callsRtStatus = 'CONNECTING';
  let isRefreshing = false;
  let queuedRefresh = false;
  let refreshDebounceId = null;

  function isRealtimeConnected() {
    return ordersRtStatus === 'SUBSCRIBED' && callsRtStatus === 'SUBSCRIBED';
  }

  function scheduleRefresh(delayMs = 150) {
    if (refreshDebounceId) clearTimeout(refreshDebounceId);
    refreshDebounceId = setTimeout(() => {
      refreshDebounceId = null;
      refreshData();
    }, delayMs);
  }

  async function refreshData() {
    if (isRefreshing) {
      queuedRefresh = true;
      return;
    }
    isRefreshing = true;
    try {
      const [salonData, pendingCalls] = await Promise.all([
        orderService.listSalonOrders(),
        waiterCallService.listPendingCalls(),
      ]);
      orders = salonData.orders;
      calls = pendingCalls;
      renderView();
    } catch (err) {
      console.warn('[Menu3D /salon] Error al recargar datos:', err);
    } finally {
      isRefreshing = false;
      if (queuedRefresh) {
        queuedRefresh = false;
        refreshData();
      }
    }
  }

  function buildUnpaidAccountsByTable() {
    const map = new Map();
    for (const order of orders) {
      if (
        !order.table_number ||
        order.status === ORDER_STATUS.CANCELLED ||
        order.payment_status === PAYMENT_STATUS.PAID
      ) {
        continue;
      }
      const key = String(order.table_number);
      const entry = map.get(key) || {
        tableNumber: key,
        orders: [],
        total: 0,
        billCall: null,
      };
      entry.orders.push(order);
      entry.total += Number(order.total) || 0;
      map.set(key, entry);
    }

    for (const call of calls) {
      if (call.call_type === 'bill' && call.table_number) {
        const key = String(call.table_number);
        const existing = map.get(key);
        if (existing && !existing.billCall) {
          existing.billCall = call;
        }
      }
    }

    return map;
  }

  async function handlePayTable(tableNumber, paymentMethod, triggerBtn) {
    const method = paymentMethod || 'card';
    const prevOrders = orders;
    const prevCalls = calls;
    const nowIso = new Date().toISOString();

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Registrando pago...';
    }

    // Actualización optimista instantánea
    orders = orders.map((o) =>
      String(o.table_number) === String(tableNumber) &&
      o.status !== ORDER_STATUS.CANCELLED &&
      o.payment_status !== PAYMENT_STATUS.PAID
        ? {
            ...o,
            payment_status: PAYMENT_STATUS.PAID,
            payment_method: method,
            paid_at: nowIso,
            status: o.status === ORDER_STATUS.READY ? ORDER_STATUS.DELIVERED : o.status,
          }
        : o
    );
    calls = calls.filter(
      (c) => !(String(c.table_number) === String(tableNumber) && c.call_type === 'bill')
    );
    renderView();

    try {
      const res = await orderService.markTablePaid(tableNumber, method);
      const paidFormatted = formatColonPrice(
        res?.total_paid ?? 0,
        restaurant.currency || 'CRC'
      );
      showToast(
        `Mesa ${tableNumber} cobrada (${PAYMENT_METHOD_LABELS[method] || method} · ${paidFormatted})`,
        'success'
      );
      scheduleRefresh(200);
    } catch (err) {
      orders = prevOrders;
      calls = prevCalls;
      renderView();
      showToast(normalizeError(err).message, 'error', 5000);
    }
  }

  function createAlertCard(call, unpaidAccountsMap) {
    const currency = restaurant.currency || 'CRC';
    const tableAccount = call.table_number
      ? unpaidAccountsMap.get(String(call.table_number))
      : null;
    const unpaidTotalFormatted =
      tableAccount && tableAccount.total > 0
        ? formatColonPrice(tableAccount.total, currency)
        : null;

    const meta = describeAlertMeta(call, unpaidTotalFormatted);
    const isFresh = Date.now() - new Date(call.created_at).getTime() < 8000;

    const confirmPaymentBtn =
      call.call_type === 'bill' && tableAccount && tableAccount.orders.length > 0
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-block',
              onClick: (e) =>
                handlePayTable(
                  call.table_number,
                  call.payment_method || 'card',
                  e.currentTarget
                ),
            },
            createIcon('check', { size: 15 }),
            el('span', {
              text: `Confirmar pago (${unpaidTotalFormatted || 'Cuenta'})`,
            })
          )
        : null;

    const attendBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-block',
        onClick: async () => {
          const prevCalls = calls;
          calls = calls.filter((c) => c.id !== call.id);
          renderView();
          try {
            await waiterCallService.markCallAttended(call.id);
            showToast(`Alerta de Mesa ${call.table_number} atendida`, 'success');
          } catch (err) {
            calls = prevCalls;
            renderView();
            showToast(normalizeError(err).message, 'error');
          }
        },
      },
      confirmPaymentBtn ? 'Solo marcar atendida' : 'Atendida'
    );

    const card = el(
      'article',
      { className: `alert-card${isFresh ? ' alert-card--fresh' : ''}` },
      el(
        'div',
        { className: 'alert-card__row' },
        el(
          'span',
          { className: 'alert-card__title' },
          createIcon(meta.icon, { size: 16 }),
          el('span', { text: meta.title })
        ),
        el('span', { className: 'alert-card__time num', text: formatElapsed(call.created_at) })
      ),
      el('p', { className: 'alert-card__detail', text: meta.detail }),
      confirmPaymentBtn,
      attendBtn
    );

    if (isFresh) {
      setTimeout(() => card.classList.remove('alert-card--fresh'), 1500);
    }

    return card;
  }

  function createPendingOrderCard(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const totalFormatted = formatColonPrice(order.total, restaurant.currency || 'CRC');

    const acceptBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: async () => {
          const prevOrders = orders;
          orders = orders.map((o) =>
            o.id === order.id
              ? { ...o, status: ORDER_STATUS.ACCEPTED, accepted_at: new Date().toISOString() }
              : o
          );
          renderView();
          try {
            await orderService.acceptOrder(order.id);
            showToast(`Comanda #${order.order_code} enviada a cocina`, 'success');
          } catch (err) {
            orders = prevOrders;
            renderView();
            showToast(normalizeError(err).message, 'error');
          }
        },
      },
      'Aceptar y enviar a cocina'
    );

    const rejectBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => {
          openRejectOrderModal({
            orderCode: order.order_code,
            originLabel: `Mesa ${cleanDisplayText(order.table_number) || '-'}`,
            onConfirm: async (reason) => {
              const prevOrders = orders;
              orders = orders.filter((o) => o.id !== order.id);
              renderView();
              try {
                await orderService.cancelOrder(order.id, reason);
                showToast(`Comanda #${order.order_code} rechazada`, 'info');
              } catch (err) {
                orders = prevOrders;
                renderView();
                showToast(normalizeError(err).message, 'error');
                throw err;
              }
            },
          });
        },
      },
      'Rechazar'
    );

    const cleanOrderNotes = cleanDisplayText(order.notes);

    return el(
      'article',
      { className: 'ticket-card' },
      el(
        'div',
        { className: 'ticket-card__head' },
        el(
          'div',
          { className: 'ticket-card__title-wrap' },
          el('strong', {
            className: 'ticket-card__table',
            text: `Mesa ${cleanDisplayText(order.table_number) || '-'}`,
          }),
          el('span', { className: 'ticket-card__code num', text: `#${order.order_code}` })
        ),
        el('span', { className: 't-caption num', text: formatElapsed(order.created_at) })
      ),
      el(
        'ul',
        { className: 'ticket-card__items', role: 'list' },
        ...items.map((it) => {
          const itemNote = cleanDisplayText(it.notes);
          return el(
            'li',
            { className: 'ticket-card__item' },
            el('span', { className: 'ticket-card__qty num', text: String(it.quantity) }),
            el(
              'div',
              { className: 'ticket-card__item-body' },
              el('span', { text: cleanDisplayText(it.name) || 'Platillo' }),
              itemNote
                ? el('span', { className: 'ticket-card__note', text: itemNote })
                : null
            )
          );
        })
      ),
      cleanOrderNotes
        ? el('p', { className: 'ticket-card__note', text: `Nota: ${cleanOrderNotes}` })
        : null,
      el(
        'div',
        { className: 'ticket-card__foot' },
        el('strong', { className: 'ticket-card__total num', text: totalFormatted }),
        el(
          'div',
          { className: 'ticket-card__actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              title: 'Imprimir ticket 80mm',
              'aria-label': `Imprimir comanda #${order.order_code}`,
              onClick: () =>
                printThermalOrderTicket({
                  restaurant,
                  restaurantName: restaurant.name,
                  currency: restaurant.currency || 'CRC',
                  order,
                  mode: 'receipt',
                }),
            },
            createIcon('printer', { size: 14 })
          ),
          acceptBtn,
          rejectBtn
        )
      )
    );
  }

  function createReadyRow(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const summary = items.map((i) => `${i.quantity} × ${i.name}`).join(', ');

    const serveBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: async () => {
          const prevOrders = orders;
          orders = orders.map((o) =>
            o.id === order.id
              ? { ...o, status: ORDER_STATUS.DELIVERED, delivered_at: new Date().toISOString() }
              : o
          );
          renderView();
          try {
            await orderService.markOrderDelivered(order.id);
            showToast(`Mesa ${order.table_number} marcada como servida`, 'success');
          } catch (err) {
            orders = prevOrders;
            renderView();
            showToast(normalizeError(err).message, 'error');
          }
        },
      },
      'Servido'
    );

    return el(
      'article',
      { className: 'ready-row' },
      el(
        'div',
        { className: 'ready-row__left' },
        el('span', { className: 'pill pill-ok', text: `Mesa ${order.table_number}` }),
        el(
          'div',
          { className: 'ready-row__info' },
          el('span', { className: 'ready-row__items', text: summary || 'Comanda lista' }),
          el('span', {
            className: 'ready-row__meta num',
            text: `Listo ${formatElapsed(order.ready_at || order.updated_at)} · #${order.order_code}`,
          })
        )
      ),
      serveBtn
    );
  }

  function createBillingSection(unpaidAccountsMap) {
    const currency = restaurant.currency || 'CRC';
    const accounts = [...unpaidAccountsMap.values()].sort((a, b) => {
      if (Boolean(b.billCall) !== Boolean(a.billCall)) {
        return b.billCall ? 1 : -1;
      }
      return Number(a.tableNumber) - Number(b.tableNumber);
    });

    const totalPendingAmount = accounts.reduce((sum, acc) => sum + acc.total, 0);

    // Mesas cobradas en los últimos 20 minutos para confirmación visual inmediata
    const recentPaidMap = new Map();
    for (const o of orders) {
      if (
        o.status === ORDER_STATUS.CANCELLED ||
        o.payment_status !== PAYMENT_STATUS.PAID ||
        !o.table_number
      ) {
        continue;
      }
      const key = String(o.table_number);
      if (unpaidAccountsMap.has(key)) continue;
      const prev = recentPaidMap.get(key) || {
        tableNumber: key,
        total: 0,
        method: o.payment_method || 'card',
      };
      prev.total += Number(o.total) || 0;
      recentPaidMap.set(key, prev);
    }
    const recentPaidList = [...recentPaidMap.values()];

    const cards = accounts.map((acc) => {
      const requestedMethod = acc.billCall?.payment_method || null;
      const chosenMethod =
        selectedMethodByTable.get(acc.tableNumber) || requestedMethod || 'card';
      selectedMethodByTable.set(acc.tableNumber, chosenMethod);

      const methodDefs = [
        { code: 'card', label: 'Tarjeta', icon: 'credit-card' },
        { code: 'cash', label: 'Efectivo', icon: 'banknote' },
        { code: 'sinpe', label: 'SINPE', icon: 'smartphone' },
      ];

      const methodBtns = methodDefs.map((m) =>
        el(
          'button',
          {
            type: 'button',
            className: `bill-method-chip${chosenMethod === m.code ? ' is-active' : ''}`,
            onClick: () => {
              selectedMethodByTable.set(acc.tableNumber, m.code);
              renderView();
            },
          },
          createIcon(m.icon, { size: 13 }),
          el('span', { text: m.label })
        )
      );

      const servedCount = acc.orders.filter(
        (o) => o.status === ORDER_STATUS.DELIVERED
      ).length;
      const inProgressCount = acc.orders.length - servedCount;
      const statusSummary = [
        `${acc.orders.length} ${acc.orders.length === 1 ? 'comanda' : 'comandas'}`,
        servedCount > 0 ? `${servedCount} ${servedCount === 1 ? 'servida' : 'servidas'}` : null,
        inProgressCount > 0 ? `${inProgressCount} en curso` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      const payBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-block btn-sm',
          onClick: () =>
            handlePayTable(
              acc.tableNumber,
              selectedMethodByTable.get(acc.tableNumber) || 'card',
              payBtn
            ),
        },
        createIcon('check', { size: 15 }),
        el('span', {
          text: `Marcar pagada (${PAYMENT_METHOD_LABELS[chosenMethod] || chosenMethod})`,
        })
      );

      const printTableBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          title: `Imprimir pre-cuenta Mesa ${acc.tableNumber}`,
          'aria-label': `Imprimir pre-cuenta Mesa ${acc.tableNumber}`,
          onClick: () => {
            const combinedItems = acc.orders.flatMap((o) =>
              Array.isArray(o.items) ? o.items : []
            );
            const hasSavedTaxCols = acc.orders.some(
              (o) =>
                Number(o.subtotal_amount || 0) > 0 ||
                Number(o.iva_amount || 0) > 0 ||
                Number(o.service_amount || 0) > 0
            );
            const combinedSubtotal = acc.orders.reduce(
              (s, o) => s + Number(o.subtotal_amount || 0),
              0
            );
            const combinedIva = acc.orders.reduce(
              (s, o) => s + Number(o.iva_amount || 0),
              0
            );
            const combinedService = acc.orders.reduce(
              (s, o) => s + Number(o.service_amount || 0),
              0
            );
            printThermalOrderTicket({
              restaurant,
              restaurantName: restaurant.name,
              currency,
              mode: 'receipt',
              order: {
                order_code: acc.orders.map((o) => o.order_code).join('/'),
                order_type: 'dine_in',
                table_number: acc.tableNumber,
                items: combinedItems,
                subtotal_amount: hasSavedTaxCols ? combinedSubtotal : 0,
                iva_amount: hasSavedTaxCols ? combinedIva : 0,
                service_amount: hasSavedTaxCols ? combinedService : 0,
                total: acc.total,
                payment_status: 'unpaid',
                payment_method: selectedMethodByTable.get(acc.tableNumber) || null,
                created_at: acc.orders[0]?.created_at || new Date().toISOString(),
              },
            });
          },
        },
        createIcon('printer', { size: 14 })
      );

      return el(
        'article',
        {
          className: `bill-table-card${acc.billCall ? ' bill-table-card--requested' : ''}`,
        },
        el(
          'div',
          { className: 'bill-table-card__head' },
          el(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' } },
            el('strong', { className: 'ticket-card__table', text: `Mesa ${acc.tableNumber}` }),
            el('span', {
              className: acc.billCall ? 'pill pill-brand' : 'pill pill-warn',
              text: acc.billCall
                ? `Pidió cuenta · ${PAYMENT_METHOD_LABELS[acc.billCall.payment_method] || 'Cobrar'}`
                : 'Por cobrar',
            })
          ),
          el('strong', {
            className: 'bill-table-card__total price',
            text: formatColonPrice(acc.total, currency),
          })
        ),
        el('p', { className: 't-caption', text: statusSummary }),
        el('div', { className: 'bill-table-card__methods' }, ...methodBtns),
        el(
          'div',
          { style: { display: 'flex', gap: 'var(--space-2)', alignItems: 'center' } },
          printTableBtn,
          payBtn
        )
      );
    });

    const recentStrip =
      recentPaidList.length > 0
        ? el(
            'div',
            { className: 'paid-recent-strip' },
            el('span', { className: 't-caption', style: { fontWeight: '600' }, text: 'Cobradas recientemente:' }),
            ...recentPaidList.map((paid) =>
              el(
                'span',
                { className: 'pill pill-ok num' },
                createIcon('check', { size: 12 }),
                el('span', {
                  text: `Mesa ${paid.tableNumber} · ${PAYMENT_METHOD_LABELS[paid.method] || paid.method} · ${formatColonPrice(paid.total, currency)}`,
                })
              )
            )
          )
        : null;

    return el(
      'section',
      { className: 'salon-billing-card', 'aria-label': 'Cuentas abiertas y cobros por mesa' },
      el(
        'div',
        { className: 'card-h' },
        el(
          'span',
          { className: 'card-h__title' },
          createIcon('receipt', { size: 16 }),
          el('span', { text: 'Cuentas abiertas y cobros por mesa' })
        ),
        el('span', {
          className: 'card-h__count num',
          text:
            accounts.length > 0
              ? `${accounts.length} ${accounts.length === 1 ? 'mesa' : 'mesas'} · ${formatColonPrice(totalPendingAmount, currency)}`
              : 'Al día',
        })
      ),
      accounts.length > 0
        ? el('div', { className: 'salon-billing-grid' }, ...cards)
        : el('p', {
            className: 'salon-empty',
            text: 'No hay cuentas pendientes de cobro en este momento.',
          }),
      recentStrip
    );
  }

  function renderView() {
    clearNode(pageMain);

    const unpaidAccountsMap = buildUnpaidAccountsByTable();
    const pendingOrders = orders.filter((o) => o.status === ORDER_STATUS.PENDING_ACCEPTANCE);
    const inKitchenOrders = orders.filter(
      (o) => o.status === ORDER_STATUS.ACCEPTED || o.status === ORDER_STATUS.PREPARING
    );
    const readyOrders = orders.filter((o) => o.status === ORDER_STATUS.READY);

    const activeTablesSet = new Set([
      ...unpaidAccountsMap.keys(),
      ...calls.map((c) => String(c.table_number)).filter(Boolean),
    ]);
    const totalTables = Number(restaurant.table_count || 0);
    const subtitleParts = [
      restaurant.name,
      totalTables > 0 ? `${totalTables} mesas` : null,
      `${activeTablesSet.size} ${activeTablesSet.size === 1 ? 'mesa abierta' : 'mesas abiertas'}`,
      inKitchenOrders.length > 0 ? `${inKitchenOrders.length} en cocina` : null,
    ].filter(Boolean);

    const rtHealthy = isRealtimeConnected();

    pageMain.append(
      el(
        'div',
        { className: 'op-head' },
        el(
          'div',
          {},
          el('h1', { className: 'op-head__title', text: 'Salón' }),
          el('p', { className: 'op-head__sub', text: subtitleParts.join(' · ') })
        ),
        el(
          'span',
          {
            className: `op-live-status${rtHealthy ? '' : ' op-live-status--fallback'}`,
            'aria-live': 'polite',
          },
          el('span', { className: 'op-live-status__dot' }),
          el('span', { text: rtHealthy ? 'En vivo' : 'Sincronizando (10 s)' })
        )
      ),
      el(
        'section',
        { className: 'salon-grid', 'aria-live': 'polite' },
        el(
          'div',
          { className: 'salon-col' },
          el(
            'div',
            { className: 'card-h' },
            el(
              'span',
              { className: 'card-h__title' },
              createIcon('bell', { size: 16 }),
              el('span', { text: 'Alertas de mesa en vivo' })
            ),
            el('span', { className: 'card-h__count num', text: String(calls.length) })
          ),
          el(
            'div',
            { className: 'salon-col__body' },
            ...(calls.length > 0
              ? calls.map((c) => createAlertCard(c, unpaidAccountsMap))
              : [el('p', { className: 'salon-empty', text: 'Sin alertas pendientes de mesas.' })])
          )
        ),
        el(
          'div',
          { className: 'salon-col' },
          el(
            'div',
            { className: 'card-h' },
            el(
              'span',
              { className: 'card-h__title' },
              createIcon('clipboard-list', { size: 16 }),
              el('span', { text: 'Comandas por aceptar' })
            ),
            el('span', { className: 'card-h__count num', text: String(pendingOrders.length) })
          ),
          el(
            'div',
            { className: 'salon-col__body' },
            ...(pendingOrders.length > 0
              ? pendingOrders.map(createPendingOrderCard)
              : [
                  el('p', {
                    className: 'salon-empty',
                    text: 'No hay comandas nuevas esperando aceptación.',
                  }),
                ])
          )
        ),
        el(
          'div',
          { className: 'salon-col' },
          el(
            'div',
            { className: 'card-h' },
            el(
              'span',
              { className: 'card-h__title' },
              createIcon('concierge-bell', { size: 16 }),
              el('span', { text: 'Listos para servir' })
            ),
            el('span', { className: 'card-h__count num', text: String(readyOrders.length) })
          ),
          el(
            'div',
            { className: 'salon-col__body' },
            ...(readyOrders.length > 0
              ? readyOrders.map(createReadyRow)
              : [
                  el('p', {
                    className: 'salon-empty',
                    text: 'Cuando cocina marque una comanda lista aparecerá aquí.',
                  }),
                ])
          )
        )
      ),
      createBillingSection(unpaidAccountsMap)
    );
  }

  renderView();

  const unsubOrdersRt = orderService.subscribeToLiveOrders(
    restaurant.id,
    (payload) => {
      if (
        payload?.new?.order_type === 'dine_in' &&
        (payload?.eventType === 'INSERT' ||
          (payload?.new?.status === ORDER_STATUS.PENDING_ACCEPTANCE &&
            payload?.old?.status !== ORDER_STATUS.PENDING_ACCEPTANCE))
      ) {
        playNewOrderAlert();
      }
      scheduleRefresh(150);
    },
    (status) => {
      const wasConnected = ordersRtStatus === 'SUBSCRIBED';
      ordersRtStatus = status;
      if (status === 'SUBSCRIBED' && !wasConnected) {
        scheduleRefresh(100);
      } else {
        renderView();
      }
    }
  );
  const unsubCallsRt = waiterCallService.subscribeToLiveCalls(
    restaurant.id,
    (payload) => {
      if (payload?.eventType === 'INSERT' || payload?.new?.status === 'pending') {
        playWaiterAlert();
      }
      scheduleRefresh(150);
    },
    (status) => {
      const wasConnected = callsRtStatus === 'SUBSCRIBED';
      callsRtStatus = status;
      if (status === 'SUBSCRIBED' && !wasConnected) {
        scheduleRefresh(100);
      } else {
        renderView();
      }
    }
  );
  const unsubSync = subscribeToLiveChanges({
    restaurantId: restaurant.id,
    types: ['orders_updated', 'waiter_calls_updated'],
    onUpdate: () => scheduleRefresh(150),
  });

  const fallbackSyncId = setInterval(() => {
    if (!isRealtimeConnected() && document.visibilityState === 'visible') {
      refreshData();
    }
  }, 10000);

  const handleVisibilityOrOnline = () => {
    if (document.visibilityState === 'visible') {
      scheduleRefresh(100);
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityOrOnline);
  window.addEventListener('online', handleVisibilityOrOnline);

  const timerId = setInterval(() => renderView(), 30000);

  return () => {
    if (refreshDebounceId) clearTimeout(refreshDebounceId);
    clearInterval(timerId);
    clearInterval(fallbackSyncId);
    document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    window.removeEventListener('online', handleVisibilityOrOnline);
    unsubOrdersRt();
    unsubCallsRt();
    unsubSync();
  };
}
