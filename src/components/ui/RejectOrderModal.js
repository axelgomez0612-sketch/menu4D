/**
 * =============================================================================
 * MENU4D-CR · MODAL DE MOTIVO DE RECHAZO DE PEDIDO
 * Capa: Presentación / Componentes (src/components/ui/RejectOrderModal.js)
 *
 * Permite a Salón o Pedidos Casa rechazar una comanda escribiendo un motivo
 * obligatorio (con chips rápidos opcionales) que verá el comensal en su carta.
 * =============================================================================
 */

import { el, lockBodyScroll, trapFocus, unlockBodyScroll } from '../../utils/dom.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { createIcon } from './icons.js';

const QUICK_REASONS = [
  'Ingrediente agotado',
  'Cocina cerrada',
  'Tiempo de espera muy alto',
  'Otro',
];

/**
 * Abre un modal limpio para capturar el motivo obligatorio de rechazo.
 * @param {{
 *   orderCode: string,
 *   originLabel: string,
 *   onConfirm: (reason: string) => Promise<void> | void
 * }} params
 */
export function openRejectOrderModal({ orderCode, originLabel, onConfirm }) {
  let releaseTrap = null;
  let isSubmitting = false;

  const reasonInput = el('textarea', {
    className: 'field__textarea',
    rows: '3',
    required: true,
    minLength: '3',
    maxLength: '240',
    placeholder: 'Escribe el motivo que verá el cliente (ej. Ingrediente agotado)…',
  });

  const errorHint = el('p', {
    className: 't-caption',
    style: { color: 'var(--danger)' },
    hidden: true,
  });

  const chipBtns = new Map();
  const chipsRow = el(
    'div',
    { className: 'reject-chips', role: 'group', 'aria-label': 'Motivos rápidos' },
    ...QUICK_REASONS.map((label) => {
      const btn = el(
        'button',
        {
          type: 'button',
          className: 'bill-method-chip',
          onClick: () => {
            for (const [k, node] of chipBtns.entries()) {
              node.classList.toggle('is-active', k === label);
            }
            errorHint.hidden = true;
            if (label === 'Otro') {
              reasonInput.value = '';
              reasonInput.focus();
            } else {
              reasonInput.value = label;
              reasonInput.focus();
            }
          },
        },
        label
      );
      chipBtns.set(label, btn);
      return btn;
    })
  );

  const confirmBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-danger-outline' },
    createIcon('x', { size: 15 }),
    el('span', { text: 'Confirmar rechazo' })
  );

  function closeModal() {
    document.removeEventListener('keydown', handleEsc);
    if (releaseTrap) releaseTrap();
    unlockBodyScroll();
    backdrop.remove();
  }

  function handleEsc(e) {
    if (e.key === 'Escape' && !isSubmitting) closeModal();
  }

  const form = el(
    'form',
    {
      className: 'admin-modal__form',
      onSubmit: async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        const cleanReason = cleanDisplayText(reasonInput.value);
        if (cleanReason.length < 3) {
          errorHint.textContent = 'Escribe un motivo claro (mínimo 3 caracteres).';
          errorHint.hidden = false;
          reasonInput.focus();
          return;
        }
        isSubmitting = true;
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Rechazando...';
        try {
          await onConfirm(cleanReason);
          closeModal();
        } catch {
          isSubmitting = false;
          confirmBtn.disabled = false;
          confirmBtn.replaceChildren(
            createIcon('x', { size: 15 }),
            el('span', { text: 'Confirmar rechazo' })
          );
        }
      },
    },
    el('span', { className: 'field__label', text: 'Motivos rápidos' }),
    chipsRow,
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Motivo para el cliente (obligatorio)' }),
      reasonInput
    ),
    errorHint,
    el(
      'div',
      { className: 'admin-modal__actions' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline',
          onClick: () => {
            if (!isSubmitting) closeModal();
          },
        },
        'Cancelar'
      ),
      confirmBtn
    )
  );

  const modal = el(
    'div',
    {
      className: 'admin-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': `Rechazar comanda #${cleanDisplayText(orderCode)}`,
      style: { width: 'min(100%, 460px)' },
    },
    el(
      'div',
      { className: 'admin-modal__header' },
      el(
        'div',
        {},
        el('span', {
          className: 'label num',
          text: `${cleanDisplayText(originLabel)} · #${cleanDisplayText(orderCode)}`,
        }),
        el('h2', {
          className: 'display',
          style: { fontSize: 'var(--fs-22)', marginTop: '2px' },
          text: 'Rechazar pedido',
        })
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ar-sheet__close',
          'aria-label': 'Cerrar',
          onClick: () => {
            if (!isSubmitting) closeModal();
          },
        },
        createIcon('x', { size: 16 })
      )
    ),
    form
  );

  const backdrop = el(
    'div',
    {
      className: 'admin-modal-backdrop',
      onClick: (e) => {
        if (e.target === backdrop && !isSubmitting) closeModal();
      },
    },
    modal
  );

  lockBodyScroll();
  document.body.appendChild(backdrop);
  document.addEventListener('keydown', handleEsc);
  releaseTrap = trapFocus(modal);
  reasonInput.focus();
}
