/**
 * =============================================================================
 * MENU4D-CR · HOJA INFERIOR "CHEF IA" (BILINGÜE ES / EN)
 * Capa: Presentación / Componentes (src/components/menu/ChefAiModal.js)
 * =============================================================================
 */

import { chefService } from '../../services/chef.service.js';
import {
  clearNode,
  el,
  lockBodyScroll,
  trapFocus,
  unlockBodyScroll,
} from '../../utils/dom.js';
import { formatMenuPrice, getLocalizedDish, t } from '../../utils/i18n.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function getGroupOptions(lang) {
  return [
    { key: 'solo', icon: 'user', label: t('chefSolo', {}, lang), sub: t('chefSoloSub', {}, lang) },
    { key: 'pareja', icon: 'users', label: t('chefCouple', {}, lang), sub: t('chefCoupleSub', {}, lang) },
    { key: 'familiar', icon: 'users', label: t('chefFamily', {}, lang), sub: t('chefFamilySub', {}, lang) },
  ];
}

/**
 * @param {{
 *   restaurant: any,
 *   categories: Array<any>,
 *   lang?: 'es' | 'en',
 *   onAddProductToCart: (product: any, qty?: number) => void
 * }} params
 */
export function openChefAiModal({
  restaurant,
  categories,
  lang = 'es',
  onAddProductToCart,
}) {
  let selectedGroup = 'solo';
  let releaseTrap = null;

  const groupOptions = getGroupOptions(lang);
  const groupBtnMap = new Map();
  const resultBox = el('div', {
    style: { display: 'flex', flexDirection: 'column', gap: '12px' },
    hidden: true,
  });

  const preferenceInput = el('input', {
    type: 'text',
    className: 'field__input',
    maxLength: '160',
    placeholder: t('chefPrefPlaceholder', {}, lang),
  });

  function selectGroup(key) {
    selectedGroup = key;
    for (const [gKey, btn] of groupBtnMap.entries()) {
      const isSelected = gKey === key;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    }
  }

  const groupGrid = el(
    'div',
    {
      className: 'chef-segments',
      role: 'group',
      'aria-label': lang === 'en' ? 'Party size' : 'Comensales',
    },
    ...groupOptions.map((opt) => {
      const active = opt.key === selectedGroup;
      const btn = el(
        'button',
        {
          type: 'button',
          className: `chef-seg-btn${active ? ' is-active' : ''}`,
          'aria-pressed': active ? 'true' : 'false',
          onClick: () => selectGroup(opt.key),
        },
        createIcon(opt.icon, { size: 18 }),
        el('span', { text: opt.label }),
        el('span', { className: 't-caption', text: opt.sub })
      );
      groupBtnMap.set(opt.key, btn);
      return btn;
    })
  );

  const askBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary btn-block' },
    createIcon('chef-hat', { size: 16 }),
    el('span', { text: t('chefAskBtn', {}, lang) })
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

  function renderRecommendationResult(result) {
    clearNode(resultBox);
    resultBox.hidden = false;

    if (!result.recommendations || result.recommendations.length === 0) {
      resultBox.appendChild(
        el('p', {
          className: 't-body',
          text: result.rationale || t('chefNoDishes', {}, lang),
        })
      );
      return;
    }

    const totalFormatted = formatMenuPrice(result.estimatedTotal, restaurant, lang);

    const recCards = result.recommendations.map((rec) => {
      const displayName = rec.product
        ? getLocalizedDish(rec.product, lang).name
        : rec.name;
      const unitFormatted = formatMenuPrice(rec.price, restaurant, lang);

      return el(
        'div',
        { className: 'chef-rec-card' },
        el(
          'div',
          { className: 'chef-rec-card__info' },
          el(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' } },
            el('strong', { text: `${rec.quantity} × ${displayName}` }),
            el('span', { className: 't-caption num', text: unitFormatted })
          ),
          el('p', { className: 't-caption', text: rec.reason })
        ),
        rec.product
          ? el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => {
                  onAddProductToCart(rec.product, rec.quantity);
                  showToast(
                    t('addedToOrderToast', { name: `${rec.quantity} × ${displayName}` }, lang),
                    'success'
                  );
                },
              },
              createIcon('plus', { size: 14 }),
              el('span', { text: t('chefAddBtn', {}, lang) })
            )
          : null
      );
    });

    const addAllBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-block',
        onClick: () => {
          let addedCount = 0;
          for (const rec of result.recommendations) {
            if (rec.product) {
              onAddProductToCart(rec.product, rec.quantity);
              addedCount += rec.quantity;
            }
          }
          if (addedCount > 0) {
            showToast(t('chefComboToast', { count: addedCount }, lang), 'success');
            closeModal();
          }
        },
      },
      el('span', { text: t('chefAddComboBtn', { total: totalFormatted }, lang) })
    );

    resultBox.append(
      el('p', { className: 't-body', text: result.rationale }),
      el('div', { className: 'chef-rec-list' }, ...recCards),
      addAllBtn
    );
  }

  const sheet = el(
    'div',
    {
      className: 'cl-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': t('chefTitle', {}, lang),
    },
    el(
      'div',
      { className: 'cl-sheet__head' },
      el(
        'div',
        {},
        el('span', { className: 'label', text: t('chefSubtitle', {}, lang) }),
        el('h2', { className: 'cl-sheet__title', text: t('chefTitle', {}, lang) })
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
    el(
      'form',
      {
        className: 'admin-modal__form',
        onSubmit: async (e) => {
          e.preventDefault();
          askBtn.disabled = true;
          askBtn.textContent = t('chefLoadingBtn', {}, lang);
          try {
            const result = await chefService.getRecommendations({
              restaurantName: restaurant.name,
              currency: restaurant.currency || 'CRC',
              groupType: selectedGroup,
              preference: preferenceInput.value,
              categories,
              lang,
            });
            renderRecommendationResult(result);
          } finally {
            askBtn.disabled = false;
            askBtn.replaceChildren(
              createIcon('chef-hat', { size: 16 }),
              el('span', { text: t('chefAskAgainBtn', {}, lang) })
            );
          }
        },
      },
      groupGrid,
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: t('chefPrefLabel', {}, lang) }),
        preferenceInput
      ),
      askBtn
    ),
    resultBox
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
