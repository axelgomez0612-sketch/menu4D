/**
 * =============================================================================
 * MENU4D-CR · CARRITO FLOTANTE Y HOJA DE PEDIDO (BILINGÜE + DESGLOSE FISCAL CR)
 * Capa: Presentación / Componentes (src/components/menu/OrderCartSheet.js)
 *
 * - Notas individuales por cada platillo (sin caja redundante de notas generales).
 * - Desglose fiscal Costa Rica: Subtotal, IVA (13% / incluido), Servicio (10% en mesa)
 *   y Total con `tabular-nums`, convertido a USD cuando `lang === 'en'`.
 * - Al confirmar, envía precios base (CRC) al servidor (`create_public_order`) para
 *   mantener exacto el Cierre de Caja.
 * =============================================================================
 */

import { orderService } from '../../services/order.service.js';
import {
  clearNode,
  el,
  lockBodyScroll,
  trapFocus,
  unlockBodyScroll,
} from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { formatMenuPrice, getLocalizedDish, t } from '../../utils/i18n.js';
import { computeTaxBreakdown, resolveTaxConfig } from '../../utils/tax-calculator.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function formatRatePercent(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * @param {{
 *   restaurant: any,
 *   tableNumber: string | null,
 *   isDemo?: boolean,
 *   lang?: 'es' | 'en',
 *   getCartItems: () => Array<{ product: any, quantity: number, notes?: string }>,
 *   onIncrement: (product: any) => void,
 *   onDecrement: (product: any) => void,
 *   onUpdateItemNote?: (productId: string, note: string) => void,
 *   onClearCart: () => void,
 *   onOrderSubmitted?: (createdOrder: any) => void
 * }} params
 */
