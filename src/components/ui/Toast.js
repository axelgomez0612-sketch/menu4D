/**
 * =============================================================================
 * MENU3D · SISTEMA DE NOTIFICACIONES FLOTANTES (TOAST ATRIO)
 * Capa: Presentación / Componentes UI (src/components/ui/Toast.js)
 * =============================================================================
 */

import { el } from '../../utils/dom.js';
import { createIcon } from './icons.js';

/**
 * Muestra una notificación accesible centrada en la parte inferior.
 * @param {string} message
 * @param {'success' | 'error' | 'info'} [variant='info']
 * @param {number} [durationMs=2600]
 */
export function showToast(message, variant = 'info', durationMs = 2600) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  const iconName =
    variant === 'success' ? 'check' : variant === 'error' ? 'alert' : 'bell';

  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'toast__close',
      'aria-label': 'Cerrar notificación',
      onClick: () => toastNode.remove(),
    },
    createIcon('x', { size: 14 })
  );

  const toastNode = el(
    'div',
    {
      className: `toast toast--${variant}`,
      role: variant === 'error' ? 'alert' : 'status',
      'aria-live': 'polite',
    },
    el('span', { className: 'toast__icon' }, createIcon(iconName, { size: 16 })),
    el('span', { className: 'toast__msg', text: message }),
    closeBtn
  );

  // Mantiene solo la notificacion mas reciente si ya hay mas de 2 apiladas
  while (root.children.length >= 2) {
    root.firstChild.remove();
  }

  root.appendChild(toastNode);

  if (durationMs > 0) {
    setTimeout(() => {
      if (toastNode.isConnected) {
        toastNode.remove();
      }
    }, durationMs);
  }
}
