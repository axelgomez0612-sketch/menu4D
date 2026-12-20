/**
 * =============================================================================
 * MENU4D-CR · VISOR 3D INTERACTIVO Y DETALLE DE PLATILLO (WEBAR + BILINGÜE)
 * Capa: Presentación / Componentes (src/components/menu/ArBottomSheet.js)
 *
 * Conserva intactos los fixes de AR:
 *  - Cero URLs `blob:` en `<model-viewer src>` (URL HTTPS directa de Storage).
 *  - Único `slot="ar-button"` interno sin duplicar listeners.
 * =============================================================================
 */

import {
  extractAnglesFromGlbBuffer,
  hasCorruptedGlbColorAttributes,
  isBlueCorruptedTestBlob,
} from '../../utils/auto-3d-builder.js';
import {
  clearNode,
  el,
  lockBodyScroll,
  trapFocus,
  unlockBodyScroll,
} from '../../utils/dom.js';
import { formatMenuPrice, getLocalizedDish, t } from '../../utils/i18n.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

let modelViewerLibraryPromise = null;

async function ensureModelViewerDefined() {
  if (customElements.get('model-viewer')) {
    return;
  }
  if (!modelViewerLibraryPromise) {
    modelViewerLibraryPromise = import('@google/model-viewer');
  }
  await modelViewerLibraryPromise;
}

function getCameraAngles(lang) {
  return [
    { key: 'front', label: t('arAngleFront', {}, lang), orbit: '0deg 75deg 105%' },
    { key: 'top', label: t('arAngleTop', {}, lang), orbit: '0deg 15deg 105%' },
    { key: 'side', label: t('arAngleSide', {}, lang), orbit: '90deg 75deg 105%' },
    { key: 'back', label: t('arAngleBack', {}, lang), orbit: '180deg 75deg 105%' },
  ];
}

function normalizeRestaurantArg(currencyOrRestaurant) {
  if (currencyOrRestaurant && typeof currencyOrRestaurant === 'object') {
    return currencyOrRestaurant;
  }
  return { currency: typeof currencyOrRestaurant === 'string' ? currencyOrRestaurant : 'CRC' };
}

function syncViewerPbrMaterialsForAngle(viewer, forcedKey = null) {
  try {
    const materials = viewer?.model?.materials;
    if (!Array.isArray(materials) || materials.length === 0) return;

    const hasCarteMultiMats = materials.some(
      (m) => typeof m.name === 'string' && m.name.startsWith('Carte')
    );

    if (!hasCarteMultiMats) {
      for (const mat of materials) {
        if (mat.pbrMetallicRoughness?.baseColorTexture?.texture) {
          mat.pbrMetallicRoughness.setBaseColorFactor([1, 1, 1, 1]);
        }
      }
      return;
    }

    let activeKey = forcedKey;
    if (!activeKey && typeof viewer.getCameraOrbit === 'function') {
      const orbit = viewer.getCameraOrbit();
      const phiDeg = (orbit.phi * 180) / Math.PI;
      const thetaDeg = (((orbit.theta * 180) / Math.PI) % 360 + 360) % 360;

      if (phiDeg < 38) {
        activeKey = 'top';
      } else if (thetaDeg <= 45 || thetaDeg >= 315) {
        activeKey = 'front';
      } else if (thetaDeg >= 135 && thetaDeg <= 225) {
        activeKey = 'back';
      } else {
        activeKey = 'side';
      }
    }

    const targetMatName =
      activeKey === 'top'
        ? 'CarteTopMat'
        : activeKey === 'side'
          ? 'CarteSideMat'
          : activeKey === 'back'
            ? 'CarteBackMat'
            : 'CarteFrontMat';

    for (const mat of materials) {
      if (!mat.pbrMetallicRoughness) continue;
      const isVisible = mat.name === targetMatName;
      mat.pbrMetallicRoughness.setBaseColorFactor(
        isVisible ? [1, 1, 1, 1] : [1, 1, 1, 0]
      );
    }
  } catch {
    // Ignorar mientras inicializa el grafo de escena
  }
}

