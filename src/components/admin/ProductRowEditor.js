/**
 * =============================================================================
 * MENU3D · TARJETA DE EDICIÓN DE PLATILLO (PANEL 5 · ATRIO)
 * Capa: Presentación / Componentes (src/components/admin/ProductRowEditor.js)
 *
 * Incluye:
 *  - Estado de modelo 3D/AR con píldora (`Modelo listo` / `Sin modelo`)
 *  - Botón para abrir el Escáner 360° de fotos a 3D/AR
 *  - Switch optimista de disponibilidad ("Disponible" / "Agotado")
 *  - Edición inline de nombre, categoría, precio en moneda local y descripción
 *  - Eliminación con confirmación
 * =============================================================================
 */

import { getCurrencySymbol } from '../../services/menu.service.js';
import { modelUploadService } from '../../services/model-upload.service.js';
import { productService } from '../../services/product.service.js';
import { el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { translateDishDescriptionToEn } from '../../utils/i18n.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { formatColonPrice } from '../ui/brand-theme.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';
import { openDishPhotosModal } from './DishCameraWizard.js';

function cleanInitialDescription(desc) {
  if (!desc || typeof desc !== 'string') return '';
  const trimmed = desc.trim();
  if (trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return '';
  }
  return desc;
}

/**
 * @param {{
 *   product: any,
 *   categories?: Array<{ id: string, name: string }>,
 *   categoryName: string,
 *   currency: string,
 *   onUpdated: (updatedProduct: any) => void,
 *   onDeleted?: (productId: string) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createProductRowEditor({
  product,
  categories = [],
  categoryName,
  currency = 'CRC',
  onUpdated,
  onDeleted,
}) {
  let currentImageUrl = product.image_2d_url || null;
  let has3DModel = Boolean(product.model_glb_url);
  const currencySymbol = getCurrencySymbol(currency);

  const thumbContainer = el('div', { className: 'product-editor-card__thumb' });
  const categoryEyebrow = el('span', { className: 'label', text: categoryName });
  const priceTag = el('span', {
    className: 'price',
    style: { fontSize: 'var(--fs-14)', fontWeight: 'var(--fw-semibold)', color: 'var(--fg)' },
    text: formatColonPrice(product.price ?? 0, currency),
  });

  const badge3DNode = el('span', {
    className: has3DModel ? 'pill pill-ok' : 'pill pill-neutral',
    text: has3DModel ? 'Modelo 3D listo' : 'Sin modelo 3D',
  });

  function renderThumb() {
    thumbContainer.replaceChildren();
    if (currentImageUrl) {
      thumbContainer.appendChild(
        el('img', {
          src: currentImageUrl,
          alt: product.name,
          loading: 'lazy',
        })
      );
    } else {
      thumbContainer.appendChild(createIcon(has3DModel ? 'box' : 'image', { size: 22 }));
    }
  }
  renderThumb();

  const statusLabel = el('span', {
    className: 't-caption',
    style: { fontWeight: '600', color: 'var(--fg)' },
    text: product.is_available ? 'Disponible' : 'Agotado',
  });

  const availabilityCheckbox = el('input', {
    type: 'checkbox',
    className: 'switch__input',
    checked: Boolean(product.is_available),
    onChange: async (e) => {
      const nextState = Boolean(e.target.checked);
      availabilityCheckbox.disabled = true;
      statusLabel.textContent = nextState ? 'Disponible' : 'Agotado';

      onUpdated({ ...product, is_available: nextState });

      try {
        const updated = await productService.toggleProductAvailability(
          product.id,
          nextState
        );
        product = { ...product, ...updated };
        onUpdated(product);
        showToast(
          `${product.name}: ${nextState ? 'disponible en la carta' : 'marcado como agotado'}.`,
          'success'
        );
      } catch (err) {
        const appErr = normalizeError(err);
        availabilityCheckbox.checked = !nextState;
        statusLabel.textContent = !nextState ? 'Disponible' : 'Agotado';
        onUpdated({ ...product, is_available: !nextState });
        showToast(appErr.message, 'error');
      } finally {
        availabilityCheckbox.disabled = false;
      }
    },
  });

  const availabilitySwitch = el(
    'label',
    { className: 'switch' },
    availabilityCheckbox,
    el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
    statusLabel
  );

  const categorySelect =
    categories.length > 0
      ? el(
          'select',
          { className: 'field__select' },
          ...categories.map((cat) =>
            el(
              'option',
              {
                value: cat.id,
                selected: cat.id === product.category_id,
              },
              cat.name
            )
          )
        )
      : null;

  if (categorySelect) {
    categorySelect.value = product.category_id;
  }

  const priceInput = el('input', {
    type: 'number',
    className: 'field__input num',
    step: '0.01',
    min: '0',
    max: '999999.99',
    value: String(product.price ?? 0),
    onInput: () => {
      priceTag.textContent = formatColonPrice(priceInput.value || 0, currency);
    },
  });

  const nameInput = el('input', {
    type: 'text',
    className: 'field__input',
    maxLength: '120',
    value: product.name || '',
    required: true,
    'aria-label': 'Nombre del platillo',
  });

  const cleanDesc = cleanDisplayText(product.description);
  const descriptionInput = el('textarea', {
    className: 'field__textarea',
    maxLength: '600',
    rows: '2',
    placeholder: 'Ingredientes o descripción del platillo...',
    value: cleanDesc,
  });
  descriptionInput.textContent = cleanDesc;

  const cleanDescEn = cleanDisplayText(product.description_en);
  const descriptionEnInput = el('textarea', {
    className: 'field__textarea',
    maxLength: '600',
    rows: '2',
    placeholder: 'English ingredients / description (optional · auto-translated if empty)...',
    value: cleanDescEn,
  });
  descriptionEnInput.textContent = cleanDescEn;

  const autoTranslateBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-subtle btn-sm',
      onClick: () => {
        const translated = translateDishDescriptionToEn(descriptionInput.value);
        if (!translated) {
          showToast('Escribe primero la descripción en español.', 'info');
          return;
        }
        descriptionEnInput.value = translated;
        showToast('Descripción traducida al inglés. Pulsa "Guardar cambios".', 'info');
      },
    },
    el('span', { text: 'Auto-traducir a EN' })
  );

  function renderPhotoBtnContent(hasPhoto) {
    return [
      createIcon('camera', { size: 15 }),
      el('span', { text: hasPhoto ? 'Actualizar 3D / Fotos' : 'Escanear 3D / Fotos' }),
    ];
  }

  const addPhotosModalBtn = el(
    'button',
    {
      type: 'button',
      className: currentImageUrl ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm',
      onClick: () => {
        openDishPhotosModal({
          dishName: product.name,
          confirmButtonLabel: 'Guardar fotos y convertir a 3D',
          onConfirmPhotos: async (validPhotos, isolateRoomBg = false) => {
            const uploaded = await modelUploadService.processAndUploadDishFromCamera({
              dishName: product.name,
              photos: validPhotos,
              isolateRoomBg,
            });
            currentImageUrl = uploaded.image2dUrl;
            has3DModel = true;
            renderThumb();
            badge3DNode.className = 'pill pill-ok';
            badge3DNode.textContent = 'Modelo 3D listo';
            addPhotosModalBtn.className = 'btn btn-outline btn-sm';
            addPhotosModalBtn.replaceChildren(...renderPhotoBtnContent(true));

            const updated = await productService.updateOwnProductDetails(product.id, {
              image_2d_url: uploaded.image2dUrl,
              model_glb_url: uploaded.modelGlbUrl,
              is_signature: true,
            });
            product = { ...product, ...updated };
            onUpdated(product);
            showToast(`Modelo 3D/AR generado para "${product.name}".`, 'success');
          },
        });
      },
    },
    ...renderPhotoBtnContent(Boolean(currentImageUrl))
  );

  let confirmDelete = false;
  const deleteBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-danger-outline btn-sm',
      onClick: async () => {
        if (!confirmDelete) {
          confirmDelete = true;
          deleteBtn.replaceChildren(el('span', { text: 'Confirmar eliminación' }));
          setTimeout(() => {
            if (deleteBtn.isConnected && confirmDelete) {
              confirmDelete = false;
              deleteBtn.replaceChildren(
                createIcon('trash', { size: 15 }),
                el('span', { text: 'Eliminar' })
              );
            }
          }, 3000);
          return;
        }

        deleteBtn.disabled = true;
        deleteBtn.textContent = 'Eliminando...';
        try {
          await productService.deleteOwnProduct(product.id);
          showToast(`Platillo "${product.name}" eliminado.`, 'info');
          if (typeof onDeleted === 'function') {
            onDeleted(product.id);
          }
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
          confirmDelete = false;
          deleteBtn.disabled = false;
          deleteBtn.replaceChildren(
            createIcon('trash', { size: 15 }),
            el('span', { text: 'Eliminar' })
          );
        }
      },
    },
    createIcon('trash', { size: 15 }),
    el('span', { text: 'Eliminar' })
  );

  const saveBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      onClick: async () => {
        if (nameInput.value.trim().length < 2) {
          showToast('Escribe un nombre para el platillo (mínimo 2 letras).', 'error');
          nameInput.focus();
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Guardando...';
        try {
          const patch = {
            name: nameInput.value,
            price: priceInput.value,
            description: descriptionInput.value,
            description_en: descriptionEnInput.value,
          };
          if (categorySelect && categorySelect.value) {
            patch.category_id = categorySelect.value;
          }
          const updated = await productService.updateOwnProductDetails(
            product.id,
            patch
          );
          product = { ...product, ...updated };
          dishNameHeading.textContent = product.name;
          priceTag.textContent = formatColonPrice(product.price ?? 0, currency);
          if (categorySelect) {
            const matchedCat = categories.find((c) => c.id === product.category_id);
            if (matchedCat) categoryEyebrow.textContent = matchedCat.name;
          }
          onUpdated(product);
          showToast(`Cambios guardados en "${product.name}".`, 'success');
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
        } finally {
          saveBtn.disabled = false;
          saveBtn.replaceChildren(
            createIcon('save', { size: 15 }),
            el('span', { text: 'Guardar cambios' })
          );
        }
      },
    },
    createIcon('save', { size: 15 }),
    el('span', { text: 'Guardar cambios' })
  );

  const dishNameHeading = el('h3', {
    className: 'display',
    style: { fontSize: 'var(--fs-20)', fontWeight: 'var(--fw-semibold)' },
    text: product.name,
  });

  return el(
    'article',
    { className: 'product-editor-card' },
    thumbContainer,
    el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' } },
      el(
        'div',
        { className: 'product-editor-card__top' },
        el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          el(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' } },
            categoryEyebrow,
            badge3DNode
          ),
          el(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: 'var(--space-3)', flexWrap: 'wrap' } },
            dishNameHeading,
            priceTag
          )
        ),
        availabilitySwitch
      ),
      el(
        'div',
        {
          style: {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 'var(--space-3)',
          },
        },
        el(
          'label',
          { className: 'field' },
          el('span', { className: 'field__label', text: 'Nombre del platillo' }),
          nameInput
        ),
        categorySelect
          ? el(
              'label',
              { className: 'field' },
              el('span', { className: 'field__label', text: 'Categoría' }),
              categorySelect
            )
          : null,
        el(
          'label',
          { className: 'field' },
          el('span', {
            className: 'field__label',
            text: `Precio (${currencySymbol} ${currency})`,
          }),
          priceInput
        ),
        el(
          'label',
          { className: 'field', style: { gridColumn: '1 / -1' } },
          el('span', {
            className: 'field__label',
            text: 'Descripción e ingredientes (ES)',
          }),
          descriptionInput
        ),
        el(
          'div',
          { className: 'field', style: { gridColumn: '1 / -1' } },
          el(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-2)',
              },
            },
            el('span', {
              className: 'field__label',
              text: 'Descripción en inglés (EN · opcional)',
            }),
            autoTranslateBtn
          ),
          descriptionEnInput
        )
      ),
      el(
        'div',
        { className: 'product-editor-card__actions' },
        el(
          'div',
          { style: { display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' } },
          addPhotosModalBtn,
          deleteBtn
        ),
        saveBtn
      )
    )
  );
}
