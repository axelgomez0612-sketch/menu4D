/**
 * =============================================================================
 * MENU3D · PANEL 4 — COCINA KDS DE ALTO CONTRASTE (/cocina · DISEÑO ATRIO)
 * Capa: Presentación / Vistas (src/views/KitchenView.js)
 *
 * - Paleta oscura mate `.kds` independiente del tema global.
 * - Muestra EXCLUSIVAMENTE comandas `accepted` y `preparing` en orden FIFO.
 * - Cronómetro en vivo `MM:SS` (>8 min ámbar `.late`, >15 min rojo `.critical`).
 * - Botones táctiles de 64 px: "Empezar a preparar" y "Marcar como listo".
 * - Realtime (`public.orders`) + fallback cada 10 s si se desconecta.
 * =============================================================================
 */

import { initVisualTheme } from '../components/ui/brand-theme.js';
import { createIcon } from '../components/ui/icons.js';
import { createOpsTopbar } from '../components/ui/OpsTopbar.js';
import { showToast } from '../components/ui/Toast.js';
import { authService } from '../services/auth.service.js';
import { ORDER_STATUS, ORDER_TYPE, orderService } from '../services/order.service.js';
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';
import { subscribeToLiveChanges } from '../utils/live-sync.js';
import { cleanDisplayText } from '../utils/sanitize.js';
import { playNewOrderAlert } from '../utils/sound-alerts.js';
import { printThermalOrderTicket } from '../utils/thermal-print.js';

function getTimerParts(isoDate) {
  const totalSeconds = Math.max(
    0,
    Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000)
  );
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const severity = mins >= 15 ? 'critical' : mins >= 8 ? 'late' : 'normal';
  return { formatted, mins, totalSeconds, severity };
}

