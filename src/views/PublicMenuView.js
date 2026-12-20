/**
 * =============================================================================
 * MENU4D-CR · PANEL 1 — CARTA DIGITAL DEL COMENSAL (BILINGÜE ES / EN + CR TAX)
 * Capa: Presentación / Vistas (src/views/PublicMenuView.js)
 * =============================================================================
 */

import { createArBottomSheet } from '../components/menu/ArBottomSheet.js';
import { createCategoryDock } from '../components/menu/CategoryDock.js';
import { openChefAiModal } from '../components/menu/ChefAiModal.js';
import { createCustomerActionBar } from '../components/menu/CustomerActionBar.js';
import { createDishCard } from '../components/menu/DishCard.js';
import { createOrderCartBar } from '../components/menu/OrderCartSheet.js';
import { openReservationModal } from '../components/menu/ReservationModal.js';
import { createRestaurantHeader } from '../components/menu/RestaurantHeader.js';
import { applyBrand, initVisualTheme } from '../components/ui/brand-theme.js';
import { createIcon } from '../components/ui/icons.js';
import { showToast } from '../components/ui/Toast.js';
import { menuService } from '../services/menu.service.js';
import { ORDER_STATUS, orderService } from '../services/order.service.js';
import { themeService } from '../services/theme.service.js';
import { waiterCallService } from '../services/waiter-call.service.js';
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';
import {
  getLang,
  getLocalizedDish,
  setLang,
  t,
  translateCategoryName,
} from '../utils/i18n.js';
import { subscribeToLiveChanges } from '../utils/live-sync.js';
import { cleanDisplayText, sanitizePlainText } from '../utils/sanitize.js';
import { computeTaxBreakdown, resolveTaxConfig } from '../utils/tax-calculator.js';

function getActiveOrderStatusText(status, lang) {
  if (status === ORDER_STATUS.PENDING_ACCEPTANCE) return t('statusPending', {}, lang);
  if (status === ORDER_STATUS.ACCEPTED) return t('statusAccepted', {}, lang);
  if (status === ORDER_STATUS.PREPARING) return t('statusPreparing', {}, lang);
  if (status === ORDER_STATUS.READY) return t('statusReady', {}, lang);
  return '';
}

function getActiveOrderStorageKey(slug) {
  return `menu3d.active_order.${String(slug || 'default').toLowerCase()}`;
}

