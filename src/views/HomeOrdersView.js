/**
 * =============================================================================
 * MENU3D · PANEL 3 — PEDIDOS CASA (/pedidos-casa · DISEÑO ATRIO)
 * Capa: Presentación / Vistas (src/views/HomeOrdersView.js)
 *
 * - Filtros segmentados: Todos · Nuevos · En cocina · Listos.
 * - Tabla limpia responsiva con pedido, cliente + tel, domicilio/retiro + detalle,
 *   total tabular en colones, pill de estado y acción directa.
 * - Realtime (`public.orders`) + fallback cada 10 s si se desconecta.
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
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';
import { subscribeToLiveChanges } from '../utils/live-sync.js';
import { cleanDisplayText } from '../utils/sanitize.js';
import { playNewOrderAlert } from '../utils/sound-alerts.js';
import { printThermalOrderTicket } from '../utils/thermal-print.js';

function formatElapsed(isoDate) {
  const diffMs = Math.max(0, Date.now() - new Date(isoDate).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'ahora';
  if (mins === 1) return 'hace 1 min';
  return `hace ${mins} min`;
}

function isPickupAddress(addr) {
  const clean = String(addr || '').trim().toLowerCase();
  return !clean || /(retiro|recog|local|para llevar)/.test(clean);
}

export async function renderHomeOrdersView({ container, navigate, userContext = null }) {
  initVisualTheme();
  clearNode(container);

  let restaurant = null;
  let activeUser = userContext;
  let orders = [];
  let activeFilter = 'all'; // 'all' | 'new' | 'kitchen' | 'ready'

  try {
    const data = await orderService.listHomeOrders();
    restaurant = data.restaurant;
    activeUser = data.user || activeUser;
    orders = data.orders;
  } catch (err) {
    showToast(normalizeError(err).message, 'error');
    navigate('/login');
    return () => {};
  }

  applyBrand({
    brandColor: restaurant.primary_color,
    logoUrl: restaurant.logo_url,
  });
  document.title = `Pedidos casa · ${restaurant.name}`;

  const topbar = createOpsTopbar({
    activePanel: 'home',
    role: activeUser?.role || 'takeaway',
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

  let ordersRtStatus = 'CONNECTING';
  let isRefreshing = false;
  let queuedRefresh = false;
  let refreshDebounceId = null;
  let payingOrderId = null;

  function isRealtimeConnected() {
    return ordersRtStatus === 'SUBSCRIBED';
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
      const data = await orderService.listHomeOrders();
      orders = data.orders;
      renderView();
    } catch (err) {
      console.warn('[Menu3D /pedidos-casa] Error al recargar pedidos:', err);
    } finally {
      isRefreshing = false;
      if (queuedRefresh) {
        queuedRefresh = false;
        refreshData();
      }
    }
  }

  function createOrderRow(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const itemsText = items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
    const totalFormatted = formatColonPrice(order.total, restaurant.currency || 'CRC');
    const cleanCustomerName = cleanDisplayText(order.customer_name) || 'Cliente';
    const cleanCustomerPhone = cleanDisplayText(order.customer_phone);
    const cleanCustomerAddress = cleanDisplayText(order.customer_address);
    const cleanOrderNotes = cleanDisplayText(order.notes);
    const pickup = isPickupAddress(cleanCustomerAddress);

    let statusPill;
    let actionCellContent;

    const isPaid = order.payment_status === PAYMENT_STATUS.PAID;
    const payLabels = { card: 'Tarjeta', cash: 'Efectivo', sinpe: 'SINPE' };
    const paymentBadge = el('span', {
      className: isPaid ? 'pill pill-ok' : 'pill pill-neutral',
      text: isPaid
        ? `Pagado · ${payLabels[order.payment_method] || 'Cobrado'}`
        : 'Por cobrar',
    });

    async function handlePayOrder(method) {
      const prevOrders = orders;
      payingOrderId = null;
      orders = orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              payment_status: PAYMENT_STATUS.PAID,
              payment_method: method,
              paid_at: new Date().toISOString(),
            }
          : o
      );
      renderView();
      try {
        await orderService.markOrderPaid(order.id, method);
        showToast(
          `Pago registrado en #${order.order_code} (${payLabels[method] || method})`,
          'success'
        );
        scheduleRefresh(200);
      } catch (err) {
        orders = prevOrders;
        renderView();
        showToast(normalizeError(err).message, 'error', 5000);
      }
    }

    const paymentActionNode = isPaid
      ? null
      : payingOrderId === order.id
        ? el(
            'div',
            { style: { display: 'inline-flex', gap: '4px', flexWrap: 'wrap' } },
            el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => handlePayOrder('sinpe') }, 'SINPE'),
            el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => handlePayOrder('card') }, 'Tarjeta'),
            el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => handlePayOrder('cash') }, 'Efectivo')
          )
        : el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => {
                payingOrderId = order.id;
                renderView();
              },
            },
            createIcon('receipt', { size: 14 }),
            el('span', { text: 'Cobrar' })
          );

    if (order.status === ORDER_STATUS.PENDING_ACCEPTANCE) {
      statusPill = el(
        'span',
        { className: 'pill pill-warn' },
        el('span', { className: 'pill__dot' }),
        'Nuevo'
      );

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
              showToast(`Pedido #${order.order_code} enviado a cocina`, 'success');
            } catch (err) {
              orders = prevOrders;
              renderView();
              showToast(normalizeError(err).message, 'error');
            }
          },
        },
        createIcon('chef-hat', { size: 15 }),
        el('span', { text: 'Aceptar y enviar a cocina' })
      );

      const rejectBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          onClick: () => {
            openRejectOrderModal({
              orderCode: order.order_code,
              originLabel: cleanCustomerName,
              onConfirm: async (reason) => {
                const prevOrders = orders;
                orders = orders.filter((o) => o.id !== order.id);
                renderView();
                try {
                  await orderService.cancelOrder(order.id, reason);
                  showToast(`Pedido #${order.order_code} rechazado`, 'info');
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

      actionCellContent = el(
        'div',
        { style: { display: 'inline-flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
        acceptBtn,
        paymentActionNode,
        rejectBtn
      );
    } else if (
      order.status === ORDER_STATUS.ACCEPTED ||
      order.status === ORDER_STATUS.PREPARING
    ) {
      statusPill = el(
        'span',
        { className: 'pill pill-brand' },
        el('span', { className: 'pill__dot' }),
        'En cocina'
      );
      actionCellContent = el(
        'div',
        { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
        paymentActionNode ||
          el('span', {
            className: 't-caption',
            text: order.status === ORDER_STATUS.PREPARING ? 'Preparándose en cocina' : 'En cola de cocina',
          })
      );
    } else if (order.status === ORDER_STATUS.DELIVERED) {
      statusPill = el(
        'span',
        { className: 'pill pill-ok' },
        el('span', { className: 'pill__dot' }),
        'Entregado'
      );
      actionCellContent = el(
        'div',
        { style: { display: 'inline-flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
        paymentActionNode || el('span', { className: 't-caption', text: 'Completado' })
      );
    } else {
      statusPill = el(
        'span',
        { className: 'pill pill-ok' },
        el('span', { className: 'pill__dot' }),
        'Listo'
      );
      const deliverBtn = el(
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
              showToast(`Pedido #${order.order_code} marcado como entregado`, 'success');
              scheduleRefresh(200);
            } catch (err) {
              orders = prevOrders;
              renderView();
              showToast(normalizeError(err).message, 'error');
            }
          },
        },
        createIcon('check', { size: 15 }),
        el('span', { text: 'Entregado' })
      );
      actionCellContent = el(
        'div',
        { style: { display: 'inline-flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
        deliverBtn,
        paymentActionNode
      );
    }

    const printBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        title: 'Imprimir ticket 80mm',
        'aria-label': `Imprimir pedido #${order.order_code}`,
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
    );

    const itemNodes = items.map((i) => {
      const itemNote = cleanDisplayText(i.notes);
      return el(
        'div',
        { className: 'home-items-summary' },
        el('span', { text: `${i.quantity}× ${cleanDisplayText(i.name) || 'Platillo'}` }),
        itemNote
          ? el('span', {
              className: 'ticket-card__note',
              style: { marginLeft: '6px' },
              text: `(${itemNote})`,
            })
          : null
      );
    });

    return el(
      'tr',
      {},
      el(
        'td',
        {},
        el(
          'div',
          { className: 'home-cell-stack' },
          el('strong', { className: 'num', text: `#${order.order_code}` }),
          el('span', { className: 't-caption num', text: formatElapsed(order.created_at) })
        )
      ),
      el(
        'td',
        {},
        el(
          'div',
          { className: 'home-cell-stack' },
          el('strong', { text: cleanCustomerName }),
          cleanCustomerPhone
            ? el(
                'a',
                {
                  className: 'home-phone-link',
                  href: `tel:${cleanCustomerPhone.replace(/\s+/g, '')}`,
                },
                createIcon('phone', { size: 13 }),
                el('span', { text: cleanCustomerPhone })
              )
            : null
        )
      ),
      el(
        'td',
        {},
        el(
          'div',
          { className: 'home-cell-stack' },
          el(
            'span',
            { className: 'home-channel-line' },
            createIcon(pickup ? 'package' : 'bike', { size: 14 }),
            el('span', { text: pickup ? 'Para llevar' : 'Domicilio' }),
            el('span', {
              className: 'home-channel-line__sub',
              text: pickup
                ? `· ${cleanCustomerAddress || 'Retiro en local'}`
                : cleanCustomerAddress
                  ? `· ${cleanCustomerAddress}`
                  : '',
            })
          ),
          ...itemNodes,
          cleanOrderNotes
            ? el('span', { className: 'ticket-card__note', text: `Nota: ${cleanOrderNotes}` })
            : null
        )
      ),
      el('td', { className: 'home-table__num num', text: totalFormatted }),
      el(
        'td',
        {},
        el('div', { className: 'home-cell-stack' }, statusPill, paymentBadge)
      ),
      el(
        'td',
        { className: 'home-table__action' },
        el(
          'div',
          { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
          printBtn,
          actionCellContent
        )
      )
    );
  }

  function renderView() {
    clearNode(pageMain);

    const newCount = orders.filter((o) => o.status === ORDER_STATUS.PENDING_ACCEPTANCE).length;
    const kitchenCount = orders.filter(
      (o) => o.status === ORDER_STATUS.ACCEPTED || o.status === ORDER_STATUS.PREPARING
    ).length;
    const readyCount = orders.filter((o) => o.status === ORDER_STATUS.READY).length;

    const filteredOrders = orders.filter((o) => {
      if (activeFilter === 'new') return o.status === ORDER_STATUS.PENDING_ACCEPTANCE;
      if (activeFilter === 'kitchen') {
        return o.status === ORDER_STATUS.ACCEPTED || o.status === ORDER_STATUS.PREPARING;
      }
      if (activeFilter === 'ready') return o.status === ORDER_STATUS.READY;
      return true;
    });

    const filtersDef = [
      { id: 'all', label: 'Todos', count: orders.length },
      { id: 'new', label: 'Nuevos', count: newCount },
      { id: 'kitchen', label: 'En cocina', count: kitchenCount },
      { id: 'ready', label: 'Listos', count: readyCount },
    ];

    const rtHealthy = isRealtimeConnected();

    pageMain.append(
      el(
        'div',
        { className: 'op-head' },
        el(
          'div',
          {},
          el('h1', { className: 'op-head__title', text: 'Pedidos casa' }),
          el('p', {
            className: 'op-head__sub num',
            text: `Para llevar y domicilio · ${orders.length} ${
              orders.length === 1 ? 'activo' : 'activos'
            }`,
          })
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
        'div',
        { className: 'home-filters', role: 'tablist', 'aria-label': 'Filtrar pedidos desde casa' },
        ...filtersDef.map((f) =>
          el(
            'button',
            {
              type: 'button',
              role: 'tab',
              className: `home-filter-btn${activeFilter === f.id ? ' is-active' : ''}`,
              'aria-selected': activeFilter === f.id ? 'true' : 'false',
              onClick: () => {
                activeFilter = f.id;
                renderView();
              },
            },
            el('span', { text: f.label }),
            el('span', { className: 'home-filter-btn__count num', text: String(f.count) })
          )
        )
      ),
      el(
        'section',
        { className: 'home-table-card', 'aria-live': 'polite' },
        filteredOrders.length > 0
          ? el(
              'table',
              { className: 'home-table' },
              el(
                'thead',
                {},
                el(
                  'tr',
                  {},
                  el('th', { scope: 'col', text: 'Pedido' }),
                  el('th', { scope: 'col', text: 'Cliente' }),
                  el('th', { scope: 'col', text: 'Detalle' }),
                  el('th', { scope: 'col', className: 'home-table__num', text: 'Total' }),
                  el('th', { scope: 'col', text: 'Estado' }),
                  el('th', { scope: 'col', className: 'home-table__action', text: 'Acción' })
                )
              ),
              el('tbody', {}, ...filteredOrders.map(createOrderRow))
            )
          : el(
              'p',
              { className: 'salon-empty' },
              'Sin pedidos desde casa en este filtro.'
            )
      )
    );
  }

  renderView();

  const unsubOrdersRt = orderService.subscribeToLiveOrders(
    restaurant.id,
    (payload) => {
      if (
        payload?.new?.order_type === 'takeaway' &&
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
  const unsubSync = subscribeToLiveChanges({
    restaurantId: restaurant.id,
    types: ['orders_updated'],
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
    unsubSync();
  };
}