function formatClockHHMM() {
  return new Date().toLocaleTimeString('es-CR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatAvgMinutes(ordersList) {
  if (!ordersList.length) return '00:00';
  const sumSec = ordersList.reduce((acc, ord) => {
    const start = ord.accepted_at || ord.created_at;
    return acc + Math.max(0, Math.floor((Date.now() - new Date(start).getTime()) / 1000));
  }, 0);
  const avgSec = Math.round(sumSec / ordersList.length);
  const m = Math.floor(avgSec / 60);
  const s = avgSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export async function renderKitchenView({ container, navigate, userContext = null }) {
  initVisualTheme();
  clearNode(container);

  let restaurant = null;
  let activeUser = userContext;
  let orders = [];

  try {
    const data = await orderService.listKitchenQueue();
    restaurant = data.restaurant;
    activeUser = data.user || activeUser;
    orders = data.orders;
  } catch (err) {
    showToast(normalizeError(err).message, 'error');
    navigate('/login');
    return () => {};
  }

  document.title = `Cocina · ${restaurant.name}`;

  const topbar = createOpsTopbar({
    activePanel: 'kitchen',
    role: activeUser?.role || 'kitchen',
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

  // Screen Wake Lock API: mantiene encendida la pantalla/tablet de cocina
  let wakeLockSentinel = null;
  async function requestKitchenWakeLock() {
    if (
      typeof navigator === 'undefined' ||
      !('wakeLock' in navigator) ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    try {
      if (wakeLockSentinel && !wakeLockSentinel.released) return;
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    } catch {
      // Ignora si el dispositivo/navegador restringe Wake Lock
    }
  }
  requestKitchenWakeLock();

  const statNewVal = el('strong', { className: 'kds-stat__val num', text: '0' });
  const statPrepVal = el('strong', { className: 'kds-stat__val num', text: '0' });
  const statAvgVal = el('strong', { className: 'kds-stat__val num', text: '00:00' });
  const clockNode = el('span', { className: 'kds-clock clock', text: formatClockHHMM() });
  const syncTextNode = el('span', { text: 'En vivo' });
  const syncTagNode = el(
    'span',
    { className: 'kds-sync-tag', 'aria-live': 'polite' },
    el('span', { className: 'kds-sync-tag__dot' }),
    syncTextNode
  );

  const ticketsGrid = el('section', {
    className: 'kds-grid',
    'aria-label': 'Comandas activas en cocina',
    'aria-live': 'polite',
  });

  const kdsMain = el(
    'main',
    { id: 'main-content', className: 'kds panel-enter' },
    el(
      'header',
      { className: 'kds-head' },
      el(
        'div',
        { className: 'kds-head__left' },
        createIcon('chef-hat', { size: 24 }),
        el('h1', { className: 'kds-head__title', text: 'Cocina' })
      ),
      el(
        'div',
        { className: 'kds-head__stats' },
        el('div', { className: 'kds-stat' }, statNewVal, el('span', { className: 'kds-stat__label', text: 'Nuevas' })),
        el('div', { className: 'kds-stat' }, statPrepVal, el('span', { className: 'kds-stat__label', text: 'Preparando' })),
        el('div', { className: 'kds-stat' }, statAvgVal, el('span', { className: 'kds-stat__label', text: 'Tiempo medio' }))
      ),
      el('div', { className: 'kds-head__right' }, syncTagNode, clockNode)
    ),
    ticketsGrid
  );

  container.append(topbar, kdsMain);

  let ordersRtStatus = 'CONNECTING';
  let isRefreshing = false;
  let queuedRefresh = false;

  /** @type {Array<{ cardEl: HTMLElement, timerEl: HTMLElement, startIso: string }>} */
  let activeTimerRefs = [];

  function isRealtimeConnected() {
    return ordersRtStatus === 'SUBSCRIBED';
  }

  function syncLiveBadge() {
    const healthy = isRealtimeConnected();
    syncTagNode.classList.toggle('kds-sync-tag--fallback', !healthy);
    syncTextNode.textContent = healthy ? 'En vivo' : 'Sync 10 s';
  }

  let refreshDebounceId = null;

  function scheduleRefresh(delayMs = 150) {
    if (refreshDebounceId) clearTimeout(refreshDebounceId);
    refreshDebounceId = setTimeout(() => {
      refreshDebounceId = null;
      refreshQueue();
    }, delayMs);
  }

  async function refreshQueue() {
    if (isRefreshing) {
      queuedRefresh = true;
      return;
    }
    isRefreshing = true;
    try {
      const data = await orderService.listKitchenQueue();
      orders = data.orders;
      renderTickets();
    } catch (err) {
      console.warn('[Menu3D /cocina] Error al recargar cola KDS:', err);
    } finally {
      isRefreshing = false;
      if (queuedRefresh) {
        queuedRefresh = false;
        refreshQueue();
      }
    }
  }

  function createTicketCard(order) {
    const isPreparing = order.status === ORDER_STATUS.PREPARING;
    const isDineIn = order.order_type === ORDER_TYPE.DINE_IN;
    const startIso = order.accepted_at || order.created_at;
    const timerInfo = getTimerParts(startIso);
    const items = Array.isArray(order.items) ? order.items : [];

    const timerNode = el('span', { className: 'kt-timer timer', text: timerInfo.formatted });

    const actionBtn = isPreparing
      ? el(
          'button',
          {
            type: 'button',
            className: 'kt-btn kt-btn--ready',
            onClick: async () => {
              const prevOrders = orders;
              orders = orders.filter((o) => o.id !== order.id);
              renderTickets();
              try {
                await orderService.markOrderReady(order.id);
                showToast(`Comanda #${order.order_code} marcada como lista`, 'success');
              } catch (err) {
                orders = prevOrders;
                renderTickets();
                showToast(normalizeError(err).message, 'error');
              }
            },
          },
          createIcon('check', { size: 20 }),
          el('span', { text: 'Marcar como listo' })
        )
      : el(
          'button',
          {
            type: 'button',
            className: 'kt-btn kt-btn--start',
            onClick: async () => {
              const prevOrders = orders;
              orders = orders.map((o) =>
                o.id === order.id
                  ? { ...o, status: ORDER_STATUS.PREPARING, preparing_at: new Date().toISOString() }
                  : o
              );
              renderTickets();
              try {
                await orderService.startPreparingOrder(order.id);
                showToast(`Comanda #${order.order_code} en preparación`, 'info');
              } catch (err) {
                orders = prevOrders;
                renderTickets();
                showToast(normalizeError(err).message, 'error');
              }
            },
          },
          createIcon('flame', { size: 20 }),
          el('span', { text: 'Empezar a preparar' })
        );

    const cleanCustomer = cleanDisplayText(order.customer_name);
    const cleanOrderNotes = cleanDisplayText(order.notes);
    const cleanTable = cleanDisplayText(order.table_number) || '-';

    const card = el(
      'article',
      {
        className: `kt${
          timerInfo.severity === 'critical'
            ? ' critical'
            : timerInfo.severity === 'late'
              ? ' late'
              : ''
        }`,
      },
      el(
        'div',
        { className: 'kt__head' },
        el(
          'div',
          { className: 'kt__origin-col' },
          el('span', {
            className: `kt-origin ${isDineIn ? 'kt-origin--table' : 'kt-origin--home'}`,
            text: isDineIn ? `MESA ${cleanTable}` : 'DESDE CASA',
          }),
          el('span', {
            className: 'kt__meta num',
            text: cleanCustomer
              ? `#${order.order_code} · ${cleanCustomer}`
              : `#${order.order_code}`,
          })
        ),
        el(
          'div',
          { className: 'kt__timer-col' },
          el(
            'div',
            { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                title: 'Imprimir comanda 80mm',
                'aria-label': `Imprimir comanda #${order.order_code}`,
                onClick: () =>
                  printThermalOrderTicket({
                    restaurant,
                    restaurantName: restaurant.name,
                    currency: restaurant.currency || 'CRC',
                    order,
                    mode: 'kitchen',
                  }),
              },
              createIcon('printer', { size: 14 })
            ),
            timerNode
          ),
          el('span', {
            className: `kt__state${isPreparing ? ' kt__state--preparing' : ''}`,
            text: isPreparing ? 'PREPARANDO' : 'NUEVA',
          })
        )
      ),
      el(
        'ul',
        { className: 'kt__items', role: 'list' },
        ...items.map((item) => {
          const itemNote = cleanDisplayText(item.notes);
          return el(
            'li',
            { className: 'kt__item' },
            el('span', { className: 'kt__qty num', text: String(item.quantity) }),
            el(
              'div',
              { className: 'kt__item-body' },
              el('strong', { className: 'kt__name', text: cleanDisplayText(item.name) || 'Platillo' }),
              itemNote ? el('span', { className: 'kt__note', text: itemNote }) : null
            )
          );
        })
      ),
      cleanOrderNotes
        ? el('div', { className: 'kt__general-note', text: `Nota: ${cleanOrderNotes}` })
        : null,
      actionBtn
    );

    activeTimerRefs.push({ cardEl: card, timerEl: timerNode, startIso });
    return card;
  }

  function renderTickets() {
    clearNode(ticketsGrid);
    activeTimerRefs = [];

    const activeQueue = orders.filter(
      (o) => o.status === ORDER_STATUS.ACCEPTED || o.status === ORDER_STATUS.PREPARING
    );

    const newCount = activeQueue.filter((o) => o.status === ORDER_STATUS.ACCEPTED).length;
    const prepCount = activeQueue.filter((o) => o.status === ORDER_STATUS.PREPARING).length;

    statNewVal.textContent = String(newCount);
    statPrepVal.textContent = String(prepCount);
    statAvgVal.textContent = formatAvgMinutes(activeQueue);

    if (activeQueue.length === 0) {
      ticketsGrid.appendChild(
        el(
          'div',
          { className: 'kds-empty' },
          createIcon('chef-hat', { size: 36 }),
          el('h2', { className: 'kds-empty__title', text: 'Cocina al día' }),
          el('p', {
            className: 'kds-empty__sub',
            text: 'En cuanto se acepte una comanda en Salón o Pedidos Casa aparecerá aquí automáticamente.',
          })
        )
      );
      return;
    }

    ticketsGrid.append(...activeQueue.map(createTicketCard));
  }

  renderTickets();
  syncLiveBadge();

  const unsubOrdersRt = orderService.subscribeToLiveOrders(
    restaurant.id,
    (payload) => {
      if (
        payload?.new?.status === ORDER_STATUS.ACCEPTED &&
        payload?.old?.status !== ORDER_STATUS.ACCEPTED
      ) {
        playNewOrderAlert();
      }
      scheduleRefresh(150);
    },
    (status) => {
      const wasConnected = ordersRtStatus === 'SUBSCRIBED';
      ordersRtStatus = status;
      syncLiveBadge();
      if (status === 'SUBSCRIBED' && !wasConnected) {
        scheduleRefresh(100);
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
      refreshQueue();
    }
  }, 10000);

  const handleVisibilityOrOnline = () => {
    if (document.visibilityState === 'visible') {
      requestKitchenWakeLock();
      scheduleRefresh(100);
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityOrOnline);
  window.addEventListener('online', handleVisibilityOrOnline);

  // Actualiza reloj HH:MM y cronometros MM:SS cada segundo sin reconstruir el DOM
  const secondTickId = setInterval(() => {
    clockNode.textContent = formatClockHHMM();
    for (const ref of activeTimerRefs) {
      const info = getTimerParts(ref.startIso);
      ref.timerEl.textContent = info.formatted;
      ref.cardEl.classList.toggle('late', info.severity === 'late');
      ref.cardEl.classList.toggle('critical', info.severity === 'critical');
    }
    const activeQueue = orders.filter(
      (o) => o.status === ORDER_STATUS.ACCEPTED || o.status === ORDER_STATUS.PREPARING
    );
    statAvgVal.textContent = formatAvgMinutes(activeQueue);
  }, 1000);

  return () => {
    if (refreshDebounceId) clearTimeout(refreshDebounceId);
    if (wakeLockSentinel && !wakeLockSentinel.released) {
      wakeLockSentinel.release().catch(() => {});
      wakeLockSentinel = null;
    }
    clearInterval(secondTickId);
    clearInterval(fallbackSyncId);
    document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    window.removeEventListener('online', handleVisibilityOrOnline);
    unsubOrdersRt();
    unsubSync();
  };
}
