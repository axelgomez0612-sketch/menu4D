/**
 * =============================================================================
 * MENU3D · LAYOUT BASE DEL BACKOFFICE ATRIO (ADMIN SHELL)
 * Capa: Presentación / Componentes (src/components/admin/AdminShell.js)
 *
 * Sidebar de 232px con identidad del restaurante (logo o monograma 38px) y
 * navegación limpia con iconos SVG Lucide (cero emojis).
 * =============================================================================
 */

import { el } from '../../utils/dom.js';
import { getRestaurantInitials } from '../ui/brand-theme.js';
import { createIcon } from '../ui/icons.js';

/**
 * @param {{
 *   roleLabel?: string,
 *   title: string,
 *   subtitle?: string,
 *   logoUrl?: string | null,
 *   navItems: Array<{
 *     id: string,
 *     label: string,
 *     icon?: string,
 *     active?: boolean,
 *     badge?: string | number | null,
 *     onClick: () => void
 *   }>,
 *   mainContent: HTMLElement
 * }} props
 * @returns {HTMLElement}
 */
export function createAdminShell({
  roleLabel = 'RESTAURANTE',
  title,
  subtitle = '',
  logoUrl = null,
  userRole = null,
  navItems = [],
  mainContent,
}) {
  const brandThumb = logoUrl
    ? el('img', {
        className: 'cl-logo__img',
        src: logoUrl,
        alt: title,
      })
    : el('span', {
        className: 'cl-logo__monogram',
        text: getRestaurantInitials(title),
      });

  const visibleItems = navItems.filter((item) => {
    if (!Array.isArray(item.allowedRoles) || !userRole) return true;
    return item.allowedRoles.includes(userRole);
  });

  const navButtons = visibleItems.map((item) =>
    el(
      'button',
      {
        type: 'button',
        className: 'ad-nav-btn',
        'aria-current': item.active ? 'page' : undefined,
        onClick: item.onClick,
      },
      el(
        'span',
        { className: 'ad-nav-btn__left' },
        item.icon ? createIcon(item.icon, { size: 16 }) : null,
        el('span', { text: item.label })
      ),
      item.badge !== undefined && item.badge !== null && Number(item.badge) > 0
        ? el('span', { className: 'ad-nav-badge num', text: String(item.badge) })
        : null
    )
  );

  const sidebar = el(
    'aside',
    { className: 'ad-sidebar' },
    el(
      'div',
      { className: 'ad-sidebar__brand' },
      el('div', { className: 'cl-logo' }, brandThumb),
      el(
        'div',
        { style: { minWidth: '0' } },
        el('div', { className: 'ad-sidebar__name', text: title }),
        subtitle ? el('div', { className: 'ad-sidebar__sub', text: subtitle }) : null
      )
    ),
    el(
      'div',
      {},
      el('p', { className: 'ad-sidebar__section-label', text: roleLabel }),
      el(
        'nav',
        { className: 'ad-sidebar__nav', 'aria-label': 'Secciones del restaurante' },
        ...navButtons
      )
    )
  );

  return el('div', { className: 'ad-layout' }, sidebar, mainContent);
}