export function createOrderCartBar({
  restaurant,
  tableNumber,
  isDemo = false,
  lang = 'es',
  getCartItems,
  onIncrement,
  onDecrement,
  onUpdateItemNote,
  onClearCart,
  onOrderSubmitted,
}) {
  const isDineIn = Boolean(tableNumber);
  const baseCurrency = String(restaurant?.currency || 'CRC').toUpperCase();
  const { exchangeRateUsd } = resolveTaxConfig(restaurant);

  const countText = el('span', {
    className: 'num',
    text: `0 ${t('platePlural', {}, lang)}`,
  });
  const totalLabel = el('strong', {
    className: 'cart-bar__total num',
    text: formatMenuPrice(0, restaurant, lang),
  });

  const openCartBtn = el(
    'button',
    {
      type: 'button',
      className: 'cart-bar',
      onClick: () => {
        if (getCartItems().length === 0) {
          showToast(t('addDishHintToast', {}, lang), 'info');
          return;
        }
        openCheckoutSheet();
      },
    },
    el(
      'span',
      { className: 'cart-bar__left' },
      createIcon('shopping-bag', { size: 18 }),
      countText
    ),
    totalLabel
  );

  const barWrap = el('div', { className: 'cart-bar-wrap' }, openCartBtn);

  function syncBar() {
    const items = getCartItems();
    const totalCount = items.reduce((s, it) => s + it.quantity, 0);
    const itemsSum = items.reduce(
      (s, it) => s + Number(it.product.price || 0) * it.quantity,
      0
    );
    const breakdown = computeTaxBreakdown({ itemsSum, isDineIn, restaurant });

    const unit = totalCount === 1 ? t('plateSingular', {}, lang) : t('platePlural', {}, lang);
    countText.textContent = `${totalCount} ${unit}`;
    totalLabel.textContent = formatMenuPrice(breakdown.total, restaurant, lang);
  }

  function openCheckoutSheet() {
    let releaseTrap = null;
    const isHomeOrder = !tableNumber;

    const listWrap = el('div');
    const taxSummaryWrap = el('div', { className: 'cart-tax-summary' });

    const customerNameInput = el('input', {
      type: 'text',
      className: 'field__input',
      required: isHomeOrder,
      maxLength: '120',
      placeholder: isHomeOrder
        ? t('yourNamePlaceholder', {}, lang)
        : t('yourNameOptionalPlaceholder', {}, lang),
    });

    const customerPhoneInput = el('input', {
      type: 'tel',
      className: 'field__input',
      required: isHomeOrder,
      maxLength: '32',
      placeholder: '8888 1234',
    });

    const customerAddressInput = el('input', {
      type: 'text',
      className: 'field__input',
      maxLength: '300',
      placeholder: t('addressPlaceholder', {}, lang),
    });

    const submitLabelText = isHomeOrder
      ? t('sendHomeOrder', {}, lang)
      : t('sendTableOrder', { n: tableNumber }, lang);

    const submitBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary btn-block' },
      createIcon('send', { size: 16 }),
      el('span', { text: submitLabelText })
    );

    function closeModal() {
      document.removeEventListener('keydown', handleEsc);
      if (releaseTrap) releaseTrap();
      unlockBodyScroll();
      backdrop.remove();
    }

    function handleEsc(e) {
      if (e.key === 'Escape') closeModal();
    }

    function renderTaxBreakdown(itemsSum) {
      clearNode(taxSummaryWrap);
      const breakdown = computeTaxBreakdown({
        itemsSum,
        isDineIn: !isHomeOrder,
        restaurant,
      });

      const rows = [
        el(
          'div',
          { className: 'cart-tax-row' },
          el('span', { text: t('subtotalLabel', {}, lang) }),
          el('span', {
            className: 'cart-tax-row__val',
            text: formatMenuPrice(breakdown.subtotal, restaurant, lang),
          })
        ),
      ];

      if (breakdown.ivaRate > 0) {
        const ivaKey = breakdown.pricesIncludeTax ? 'ivaIncludedLabel' : 'ivaLabel';
        rows.push(
          el(
            'div',
            { className: 'cart-tax-row' },
            el('span', {
              text: t(ivaKey, { rate: formatRatePercent(breakdown.ivaRate) }, lang),
            }),
            el('span', {
              className: 'cart-tax-row__val',
              text: formatMenuPrice(breakdown.ivaAmount, restaurant, lang),
            })
          )
        );
      }

      if (!isHomeOrder && breakdown.serviceRate > 0 && breakdown.serviceAmount > 0) {
        const serviceKey = breakdown.pricesIncludeTax
          ? 'serviceIncludedLabel'
          : 'serviceLabel';
        rows.push(
          el(
            'div',
            { className: 'cart-tax-row' },
            el('span', {
              text: t(serviceKey, { rate: formatRatePercent(breakdown.serviceRate) }, lang),
            }),
            el('span', {
              className: 'cart-tax-row__val',
              text: formatMenuPrice(breakdown.serviceAmount, restaurant, lang),
            })
          )
        );
      }

      rows.push(
        el(
          'div',
          { className: 'cart-tax-row cart-tax-row--total' },
          el('span', { text: t('totalLabel', {}, lang) }),
          el('strong', {
            className: 'cart-tax-row__val',
            text: formatMenuPrice(breakdown.total, restaurant, lang),
          })
        )
      );

      taxSummaryWrap.append(...rows);
    }

    function renderItems() {
      clearNode(listWrap);
      const items = getCartItems();

      if (items.length === 0) {
        closeModal();
        return;
      }

      let itemsSum = 0;
      for (const entry of items) {
        const localized = getLocalizedDish(entry.product, lang);
        const lineSubtotal = Number(entry.product.price || 0) * entry.quantity;
        itemsSum += lineSubtotal;

        const itemNoteInput = el('input', {
          type: 'text',
          className: 'cart-line__note-input',
          maxLength: '100',
          value: entry.notes || '',
          placeholder: t('itemNotePlaceholder', {}, lang),
          'aria-label': `${localized.name}`,
          onInput: (e) => {
            if (typeof onUpdateItemNote === 'function') {
              onUpdateItemNote(entry.product.id, e.target.value);
            }
          },
        });

        listWrap.appendChild(
          el(
            'div',
            { className: 'cart-line' },
            el(
              'div',
              { className: 'cart-line__main' },
              el(
                'div',
                { className: 'cart-line__info' },
                el('strong', { text: localized.name }),
                el('span', {
                  className: 't-caption num',
                  text: formatMenuPrice(lineSubtotal, restaurant, lang),
                })
              ),
              el(
                'div',
                { className: 'dish__stepper' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'dish__stepper-btn',
                    'aria-label':
                      lang === 'en'
                        ? `Remove one ${localized.name}`
                        : `Quitar uno de ${localized.name}`,
                    onClick: () => {
                      onDecrement(entry.product);
                      renderItems();
                    },
                  },
                  createIcon('minus', { size: 14 })
                ),
                el('span', { className: 'dish__stepper-qty num', text: String(entry.quantity) }),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'dish__stepper-btn',
                    'aria-label':
                      lang === 'en'
                        ? `Add another ${localized.name}`
                        : `Agregar otro ${localized.name}`,
                    onClick: () => {
                      onIncrement(entry.product);
                      renderItems();
                    },
                  },
                  createIcon('plus', { size: 14 })
                )
              )
            ),
            el(
              'div',
              { className: 'cart-line__note-wrap' },
              createIcon('message-square', { size: 13 }),
              itemNoteInput
            )
          )
        );
      }

      renderTaxBreakdown(itemsSum);
    }

    const bodyBox = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } });

    const rateNoteEl =
      lang === 'en' && baseCurrency === 'CRC'
        ? el('p', {
            className: 'cart-rate-note',
            text: t('refRateNote', { rate: exchangeRateUsd }, lang),
          })
        : null;

    const form = el(
      'form',
      {
        className: 'admin-modal__form',
        onSubmit: async (e) => {
          e.preventDefault();
          const currentItems = getCartItems();
          if (currentItems.length === 0) return;

          submitBtn.disabled = true;
          submitBtn.textContent = t('sendingOrder', {}, lang);
          try {
            const created = await orderService.submitPublicOrder({
              restaurantId: restaurant.id,
              isDemo,
              tableNumber,
              items: currentItems.map((it) => ({
                product_id: it.product.id,
                name: it.product.name,
                price: it.product.price,
                is_available: it.product.is_available,
                quantity: it.quantity,
                notes: it.notes || '',
              })),
              customerName: customerNameInput.value,
              customerPhone: customerPhoneInput.value,
              customerAddress: customerAddressInput.value,
              notes: '',
            });

            onClearCart();
            if (typeof onOrderSubmitted === 'function') {
              onOrderSubmitted(created);
            }
            showToast(
              t('orderSentToast', { code: created.order_code }, lang),
              'success',
              3200
            );

            clearNode(bodyBox);
            bodyBox.append(
              el(
                'div',
                { className: 'order-success-box' },
                el('span', { className: 'order-success-box__icon' }, createIcon('check', { size: 20 })),
                el('span', {
                  className: 'label num',
                  text: t('orderTicketLabel', { code: created.order_code }, lang),
                }),
                el('h3', {
                  className: 'cl-sheet__title',
                  text: t('orderReceivedTitle', {}, lang),
                }),
                el('p', {
                  className: 't-body',
                  text: isHomeOrder
                    ? t('orderReceivedHome', {}, lang)
                    : t('orderReceivedTable', { n: tableNumber }, lang),
                }),
                el(
                  'div',
                  { className: 'cart-total-row' },
                  el('span', { className: 't-caption', text: t('confirmedTotal', {}, lang) }),
                  el('strong', {
                    className: 't-price num',
                    text: formatMenuPrice(created.total, restaurant, lang),
                  })
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-primary btn-block',
                    onClick: closeModal,
                  },
                  t('backToMenu', {}, lang)
                )
              )
            );
          } catch (err) {
            console.error('[Menu4D-CR] Error al enviar pedido público:', err);
            showToast(normalizeError(err).message, 'error', 5000);
            submitBtn.disabled = false;
            submitBtn.replaceChildren(
              createIcon('send', { size: 16 }),
              el('span', { text: submitLabelText })
            );
          }
        },
      },
      listWrap,
      taxSummaryWrap,
      el(
        'label',
        { className: 'field' },
        el('span', {
          className: 'field__label',
          text: isHomeOrder
            ? t('yourNameLabel', {}, lang)
            : t('yourNameOptionalLabel', {}, lang),
        }),
        customerNameInput
      ),
      isHomeOrder
        ? el(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
            el(
              'label',
              { className: 'field' },
              el('span', { className: 'field__label', text: t('phoneLabel', {}, lang) }),
              customerPhoneInput
            ),
            el(
              'label',
              { className: 'field' },
              el('span', { className: 'field__label', text: t('addressLabel', {}, lang) }),
              customerAddressInput
            )
          )
        : null,
      submitBtn,
      rateNoteEl
    );

    bodyBox.appendChild(form);
    renderItems();

    const sheet = el(
      'div',
      {
        className: 'cl-sheet',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': isHomeOrder
          ? t('cartTitleHome', {}, lang)
          : t('cartTitleTable', { n: tableNumber }, lang),
      },
      el(
        'div',
        { className: 'cl-sheet__head' },
        el(
          'div',
          {},
          el('span', {
            className: 'label',
            text: isHomeOrder
              ? t('fromHome', {}, lang)
              : t('tableLabel', { n: tableNumber }, lang),
          }),
          el('h2', {
            className: 'cl-sheet__title',
            text: isHomeOrder
              ? t('cartTitleHome', {}, lang)
              : t('cartTitleTable', { n: tableNumber }, lang),
          })
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ar-sheet__close',
            'aria-label': t('closeLabel', {}, lang),
            onClick: closeModal,
          },
          createIcon('x', { size: 16 })
        )
      ),
      bodyBox
    );

    const backdrop = el(
      'div',
      {
        className: 'cl-sheet-backdrop',
        onClick: (e) => {
          if (e.target === backdrop) closeModal();
        },
      },
      sheet
    );

    lockBodyScroll();
    document.body.appendChild(backdrop);
    document.addEventListener('keydown', handleEsc);
    releaseTrap = trapFocus(sheet);
  }

  syncBar();

  return {
    element: barWrap,
    syncBar,
    openCheckoutModal: openCheckoutSheet,
  };
}
