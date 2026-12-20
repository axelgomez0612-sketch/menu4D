/**
 * =============================================================================
 * MENU4D-CR · NAVEGACIÓN INFERIOR POR CATEGORÍAS (64PX STICKY)
 * Capa: Presentación / Componentes (src/components/menu/CategoryDock.js)
 * =============================================================================
 */

import { el } from '../../utils/dom.js';
import { t, translateCategoryName } from '../../utils/i18n.js';
import { createIcon } from '../ui/icons.js';

function pickCategoryIcon(name) {
  const lower = String(name || '').toLowerCase();
  if (/(entrada|ensalada|vegetal|compartir|tapa|aperitivo|starter|salad|appetizer)/.test(lower)) {
    return 'salad';
  }
  if (/(postre|dulce|helado|chocolate|pastel|dessert|sweet)/.test(lower)) {
    return 'cake-slice';
  }
  if (/(bebida|bar|mixolog|vino|coctel|cóctel|café|cafe|jugo|cerveza|drink|wine|cocktail|coffee)/.test(lower)) {
    return 'wine';
  }
  if (lower === 'todas' || lower === 'all') return 'layout-grid';
  return 'utensils';
}

/**
 * @param {{
 *   categories: Array<{ id: string, name: string }>,
 *   activeCategoryId?: string,
 *   lang?: 'es' | 'en',
 *   onSelectCategory?: (categoryId: string) => void
 * }} props
 * @returns {{ element: HTMLElement, setActiveCategory: (categoryId: string) => void }}
 */
export function createCategoryDock({
  categories,
  activeCategoryId = 'all',
  lang = 'es',
  onSelectCategory,
}) {
  const buttonsByCategory = new Map();

  function setActiveCategory(categoryId) {
    for (const [id, btn] of buttonsByCategory.entries()) {
      const isCurrent = id === categoryId;
      btn.setAttribute('aria-current', isCurrent ? 'page' : 'false');
    }
  }

  const allItems = [
    { id: 'all', iconName: 'todas', label: t('allCategories', {}, lang) },
    ...categories.map((c) => ({
      id: c.id,
      iconName: c.name,
      label: translateCategoryName(c.name, lang),
    })),
  ];

  const navButtons = allItems.map((item) => {
    const isCurrent = item.id === activeCategoryId;
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'cl-nav__btn',
        'aria-current': isCurrent ? 'page' : 'false',
        onClick: () => {
          setActiveCategory(item.id);
          if (typeof onSelectCategory === 'function') {
            onSelectCategory(item.id);
          }
        },
      },
      createIcon(pickCategoryIcon(item.iconName), { size: 20 }),
      el('span', { className: 'cl-nav__label', text: item.label })
    );

    buttonsByCategory.set(item.id, btn);
    return btn;
  });

  const nav = el(
    'nav',
    {
      className: 'cl-nav',
      'aria-label': lang === 'en' ? 'Menu categories' : 'Categorías de la carta',
    },
    ...navButtons
  );

  return {
    element: nav,
    setActiveCategory,
  };
}
