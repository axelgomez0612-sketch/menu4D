/**
 * =============================================================================
 * MENU3D · BARRA SUPERIOR UNIFICADA ATRIO (RBAC POR ROL + SELECTOR DE 3 TEMAS)
 * Capa: Presentación / Componentes UI (src/components/ui/OpsTopbar.js)
 *
 * Aislamiento estricto por rol:
 *  - `restaurant_admin`: todos los accesos de su restaurante (Cliente, Salón,
 *    Pedidos Casa, Cocina KDS, Admin) + selector de temas + Cerrar sesión.
 *  - `salon` / `kitchen` / `takeaway`: ÚNICAMENTE su vista operativa, el nombre
 *    del restaurante, su nombre/rol y el botón Cerrar sesión.
 *  - `superadmin`: SuperAdmin + vista previa de carta + Cerrar sesión.
 * =============================================================================
 */

import { ROLE_LABELS, ROLES } from '../../config/constants.js';
import { el } from '../../utils/dom.js';
import {
  initSoundUnlock,
  isSoundEnabled,
  playNewOrderAlert,
  setSoundEnabled,
} from '../../utils/sound-alerts.js';
import {
  ATRIO_THEMES,
  applyVisualTheme,
  getSavedTheme,
} from './brand-theme.js';
import { createIcon } from './icons.js';
import { showToast } from './Toast.js';

const OPERATIONAL_PANEL_LABEL = Object.freeze({
  salon: 'Salón en vivo',
  home: 'Pedidos Casa',
  kitchen: 'Cocina KDS',
});

