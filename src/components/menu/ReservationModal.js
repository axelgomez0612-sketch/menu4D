/**
 * =============================================================================
 * MENU4D-CR · HOJA DE RESERVA DE MESA (BILINGÜE ES / EN)
 * Capa: Presentación / Componentes (src/components/menu/ReservationModal.js)
 * =============================================================================
 */

import { reservationService } from '../../services/reservation.service.js';
import {
  clearNode,
  el,
  lockBodyScroll,
  trapFocus,
  unlockBodyScroll,
} from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { t } from '../../utils/i18n.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * @param {{ restaurant: any, isDemo?: boolean, lang?: 'es' | 'en' }} params
 */
export function openReservationModal({ restaurant, isDemo = false, lang = 'es' }) {
  let releaseTrap = null;

  const nameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: lang === 'en' ? 'Alex Morgan' : 'María Rodríguez',
    required: true,
    maxLength: '120',
  });

  const phoneInput = el('input', {
    type: 'tel',
    className: 'field__input',
    placeholder: '8888 1234',
    maxLength: '32',
  });

  const partyInput = el('input', {
    type: 'number',
    className: 'field__input',
    min: '1',
    max: '50',
    value: '2',
    required: true,
  });

  const dateInput = el('input', {
    type: 'date',
    className: 'field__input',
    min: getTodayIsoDate(),
    value: getTodayIsoDate(),
    required: true,
  });

  const timeInput = el('input', {
    type: 'time',
    className: 'field__input',
    value: '19:30',
    required: true,
  });

  const notesInput = el('textarea', {
    className: 'field__textarea',
    rows: '2',
    maxLength: '400',
    placeholder: t('resNotesPlaceholder', {}, lang),
  });

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary btn-block' },
    t('resSubmitBtn', {}, lang)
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

  const bodyContainer = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } });

  const form = el(
    'form',
    {
      className: 'admin-modal__form',
      onSubmit: async (e) => {
        e.preventDefault();
        submitBtn.disabled = true;
        submitBtn.textContent = t('resSubmittingBtn', {}, lang);
        try {
          const created = await reservationService.createPublicReservation({
            restaurantId: restaurant.id,
            isDemo,
            customerName: nameInput.value,
            customerPhone: phoneInput.value,
            partySize: partyInput.value,
            reservationDate: dateInput.value,
            reservationTime: timeInput.value,
            notes: notesInput.value,
          });
          showToast(t('resSuccessToast', {}, lang), 'success');
          clearNode(bodyContainer);
          const personUnit =
            created.party_size === 1
              ? t('personSingular', {}, lang)
              : t('personPlural', {}, lang);
          bodyContainer.append(
            el(
              'div',
              { className: 'order-success-box' },
              el('span', { className: 'order-success-box__icon' }, createIcon('check', { size: 20 })),
              el('span', { className: 'label', text: t('resSuccessLabel', {}, lang) }),
              el('h3', { className: 'cl-sheet__title', text: created.customer_name }),
              el('p', {
                className: 't-body num',
                text: `${created.party_size} ${personUnit} · ${created.reservation_date} · ${String(
                  created.reservation_time
                ).slice(0, 5)}`,
              }),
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
          console.error('[Menu4D-CR] Error al registrar reserva:', err);
          showToast(normalizeError(err).message, 'error', 5000);
          submitBtn.disabled = false;
          submitBtn.textContent = t('resSubmitBtn', {}, lang);
        }
      },
    },
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: t('resNameLabel', {}, lang) }),
      nameInput
    ),
    el(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: t('resPhoneLabel', {}, lang) }),
        phoneInput
      ),
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: t('resPartyLabel', {}, lang) }),
        partyInput
      )
    ),
    el(
      'div',
      { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: t('resDateLabel', {}, lang) }),
        dateInput
      ),
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: t('resTimeLabel', {}, lang) }),
        timeInput
      )
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: t('resNotesLabel', {}, lang) }),
      notesInput
    ),
    submitBtn
  );

  bodyContainer.appendChild(form);

  const sheet = el(
    'div',
    {
      className: 'cl-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': t('resTitle', {}, lang),
    },
    el(
      'div',
      { className: 'cl-sheet__head' },
      el(
        'div',
        {},
        el('span', { className: 'label', text: restaurant.name }),
        el('h2', { className: 'cl-sheet__title', text: t('resTitle', {}, lang) })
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
    bodyContainer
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
  nameInput.focus();
}
