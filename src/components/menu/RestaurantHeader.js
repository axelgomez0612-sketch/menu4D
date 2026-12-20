/**
 * =============================================================================
 * MENU4D-CR · CABECERA DEL CLIENTE
 * Capa: Presentación / Componentes (src/components/menu/RestaurantHeader.js)
 * =============================================================================
 */

import { el } from '../../utils/dom.js';
import { t } from '../../utils/i18n.js';
import { resolveRestaurantLogo } from '../../utils/live-sync.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { getRestaurantInitials } from '../ui/brand-theme.js';
import { createIcon } from '../ui/icons.js';

/**
 * @param {{
 *   restaurant: any,
 *   tableNumber?: string | null,
 *   lang?: 'es' | 'en',
 *   onChangeLang?: (lang: 'es' | 'en') => void,
 *   onOpenReservation?: () => void
 * }} props
 * @returns {HTMLElement}
 */
export function createRestaurantHeader({
  restaurant,
  tableNumber,
  lang = 'es',
  onChangeLang,
  onOpenReservation,
}) {
  const initials = getRestaurantInitials(restaurant?.name);
  const logoUrl = resolveRestaurantLogo(restaurant);
  const brandHolder = el('div', { style: { flexShrink: '0' } });

  function renderMonogram() {
    brandHolder.replaceChildren(
      el('div', { className: 'cl-monogram', 'aria-hidden': 'true', text: initials })
    );
  }

  if (logoUrl) {
    brandHolder.appendChild(
      el('img', {
        className: 'cl-logo',
        src: logoUrl,
        alt: `Logo ${restaurant?.name || ''}`,
        loading: 'eager',
        decoding: 'async',
        onError: () => renderMonogram(),
      })
    );
  } else {
    renderMonogram();
  }

  const subtitleText = cleanDisplayText(restaurant?.description);
  const cleanRestaurantName = cleanDisplayText(restaurant?.name) || 'Menu';

  const locationLabel = tableNumber
    ? t('tableLabel', { n: tableNumber }, lang)
    : t('fromHome', {}, lang);

  const locationPill = el(
    'span',
    {
      className: 'cl-table-pill',
      'aria-label': locationLabel,
    },
    createIcon(tableNumber ? 'map-pin' : 'bike', { size: 13 }),
    el('span', { text: locationLabel })
  );

  const langToggle =
    typeof onChangeLang === 'function'
      ? el(
          'div',
          {
            className: 'lang-toggle',
            role: 'group',
            'aria-label': lang === 'en' ? 'Language' : 'Idioma',
          },
          el(
            'button',
            {
              type: 'button',
              className: `lang-toggle__btn${lang === 'es' ? ' is-active' : ''}`,
              'aria-pressed': lang === 'es' ? 'true' : 'false',
              onClick: () => {
                if (lang !== 'es') onChangeLang('es');
              },
            },
            'ES'
          ),
          el(
            'button',
            {
              type: 'button',
              className: `lang-toggle__btn${lang === 'en' ? ' is-active' : ''}`,
              'aria-pressed': lang === 'en' ? 'true' : 'false',
              onClick: () => {
                if (lang !== 'en') onChangeLang('en');
              },
            },
            'EN'
          )
        )
      : null;

  // El botón "Reservar" solo se muestra en modo externo/desde casa (sin ?mesa=N)
  const reserveBtn =
    !tableNumber &&
    restaurant?.reservations_enabled &&
    typeof onOpenReservation === 'function'
      ? el(
          'button',
          {
            type: 'button',
            className: 'cl-reserve-btn',
            onClick: () => onOpenReservation(),
          },
          t('reserveBtn', {}, lang)
        )
      : null;

  return el(
    'header',
    { className: 'cl-header' },
    el(
      'div',
      { className: 'cl-header__brand' },
      brandHolder,
      el(
        'div',
        { className: 'cl-header__titles' },
        el('h1', { className: 'cl-header__name', text: cleanRestaurantName }),
        subtitleText
          ? el('p', { className: 'cl-header__sub', text: subtitleText })
          : null
      )
    ),
    el('div', { className: 'cl-header__right' }, locationPill, langToggle, reserveBtn)
  );
}