/**
 * @param {{
 *   activePanel: 'salon' | 'home' | 'kitchen' | 'admin' | 'superadmin',
 *   role?: 'restaurant_admin' | 'superadmin' | 'salon' | 'kitchen' | 'takeaway',
 *   restaurantSlug?: string | null,
 *   restaurantName?: string | null,
 *   userName?: string | null,
 *   navigate: (path: string) => void,
 *   onLogout?: () => Promise<void> | void,
 *   onThemeChange?: (themeId: string) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createOpsTopbar({
  activePanel,
  role = ROLES.RESTAURANT_ADMIN,
  restaurantSlug = null,
  restaurantName = null,
  userName = null,
  showSoundToggle = false,
  navigate,
  onLogout,
  onThemeChange,
}) {
  let currentTheme = getSavedTheme();
  if (showSoundToggle) {
    initSoundUnlock();
  }
  const isOperationalStaff =
    role === ROLES.SALON || role === ROLES.KITCHEN || role === ROLES.TAKEAWAY;

  let navSection = null;

  if (isOperationalStaff) {
    // Los roles operativos ven únicamente su vista asignada (cero enlaces a otros paneles)
    navSection = el(
      'div',
      { className: 'atrio-topbar__tabs', 'aria-label': 'Vista operativa asignada' },
      el('span', {
        className: 'atrio-topbar__tab is-active',
        text: OPERATIONAL_PANEL_LABEL[activePanel] || ROLE_LABELS[role] || 'Operación',
      })
    );
  } else {
    const panelTabs =
      role === ROLES.SUPERADMIN
        ? [
            {
              id: 'client-preview',
              label: 'Vista Cliente',
              href: restaurantSlug
                ? `/?r=${encodeURIComponent(restaurantSlug)}&mesa=1`
                : '/?r=ferrettos-rest&mesa=4',
              external: true,
            },
            {
              id: 'superadmin',
              label: 'SuperAdmin',
              path: '/superadmin',
            },
          ]
        : [
            {
              id: 'client-preview',
              label: '1 Cliente',
              href: restaurantSlug
                ? `/?r=${encodeURIComponent(restaurantSlug)}&mesa=1`
                : '/?r=ferrettos-rest&mesa=4',
              external: true,
            },
            { id: 'salon', label: '2 Salón', path: '/salon' },
            { id: 'home', label: '3 Pedidos casa', path: '/pedidos-casa' },
            { id: 'kitchen', label: '4 Cocina', path: '/cocina' },
            { id: 'admin', label: '5 Admin restaurante', path: '/admin' },
          ];

    const tabNodes = panelTabs.map((tab) => {
      if (tab.external) {
        return el(
          'a',
          {
            href: tab.href,
            target: '_blank',
            rel: 'noopener noreferrer',
            className: 'atrio-topbar__tab',
            title: 'Abrir carta pública del cliente en nueva pestaña',
          },
          el('span', { text: tab.label }),
          createIcon('external-link', { size: 13 })
        );
      }

      const isActive = tab.id === activePanel;
      return el(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `atrio-topbar__tab${isActive ? ' is-active' : ''}`,
          'aria-selected': isActive ? 'true' : 'false',
          onClick: () => {
            if (!isActive) navigate(tab.path);
          },
        },
        tab.label
      );
    });

    navSection = el(
      'nav',
      {
        className: 'atrio-topbar__tabs',
        role: 'tablist',
        'aria-label': 'Paneles operativos',
      },
      ...tabNodes
    );
  }

  const staffIdentityChip = isOperationalStaff
    ? el(
        'div',
        { className: 'atrio-topbar__staff-meta' },
        createIcon('user', { size: 14 }),
        el('strong', { text: userName || 'Personal' }),
        el('span', {
          className: 'atrio-topbar__staff-role',
          text: `· ${ROLE_LABELS[role] || role}`,
        })
      )
    : null;

  const themeBtns = new Map();
  const themeSwitcher = isOperationalStaff
    ? null
    : el(
        'div',
        {
          className: 'atrio-theme-switch',
          role: 'group',
          'aria-label': 'Estilo visual',
        },
        ...ATRIO_THEMES.map((theme) => {
          const isActive = theme.id === currentTheme;
          const btn = el(
            'button',
            {
              type: 'button',
              className: `atrio-theme-switch__btn${isActive ? ' is-active' : ''}`,
              'aria-pressed': isActive ? 'true' : 'false',
              onClick: () => {
                currentTheme = applyVisualTheme(theme.id);
                for (const [id, node] of themeBtns.entries()) {
                  const active = id === currentTheme;
                  node.classList.toggle('is-active', active);
                  node.setAttribute('aria-pressed', active ? 'true' : 'false');
                }
                if (typeof onThemeChange === 'function') {
                  onThemeChange(currentTheme);
                }
              },
            },
            theme.label
          );
          themeBtns.set(theme.id, btn);
          return btn;
        })
      );

  let soundToggleBtn = null;
  if (showSoundToggle) {
    let soundOn = isSoundEnabled();
    soundToggleBtn = el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'aria-pressed': soundOn ? 'true' : 'false',
      title: soundOn ? 'Silenciar alertas sonoras' : 'Activar alertas sonoras',
      onClick: () => {
        soundOn = setSoundEnabled(!soundOn);
        renderSoundBtn();
        if (soundOn) {
          playNewOrderAlert();
          showToast('Alertas sonoras activadas', 'info', 2000);
        } else {
          showToast('Alertas sonoras silenciadas', 'info', 2000);
        }
      },
    });
    function renderSoundBtn() {
      soundToggleBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      soundToggleBtn.title = soundOn
        ? 'Silenciar alertas sonoras'
        : 'Activar alertas sonoras';
      soundToggleBtn.replaceChildren(
        createIcon(soundOn ? 'volume-2' : 'volume-x', { size: 15 }),
        el('span', { text: soundOn ? 'Sonido' : 'Silencio' })
      );
    }
    renderSoundBtn();
  }

  const logoutBtn =
    typeof onLogout === 'function'
      ? el(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm atrio-topbar__logout',
            title: 'Cerrar sesión',
            onClick: () => onLogout(),
          },
          createIcon('log-out', { size: 15 }),
          el('span', { text: 'Cerrar sesión' })
        )
      : null;

  const brandPrimaryText = restaurantName ? '4D-CR' : 'Menu4D-CR';
  const brandSubText = restaurantName || '';

  return el(
    'header',
    { className: 'atrio-topbar' },
    el(
      'div',
      { className: 'atrio-topbar__left' },
      el(
        'div',
        { className: 'atrio-brand-mark' },
        el(
          'span',
          { className: 'atrio-brand-mark__box' },
          createIcon('utensils', { size: 14 })
        ),
        el('span', {
          className: 'atrio-brand-mark__name display',
          text: brandPrimaryText,
        }),
        brandSubText
          ? el('span', {
              className: 'atrio-brand-mark__sub',
              text: brandSubText,
            })
          : null
      ),
      navSection
    ),
    el(
      'div',
      { className: 'atrio-topbar__right' },
      staffIdentityChip,
      soundToggleBtn,
      themeSwitcher,
      logoutBtn
    )
  );
}