async function resolveDirectGlbAsset(product) {
  const rawGlbUrl = cleanDisplayText(product?.model_glb_url);
  if (!rawGlbUrl || /^blob:/i.test(rawGlbUrl) || /^data:/i.test(rawGlbUrl)) {
    return { glbSrc: null, usdzSrc: null };
  }

  let directGlbUrl;
  try {
    directGlbUrl = new URL(rawGlbUrl, window.location.origin).href;
  } catch {
    return { glbSrc: null, usdzSrc: null };
  }

  const rawUsdzUrl = cleanDisplayText(product?.model_usdz_url);
  let directUsdzUrl = null;
  if (rawUsdzUrl && !/^blob:/i.test(rawUsdzUrl) && !/^data:/i.test(rawUsdzUrl)) {
    try {
      directUsdzUrl = new URL(rawUsdzUrl, window.location.origin).href;
    } catch {
      directUsdzUrl = null;
    }
  }

  if (/-v[1-8]-/i.test(directGlbUrl)) {
    return { glbSrc: null, usdzSrc: null };
  }

  try {
    const resp = await fetch(directGlbUrl, { mode: 'cors' });
    if (resp.ok) {
      const buffer = await resp.arrayBuffer();
      if (hasCorruptedGlbColorAttributes(buffer)) {
        return { glbSrc: null, usdzSrc: null };
      }

      const extracted = extractAnglesFromGlbBuffer(buffer);
      if (extracted?.angleBlobs?.front) {
        const isBlueTest = await isBlueCorruptedTestBlob(extracted.angleBlobs.front);
        for (const u of extracted.objectUrls) {
          URL.revokeObjectURL(u);
        }
        if (isBlueTest) {
          return { glbSrc: null, usdzSrc: null };
        }
      }
    }
  } catch {
    // Entrega la URL HTTPS directa si CORS bloquea la pre-inspeccion
  }

  return { glbSrc: directGlbUrl, usdzSrc: directUsdzUrl };
}

function getCleanDishDescription(product, lang) {
  const localized = getLocalizedDish(product, lang);
  const raw = typeof localized.description === 'string' ? localized.description.trim() : '';
  if (!raw || raw.toLowerCase() === 'null' || raw.toLowerCase() === 'undefined') {
    return t('arNoDesc', {}, lang);
  }
  return raw;
}

