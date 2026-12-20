/**
 * =============================================================================
 * MENU3D · SOLICITUD DE CUENTA (COMPATIBILIDAD SIN EMOJIS)
 * Capa: Presentación / Componentes (src/components/menu/BillRequestModal.js)
 *
 * Nota: En el flujo principal del Panel 1 (PublicMenuView), "Pedir cuenta"
 * se despliega en línea dentro de CustomerActionBar sin abrir modal.
 * Este módulo se mantiene limpio y localizado (mesero) por compatibilidad.
 * =============================================================================
 */

import {
  PAYMENT_METHODS,
  waiterCallService,
} from '../../services/waiter-call.service.js';
import { el, trapFocus } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

export function openBillRequestModal({ restaurant, tableNumber, isDemo = false }) {
  let selectedMethod = PAYMENT_METHODS.CARD.code;
  let releaseTrap = null;

  const methodsList = [
    { code: 'card', label: 'Tarjeta', icon: 'credit-card', hint: 'El mesero trae el datáfono' },
    { code: 'sinpe', label: 'SINPE', icon: 'smartphone', hint: 'Verificar comprobante SINPE' },
    { code: 'cash', label: 'Efectivo', icon: 'banknote', hint: 'El mesero trae tu cuenta' },
  ];

  const optionButtons = new Map();

  function selectMethod(code) {
    selectedMethod = code;
    for (const [mCode, btn] of optionButtons.entries()) {
      const active = mCode === code;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  const optionsGrid = el(
    'div',
    { className: 'chef-segments', role: 'radiogroup', 'aria-label': 'Método de pago' },
    ...methodsList.map((m) => {
      const isInitial = m.code === selectedMethod;
      const btn = el(
        'button',
        {
          type: 'button',
          className: `chef-seg-btn${isInitial ? ' is-active' : ''}`,
          'aria-pressed': isInitial ? 'true' : 'false',
          onClick: () => selectMethod(m.code),
        },
        createIcon(m.icon, { size: 18 }),
        el('span', { text: m.label }),
        el('span', { className: 't-caption', text: m.hint })
      );
      optionButtons.set(m.code, btn);
      return btn;
    })
  );

  const noteInput = el('input', {
    type: 'text',
    className: 'field__input',
    maxLength: '200',
    placeholder: 'Nota opcional para el mesero',
  });

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary btn-block' },
    'Solicitar cuenta'
  );

  function closeModal() {
    document.removeEventListener('keydown', handleEsc);
    if (releaseTrap) releaseTrap();
    backdrop.remove();
  }

  function handleEsc(e) {
    if (e.key === 'Escape') closeModal();
  }

  const sheet = el(
    'div',
    {
      className: 'cl-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Pedir cuenta',
    },
    el(
      'div',
      { className: 'cl-sheet__head' },
      el(
        'div',
        {},
        el('span', { className: 'label', text: `Mesa ${tableNumber}` }),
        el('h2', { className: 'cl-sheet__title', text: 'Pedir cuenta' })
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ar-sheet__close',
          'aria-label': 'Cerrar',
          onClick: closeModal,
        },
        createIcon('x', { size: 16 })
      )
    ),
    el(
      'form',
      {
        className: 'admin-modal__form',
        onSubmit: async (e) => {
          e.preventDefault();
          submitBtn.disabled = true;
          submitBtn.textContent = 'Enviando solicitud…';
          try {
            await waiterCallService.requestBill({
              restaurantId: restaurant.id,
              tableNumber,
              paymentMethod: selectedMethod,
              note: noteInput.value,
              isDemo,
            });
            const chosen = methodsList.find((m) => m.code === selectedMethod);
            showToast(`Cuenta solicitada · ${chosen?.label || selectedMethod}`, 'success');
            closeModal();
          } catch (err) {
            console.error('[Menu3D] Error al solicitar cuenta:', err);
            showToast(normalizeError(err).message, 'error', 5000);
            submitBtn.disabled = false;
            submitBtn.textContent = 'Solicitar cuenta';
          }
        },
      },
      optionsGrid,
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'Nota para el mesero (opcional)' }),
        noteInput
      ),
      submitBtn
    )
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

  document.body.appendChild(backdrop);
  document.addEventListener('keydown', handleEsc);
  releaseTrap = trapFocus(sheet);
}