function readStoredActiveOrder(slug) {
  try {
    const raw = window.localStorage?.getItem(getActiveOrderStorageKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.orderId ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredActiveOrder(slug, data) {
  try {
    window.localStorage?.setItem(getActiveOrderStorageKey(slug), JSON.stringify(data));
  } catch {
    // Ignora límites de almacenamiento
  }
}

function clearStoredActiveOrder(slug) {
  try {
    window.localStorage?.removeItem(getActiveOrderStorageKey(slug));
  } catch {
    // Ignora
  }
}

function createEditorialSideNote(lang) {
  const bullets = [
    { icon: 'scan', text: t('sideNoteBullet1', {}, lang) },
    { icon: 'box', text: t('sideNoteBullet2', {}, lang) },
    { icon: 'bell', text: t('sideNoteBullet3', {}, lang) },
    { icon: 'send', text: t('sideNoteBullet4', {}, lang) },
    { icon: 'palette', text: t('sideNoteBullet5', {}, lang) },
  ];

  return el(
    'aside',
    {
      className: 'cl-sidenote',
      'aria-label': t('sideNoteTitle', {}, lang),
    },
    el('span', { className: 't-eyebrow', text: t('sideNoteEyebrow', {}, lang) }),
    el('h2', { className: 'cl-sidenote__title', text: t('sideNoteTitle', {}, lang) }),
    el(
      'ul',
      { className: 'cl-sidenote__list', role: 'list' },
      ...bullets.map((b) =>
        el(
          'li',
          { className: 'cl-sidenote__item' },
          createIcon(b.icon, { size: 16 }),
          el('span', { text: b.text })
        )
      )
    )
  );
}

/**
 * @param {{
 *   container: HTMLElement,
 *   slugParam: string | null,
 *   tableParam: string | null,
 *   navigate: (path: string) => void
 * }} params
 * @returns {Promise<() => void>}
 */
export async function renderPublicMenuView({
  container,
  slugParam,
  tableParam,
  navigate,
}) {
  initVisualTheme();
  clearNode(container);

  let currentLang = getLang();

  container.appendChild(
    el(
      'main',
      { id: 'main-content', className: 'cl-stage' },
      el(
        'div',
        { className: 'card', style: { maxWidth: '390px', width: '100%' } },
        el('span', { className: 't-eyebrow', text: t('loadingEyebrow', {}, currentLang) }),
        el('p', { className: 'cl-sidenote__title', text: t('loadingTitle', {}, currentLang) })
      )
    )
  );

  let unsubscribeRealtime = () => {};
  let activeOrderPollId = null;
  let selectedCategoryId = 'all';
  let currentMenuData = null;
  let lastSessionOrderedTotal = 0;
  let trackedActiveOrder = null;
  let activeActionBar = null;
  const activeOrderBannerHost = el('div');

  /** @type {Map<string, { product: any, quantity: number, notes: string }>} */
  const cartMap = new Map();
  /** @type {Map<string, HTMLElement & { setQuantity?: (qty: number) => void }>} */
  const dishCardById = new Map();
  let activeCartBar = null;

  function renderActiveOrderBanner() {
    clearNode(activeOrderBannerHost);
    if (!trackedActiveOrder) return;

    if (trackedActiveOrder.status === ORDER_STATUS.CANCELLED) {
      const reasonText = cleanDisplayText(trackedActiveOrder.rejectionReason);
      const slug = currentMenuData?.restaurant?.slug;

      activeOrderBannerHost.appendChild(
        el(
          'aside',
          {
            className: 'active-order-banner active-order-banner--rejected',
            role: 'alert',
            'aria-live': 'assertive',
          },
          el(
            'div',
            { className: 'active-order-banner__left' },
            el('span', { className: 'active-order-banner__dot', 'aria-hidden': 'true' }),
            el(
              'div',
              {},
              el('div', {
                className: 'active-order-banner__title num',
                text: t(
                  'orderRejectedTitle',
                  { code: cleanDisplayText(trackedActiveOrder.orderCode) },
                  currentLang
                ),
              }),
              el('div', {
                className: 'active-order-banner__sub',
                text: reasonText
                  ? t('orderRejectedReason', { reason: reasonText }, currentLang)
                  : t('orderRejectedNoReason', {}, currentLang),
              })
            )
          ),
          el(
            'div',
            { className: 'active-order-banner__actions' },
            el('span', {
              className: 'pill pill-danger',
              text: t('pillRejected', {}, currentLang),
            }),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => {
                  if (slug) clearStoredActiveOrder(slug);
                  trackedActiveOrder = null;
                  renderActiveOrderBanner();
                },
              },
              t('dismissBtn', {}, currentLang)
            )
          )
        )
      );
      return;
    }

    const statusText = getActiveOrderStatusText(trackedActiveOrder.status, currentLang);
    if (!statusText) {
      return;
    }
    activeOrderBannerHost.appendChild(
      el(
        'aside',
        { className: 'active-order-banner', role: 'status', 'aria-live': 'polite' },
        el(
          'div',
          { className: 'active-order-banner__left' },
          el('span', { className: 'active-order-banner__dot', 'aria-hidden': 'true' }),
          el(
            'div',
            {},
            el('div', {
              className: 'active-order-banner__title num',
              text: t(
                'activeOrderTitle',
                { code: cleanDisplayText(trackedActiveOrder.orderCode) },
                currentLang
              ),
            }),
            el('div', {
              className: 'active-order-banner__sub',
              text: statusText,
            })
          )
        ),
        el('span', {
          className:
            trackedActiveOrder.status === ORDER_STATUS.READY
              ? 'pill pill-ok'
              : 'pill pill-brand',
          text:
            trackedActiveOrder.status === ORDER_STATUS.READY
              ? t('pillReady', {}, currentLang)
              : trackedActiveOrder.status === ORDER_STATUS.PREPARING
                ? t('pillKitchen', {}, currentLang)
                : t('pillInProgress', {}, currentLang),
        })
      )
    );
  }

  function getCartItems() {
    return Array.from(cartMap.values());
  }

  function getCartTotalWithTaxes() {
    const itemsSum = getCartItems().reduce(
      (sum, entry) => sum + Number(entry.product.price || 0) * entry.quantity,
      0
    );
    if (!currentMenuData?.restaurant) return itemsSum;
    const breakdown = computeTaxBreakdown({
      itemsSum,
      isDineIn: Boolean(currentMenuData.tableNumber),
      restaurant: currentMenuData.restaurant,
    });
    return breakdown.total;
  }

  async function refreshTrackedOrderStatus() {
    if (!currentMenuData?.restaurant?.id || currentMenuData.isDemo) return;
    const slug = currentMenuData.restaurant.slug;
    const stored = trackedActiveOrder || readStoredActiveOrder(slug);
    if (!stored?.orderId) {
      trackedActiveOrder = null;
      renderActiveOrderBanner();
      return;
    }

    try {
      const live = await orderService.getPublicOrderStatus({
        orderId: stored.orderId,
        restaurantId: currentMenuData.restaurant.id,
      });

      if (live?.status === ORDER_STATUS.CANCELLED) {
        const wasPreviouslyActive = stored.status !== ORDER_STATUS.CANCELLED;
        trackedActiveOrder = {
          ...stored,
          orderCode: live.order_code || stored.orderCode,
          status: ORDER_STATUS.CANCELLED,
          rejectionReason: cleanDisplayText(live.rejection_reason),
        };
        saveStoredActiveOrder(slug, trackedActiveOrder);
        if (wasPreviouslyActive && Number(stored.total) > 0) {
          lastSessionOrderedTotal = Math.max(0, lastSessionOrderedTotal - Number(stored.total));
          if (activeActionBar?.setEstimatedTotal) {
            activeActionBar.setEstimatedTotal(lastSessionOrderedTotal + getCartTotalWithTaxes());
          }
        }
        renderActiveOrderBanner();
        return;
      }

      const isStillActive =
        live &&
        [
          ORDER_STATUS.PENDING_ACCEPTANCE,
          ORDER_STATUS.ACCEPTED,
          ORDER_STATUS.PREPARING,
          ORDER_STATUS.READY,
        ].includes(live.status);

      if (!isStillActive) {
        clearStoredActiveOrder(slug);
        trackedActiveOrder = null;
        renderActiveOrderBanner();
        return;
      }

      trackedActiveOrder = {
        ...stored,
        orderCode: live.order_code || stored.orderCode,
        status: live.status,
      };
      saveStoredActiveOrder(slug, trackedActiveOrder);
      if (lastSessionOrderedTotal === 0 && Number(stored.total) > 0) {
        lastSessionOrderedTotal = Number(stored.total);
        if (activeActionBar?.setEstimatedTotal) {
          activeActionBar.setEstimatedTotal(lastSessionOrderedTotal + getCartTotalWithTaxes());
        }
      }
      renderActiveOrderBanner();
    } catch {
      // Mantiene estado local si hubo microcorte
    }
  }

  function syncCartUi(changedProductId = null) {
    if (changedProductId) {
      const card = dishCardById.get(changedProductId);
      if (card && typeof card.setQuantity === 'function') {
        card.setQuantity(cartMap.get(changedProductId)?.quantity || 0);
      }
    } else {
      for (const [prodId, card] of dishCardById.entries()) {
        if (typeof card.setQuantity === 'function') {
          card.setQuantity(cartMap.get(prodId)?.quantity || 0);
        }
      }
    }
    if (activeCartBar && typeof activeCartBar.syncBar === 'function') {
      activeCartBar.syncBar();
    }
    if (activeActionBar && typeof activeActionBar.setEstimatedTotal === 'function') {
      activeActionBar.setEstimatedTotal(lastSessionOrderedTotal + getCartTotalWithTaxes());
    }
  }

  function addProductToCart(product, qtyDelta = 1) {
    if (!product || product.is_available === false) {
      showToast(t('soldOutToast', {}, currentLang), 'info');
      return;
    }
    const existing = cartMap.get(product.id);
    const nextQty = Math.min(50, (existing ? existing.quantity : 0) + qtyDelta);
    cartMap.set(product.id, { product, quantity: nextQty, notes: existing?.notes || '' });
    syncCartUi(product.id);
  }

  function setProductNote(productId, rawNote) {
    const existing = cartMap.get(productId);
    if (!existing) return;
    existing.notes = sanitizePlainText(rawNote, { maxLength: 100 });
    cartMap.set(productId, existing);
  }

  function decrementProductFromCart(product) {
    if (!product) return;
    const existing = cartMap.get(product.id);
    if (!existing) return;
    if (existing.quantity <= 1) {
      cartMap.delete(product.id);
    } else {
      cartMap.set(product.id, {
        product,
        quantity: existing.quantity - 1,
        notes: existing.notes || '',
      });
    }
    syncCartUi(product.id);
  }

  function clearCart() {
    cartMap.clear();
    syncCartUi(null);
  }

  function reconcileCartWithLatestCatalog(categories) {
    const activeProducts = new Map();
    for (const cat of categories) {
      for (const prod of cat.products || []) {
        if (prod.is_available !== false) {
          activeProducts.set(prod.id, prod);
        }
      }
    }
    for (const [prodId, entry] of cartMap.entries()) {
      const fresh = activeProducts.get(prodId);
      if (!fresh) {
        cartMap.delete(prodId);
      } else {
        cartMap.set(prodId, {
          product: fresh,
          quantity: entry.quantity,
          notes: entry.notes || '',
        });
      }
    }
  }

  const arSheet = createArBottomSheet({
    onAddToOrder: (product) => {
      addProductToCart(product, 1);
      const displayName = getLocalizedDish(product, currentLang).name;
      showToast(t('addedToOrderToast', { name: displayName }, currentLang), 'success');
    },
  });

  function handleChangeLang(nextLang) {
    currentLang = setLang(nextLang);
    renderMenuFromState();
    renderActiveOrderBanner();
  }

  function renderMenuFromState() {
    if (!currentMenuData) return;

    const { restaurant, categories, tableNumber, isDemo } = currentMenuData;
    const prevScrollEl = container.querySelector('.cl-phone__scroll');
    const savedScrollTop = prevScrollEl ? prevScrollEl.scrollTop : window.scrollY;
    const baseCurrency = String(restaurant?.currency || 'CRC').toUpperCase();
    const { exchangeRateUsd } = resolveTaxConfig(restaurant);

    clearNode(container);
    dishCardById.clear();

    const demoBanner = isDemo
      ? el(
          'div',
          { className: 'demo-banner' },
          el('span', { text: t('demoBanner', { name: restaurant.name }, currentLang) }),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => navigate('/login'),
            },
            t('enterPanel', {}, currentLang)
          )
        )
      : null;

    // Reservar mesa solo visible en modo externo / desde casa (sin ?mesa=N)
    const canReserveOutsideTable = !tableNumber && Boolean(restaurant?.reservations_enabled);

    const headerNode = createRestaurantHeader({
      restaurant,
      tableNumber,
      lang: currentLang,
      onChangeLang: handleChangeLang,
      onOpenReservation: canReserveOutsideTable
        ? () => {
            openReservationModal({ restaurant, isDemo, lang: currentLang });
          }
        : undefined,
    });

    const billTotalEstimate = lastSessionOrderedTotal + getCartTotalWithTaxes();

    const actionBar = createCustomerActionBar({
      restaurant,
      tableNumber,
      isDemo,
      estimatedTotal: billTotalEstimate,
      lang: currentLang,
      onCallWaiter: async () => {
        try {
          await waiterCallService.callWaiter({
            restaurantId: restaurant.id,
            tableNumber,
            isDemo,
          });
          showToast(t('waiterCalledToast', { n: tableNumber }, currentLang), 'success');
        } catch (err) {
          console.error('[Menu4D-CR] Error al llamar al mesero:', err);
          showToast(normalizeError(err).message, 'error', 5000);
          throw err;
        }
      },
      onOpenChefAi: () => {
        openChefAiModal({
          restaurant,
          categories,
          lang: currentLang,
          onAddProductToCart: (prod, qty = 1) => {
            addProductToCart(prod, qty);
          },
        });
      },
      onOpenReservation: canReserveOutsideTable
        ? () => {
            openReservationModal({ restaurant, isDemo, lang: currentLang });
          }
        : undefined,
    });
    activeActionBar = actionBar;

    const availableCategories = categories.filter(
      (cat) => Array.isArray(cat.products) && cat.products.length > 0
    );
    const dockCategories =
      availableCategories.length > 0 ? availableCategories : categories;

    if (
      selectedCategoryId !== 'all' &&
      !dockCategories.some((c) => c.id === selectedCategoryId)
    ) {
      selectedCategoryId = 'all';
    }

    const sectionsByCategoryId = new Map();

    const categorySections = dockCategories.map((category) => {
      const productsList = Array.isArray(category.products) ? category.products : [];
      const currency = restaurant.currency || 'CRC';

      const cards =
        productsList.length > 0
          ? productsList.map((product) => {
              const cardEl = createDishCard({
                product,
                restaurant,
                currency,
                lang: currentLang,
                quantityInCart: cartMap.get(product.id)?.quantity || 0,
                onOpenDetails: (selectedDish) => {
                  arSheet.openDishDetails(selectedDish, restaurant, currentLang);
                },
                onOpen3D: (selectedDish) => {
                  arSheet.openDish(selectedDish, restaurant, currentLang);
                },
                onIncrementCart: (selectedDish) => {
                  addProductToCart(selectedDish, 1);
                },
                onDecrementCart: (selectedDish) => {
                  decrementProductFromCart(selectedDish);
                },
              });
              dishCardById.set(product.id, cardEl);
              return cardEl;
            })
          : [
              el('p', {
                className: 't-body',
                text: t('noDishesInCategory', {}, currentLang),
              }),
            ];

      const isHidden =
        selectedCategoryId !== 'all' && selectedCategoryId !== category.id;

      const dishUnit =
        productsList.length === 1
          ? t('dishSingular', {}, currentLang)
          : t('dishPlural', {}, currentLang);

      const sectionEl = el(
        'section',
        {
          id: `cat-${category.id}`,
          hidden: isHidden,
          dataset: { categoryId: category.id },
        },
        el(
          'div',
          { className: 'cl-cat' },
          el('span', {
            className: 'label',
            text: t(
              'cardCategoryMeta',
              { count: productsList.length, unit: dishUnit },
              currentLang
            ),
          }),
          el('h2', {
            className: 'cl-cat__title',
            text: translateCategoryName(category.name, currentLang),
          })
        ),
        el('div', { className: 'cl-dish-list' }, ...cards)
      );

      sectionsByCategoryId.set(category.id, sectionEl);
      return sectionEl;
    });

    function applyCategoryFilter(catId) {
      selectedCategoryId = catId;
      for (const [id, sectionNode] of sectionsByCategoryId.entries()) {
        sectionNode.hidden = catId !== 'all' && id !== catId;
      }
      if (scrollContainer) {
        scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }

    const emptyState =
      categorySections.length === 0
        ? el(
            'div',
            { className: 'card' },
            el('p', {
              className: 't-body',
              text: t('noDishesPublished', {}, currentLang),
            })
          )
        : null;

    const cartBar = createOrderCartBar({
      restaurant,
      tableNumber,
      isDemo,
      lang: currentLang,
      getCartItems,
      onIncrement: (prod) => addProductToCart(prod, 1),
      onDecrement: (prod) => decrementProductFromCart(prod),
      onUpdateItemNote: (prodId, noteText) => setProductNote(prodId, noteText),
      onClearCart: () => clearCart(),
      onOrderSubmitted: (createdOrder) => {
        lastSessionOrderedTotal += Number(createdOrder?.total || 0);
        if (createdOrder?.id && !isDemo) {
          trackedActiveOrder = {
            orderId: createdOrder.id,
            orderCode: createdOrder.order_code,
            status: createdOrder.status || ORDER_STATUS.PENDING_ACCEPTANCE,
            total: Number(createdOrder.total || 0),
          };
          saveStoredActiveOrder(restaurant.slug, trackedActiveOrder);
          renderActiveOrderBanner();
        }
        syncCartUi(null);
      },
    });
    activeCartBar = cartBar;

    const dock =
      dockCategories.length > 0
        ? createCategoryDock({
            categories: dockCategories,
            activeCategoryId: selectedCategoryId,
            lang: currentLang,
            onSelectCategory: (catId) => applyCategoryFilter(catId),
          })
        : null;

    const footerRateLine =
      currentLang === 'en' && baseCurrency === 'CRC'
        ? el('div', {
            className: 'cl-footer-rate',
            text: t('refRateNote', { rate: exchangeRateUsd }, currentLang),
          })
        : null;

    const scrollContainer = el(
      'div',
      { className: 'cl-phone__scroll' },
      demoBanner,
      headerNode,
      actionBar,
      activeOrderBannerHost,
      el('div', { className: 'cl-body' }, ...categorySections, emptyState),
      el(
        'footer',
        { className: 'cl-footer-credit' },
        el(
          'div',
          {},
          el('span', { text: t('footerCredit', {}, currentLang) }),
          el(
            'a',
            {
              href: 'https://www.instagram.com/axel_naranjo_/',
              target: '_blank',
              rel: 'noopener noreferrer',
            },
            '@axel_naranjo_'
          )
        ),
        footerRateLine
      ),
      cartBar.element,
      dock ? dock.element : null
    );

    const phoneFrame = el('div', { className: 'cl-phone' }, scrollContainer);

    const mainStage = el(
      'main',
      { id: 'main-content', className: 'cl-stage panel-enter' },
      phoneFrame,
      createEditorialSideNote(currentLang)
    );

    container.append(mainStage, arSheet.backdropElement, arSheet.sheetElement);

    if (savedScrollTop > 0) {
      scrollContainer.scrollTop = savedScrollTop;
    }
  }

  async function loadAndRenderMenu() {
    const menuData = await menuService.loadPublicMenu({
      slugParam,
      tableParam,
    });
    currentMenuData = menuData;
    reconcileCartWithLatestCatalog(menuData.categories);
    themeService.applyRestaurantTheme(menuData.restaurant);
    applyBrand({
      brandColor: menuData.restaurant.primary_color,
      logoUrl: menuData.restaurant.logo_url,
    });
    renderMenuFromState();
    renderActiveOrderBanner();
    await refreshTrackedOrderStatus();
    return menuData.restaurant;
  }

  try {
    const restaurant = await loadAndRenderMenu();

    activeOrderPollId = setInterval(() => {
      if (
        trackedActiveOrder &&
        trackedActiveOrder.status !== ORDER_STATUS.CANCELLED &&
        document.visibilityState === 'visible'
      ) {
        refreshTrackedOrderStatus();
      }
    }, 8000);

    if (restaurant?.id) {
      unsubscribeRealtime = subscribeToLiveChanges({
        restaurantId: restaurant.id,
        slug: restaurant.slug,
        types: ['restaurant_updated', 'catalog_updated'],
        onUpdate: async () => {
          try {
            await loadAndRenderMenu();
          } catch {
            // Ignora microcortes silenciosos
          }
        },
      });
    }
  } catch (err) {
    const appErr = normalizeError(err);
    clearNode(container);
    dishCardById.clear();
    container.appendChild(
      el(
        'main',
        { id: 'main-content', className: 'cl-stage' },
        el(
          'div',
          { className: 'card', style: { maxWidth: '420px', width: '100%' } },
          el('span', { className: 't-eyebrow', text: t('menuUnavailable', {}, currentLang) }),
          el('h1', { className: 't-h2', text: appErr.message }),
          el('p', {
            className: 't-body',
            text: t('menuUnavailableSub', {}, currentLang),
          }),
          el(
            'div',
            { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                onClick: () => navigate('/?r=ferrettos-rest&mesa=4'),
              },
              t('viewSampleMenu', {}, currentLang)
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline',
                onClick: () => navigate('/login'),
              },
              t('goToPanel', {}, currentLang)
            )
          )
        )
      )
    );
  }

  return () => {
    if (activeOrderPollId) clearInterval(activeOrderPollId);
    unsubscribeRealtime();
    arSheet.close();
  };
}
