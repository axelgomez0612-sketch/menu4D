/**
 * =============================================================================
 * MENU3D · DASHBOARD DE RESERVAS EN VIVO (PANEL 5 · ATRIO)
 * Capa: Presentación / Componentes (src/components/admin/ReservationsDashboard.js)
 *
 * Incluye:
 *  - Interruptor sincronizado en Supabase (`reservations_enabled`) para mostrar
 *    u ocultar el botón "Reservar" en la carta pública.
 *  - 3 KPIs dinámicos: Total · Cubiertas · Sin confirmar.
 *  - Tarjetas horizontales con nombre, fecha, personas y estado a la izquierda,
 *    y hora destacada tabular + botón "Llegaron" al final derecho.
 * =============================================================================
 */

import {
  RESERVATION_STATUS,
  reservationService,
} from '../../services/reservation.service.js';
import { restaurantService } from '../../services/restaurant.service.js';
import { clearNode, el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function getTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatReadableDate(isoDate) {
  if (!isoDate) return '';
  try {
    const [y, m, d] = String(isoDate).split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return dt.toLocaleDateString('es-CR', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    });
  } catch {
    return String(isoDate);
  }
}

function formatTime24(rawTime) {
  if (!rawTime) return '--:--';
  const parts = String(rawTime).split(':');
  const hh = String(Number.parseInt(parts[0] || '0', 10)).padStart(2, '0');
  const mm = String(Number.parseInt(parts[1] || '0', 10)).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * @param {{
 *   restaurant: any,
 *   reservations: Array<any>,
 *   onReservationsChanged: (nextList: Array<any>) => void,
 *   onRestaurantUpdated: (updated: any) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createReservationsDashboard({
  restaurant,
  reservations = [],
  onReservationsChanged,
  onRestaurantUpdated,
}) {
  let list = [...reservations];
  let scopeFilter = 'upcoming'; // 'today' | 'upcoming' | 'all'
  let showAddForm = false;

  const kpiTotalVal = el('strong', { className: 'kpi__value num', text: '0' });
  const kpiCoveredVal = el('strong', { className: 'kpi__value num', text: '0' });
  const kpiPendingVal = el('strong', { className: 'kpi__value num', text: '0' });
  const listWrap = el('div', { className: 'res-list' });
  const formHost = el('div', { hidden: true });

  const enabledLabel = el('span', {
    className: 't-caption',
    style: { fontWeight: '600', color: 'var(--fg)' },
    text: restaurant.reservations_enabled
      ? 'Reservas activas en la carta'
      : 'Reservas desactivadas',
  });

  const enabledCheckbox = el('input', {
    type: 'checkbox',
    className: 'switch__input',
    checked: Boolean(restaurant.reservations_enabled),
    onChange: async (e) => {
      const nextEnabled = Boolean(e.target.checked);
      enabledCheckbox.disabled = true;
      enabledLabel.textContent = nextEnabled
        ? 'Reservas activas en la carta'
        : 'Reservas desactivadas';
      try {
        const updated = await restaurantService.updateMyRestaurant({
          reservations_enabled: nextEnabled,
        });
        onRestaurantUpdated(updated);
        showToast(
          nextEnabled
            ? 'Botón "Reservar" activado en la carta pública.'
            : 'Botón "Reservar" ocultado en la carta pública.',
          'success'
        );
      } catch (err) {
        enabledCheckbox.checked = !nextEnabled;
        enabledLabel.textContent = !nextEnabled
          ? 'Reservas activas en la carta'
          : 'Reservas desactivadas';
        showToast(normalizeError(err).message, 'error');
      } finally {
        enabledCheckbox.disabled = false;
      }
    },
  });

  function getFilteredReservations() {
    const today = getTodayIso();
    return list.filter((res) => {
      if (res.status === RESERVATION_STATUS.CANCELLED) return false;
      if (scopeFilter === 'today') return res.reservation_date === today;
      if (scopeFilter === 'upcoming') return res.reservation_date >= today;
      return true;
    });
  }

  function renderKpisAndList() {
    const filtered = getFilteredReservations();
    const kpis = reservationService.computeKpis(filtered);

    kpiTotalVal.textContent = String(kpis.total);
    kpiCoveredVal.textContent = String(kpis.covered);
    kpiPendingVal.textContent = String(kpis.unconfirmed);

    clearNode(listWrap);

    if (filtered.length === 0) {
      listWrap.appendChild(
        el(
          'div',
          { className: 'card', style: { textAlign: 'center', padding: 'var(--space-8)' } },
          el('p', {
            className: 't-body',
            style: { color: 'var(--muted)' },
            text: restaurant.reservations_enabled
              ? 'No hay reservas registradas para este filtro.'
              : 'Activa el interruptor superior para recibir reservas desde tu carta digital.',
          })
        )
      );
      return;
    }

    for (const res of filtered) {
      const isArrived = res.status === RESERVATION_STATUS.ARRIVED;
      const isConfirmed = res.status === RESERVATION_STATUS.CONFIRMED;

      const statusLabel = isArrived
        ? 'Cubierta'
        : isConfirmed
          ? 'Confirmada'
          : 'Sin confirmar';
      const statusCls = isArrived
        ? 'pill pill-ok'
        : isConfirmed
          ? 'pill pill-brand'
          : 'pill pill-warn';

      const arrivedBtn = el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          disabled: isArrived,
          onClick: async () => {
            arrivedBtn.disabled = true;
            arrivedBtn.textContent = 'Actualizando...';
            try {
              const updated = await reservationService.markArrived(res.id);
              list = list.map((item) => (item.id === updated.id ? updated : item));
              onReservationsChanged(list);
              renderKpisAndList();
              showToast(`${res.customer_name} marcado como llegado.`, 'success');
            } catch (err) {
              showToast(normalizeError(err).message, 'error');
              arrivedBtn.disabled = false;
              renderKpisAndList();
            }
          },
        },
        createIcon('check', { size: 15 }),
        el('span', { text: isArrived ? 'Sentados' : 'Llegaron' })
      );

      const confirmBtn =
        !isArrived && !isConfirmed
          ? el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: async () => {
                  confirmBtn.disabled = true;
                  try {
                    const updated = await reservationService.markConfirmed(res.id);
                    list = list.map((item) => (item.id === updated.id ? updated : item));
                    onReservationsChanged(list);
                    renderKpisAndList();
                    showToast(`Reserva de ${res.customer_name} confirmada.`, 'success');
                  } catch (err) {
                    showToast(normalizeError(err).message, 'error');
                    confirmBtn.disabled = false;
                  }
                },
              },
              'Confirmar'
            )
          : null;

      const cancelBtn = !isArrived
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger-outline btn-sm',
              title: 'Cancelar reserva',
              'aria-label': `Cancelar reserva de ${res.customer_name}`,
              onClick: async () => {
                cancelBtn.disabled = true;
                try {
                  const updated = await reservationService.cancelReservation(res.id);
                  list = list.map((item) => (item.id === updated.id ? updated : item));
                  onReservationsChanged(list);
                  renderKpisAndList();
                  showToast(`Reserva de ${res.customer_name} cancelada.`, 'info');
                } catch (err) {
                  showToast(normalizeError(err).message, 'error');
                  cancelBtn.disabled = false;
                }
              },
            },
            createIcon('x', { size: 15 })
          )
        : null;

      listWrap.appendChild(
        el(
          'article',
          { className: `res-card${isArrived ? ' res-card--arrived' : ''}` },
          el(
            'div',
            { className: 'res-card__left' },
            el(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' } },
              el('h3', { className: 'res-card__name', text: res.customer_name }),
              el('span', { className: statusCls, text: statusLabel })
            ),
            el(
              'div',
              { className: 'res-card__meta' },
              el(
                'span',
                { className: 'res-card__meta-item' },
                createIcon('calendar', { size: 14 }),
                el('span', { text: formatReadableDate(res.reservation_date) })
              ),
              el(
                'span',
                { className: 'res-card__meta-item num' },
                createIcon('users', { size: 14 }),
                el('span', {
                  text: `${res.party_size} ${res.party_size === 1 ? 'persona' : 'personas'}`,
                })
              ),
              res.customer_phone
                ? el(
                    'span',
                    { className: 'res-card__meta-item num' },
                    createIcon('phone', { size: 14 }),
                    el('span', { text: res.customer_phone })
                  )
                : null
            ),
            res.notes
              ? el('p', {
                  className: 't-caption',
                  style: { marginTop: '2px' },
                  text: res.notes,
                })
              : null
          ),
          el(
            'div',
            { className: 'res-card__right' },
            el('strong', {
              className: 'res-card__time time',
              text: formatTime24(res.reservation_time),
            }),
            confirmBtn,
            arrivedBtn,
            cancelBtn
          )
        )
      );
    }
  }

  function buildManualForm() {
    clearNode(formHost);
    const nameIn = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Nombre del cliente',
      required: true,
    });
    const phoneIn = el('input', {
      type: 'tel',
      className: 'field__input',
      placeholder: 'Teléfono (opcional)',
    });
    const partyIn = el('input', {
      type: 'number',
      className: 'field__input',
      min: '1',
      max: '50',
      value: '2',
      required: true,
    });
    const dateIn = el('input', {
      type: 'date',
      className: 'field__input',
      value: getTodayIso(),
      required: true,
    });
    const timeIn = el('input', {
      type: 'time',
      className: 'field__input',
      value: '19:30',
      required: true,
    });
    const notesIn = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Nota opcional (terraza, aniversario...)',
    });
    const saveBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary btn-sm' },
      'Guardar reserva'
    );

    formHost.appendChild(
      el(
        'form',
        {
          className: 'card',
          onSubmit: async (e) => {
            e.preventDefault();
            saveBtn.disabled = true;
            saveBtn.textContent = 'Guardando...';
            try {
              const created = await reservationService.createManualReservation({
                customerName: nameIn.value,
                customerPhone: phoneIn.value,
                partySize: partyIn.value,
                reservationDate: dateIn.value,
                reservationTime: timeIn.value,
                notes: notesIn.value,
              });
              list = [...list, created].sort((a, b) =>
                `${a.reservation_date}T${a.reservation_time}`.localeCompare(
                  `${b.reservation_date}T${b.reservation_time}`
                )
              );
              onReservationsChanged(list);
              showAddForm = false;
              formHost.hidden = true;
              renderKpisAndList();
              showToast(`Reserva para ${created.customer_name} registrada.`, 'success');
            } catch (err) {
              showToast(normalizeError(err).message, 'error');
            } finally {
              saveBtn.disabled = false;
              saveBtn.textContent = 'Guardar reserva';
            }
          },
        },
        el('div', { className: 'card-h' }, el('h3', { className: 'card-h__title', text: 'Nueva reserva manual' })),
        el(
          'div',
          {
            style: {
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 'var(--space-3)',
            },
          },
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Nombre' }), nameIn),
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Teléfono' }), phoneIn),
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Personas' }), partyIn),
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Fecha' }), dateIn),
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Hora' }), timeIn),
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Notas' }), notesIn)
        ),
        el('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' } }, saveBtn)
      )
    );
  }

  const filterButtons = new Map();
  const filterDefs = [
    { key: 'today', label: 'Hoy' },
    { key: 'upcoming', label: 'Próximas' },
    { key: 'all', label: 'Todas' },
  ];

  const filterGroup = el(
    'div',
    { className: 'seg-group', role: 'tablist', 'aria-label': 'Filtrar reservas por fecha' },
    ...filterDefs.map((f) => {
      const btn = el(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `seg-btn${scopeFilter === f.key ? ' is-active' : ''}`,
          'aria-selected': scopeFilter === f.key ? 'true' : 'false',
          onClick: () => {
            scopeFilter = f.key;
            for (const [k, node] of filterButtons.entries()) {
              const active = k === scopeFilter;
              node.classList.toggle('is-active', active);
              node.setAttribute('aria-selected', active ? 'true' : 'false');
            }
            renderKpisAndList();
          },
        },
        f.label
      );
      filterButtons.set(f.key, btn);
      return btn;
    })
  );

  const toggleManualBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => {
        showAddForm = !showAddForm;
        if (showAddForm) buildManualForm();
        formHost.hidden = !showAddForm;
      },
    },
    createIcon('plus', { size: 15 }),
    el('span', { text: 'Nueva reserva' })
  );

  renderKpisAndList();

  return el(
    'section',
    { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' } },
    el(
      'header',
      { className: 'ad-head' },
      el(
        'div',
        {},
        el('h1', { className: 'ad-head__title', text: 'Reservas' }),
        el('p', {
          className: 'ad-head__sub',
          text: 'Control de llegadas en vivo y disponibilidad en la carta digital',
        })
      ),
      el(
        'label',
        { className: 'switch' },
        enabledCheckbox,
        el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
        enabledLabel
      )
    ),
    el(
      'div',
      { className: 'kpi-grid-3', 'aria-label': 'Indicadores de reservas' },
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Total' }),
        kpiTotalVal
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Cubiertas' }),
        kpiCoveredVal
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Sin confirmar' }),
        kpiPendingVal
      )
    ),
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
      filterGroup,
      toggleManualBtn
    ),
    formHost,
    listWrap
  );
}
