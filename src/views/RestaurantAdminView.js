/**
 * =============================================================================
 * MENU3D · PANEL 5 · ADMIN RESTAURANTE (/admin · ATRIO)
 * Capa: Presentación / Vistas (src/views/RestaurantAdminView.js)
 *
 * Organizado en 5 secciones laterales + barra superior unificada:
 *  1. Resumen          (Periodo Hoy/7d/30d, 4 KPIs en colones, Ventas por hora CSS,
 *                       Origen de pedidos, Top platillos y Datos del negocio)
 *  2. Menú y 3D/AR     (Filtro por categoría, Nuevo platillo con Escáner 360°,
 *                       gestor de categorías y edición de platillos)
 *  3. Mesas y QRs      (Sincronizado con `restaurants.table_count` + QR Casa)
 *  4. Reservas         (Dashboard con 3 KPIs dinámicos y botón "Llegaron")
 *  5. Personalización  (Logotipo, color de marca AA, 3 estilos y preview en vivo)
 * =============================================================================
 */

import { createAdminShell } from '../components/admin/AdminShell.js';
import { createDishCameraWizard } from '../components/admin/DishCameraWizard.js';
import { createPersonalizationPanel } from '../components/admin/PersonalizationPanel.js';
import { createProductRowEditor } from '../components/admin/ProductRowEditor.js';
import { createQrTableGenerator } from '../components/admin/QrTableGenerator.js';
import { createReservationsDashboard } from '../components/admin/ReservationsDashboard.js';
import { createTeamManagementPanel } from '../components/admin/TeamManagementPanel.js';
import {
  applyBrand,
  formatColonPrice,
} from '../components/ui/brand-theme.js';
import { createIcon } from '../components/ui/icons.js';
import { createOpsTopbar } from '../components/ui/OpsTopbar.js';
import { showToast } from '../components/ui/Toast.js';
import { ROLES } from '../config/constants.js';
import { authService } from '../services/auth.service.js';
import { getCurrencySymbol } from '../services/menu.service.js';
import {
  ORDER_STATUS,
  PAYMENT_STATUS,
  orderService,
} from '../services/order.service.js';
import { productService } from '../services/product.service.js';
import { reservationService } from '../services/reservation.service.js';
import { restaurantService } from '../services/restaurant.service.js';
import { staffService } from '../services/staff.service.js';
import { themeService } from '../services/theme.service.js';
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';
import {
  resolveRestaurantLogo,
  subscribeToLiveChanges,
} from '../utils/live-sync.js';
import { cleanDisplayText } from '../utils/sanitize.js';
import { getOrderTaxAmounts } from '../utils/tax-calculator.js';

