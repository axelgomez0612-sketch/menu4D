/**
 * =============================================================================
 * MENU4D-CR · TARJETA DE PLATILLO (EDITORIAL)
 * Capa: Presentación / Componentes (src/components/menu/DishCard.js)
 * =============================================================================
 */

import { el } from '../../utils/dom.js';
import { formatMenuPrice, getLocalizedDish, t } from '../../utils/i18n.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { createIcon } from '../ui/icons.js';

/**
 * @param {{
 *   product: any,
 *   restaurant?: any,
 *   currency?: string,
 *   lang?: 'es' | 'en',
 *   quantityInCart?: number,
 *   onOpenDetails: (product: any) => void,
 *   onOpen3D: (product: any) => void,
 *   onIncrementCart?: (product: any) => void,
 *   onDecrementCart?: (product: any) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createDishCard({
  product,
  restaurant,
  currency = 'CRC',
  lang = 'es',
  quantityInCart = 0,
  onOpenDetails,
  onOpen3D,
  onIncrementCart,
  onDecrementCart,
}) {
  const localized = getLocalizedDish(product, lang);
  const formattedPrice = formatMenuPrice(
    product.price,
    restaurant || { currency },
    lang
  );
  const isAvailable = product.is_available !== false;
  const cleanImageUrl = cleanDisplayText(product.image_2d_url);
  const cleanGlbUrl = cleanDisplayText(product.model_glb_url);
  const has3D = isAvailable && Boolean(cleanGlbUrl);

  const photoBtn = cleanImageUrl
    ? el(
        'button',
        {
          type: 'button',
          className: 'dish__photo-btn',
          disabled: !isAvailable,
          'aria-label': `${localized.name}`,
          onClick: () => onOpenDetails(product),
        },
        el('img', {
          className: 'dish__photo',
          src: cleanImageUrl,
          alt: localized.name,
          loading: 'lazy',
        })
      )
    : null;

  const arBtn = has3D
    ? el(
        'button',
        {
          type: 'button',
          className: 'dish__ar-btn',
          'aria-label': `${localized.name} · ${t('arBadge', {}, lang)}`,
          onClick: (e) => {
            e.stopPropagation();
            onOpen3D(product);
          },
        },
        createIcon('box', { size: 14 }),
        el('span', { text: t('arBadge', {}, lang) })
      )
    : el('span');

  const rightControlSlot = el('div');

  function renderRightControl(qty) {
    rightControlSlot.replaceChildren();
    if (!isAvailable) {
      rightControlSlot.appendChild(
        el('span', { className: 'pill pill-danger', text: t('soldOut', {}, lang) })
      );
      return;
    }
    if (typeof onIncrementCart !== 'function') return;

    if (qty > 0) {
      rightControlSlot.appendChild(
        el(
          'div',
          {
            className: 'dish__stepper',
            role: 'group',
            'aria-label': localized.name,
          },
          el(
            'button',
            {
              type: 'button',
              className: 'dish__stepper-btn',
              'aria-label': lang === 'en' ? `Remove one ${localized.name}` : `Quitar uno de ${localized.name}`,
              onClick: (e) => {
                e.stopPropagation();
                if (typeof onDecrementCart === 'function') onDecrementCart(product);
              },
            },
            createIcon('minus', { size: 14 })
          ),
          el('span', { className: 'dish__stepper-qty num', text: String(qty) }),
          el(
            'button',
            {
              type: 'button',
              className: 'dish__stepper-btn',
              'aria-label': lang === 'en' ? `Add another ${localized.name}` : `Agregar otro ${localized.name}`,
              onClick: (e) => {
                e.stopPropagation();
                onIncrementCart(product);
              },
            },
            createIcon('plus', { size: 14 })
          )
        )
      );
    } else {
      rightControlSlot.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'dish__add-btn',
            'aria-label': lang === 'en' ? `Add ${localized.name}` : `Agregar ${localized.name}`,
            onClick: (e) => {
              e.stopPropagation();
              onIncrementCart(product);
            },
          },
          createIcon('plus', { size: 16 })
        )
      );
    }
  }

  renderRightControl(quantityInCart);

  const cardEl = el(
    'article',
    { className: `dish${isAvailable ? '' : ' dish--soldout'}` },
    photoBtn,
    el(
      'div',
      { className: 'dish__content' },
      el(
        'div',
        { className: 'dish__top' },
        el(
          'button',
          {
            type: 'button',
            className: 'dish__name-btn',
            disabled: !isAvailable,
            onClick: () => onOpenDetails(product),
          },
          el('h3', { className: 'dish__name', text: localized.name })
        ),
        el('span', { className: 'dish__price price', text: formattedPrice })
      ),
      localized.description
        ? el('p', { className: 'dish__desc', text: localized.description })
        : null,
      el('div', { className: 'dish__footer' }, arBtn, rightControlSlot)
    )
  );

  cardEl.setQuantity = renderRightControl;
  return cardEl;
}
