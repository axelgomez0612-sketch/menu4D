/**
 * =============================================================================
 * MENU4D-CR · ACCIONES RÁPIDAS DEL CLIENTE + PAGO INLINE SIN MODAL
 * Capa: Presentación / Componentes (src/components/menu/CustomerActionBar.js)
 * =============================================================================
 */

import { waiterCallService } from '../../services/waiter-call.service.js';
import { clearNode, el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { formatMenuPrice, t } from '../../utils/i18n.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { formatColonPrice } from '../ui/brand-theme.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function getPaymentMethods(lang) {
  return [
    {
      code: 'card',
      label: t('payCard', {}, lang),
      icon: 'credit-card',
      confirmedDetail: () => t('payCardDetail', {}, lang),
    },
    {
      code: 'sinpe',
      label: t('paySinpe', {}, lang),
      icon: 'smartphone',
      confirmedDetail: (restaurant) => {
        const cleanPhone = cleanDisplayText(restaurant?.sinpe_phone);
        return cleanPhone
          ? t('paySinpeDetailPhone', { phone: cleanPhone }, lang)
          : t('paySinpeDetailNoPhone', {}, lang);
      },
    },
    {
      code: 'cash',
      label: t('payCash', {}, lang),
      icon: 'banknote',
      confirmedDetail: () => t('payCashDetail', {}, lang),
    },
  ];
}

/**
 * @param {{
 *   restaurant: any,
 *   tableNumber: string | null,
 *   isDemo?: boolean,
 *   estimatedTotal?: number,
 *   lang?: 'es' | 'en',
 *   onCallWaiter: () => Promise<void>,
 *   onOpenChefAi: () => void,
 *   onOpenReservation?: () => void
 * }} props
 * @returns {HTMLElement}
 */
export function createCustomerActionBar({
  restaurant,
  tableNumber,
  isDemo = false,
  estimatedTotal = 0,
  lang = 'es',
  onCallWaiter,
  onOpenChefAi,
  onOpenReservation,
}) {
  let currentEstimatedTotal = Number(estimatedTotal) || 0;
  let billExpanded = false;
  let confirmedMethod = null;
  let isSubmittingBill = false;

  const paymentMethods = getPaymentMethods(lang);
  const baseCurrency = String(restaurant?.currency || 'CRC').toUpperCase();

  const billCardInner = el('div', { className: 'bill-inline__card' });
  const billPanel = el(
    'div',
    {
      className: 'bill-inline',
      'aria-hidden': 'true',
    },
    el('div', { className: 'bill-inline__clip' }, billCardInner)
  );

  let billToggleBtn = null;

  function setBillExpanded(open) {
    billExpanded = open;
    billPanel.classList.toggle('is-open', open);
    billPanel.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (billToggleBtn) {
      billToggleBtn.classList.toggle('is-active', open);
      billToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  function renderBillInlineContent() {
    clearNode(billCardInner);

    if (confirmedMethod) {
      const sinpePhoneClean = cleanDisplayText(restaurant?.sinpe_phone);
      const showSinpeCard = confirmedMethod.code === 'sinpe' && Boolean(sinpePhoneClean);
      let exactAmountText = null;
      if (currentEstimatedTotal > 0) {
        const displayPrice = formatMenuPrice(currentEstimatedTotal, restaurant, lang);
        exactAmountText =
          lang === 'en' && baseCurrency === 'CRC'
            ? `${displayPrice} (${formatColonPrice(currentEstimatedTotal, 'CRC')})`
            : displayPrice;
      }

      const sinpeCardNode = showSinpeCard
        ? el(
            'div',
            { className: 'sinpe-box' },
            el(
              'div',
              { className: 'sinpe-box__meta' },
              el('span', { className: 'label', text: t('sinpeLabel', {}, lang) }),
              el('strong', { className: 'sinpe-box__phone num', text: sinpePhoneClean }),
              exactAmountText
                ? el('span', {
                    className: 't-caption num',
                    text: t('sinpeAmount', { amount: exactAmountText }, lang),
                  })
                : null
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(sinpePhoneClean);
                    showToast(
                      t('sinpeCopiedToast', { phone: sinpePhoneClean }, lang),
                      'success'
                    );
                  } catch {
                    showToast(`SINPE: ${sinpePhoneClean}`, 'info', 4500);
                  }
                },
              },
              createIcon('copy', { size: 14 }),
              el('span', { text: t('copyNumber', {}, lang) })
            )
          )
        : null;

      billCardInner.append(
        el(
          'div',
          { className: 'bill-confirmed' },
          el(
            'div',
            { className: 'bill-confirmed__left' },
            el('span', { className: 'bill-confirmed__check' }, createIcon('check', { size: 16 })),
            el(
              'div',
              {},
              el('p', {
                className: 'bill-confirmed__title',
                text: t('billRequestedTitle', { method: confirmedMethod.label }, lang),
              }),
              el('p', {
                className: 'bill-confirmed__sub',
                text: confirmedMethod.confirmedDetail(restaurant),
              })
            )
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => {
                confirmedMethod = null;
                renderBillInlineContent();
              },
            },
            t('billChangeBtn', {}, lang)
          )
        ),
        sinpeCardNode
      );
      return;
    }

    const totalText =
      currentEstimatedTotal > 0
        ? formatMenuPrice(currentEstimatedTotal, restaurant, lang)
        : t('billRequestFallback', {}, lang);

    billCardInner.append(
      el(
        'div',
        { className: 'bill-inline__head' },
        el('span', {
          className: 'bill-inline__label',
          text:
            currentEstimatedTotal > 0
              ? t('billTotalTable', { n: tableNumber }, lang)
              : t('billChooseMethod', { n: tableNumber }, lang),
        }),
        el('strong', { className: 'bill-inline__total num', text: totalText })
      ),
      el(
        'div',
        {
          className: 'bill-inline__methods',
          role: 'group',
          'aria-label': lang === 'en' ? 'Payment method' : 'Método de pago para la cuenta',
        },
        ...paymentMethods.map((method) =>
          el(
            'button',
            {
              type: 'button',
              className: 'bill-method-btn',
              disabled: isSubmittingBill,
              onClick: async () => {
                if (isSubmittingBill) return;
                isSubmittingBill = true;
                renderBillInlineContent();
                try {
                  await waiterCallService.requestBill({
                    restaurantId: restaurant.id,
                    tableNumber,
                    paymentMethod: method.code,
                    isDemo,
                  });
                  confirmedMethod = method;
                  showToast(
                    t('billRequestedToast', { method: method.label }, lang),
                    'success',
                    2800
                  );
                } catch (err) {
                  console.error('[Menu4D-CR] Error al solicitar cuenta:', err);
                  showToast(normalizeError(err).message, 'error', 5000);
                } finally {
                  isSubmittingBill = false;
                  renderBillInlineContent();
                }
              },
            },
            createIcon(method.icon, { size: 18 }),
            el('span', { text: method.label })
          )
        )
      )
    );
  }

  const actions = [];

  if (tableNumber) {
    let waiterCooldown = false;
    const waiterLabelEl = el('span', {
      className: 'cl-action-btn__label',
      text: t('callWaiter', {}, lang),
    });

    const callWaiterBtn = el(
      'button',
      {
        type: 'button',
        className: 'cl-action-btn',
        onClick: async () => {
          if (waiterCooldown) return;
          waiterCooldown = true;
          callWaiterBtn.disabled = true;
          waiterLabelEl.textContent = t('callingWaiter', {}, lang);
          try {
            await onCallWaiter();
            waiterLabelEl.textContent = t('waiterCalled', {}, lang);
            setTimeout(() => {
              waiterCooldown = false;
              callWaiterBtn.disabled = false;
              waiterLabelEl.textContent = t('callWaiter', {}, lang);
            }, 6000);
          } catch {
            waiterCooldown = false;
            callWaiterBtn.disabled = false;
            waiterLabelEl.textContent = t('callWaiter', {}, lang);
          }
        },
      },
      createIcon('bell', { size: 20 }),
      waiterLabelEl
    );

    billToggleBtn = el(
      'button',
      {
        type: 'button',
        className: 'cl-action-btn',
        'aria-expanded': 'false',
        onClick: () => {
          setBillExpanded(!billExpanded);
        },
      },
      createIcon('receipt', { size: 20 }),
      el('span', { className: 'cl-action-btn__label', text: t('requestBill', {}, lang) })
    );

    actions.push(callWaiterBtn, billToggleBtn);
  }

  const chefBtn = el(
    'button',
    {
      type: 'button',
      className: 'cl-action-btn',
      onClick: () => onOpenChefAi(),
    },
    createIcon('chef-hat', { size: 20 }),
    el('span', { className: 'cl-action-btn__label', text: t('chefAi', {}, lang) })
  );
  actions.push(chefBtn);

  if (!tableNumber && restaurant?.reservations_enabled && typeof onOpenReservation === 'function') {
    actions.push(
      el(
        'button',
        {
          type: 'button',
          className: 'cl-action-btn',
          onClick: () => onOpenReservation(),
        },
        createIcon('calendar', { size: 20 }),
        el('span', { className: 'cl-action-btn__label', text: t('reserveTableBtn', {}, lang) })
      )
    );
  }

  if (tableNumber) {
    renderBillInlineContent();
  }

  const wrapEl = el(
    'section',
    {
      className: 'cl-actions-wrap',
      'aria-label': lang === 'en' ? 'Quick table actions' : 'Acciones rápidas de la mesa',
    },
    el(
      'div',
      { className: `cl-actions${actions.length === 2 ? ' cl-actions--home' : ''}` },
      ...actions
    ),
    tableNumber ? billPanel : null
  );

  wrapEl.setEstimatedTotal = (nextTotal) => {
    currentEstimatedTotal = Number(nextTotal) || 0;
    if (tableNumber) {
      renderBillInlineContent();
    }
  };

  return wrapEl;
}