function formatTodayHeader() {
  const now = new Date();
  const text = now.toLocaleDateString('es-CR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return `Hoy, ${text} · actualizado en vivo`;
}

function formatDurationMMSS(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '--:--';
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function isNonCancelledOrder(order) {
  return String(order?.status || '').toLowerCase() !== ORDER_STATUS.CANCELLED;
}

function filterOrdersByPeriod(orders, periodKey) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  let cutoff = startOfToday;
  if (periodKey === '7d') cutoff = startOfToday - 6 * dayMs;
  if (periodKey === '30d') cutoff = startOfToday - 29 * dayMs;

  return orders.filter((order) => {
    if (!isNonCancelledOrder(order)) return false;
    const ts = new Date(order.created_at || 0).getTime();
    return Number.isFinite(ts) && ts >= cutoff;
  });
}

function computeAvgKitchenSeconds(orders) {
  const durations = [];
  for (const order of orders) {
    const startRaw = order.accepted_at || order.created_at;
    const endRaw = order.ready_at || (order.status === ORDER_STATUS.READY || order.status === ORDER_STATUS.SERVED || order.status === ORDER_STATUS.DELIVERED ? order.updated_at : null);
    if (!startRaw || !endRaw) continue;
    const diffSec = (new Date(endRaw).getTime() - new Date(startRaw).getTime()) / 1000;
    if (Number.isFinite(diffSec) && diffSec >= 15 && diffSec <= 7200) {
      durations.push(diffSec);
    }
  }
  if (durations.length === 0) return 0;
  return durations.reduce((sum, v) => sum + v, 0) / durations.length;
}

/**
 * @param {{
 *   container: HTMLElement,
 *   navigate: (path: string) => void
 * }} params
 */
export async function renderRestaurantAdminView({ container, navigate, userContext = null }) {
  clearNode(container);

  let catalog = null;
  try {
    catalog = await productService.loadMyRestaurantCatalog();
  } catch (err) {
    showToast(normalizeError(err).message, 'error');
    navigate('/login');
    return () => {};
  }

  const activeUser = userContext || (await authService.getCurrentUserContext());
  const isRestaurantAdmin = activeUser?.role === ROLES.RESTAURANT_ADMIN;

  let currentRestaurant = catalog.restaurant;
  let categories = catalog.categories;
  let products = catalog.products;
  let reservations = [];
  let recentOrders = [];
  let staffList = [];
  let activeTab = 'summary'; // 'summary' | 'dishes' | 'qrs' | 'reservations' | 'branding' | 'team'
  let summaryPeriod = 'today'; // 'today' | '7d' | '30d'
  let selectedCategoryFilter = 'all';
  let showNewDishWizard = false;

  try {
    const [resList, ordList, loadedStaff] = await Promise.all([
      reservationService.listMyReservations().catch(() => []),
      orderService.listRecentOrdersForSummary().catch(() => []),
      isRestaurantAdmin ? staffService.listMyStaff().catch(() => []) : Promise.resolve([]),
    ]);
    reservations = resList;
    recentOrders = ordList;
    staffList = loadedStaff;
  } catch {
    reservations = [];
    recentOrders = [];
    staffList = [];
  }

  themeService.applyRestaurantTheme(currentRestaurant);
  applyBrand({
    brandColor: currentRestaurant.primary_color,
    logoUrl: resolveRestaurantLogo(currentRestaurant),
  });

  const workspace = el('main', { id: 'main-content', className: 'ad-main panel-enter' });

  function createSummaryTab() {
    const currency = currentRestaurant.currency || 'CRC';
    const validOrders = filterOrdersByPeriod(recentOrders, summaryPeriod);
    const totalSales = validOrders.reduce(
      (sum, ord) => sum + (Number(ord.total ?? ord.total_amount) || 0),
      0
    );
    const paidSales = validOrders
      .filter((ord) => ord.payment_status === PAYMENT_STATUS.PAID)
      .reduce((sum, ord) => sum + (Number(ord.total ?? ord.total_amount) || 0), 0);
    const unpaidSales = Math.max(0, totalSales - paidSales);
    const orderCount = validOrders.length;
    const avgTicket = orderCount > 0 ? totalSales / orderCount : 0;
    const avgKitchenSec = computeAvgKitchenSeconds(validOrders);

    const dineInCount = validOrders.filter((o) => o.order_type === 'dine_in').length;
    const homeCount = validOrders.filter((o) => o.order_type !== 'dine_in').length;
    const dineInPct = orderCount > 0 ? Math.round((dineInCount / orderCount) * 100) : 0;

    // Ventas por hora (12h a 22h)
    const hourBuckets = [];
    for (let h = 12; h <= 22; h += 1) {
      hourBuckets.push({ hour: h, total: 0 });
    }
    for (const ord of validOrders) {
      const hr = new Date(ord.created_at || 0).getHours();
      const bucket = hourBuckets.find((b) => b.hour === hr);
      if (bucket) {
        bucket.total += Number(ord.total ?? ord.total_amount) || 0;
      }
    }
    const maxHourTotal = Math.max(1, ...hourBuckets.map((b) => b.total));
    const peakBucket = hourBuckets.reduce(
      (best, cur) => (cur.total > best.total ? cur : best),
      hourBuckets[0]
    );

    // Top platillos vendidos en el período
    const dishStats = new Map();
    for (const ord of validOrders) {
      const items = Array.isArray(ord.items) ? ord.items : [];
      for (const item of items) {
        const key = item.name || item.product_id || 'Platillo';
        const prev = dishStats.get(key) || { name: key, qty: 0, revenue: 0 };
        const qty = Number(item.quantity) || 1;
        const unitPrice = Number(item.unit_price ?? item.price) || 0;
        const lineRevenue = Number(item.subtotal) || qty * unitPrice;
        prev.qty += qty;
        prev.revenue += lineRevenue;
        dishStats.set(key, prev);
      }
    }
    const topDishes = [...dishStats.values()]
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);

    const availableProductsCount = products.filter((p) => p.is_available).length;
    const models3DCount = products.filter((p) => Boolean(p.model_glb_url)).length;
    const pendingResCount = reservationService.computeKpis(reservations).unconfirmed;

    // Selector de período (Hoy · 7 días · 30 días)
    const periods = [
      { key: 'today', label: 'Hoy' },
      { key: '7d', label: '7 días' },
      { key: '30d', label: '30 días' },
    ];
    const periodSwitcher = el(
      'div',
      { className: 'seg-group', role: 'tablist', 'aria-label': 'Período del resumen' },
      ...periods.map((p) =>
        el(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `seg-btn${summaryPeriod === p.key ? ' is-active' : ''}`,
            'aria-selected': summaryPeriod === p.key ? 'true' : 'false',
            onClick: () => {
              summaryPeriod = p.key;
              renderWorkspace();
            },
          },
          p.label
        )
      )
    );

    // 4 KPIs reales
    // TODO: Agregar variación porcentual vs. período anterior cuando orderService exponga comparativa histórica.
    const kpiGrid = el(
      'section',
      { className: 'kpi-grid-4', 'aria-label': 'Indicadores clave' },
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Ventas' }),
        el('strong', {
          className: 'kpi__value price',
          text: formatColonPrice(totalSales, currency),
        }),
        el('span', {
          className: 'kpi__delta num',
          text:
            totalSales > 0
              ? `Cobrado ${formatColonPrice(paidSales, currency)} · Pend. ${formatColonPrice(unpaidSales, currency)}`
              : summaryPeriod === 'today'
                ? 'Total acumulado hoy'
                : summaryPeriod === '7d'
                  ? 'Últimos 7 días'
                  : 'Últimos 30 días',
        })
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Pedidos' }),
        el('strong', { className: 'kpi__value num', text: String(orderCount) }),
        el('span', {
          className: 'kpi__delta',
          text: `${dineInCount} mesa · ${homeCount} casa`,
        })
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Ticket promedio' }),
        el('strong', {
          className: 'kpi__value price',
          text: formatColonPrice(avgTicket, currency),
        }),
        el('span', {
          className: 'kpi__delta',
          text: orderCount > 0 ? 'Promedio por comanda' : 'Sin pedidos en período',
        })
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Tiempo medio cocina' }),
        el('strong', {
          className: 'kpi__value timer',
          text: formatDurationMMSS(avgKitchenSec),
        }),
        el('span', { className: 'kpi__delta', text: 'Meta 14:00' })
      )
    );

    // Gráfica CSS-only de Ventas por hora (12..22)
    const barChartCard = el(
      'article',
      { className: 'card' },
      el(
        'div',
        { className: 'bar-chart-head' },
        el('h2', { className: 'card-h__title', text: 'Ventas por hora' }),
        el('span', {
          className: 't-caption num',
          text:
            peakBucket.total > 0
              ? `Pico ${peakBucket.hour}:00 · ${formatColonPrice(peakBucket.total, currency)}`
              : 'Sin ventas registradas en este rango',
        })
      ),
      el(
        'div',
        { className: 'bar-chart', role: 'img', 'aria-label': 'Gráfico de ventas por hora' },
        ...hourBuckets.map((b) => {
          const heightPct =
            b.total > 0 ? Math.max(12, Math.round((b.total / maxHourTotal) * 100)) : 8;
          const isPeak = b.total > 0 && b.hour === peakBucket.hour;
          return el(
            'div',
            {
              className: 'bar-chart__col',
              title: `${b.hour}:00 · ${formatColonPrice(b.total, currency)}`,
            },
            el('div', {
              className: `bar-chart__bar${isPeak ? ' is-peak' : ''}`,
              style: { height: `${heightPct}%` },
            }),
            el('span', { className: 'bar-chart__label', text: String(b.hour) })
          );
        })
      )
    );

    // Tarjeta de Origen de pedidos + métricas reales de catálogo/operación
    // TODO: Agregar "Vistas 3D/AR", "Conversión tras ver 3D" y "Propuestas Chef IA aceptadas"
    //       cuando exista telemetría de eventos en backend.
    const originCard = el(
      'article',
      { className: 'card' },
      el('h2', { className: 'card-h__title', text: 'Origen de pedidos' }),
      el(
        'div',
        { className: 'origin-big' },
        el('strong', { className: 'origin-big__pct', text: `${dineInPct}%` }),
        el('span', { className: 't-caption', text: 'en mesa' })
      ),
      el(
        'div',
        { className: 'origin-track' },
        el('div', { className: 'origin-track__fill', style: { width: `${dineInPct}%` } })
      ),
      el(
        'div',
        { className: 'origin-legend' },
        el('span', { text: `Mesa · ${dineInCount} pedidos` }),
        el('span', { text: `Casa · ${homeCount} pedidos` })
      ),
      el(
        'div',
        { className: 'origin-metrics' },
        el(
          'div',
          { className: 'origin-metrics__row' },
          el('span', { text: 'Platillos disponibles' }),
          el('strong', { text: `${availableProductsCount} de ${products.length}` })
        ),
        el(
          'div',
          { className: 'origin-metrics__row' },
          el('span', { text: 'Platillos con 3D / AR' }),
          el('strong', { text: String(models3DCount) })
        ),
        el(
          'div',
          { className: 'origin-metrics__row' },
          el('span', { text: 'Reservas sin confirmar' }),
          el('strong', { text: String(pendingResCount) })
        )
      )
    );

    // Tabla de Platillos más vendidos
    const topDishesCard = el(
      'section',
      { className: 'tbl-card' },
      el(
        'div',
        { className: 'tbl-toolbar' },
        el('h2', { className: 'card-h__title', text: 'Platillos más vendidos' }),
        el('span', {
          className: 't-caption',
          text: `${topDishes.length} ${topDishes.length === 1 ? 'platillo' : 'platillos'} en el período`,
        })
      ),
      topDishes.length > 0
        ? el(
            'table',
            { className: 'tbl' },
            el(
              'thead',
              {},
              el(
                'tr',
                {},
                el('th', { text: 'Platillo' }),
                el('th', { className: 'tbl__num', text: 'Unidades' }),
                el('th', { className: 'tbl__num', text: 'Ingresos' })
              )
            ),
            el(
              'tbody',
              {},
              ...topDishes.map((d) =>
                el(
                  'tr',
                  {},
                  el('td', { style: { fontWeight: '600' }, text: d.name }),
                  el('td', { className: 'tbl__num', text: String(d.qty) }),
                  el('td', {
                    className: 'tbl__num',
                    text: formatColonPrice(d.revenue, currency),
                  })
                )
              )
            )
          )
        : el(
            'div',
            { style: { padding: 'var(--space-6)', textAlign: 'center' } },
            el('p', {
              className: 't-caption',
              text: 'Cuando lleguen pedidos en este período verás aquí el ranking de platillos.',
            })
          )
    );

    // Formulario de Datos del Restaurante (nombre, SINPE, descripción, reservas)
    const nameInput = el('input', {
      type: 'text',
      className: 'field__input',
      value: cleanDisplayText(currentRestaurant.name),
      maxLength: '120',
      required: true,
    });

    const sinpeInput = el('input', {
      type: 'tel',
      className: 'field__input num',
      value: cleanDisplayText(currentRestaurant.sinpe_phone),
      maxLength: '32',
      placeholder: 'Ej. 8888-1234 (visible al pedir cuenta con SINPE)',
    });

    const cleanRestDesc = cleanDisplayText(currentRestaurant.description);
    const descInput = el('textarea', {
      className: 'field__textarea',
      rows: '2',
      maxLength: '400',
      placeholder: 'Breve presentación visible en el encabezado de la carta...',
      value: cleanRestDesc,
    });
    descInput.textContent = cleanRestDesc;

    const reservationsToggle = el('input', {
      type: 'checkbox',
      className: 'switch__input',
      checked: Boolean(currentRestaurant.reservations_enabled),
    });

    const saveInfoBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary btn-sm' },
      createIcon('save', { size: 15 }),
      el('span', { text: 'Guardar datos' })
    );

    const dataForm = el(
      'form',
      {
        className: 'card',
        onSubmit: async (e) => {
          e.preventDefault();
          saveInfoBtn.disabled = true;
          saveInfoBtn.textContent = 'Guardando...';
          try {
            const updated = await restaurantService.updateMyRestaurant({
              name: nameInput.value,
              sinpe_phone: sinpeInput.value,
              description: descInput.value,
              reservations_enabled: Boolean(reservationsToggle.checked),
            });
            currentRestaurant = { ...currentRestaurant, ...updated };
            showToast('Datos del restaurante guardados.', 'success');
            rebuildShell();
          } catch (err) {
            showToast(normalizeError(err).message, 'error');
            saveInfoBtn.disabled = false;
            saveInfoBtn.replaceChildren(
              createIcon('save', { size: 15 }),
              el('span', { text: 'Guardar datos' })
            );
          }
        },
      },
      el('div', { className: 'card-h' }, el('h2', { className: 'card-h__title', text: 'Datos del restaurante' })),
      el(
        'div',
        {
          style: {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 'var(--space-3)',
          },
        },
        el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Nombre comercial' }), nameInput),
        el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Teléfono SINPE Móvil' }), sinpeInput)
      ),
      el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Subtítulo / descripción en la carta' }), descInput),
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--space-3)',
          },
        },
        el(
          'label',
          { className: 'switch' },
          reservationsToggle,
          el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
          el('span', { className: 't-caption', text: 'Mostrar botón "Reservar" en la carta pública' })
        ),
        saveInfoBtn
      )
    );

    // Tarjeta de Cierre de Caja (Hoy) + Exportar CSV (exclusiva para restaurant_admin)
    function escapeCsvCell(value) {
      const str = String(value ?? '');
      // Protege contra CSV formula injection (=, +, -, @ al inicio)
      const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
      if (/[",\r\n]/.test(safe)) {
        return `"${safe.replace(/"/g, '""')}"`;
      }
      return safe;
    }

    function exportDailyCashCloseCsv(todayOrdersList) {
      const activeOrdersOnly = (todayOrdersList || []).filter(isNonCancelledOrder);
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const filename = `cierre-caja-${yyyy}-${mm}-${dd}.csv`;

      const methodLabels = {
        card: 'Tarjeta',
        sinpe: 'SINPE Móvil',
        cash: 'Efectivo',
      };
      const statusLabels = {
        pending_acceptance: 'Pendiente',
        accepted: 'Aceptada',
        preparing: 'En cocina',
        ready: 'Lista',
        delivered: 'Entregada',
        cancelled: 'Cancelada',
      };

      const headers = [
        'Ticket',
        'Fecha y hora',
        'Tipo',
        'Mesa o cliente',
        'Método de pago',
        'Estado de pago',
        'Estado de comanda',
        `Subtotal (${currency})`,
        `IVA (${currency})`,
        `Servicio (${currency})`,
        `Total (${currency})`,
      ];

      const rows = activeOrdersOnly.map((ord) => {
        const dtStr = ord.created_at
          ? new Date(ord.created_at).toLocaleString('es-CR', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })
          : '';
        const isDineIn = ord.order_type === 'dine_in';
        const originTarget = isDineIn
          ? `Mesa ${cleanDisplayText(ord.table_number) || '-'}`
          : cleanDisplayText(ord.customer_name) || 'Cliente casa';
        const payMethod =
          ord.payment_status === PAYMENT_STATUS.PAID
            ? methodLabels[ord.payment_method] || 'Cobrado'
            : 'Sin cobrar';
        const payState =
          ord.payment_status === PAYMENT_STATUS.PAID ? 'Pagado' : 'Pendiente';
        const taxParts = getOrderTaxAmounts(ord, currentRestaurant);

        return [
          `#${cleanDisplayText(ord.order_code)}`,
          dtStr,
          isDineIn ? 'Salón' : 'Pedidos casa',
          originTarget,
          payMethod,
          payState,
          statusLabels[ord.status] || ord.status || '',
          taxParts.subtotal.toFixed(2),
          taxParts.iva.toFixed(2),
          taxParts.service.toFixed(2),
          taxParts.total.toFixed(2),
        ]
          .map(escapeCsvCell)
          .join(',');
      });

      const csvContent = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}\r\n`;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`Archivo ${filename} descargado`, 'success');
    }

    const todayOrders = filterOrdersByPeriod(recentOrders, 'today').filter(isNonCancelledOrder);
    let todayCardTotal = 0;
    let todaySinpeTotal = 0;
    let todayCashTotal = 0;
    let todayUnpaidTotal = 0;
    let todaySubtotal = 0;
    let todayIva = 0;
    let todayService = 0;
    let todayTotal = 0;

    for (const ord of todayOrders) {
      if (!isNonCancelledOrder(ord)) continue;
      const taxParts = getOrderTaxAmounts(ord, currentRestaurant);
      todaySubtotal += taxParts.subtotal;
      todayIva += taxParts.iva;
      todayService += taxParts.service;
      todayTotal += taxParts.total;
      if (ord.payment_status === PAYMENT_STATUS.PAID) {
        if (ord.payment_method === 'card') todayCardTotal += taxParts.total;
        else if (ord.payment_method === 'sinpe') todaySinpeTotal += taxParts.total;
        else if (ord.payment_method === 'cash') todayCashTotal += taxParts.total;
      } else {
        todayUnpaidTotal += taxParts.total;
      }
    }

    const showServiceMetric =
      todayService > 0 || Number(currentRestaurant?.service_charge_rate || 0) > 0;

    const cashCloseCard = isRestaurantAdmin
      ? el(
          'section',
          { className: 'card', 'aria-label': 'Cierre de Caja del día' },
          el(
            'div',
            { className: 'card-h' },
            el(
              'div',
              {},
              el('h2', { className: 'card-h__title', text: 'Cierre de Caja (Hoy)' }),
              el('p', {
                className: 't-caption',
                text:
                  todayUnpaidTotal > 0
                    ? `${todayOrders.length} comandas hoy · Pendiente de cobro: ${formatColonPrice(todayUnpaidTotal, currency)}`
                    : `${todayOrders.length} ${todayOrders.length === 1 ? 'comanda' : 'comandas'} hoy · Todas las cuentas cobradas`,
              })
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => exportDailyCashCloseCsv(todayOrders),
              },
              createIcon('download', { size: 15 }),
              el('span', { text: 'Exportar CSV' })
            )
          ),
          el(
            'div',
            { className: 'kpi-grid-4' },
            el(
              'div',
              { className: 'kpi' },
              el('span', { className: 'kpi__label', text: 'Tarjeta' }),
              el('strong', {
                className: 'kpi__value price',
                text: formatColonPrice(todayCardTotal, currency),
              })
            ),
            el(
              'div',
              { className: 'kpi' },
              el('span', { className: 'kpi__label', text: 'SINPE Móvil' }),
              el('strong', {
                className: 'kpi__value price',
                text: formatColonPrice(todaySinpeTotal, currency),
              })
            ),
            el(
              'div',
              { className: 'kpi' },
              el('span', { className: 'kpi__label', text: 'Efectivo' }),
              el('strong', {
                className: 'kpi__value price',
                text: formatColonPrice(todayCashTotal, currency),
              })
            ),
            el(
              'div',
              { className: 'kpi' },
              el('span', { className: 'kpi__label', text: 'Total del día' }),
              el('strong', {
                className: 'kpi__value price',
                text: formatColonPrice(todayTotal, currency),
              })
            )
          ),
          el(
            'div',
            { className: 'origin-metrics', style: { marginTop: 'var(--space-2)' } },
            el(
              'div',
              { className: 'origin-metrics__row' },
              el('span', { text: 'Subtotal contable' }),
              el('strong', {
                className: 'num',
                text: formatColonPrice(todaySubtotal, currency),
              })
            ),
            el(
              'div',
              { className: 'origin-metrics__row' },
              el('span', { text: 'IVA acumulado' }),
              el('strong', {
                className: 'num',
                text: formatColonPrice(todayIva, currency),
              })
            ),
            showServiceMetric
              ? el(
                  'div',
                  { className: 'origin-metrics__row' },
                  el('span', { text: 'Impuesto de servicio (mesa)' }),
                  el('strong', {
                    className: 'num',
                    text: formatColonPrice(todayService, currency),
                  })
                )
              : null
          )
        )
      : null;

    return el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' } },
      el(
        'header',
        { className: 'ad-head' },
        el(
          'div',
          {},
          el('h1', { className: 'ad-head__title', text: 'Resumen' }),
          el('p', { className: 'ad-head__sub', text: formatTodayHeader() })
        ),
        periodSwitcher
      ),
      kpiGrid,
      cashCloseCard,
      el('div', { className: 'ad-analytics-row' }, barChartCard, originCard),
      topDishesCard,
      dataForm
    );
  }

  function createCategoryManagerSection() {
    const newCatInput = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Ej. Entradas, Fuertes, Postres, Bebidas...',
      maxLength: '60',
    });

    const addCatForm = el(
      'form',
      {
        style: {
          display: 'flex',
          gap: 'var(--space-2)',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
        },
        onSubmit: async (e) => {
          e.preventDefault();
          if (!newCatInput.value.trim()) return;
          try {
            const created = await productService.createCategory({
              name: newCatInput.value,
              displayOrder: categories.length + 1,
            });
            categories = [...categories, created];
            newCatInput.value = '';
            showToast(`Categoría "${created.name}" agregada.`, 'success');
            renderWorkspace();
          } catch (err) {
            showToast(normalizeError(err).message, 'error');
          }
        },
      },
      el(
        'label',
        { className: 'field', style: { flex: '1', minWidth: '220px' } },
        el('span', { className: 'field__label', text: 'Nueva categoría' }),
        newCatInput
      ),
      el(
        'button',
        { type: 'submit', className: 'btn btn-outline' },
        createIcon('plus', { size: 15 }),
        el('span', { text: 'Agregar categoría' })
      )
    );

    const categoryRows = categories.map((cat) => {
      const dishCountInCat = products.filter((p) => p.category_id === cat.id).length;

      const editNameInput = el('input', {
        type: 'text',
        className: 'field__input',
        value: cat.name,
        maxLength: '60',
        style: { flex: '1', minWidth: '180px' },
      });

      const updateCatBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          onClick: async () => {
            const nextName = editNameInput.value.trim();
            if (!nextName) {
              showToast('Escribe un nombre para la categoría.', 'error');
              return;
            }
            updateCatBtn.disabled = true;
            updateCatBtn.textContent = 'Guardando...';
            try {
              const updated = await productService.updateCategory(cat.id, {
                name: nextName,
              });
              categories = categories.map((c) => (c.id === updated.id ? updated : c));
              showToast(`Categoría actualizada a "${updated.name}".`, 'success');
              renderWorkspace();
            } catch (err) {
              showToast(normalizeError(err).message, 'error');
              updateCatBtn.disabled = false;
              updateCatBtn.replaceChildren(
                createIcon('save', { size: 14 }),
                el('span', { text: 'Guardar' })
              );
            }
          },
        },
        createIcon('save', { size: 14 }),
        el('span', { text: 'Guardar' })
      );

      let confirmDeleteCat = false;
      const deleteCatBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-danger-outline btn-sm',
          onClick: async () => {
            if (!confirmDeleteCat) {
              confirmDeleteCat = true;
              deleteCatBtn.replaceChildren(el('span', { text: 'Confirmar' }));
              setTimeout(() => {
                if (deleteCatBtn.isConnected && confirmDeleteCat) {
                  confirmDeleteCat = false;
                  deleteCatBtn.replaceChildren(
                    createIcon('trash', { size: 14 }),
                    el('span', { text: 'Eliminar' })
                  );
                }
              }, 3500);
              return;
            }

            deleteCatBtn.disabled = true;
            deleteCatBtn.textContent = 'Eliminando...';
            try {
              await productService.deleteCategory(cat.id);
              const refreshed = await productService.loadMyRestaurantCatalog();
              categories = refreshed.categories;
              products = refreshed.products;
              if (selectedCategoryFilter === cat.id) {
                selectedCategoryFilter = 'all';
              }
              showToast(`Categoría "${cat.name}" eliminada.`, 'info');
              renderWorkspace();
            } catch (err) {
              deleteCatBtn.disabled = false;
              deleteCatBtn.replaceChildren(
                createIcon('trash', { size: 14 }),
                el('span', { text: 'Eliminar' })
              );
              showToast(normalizeError(err).message, 'error');
            }
          },
        },
        createIcon('trash', { size: 14 }),
        el('span', { text: 'Eliminar' })
      );

      return el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            flexWrap: 'wrap',
            padding: 'var(--space-2) var(--space-3)',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
          },
        },
        editNameInput,
        el('span', {
          className: 't-caption num',
          style: { minWidth: '82px' },
          text: `${dishCountInCat} ${dishCountInCat === 1 ? 'platillo' : 'platillos'}`,
        }),
        updateCatBtn,
        deleteCatBtn
      );
    });

    return el(
      'details',
      { className: 'card' },
      el(
        'summary',
        {
          style: {
            cursor: 'pointer',
            fontWeight: 'var(--fw-semibold)',
            fontSize: 'var(--fs-14)',
            color: 'var(--fg)',
            listStyle: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          },
        },
        el('span', { text: `Administrar categorías (${categories.length})` }),
        el('span', { className: 't-caption', text: 'Expandir / contraer' })
      ),
      el(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', marginTop: 'var(--space-3)' } },
        addCatForm,
        ...categoryRows
      )
    );
  }

  function createMenuAnd3DTab() {
    const catMap = new Map(categories.map((c) => [c.id, c.name]));

    const filteredProducts =
      selectedCategoryFilter === 'all'
        ? products
        : products.filter((p) => p.category_id === selectedCategoryFilter);

    const catPills = el(
      'div',
      { className: 'seg-group', role: 'tablist', 'aria-label': 'Filtrar por categoría', style: { flexWrap: 'wrap' } },
      el(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `seg-btn${selectedCategoryFilter === 'all' ? ' is-active' : ''}`,
          'aria-selected': selectedCategoryFilter === 'all' ? 'true' : 'false',
          onClick: () => {
            selectedCategoryFilter = 'all';
            renderWorkspace();
          },
        },
        `Todas (${products.length})`
      ),
      ...categories.map((cat) => {
        const count = products.filter((p) => p.category_id === cat.id).length;
        const active = selectedCategoryFilter === cat.id;
        return el(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `seg-btn${active ? ' is-active' : ''}`,
            'aria-selected': active ? 'true' : 'false',
            onClick: () => {
              selectedCategoryFilter = cat.id;
              renderWorkspace();
            },
          },
          `${cat.name} (${count})`
        );
      })
    );

    const toggleNewDishBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary',
        onClick: () => {
          showNewDishWizard = !showNewDishWizard;
          renderWorkspace();
        },
      },
      createIcon(showNewDishWizard ? 'x' : 'plus', { size: 16 }),
      el('span', { text: showNewDishWizard ? 'Cerrar formulario' : 'Nuevo platillo' })
    );

    const wizardNode = showNewDishWizard
      ? createDishCameraWizard({
          restaurant: currentRestaurant,
          categories,
          onDishCreated: (newDish) => {
            products = [newDish, ...products];
            showNewDishWizard = false;
            renderWorkspace();
          },
        })
      : null;

    const productCards =
      filteredProducts.length > 0
        ? filteredProducts.map((prod) =>
            createProductRowEditor({
              product: prod,
              categories,
              categoryName: catMap.get(prod.category_id) || 'Carta',
              currency: currentRestaurant.currency || 'CRC',
              onUpdated: (updatedProd) => {
                products = products.map((p) =>
                  p.id === updatedProd.id ? { ...p, ...updatedProd } : p
                );
              },
              onDeleted: (deletedId) => {
                products = products.filter((p) => p.id !== deletedId);
                renderWorkspace();
              },
            })
          )
        : [
            el(
              'div',
              { className: 'card', style: { textAlign: 'center', padding: 'var(--space-8)' } },
              el('p', {
                className: 't-body',
                style: { color: 'var(--muted)' },
                text: 'No hay platillos en esta categoría. Pulsa "Nuevo platillo" para crear uno.',
              })
            ),
          ];

    return el(
      'section',
      { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' } },
      el(
        'header',
        { className: 'ad-head' },
        el(
          'div',
          {},
          el('h1', { className: 'ad-head__title', text: 'Menú y 3D/AR' }),
          el('p', {
            className: 'ad-head__sub',
            text: `${products.length} platillos · ${products.filter((p) => Boolean(p.model_glb_url)).length} con modelo 3D activo`,
          })
        ),
        toggleNewDishBtn
      ),
      wizardNode,
      catPills,
      createCategoryManagerSection(),
      el('div', { className: 'admin-product-list' }, ...productCards)
    );
  }

  function renderWorkspace() {
    clearNode(workspace);

    if (!currentRestaurant.is_active) {
      workspace.appendChild(
        el(
          'div',
          { className: 'card' },
          el('span', { className: 'label', text: 'SERVICIO PAUSADO' }),
          el('h1', {
            className: 'ad-head__title',
            text: 'Tu restaurante se encuentra temporalmente inactivo',
          }),
          el('p', {
            className: 't-caption',
            text: 'Comunícate con el administrador de plataforma para reactivar el servicio.',
          })
        )
      );
      return;
    }

    if (activeTab === 'summary') {
      workspace.appendChild(createSummaryTab());
      return;
    }

    if (activeTab === 'qrs') {
      workspace.appendChild(
        createQrTableGenerator({
          restaurant: currentRestaurant,
          onTableCountSaved: (newCount) => {
            currentRestaurant = { ...currentRestaurant, table_count: newCount };
            rebuildShell();
          },
        })
      );
      return;
    }

    if (activeTab === 'reservations') {
      workspace.appendChild(
        createReservationsDashboard({
          restaurant: currentRestaurant,
          reservations,
          onReservationsChanged: (nextList) => {
            reservations = nextList;
          },
          onRestaurantUpdated: (updated) => {
            currentRestaurant = { ...currentRestaurant, ...updated };
          },
        })
      );
      return;
    }

    if (activeTab === 'branding') {
      workspace.appendChild(
        createPersonalizationPanel({
          restaurant: currentRestaurant,
          onRestaurantUpdated: (updated) => {
            currentRestaurant = { ...currentRestaurant, ...updated };
            rebuildShell();
          },
          onVisualThemeChanged: () => {
            rebuildShell();
          },
        })
      );
      return;
    }

    if (activeTab === 'team' && isRestaurantAdmin) {
      workspace.appendChild(
        createTeamManagementPanel({
          staff: staffList,
          onStaffChanged: (nextStaff) => {
            staffList = nextStaff;
          },
        })
      );
      return;
    }

    workspace.appendChild(createMenuAnd3DTab());
  }

  function rebuildShell() {
    clearNode(container);
    renderWorkspace();

    const symbol = getCurrencySymbol(currentRestaurant.currency || 'CRC');
    const pendingResCount = reservationService.computeKpis(reservations).unconfirmed;
    const tableCount = Number(currentRestaurant.table_count) || 0;

    const topbar = createOpsTopbar({
      activePanel: 'admin',
      role: ROLES.RESTAURANT_ADMIN,
      restaurantSlug: currentRestaurant.slug,
      restaurantName: currentRestaurant.name,
      userName: activeUser?.full_name || activeUser?.username || '',
      navigate,
      onLogout: async () => {
        await authService.logout();
        navigate('/login');
      },
      onThemeChange: () => {
        if (activeTab === 'branding') {
          renderWorkspace();
        }
      },
    });

    const navItems = [
      {
        id: 'summary',
        label: 'Resumen',
        icon: 'layout-grid',
        active: activeTab === 'summary',
        onClick: () => {
          activeTab = 'summary';
          rebuildShell();
        },
      },
      {
        id: 'dishes',
        label: 'Menú y 3D/AR',
        icon: 'book-open',
        active: activeTab === 'dishes',
        onClick: () => {
          activeTab = 'dishes';
          rebuildShell();
        },
      },
      {
        id: 'qrs',
        label: 'Mesas y QRs',
        icon: 'qr-code',
        active: activeTab === 'qrs',
        onClick: () => {
          activeTab = 'qrs';
          rebuildShell();
        },
      },
      {
        id: 'reservations',
        label: 'Reservas',
        icon: 'calendar',
        active: activeTab === 'reservations',
        badge: pendingResCount,
        onClick: () => {
          activeTab = 'reservations';
          rebuildShell();
        },
      },
      {
        id: 'branding',
        label: 'Personalización',
        icon: 'palette',
        active: activeTab === 'branding',
        onClick: () => {
          activeTab = 'branding';
          rebuildShell();
        },
      },
    ];

    if (isRestaurantAdmin) {
      navItems.push({
        id: 'team',
        label: 'Equipo',
        icon: 'users',
        allowedRoles: [ROLES.RESTAURANT_ADMIN],
        active: activeTab === 'team',
        badge: staffList.filter((m) => m.is_active).length || null,
        onClick: () => {
          activeTab = 'team';
          rebuildShell();
        },
      });
    }

    const shell = createAdminShell({
      roleLabel: 'RESTAURANTE',
      title: currentRestaurant.name,
      subtitle: `${symbol} ${currentRestaurant.currency || 'CRC'}${tableCount > 0 ? ` · ${tableCount} mesas` : ''}`,
      logoUrl: resolveRestaurantLogo(currentRestaurant),
      userRole: activeUser?.role || null,
      navItems,
      mainContent: workspace,
    });

    container.append(topbar, shell);
  }

  rebuildShell();

  function isUserTyping() {
    const activeEl = document.activeElement;
    return Boolean(
      activeEl &&
        workspace.contains(activeEl) &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT')
    );
  }

  // Suscripción en vivo a catálogo, colores, pedidos y reservas
  const unsubscribeCatalog = subscribeToLiveChanges({
    restaurantId: currentRestaurant.id,
    slug: currentRestaurant.slug,
    types: ['restaurant_updated', 'catalog_updated'],
    onUpdate: async () => {
      try {
        const refreshed = await productService.loadMyRestaurantCatalog();
        const prevCurrency = currentRestaurant.currency;
        const prevName = currentRestaurant.name;

        currentRestaurant = refreshed.restaurant;
        categories = refreshed.categories;
        products = refreshed.products;

        themeService.applyRestaurantTheme(currentRestaurant);
        applyBrand({
          brandColor: currentRestaurant.primary_color,
          logoUrl: resolveRestaurantLogo(currentRestaurant),
        });

        if (!isUserTyping()) {
          if (
            prevCurrency !== currentRestaurant.currency ||
            prevName !== currentRestaurant.name
          ) {
            rebuildShell();
          } else {
            renderWorkspace();
          }
        }
      } catch {
        // Ignora errores silenciosos
      }
    },
  });

  const unsubscribeReservationsRt = reservationService.subscribeToLiveReservations(
    currentRestaurant.id,
    async () => {
      try {
        reservations = await reservationService.listMyReservations();
        if (!isUserTyping()) {
          if (activeTab === 'reservations' || activeTab === 'summary') {
            rebuildShell();
          }
        }
      } catch {
        // Ignora microcortes
      }
    }
  );

  const unsubscribeOrdersRt = orderService.subscribeToLiveOrders(
    currentRestaurant.id,
    async () => {
      try {
        recentOrders = await orderService.listRecentOrdersForSummary();
        if (activeTab === 'summary' && !isUserTyping()) {
          renderWorkspace();
        }
      } catch {
        // Ignora microcortes
      }
    }
  );

  return () => {
    unsubscribeCatalog();
    unsubscribeReservationsRt();
    unsubscribeOrdersRt();
  };
}