export function createArBottomSheet({ onAddToOrder } = {}) {
  let releaseFocusTrap = null;
  let activeViewer = null;
  let previousFocusedElement = null;
  let isScrollLocked = false;

  const headerTitle = el('h2', { className: 'ar-sheet__title' });
  const closeHeaderBtn = el(
    'button',
    {
      type: 'button',
      className: 'ar-sheet__close',
      'aria-label': 'Cerrar visor',
      onClick: () => close(),
    },
    createIcon('x', { size: 16 })
  );

  const sheetHeader = el('div', { className: 'ar-sheet__header' }, headerTitle, closeHeaderBtn);
  const stageContainer = el('div', { className: 'ar-sheet__stage' });
  const detailsContainer = el('div', { className: 'ar-sheet__details' });

  // Bloquea el scroll táctil del sheet mientras el usuario arrastra sobre el visor 3D
  function setDragging3D(active) {
    detailsContainer.classList.toggle('is-3d-dragging', active);
  }
  stageContainer.addEventListener('pointerdown', () => setDragging3D(true));
  stageContainer.addEventListener('pointerup', () => setDragging3D(false));
  stageContainer.addEventListener('pointercancel', () => setDragging3D(false));
  stageContainer.addEventListener('touchstart', () => setDragging3D(true), { passive: true });
  stageContainer.addEventListener(
    'touchmove',
    (ev) => {
      if (ev.cancelable) ev.preventDefault();
    },
    { passive: false }
  );
  stageContainer.addEventListener('touchend', () => setDragging3D(false));
  stageContainer.addEventListener('touchcancel', () => setDragging3D(false));

  function ensureLockedScroll() {
    if (!isScrollLocked) {
      lockBodyScroll();
      isScrollLocked = true;
    }
  }

  const backdropElement = el('div', {
    className: 'sheet-backdrop',
    onClick: () => close(),
  });

  const sheetElement = el(
    'section',
    {
      className: 'ar-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '3D / AR Viewer',
      'aria-hidden': 'true',
    },
    sheetHeader,
    stageContainer,
    detailsContainer
  );

  function handleEscapeKey(event) {
    if (event.key === 'Escape') close();
  }

  function cleanupActiveStageResources() {
    if (activeViewer) {
      activeViewer.removeAttribute('src');
      activeViewer.remove();
      activeViewer = null;
    }
  }

  function close() {
    sheetElement.classList.remove('is-open');
    backdropElement.classList.remove('is-open');
    sheetElement.setAttribute('aria-hidden', 'true');
    document.removeEventListener('keydown', handleEscapeKey);
    setDragging3D(false);

    if (isScrollLocked) {
      unlockBodyScroll();
      isScrollLocked = false;
    }

    if (releaseFocusTrap) {
      releaseFocusTrap();
      releaseFocusTrap = null;
    }

    setTimeout(() => {
      if (!sheetElement.classList.contains('is-open')) {
        cleanupActiveStageResources();
        clearNode(stageContainer);
        clearNode(detailsContainer);
      }
    }, 350);

    if (previousFocusedElement && typeof previousFocusedElement.focus === 'function') {
      previousFocusedElement.focus();
    }
  }

  function openDishDetails(product, currencyOrRestaurant = 'CRC', lang = 'es') {
    const restaurantObj = normalizeRestaurantArg(currencyOrRestaurant);
    const localized = getLocalizedDish(product, lang);

    previousFocusedElement = document.activeElement;
    cleanupActiveStageResources();
    clearNode(stageContainer);
    clearNode(detailsContainer);

    const cleanImageUrl = cleanDisplayText(product.image_2d_url);
    const cleanGlbUrl = cleanDisplayText(product.model_glb_url);

    closeHeaderBtn.setAttribute('aria-label', t('closeLabel', {}, lang));
    headerTitle.textContent = localized.name;
    stageContainer.hidden = !cleanImageUrl;

    if (cleanImageUrl) {
      stageContainer.style.height = '240px';
      stageContainer.appendChild(
        el('img', {
          className: 'ar-sheet__fallback-image',
          src: cleanImageUrl,
          alt: localized.name,
        })
      );
    }

    const formatted = formatMenuPrice(product.price, restaurantObj, lang);

    detailsContainer.append(
      el(
        'div',
        { className: 'ar-sheet__title-row' },
        el('span', { className: 'label', text: t('arDetailLabel', {}, lang) }),
        el('span', { className: 't-price num', text: formatted })
      ),
      el('p', {
        className: 'ar-sheet__description',
        text: getCleanDishDescription(product, lang),
      }),
      el(
        'div',
        { className: 'ar-sheet__cta-bar' },
        cleanGlbUrl
          ? el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-block',
                onClick: () => openDish(product, restaurantObj, lang),
              },
              createIcon('box', { size: 16 }),
              el('span', { text: t('arExploreBtn', {}, lang) })
            )
          : null,
        typeof onAddToOrder === 'function' && product.is_available !== false
          ? el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-block',
                onClick: () => {
                  onAddToOrder(product);
                  close();
                },
              },
              createIcon('plus', { size: 16 }),
              el('span', { text: t('arAddBtn', {}, lang) })
            )
          : null
      )
    );

    ensureLockedScroll();
    backdropElement.classList.add('is-open');
    sheetElement.classList.add('is-open');
    sheetElement.setAttribute('aria-hidden', 'false');
    document.addEventListener('keydown', handleEscapeKey);
    if (releaseFocusTrap) releaseFocusTrap();
    releaseFocusTrap = trapFocus(sheetElement);
    closeHeaderBtn.focus();
  }

  async function openDish(product, currencyOrRestaurant = 'CRC', lang = 'es') {
    const restaurantObj = normalizeRestaurantArg(currencyOrRestaurant);
    const localized = getLocalizedDish(product, lang);
    const cameraAngles = getCameraAngles(lang);

    previousFocusedElement = document.activeElement;
    cleanupActiveStageResources();
    clearNode(stageContainer);
    clearNode(detailsContainer);

    closeHeaderBtn.setAttribute('aria-label', t('closeLabel', {}, lang));
    headerTitle.textContent = localized.name;
    stageContainer.hidden = false;
    stageContainer.style.height = 'clamp(280px, 44dvh, 380px)';

    const scalePill = el(
      'div',
      { className: 'ar-sheet__scale-pill' },
      createIcon('box', { size: 13 }),
      el('span', { text: t('arScalePill', {}, lang) })
    );

    const progressFill = el('div', { className: 'ar-loader__fill' });
    progressFill.style.width = '35%';

    const loaderOverlay = el(
      'div',
      { className: 'ar-loader' },
      el('div', { className: 'ar-loader__halo' }, createIcon('box', { size: 20 })),
      el('span', { className: 'label', text: t('arLoadingModel', {}, lang) }),
      el('div', { className: 'ar-loader__track' }, progressFill)
    );

    const angleButtonsMap = new Map();
    let currentAngleIdx = 0;

    function applyCameraAngle(angleDef, idx) {
      currentAngleIdx = idx;
      for (const [key, btn] of angleButtonsMap.entries()) {
        const isActive = key === angleDef.key;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      }

      if (activeViewer) {
        activeViewer.setAttribute('camera-orbit', angleDef.orbit);
        activeViewer.cameraOrbit = angleDef.orbit;
        syncViewerPbrMaterialsForAngle(activeViewer, angleDef.key);
      }
    }

    const anglesDock = el(
      'div',
      {
        className: 'ar-sheet__angles-dock',
        role: 'group',
        'aria-label': lang === 'en' ? '3D view angles' : 'Ángulos de vista 3D',
      },
      ...cameraAngles.map((angleDef, index) => {
        const isInitial = index === 0;
        const btn = el(
          'button',
          {
            type: 'button',
            className: `ar-sheet__angle-btn${isInitial ? ' is-active' : ''}`,
            'aria-pressed': isInitial ? 'true' : 'false',
            onClick: (e) => {
              e.stopPropagation();
              applyCameraAngle(angleDef, index);
            },
          },
          angleDef.label
        );
        angleButtonsMap.set(angleDef.key, btn);
        return btn;
      })
    );

    const cleanImageUrl = cleanDisplayText(product.image_2d_url);
    const fallbackImage = cleanImageUrl
      ? el('img', {
          className: 'ar-sheet__fallback-image',
          src: cleanImageUrl,
          alt: localized.name,
          loading: 'eager',
        })
      : null;

    stageContainer.append(scalePill, fallbackImage, loaderOverlay, anglesDock);

    const formatted = formatMenuPrice(product.price, restaurantObj, lang);

    const activateArExperience = async () => {
      if (
        activeViewer &&
        activeViewer.canActivateAR !== false &&
        typeof activeViewer.activateAR === 'function'
      ) {
        try {
          await activeViewer.activateAR();
          return;
        } catch {
          // Continua al aviso informativo
        }
      }
      showToast(t('arDeviceHint', {}, lang), 'info', 5500);
    };

    const rotateBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline',
        onClick: () => {
          const nextIdx = (currentAngleIdx + 1) % cameraAngles.length;
          applyCameraAngle(cameraAngles[nextIdx], nextIdx);
        },
      },
      createIcon('rotate-3d', { size: 16 }),
      el('span', { text: t('arRotate360', {}, lang) })
    );

    const launchArBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary',
        onClick: activateArExperience,
      },
      createIcon('scan', { size: 16 }),
      el('span', { text: t('arViewOnTable', {}, lang) })
    );

    const addFromArBtn =
      typeof onAddToOrder === 'function' && product.is_available !== false
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-block',
              onClick: () => {
                onAddToOrder(product);
                close();
              },
            },
            createIcon('plus', { size: 16 }),
            el('span', { text: t('arAddPrice', { price: formatted }, lang) })
          )
        : null;

    detailsContainer.append(
      el('div', { className: 'ar-sheet__cta-grid' }, rotateBtn, launchArBtn),
      el(
        'div',
        { className: 'ar-sheet__title-row' },
        el('p', {
          className: 'ar-sheet__description',
          text: getCleanDishDescription(product, lang),
        }),
        el('span', { className: 't-price num', text: formatted })
      ),
      addFromArBtn
    );

    ensureLockedScroll();
    backdropElement.classList.add('is-open');
    sheetElement.classList.add('is-open');
    sheetElement.setAttribute('aria-hidden', 'false');
    document.addEventListener('keydown', handleEscapeKey);
    if (releaseFocusTrap) releaseFocusTrap();
    releaseFocusTrap = trapFocus(sheetElement);
    closeHeaderBtn.focus();

    try {
      await ensureModelViewerDefined();
      const { glbSrc, usdzSrc } = await resolveDirectGlbAsset(product);

      if (!glbSrc) {
        if (fallbackImage) fallbackImage.hidden = false;
        anglesDock.hidden = true;
        launchArBtn.disabled = true;
        rotateBtn.disabled = true;
        loaderOverlay.classList.add('is-loaded');
        showToast(t('arFallbackPhoto', {}, lang), 'info');
        return;
      }

      const viewer = document.createElement('model-viewer');
      viewer.setAttribute('src', glbSrc);
      if (usdzSrc) {
        viewer.setAttribute('ios-src', usdzSrc);
      }
      viewer.setAttribute('alt', `3D ${localized.name}`);
      viewer.setAttribute('environment-image', 'neutral');
      viewer.setAttribute('exposure', '1.05');
      viewer.setAttribute('shadow-intensity', '1.2');
      viewer.setAttribute('shadow-softness', '1');
      viewer.setAttribute('ar', '');
      viewer.setAttribute('ar-modes', 'webxr scene-viewer quick-look');
      viewer.setAttribute('ar-scale', 'fixed');
      viewer.setAttribute('camera-controls', '');
      viewer.setAttribute('interpolation-decay', '100');
      viewer.setAttribute('camera-orbit', '0deg 75deg 105%');
      viewer.setAttribute('touch-action', 'none');

      // Unico slot="ar-button" interno para suprimir el boton flotante por defecto
      const hiddenSlotArPlaceholder = el('span', {
        slot: 'ar-button',
        className: 'ar-sheet__ar-slot-native',
        'aria-hidden': 'true',
      });
      viewer.appendChild(hiddenSlotArPlaceholder);

      viewer.addEventListener('progress', (event) => {
        const totalProgress = event.detail?.totalProgress ?? 0;
        const pct = Math.max(25, Math.min(100, Math.round(totalProgress * 100)));
        progressFill.style.width = `${pct}%`;
      });

      viewer.addEventListener('load', () => {
        progressFill.style.width = '100%';
        loaderOverlay.classList.add('is-loaded');
        if (fallbackImage) fallbackImage.hidden = true;
        syncViewerPbrMaterialsForAngle(viewer, 'front');
      });

      viewer.addEventListener('camera-change', (event) => {
        if (event.detail?.source === 'user-interaction') {
          syncViewerPbrMaterialsForAngle(viewer, null);
        }
      });

      viewer.addEventListener('error', () => {
        loaderOverlay.classList.add('is-loaded');
        if (fallbackImage) fallbackImage.hidden = false;
        anglesDock.hidden = true;
        showToast(t('arLoadError', {}, lang), 'info');
      });

      activeViewer = viewer;
      stageContainer.insertBefore(viewer, loaderOverlay);
    } catch {
      loaderOverlay.classList.add('is-loaded');
      if (fallbackImage) fallbackImage.hidden = false;
      anglesDock.hidden = true;
      showToast(t('arInitError', {}, lang), 'info');
    }
  }

  return {
    backdropElement,
    sheetElement,
    openDishDetails,
    openDish,
    close,
  };
}
