/**
 * =============================================================================
 * MENU3D · PANEL DE PERSONALIZACIÓN ATRIO (WHITE-LABEL + 3 ESTILOS + PREVIEW)
 * Capa: Presentación / Componentes (src/components/admin/PersonalizationPanel.js)
 *
 * Permite al `restaurant_admin` editar el branding de su restaurante:
 *  - Logotipo (dropzone con borde punteado + subida a Supabase Storage)
 *  - Color de marca principal (6 swatches curados + selector color + hex + badge WCAG AA)
 *  - Selector de 3 estilos visuales (Claro Editorial / Bistró Estructurado / Oscuro Mate)
 *  - Moneda y switch de reservas en carta
 *  - Vista previa en vivo a la derecha del encabezado y un platillo de la carta
 * =============================================================================
 */

import { SUPPORTED_CURRENCIES } from '../../config/constants.js';
import { modelUploadService } from '../../services/model-upload.service.js';
import { restaurantService } from '../../services/restaurant.service.js';
import { themeService } from '../../services/theme.service.js';
import { el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { resolveRestaurantLogo } from '../../utils/live-sync.js';
import { cleanDisplayText } from '../../utils/sanitize.js';
import { resolveTaxConfig } from '../../utils/tax-calculator.js';
import {
  ATRIO_THEMES,
  BRAND_SWATCHES,
  applyBrand,
  applyVisualTheme,
  formatColonPrice,
  getContrastRatio,
  getRestaurantInitials,
  getSavedTheme,
  passesAA,
  pickReadableText,
} from '../ui/brand-theme.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

/**
 * @param {{
 *   restaurant: any,
 *   onRestaurantUpdated: (updated: any) => void,
 *   onVisualThemeChanged?: (themeId: string) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createPersonalizationPanel({
  restaurant,
  onRestaurantUpdated,
  onVisualThemeChanged,
}) {
  let currentLogoUrl = resolveRestaurantLogo(restaurant);
  let selectedBrandColor = (restaurant.primary_color || '#8A3A13').toUpperCase();
  let selectedTheme = getSavedTheme();
  let selectedCurrency = restaurant.currency || 'CRC';
  let reservationsEnabled = Boolean(restaurant.reservations_enabled);
  const initialTax = resolveTaxConfig(restaurant);
  let ivaRateValue = initialTax.ivaRate;
  let serviceRateValue = initialTax.serviceRate;
  let pricesIncludeTax = initialTax.pricesIncludeTax;
  let exchangeRateUsdValue = initialTax.exchangeRateUsd;

  // Nodos de la vista previa en vivo (columna derecha)
  const previewLogoBox = el('div', { className: 'cl-logo' });
  const previewReserveBtn = el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    style: { pointerEvents: 'none' },
    text: 'Reservar',
  });
  const previewPriceNode = el('span', { className: 'dish__price price' });
  const previewAddBtn = el(
    'button',
    {
      type: 'button',
      className: 'dish__add-btn',
      style: { pointerEvents: 'none' },
      'aria-hidden': 'true',
    },
    createIcon('plus', { size: 15 })
  );

  // Badge de contraste WCAG AA
  const aaStatusNode = el('div', { className: 'aa-status' });

  function updateContrastAndPreview() {
    const safeHex = /^#[0-9A-F]{6}$/i.test(selectedBrandColor)
      ? selectedBrandColor.toUpperCase()
      : '#8A3A13';
    const textOnBrand = pickReadableText(safeHex);
    const ratio = getContrastRatio(safeHex, textOnBrand);
    const ok = passesAA(safeHex, textOnBrand);

    aaStatusNode.className = `aa-status ${ok ? 'aa-status--pass' : 'aa-status--warn'}`;
    aaStatusNode.replaceChildren(
      createIcon(ok ? 'check' : 'alert', { size: 15 }),
      el('span', {
        className: 'num',
        text: ok
          ? `Contraste AA aprobado (${ratio.toFixed(1)}:1)`
          : `Contraste bajo (${ratio.toFixed(1)}:1 · se recomienda oscurecer)`,
      })
    );

    // Actualizar vista previa en vivo
    applyBrand({ brandColor: safeHex, logoUrl: currentLogoUrl });
    themeService.applyRestaurantTheme({
      ...restaurant,
      primary_color: safeHex,
    });

    previewLogoBox.replaceChildren(
      currentLogoUrl
        ? el('img', {
            className: 'cl-logo__img',
            src: currentLogoUrl,
            alt: restaurant.name,
          })
        : el('span', {
            className: 'cl-logo__monogram',
            text: getRestaurantInitials(restaurant.name),
          })
    );
    previewReserveBtn.hidden = !reservationsEnabled;
    previewPriceNode.textContent = formatColonPrice(6500, selectedCurrency);
  }

  // Dropzone de logotipo
  const dropzoneLogoHolder = el('div', { className: 'cl-logo' });
  const uploadStatusText = el('span', {
    className: 't-caption',
    text: 'PNG, JPG o WebP · Se optimiza y sincroniza al instante',
  });

  function renderDropzoneLogo() {
    dropzoneLogoHolder.replaceChildren(
      currentLogoUrl
        ? el('img', {
            className: 'cl-logo__img',
            src: currentLogoUrl,
            alt: restaurant.name,
          })
        : el('span', {
            className: 'cl-logo__monogram',
            text: getRestaurantInitials(restaurant.name),
          })
    );
  }
  renderDropzoneLogo();

  const logoInput = el('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onChange: async (e) => {
      const file = e.target.files?.[0];
      logoInput.value = '';
      if (!file) return;
      uploadStatusText.textContent = 'Subiendo logotipo...';
      try {
        const uploaded = await modelUploadService.uploadRestaurantLogo({
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          restaurantSlug: restaurant.slug,
          file,
        });
        const finalUrl = uploaded.publicUrl || uploaded.dataUrl;
        let updatedRestaurant = { ...restaurant, logo_url: finalUrl };
        if (uploaded.publicUrl) {
          updatedRestaurant = await restaurantService.updateMyRestaurant({
            logo_url: uploaded.publicUrl,
          });
        }
        currentLogoUrl = finalUrl;
        renderDropzoneLogo();
        updateContrastAndPreview();
        onRestaurantUpdated(updatedRestaurant);
        uploadStatusText.textContent = 'Logotipo actualizado y sincronizado.';
        showToast('Logotipo actualizado correctamente.', 'success');
      } catch (err) {
        uploadStatusText.textContent = 'No se pudo subir el logotipo.';
        showToast(normalizeError(err).message, 'error');
      }
    },
  });

  const logoDropzone = el(
    'div',
    {
      className: 'upload-dropzone',
      role: 'button',
      tabIndex: '0',
      onClick: () => logoInput.click(),
      onKeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          logoInput.click();
        }
      },
    },
    dropzoneLogoHolder,
    el(
      'div',
      { style: { flex: '1', display: 'flex', flexDirection: 'column', gap: '3px' } },
      el('strong', { style: { fontSize: 'var(--fs-14)' }, text: 'Cambiar logotipo del restaurante' }),
      uploadStatusText
    ),
    createIcon('upload', { size: 18 }),
    logoInput
  );

  // Selector de color de marca (swatches + color picker + hex)
  const colorPickerInput = el('input', {
    type: 'color',
    className: 'field__input',
    value: /^#[0-9A-F]{6}$/i.test(selectedBrandColor) ? selectedBrandColor : '#8A3A13',
    style: { width: '56px', height: '40px', padding: '2px', cursor: 'pointer' },
    onInput: (e) => {
      selectedBrandColor = String(e.target.value || '#8A3A13').toUpperCase();
      hexInput.value = selectedBrandColor;
      syncSwatchStates();
      updateContrastAndPreview();
    },
  });

  const hexInput = el('input', {
    type: 'text',
    className: 'field__input num',
    maxLength: '7',
    value: selectedBrandColor,
    placeholder: '#8A3A13',
    style: { maxWidth: '132px', textTransform: 'uppercase' },
    onInput: (e) => {
      const val = String(e.target.value || '').trim().toUpperCase();
      if (/^#[0-9A-F]{6}$/.test(val)) {
        selectedBrandColor = val;
        colorPickerInput.value = val;
        syncSwatchStates();
        updateContrastAndPreview();
      }
    },
  });

  const swatchButtons = new Map();
  function syncSwatchStates() {
    for (const [hex, btn] of swatchButtons.entries()) {
      btn.classList.toggle('is-active', hex === selectedBrandColor);
    }
  }

  const swatchRow = el(
    'div',
    { className: 'swatch-grid' },
    ...BRAND_SWATCHES.map((sw) => {
      const btn = el('button', {
        type: 'button',
        className: `swatch-btn${sw.hex === selectedBrandColor ? ' is-active' : ''}`,
        style: { backgroundColor: sw.hex },
        title: `${sw.label} (${sw.hex})`,
        'aria-label': `Color ${sw.label}`,
        onClick: () => {
          selectedBrandColor = sw.hex;
          colorPickerInput.value = sw.hex;
          hexInput.value = sw.hex;
          syncSwatchStates();
          updateContrastAndPreview();
        },
      });
      swatchButtons.set(sw.hex, btn);
      return btn;
    })
  );

  // Selector de 3 temas visuales
  const themeCardButtons = new Map();
  const themeCardsGrid = el(
    'div',
    { className: 'theme-cards-grid' },
    ...ATRIO_THEMES.map((t) => {
      const btn = el(
        'button',
        {
          type: 'button',
          className: `theme-card-btn${t.id === selectedTheme ? ' is-active' : ''}`,
          onClick: () => {
            selectedTheme = applyVisualTheme(t.id);
            for (const [id, node] of themeCardButtons.entries()) {
              node.classList.toggle('is-active', id === selectedTheme);
            }
            if (typeof onVisualThemeChanged === 'function') {
              onVisualThemeChanged(selectedTheme);
            }
            showToast(`Estilo visual cambiado a ${t.label}.`, 'info', 2200);
          },
        },
        el('span', { text: t.label }),
        el('span', {
          className: 't-caption',
          text:
            t.id === 'editorial'
              ? 'Crema cálido · Terracota'
              : t.id === 'bistro'
                ? 'Blanco puro · Verde pino'
                : 'Carbón mate · Ámbar',
        })
      );
      themeCardButtons.set(t.id, btn);
      return btn;
    })
  );

  // Moneda
  const currencySelect = el(
    'select',
    {
      className: 'field__select',
      onChange: (e) => {
        selectedCurrency = e.target.value;
        updateContrastAndPreview();
      },
    },
    ...SUPPORTED_CURRENCIES.map((c) =>
      el('option', { value: c.code, selected: c.code === selectedCurrency }, c.label)
    )
  );
  currencySelect.value = selectedCurrency;

  // Switch de reservas
  const reservationsCheckbox = el('input', {
    type: 'checkbox',
    className: 'switch__input',
    checked: reservationsEnabled,
    onChange: (e) => {
      reservationsEnabled = Boolean(e.target.checked);
      updateContrastAndPreview();
    },
  });

  // Campos de Impuestos y Facturación (Costa Rica) + Tipo de cambio USD
  const ivaRateInput = el('input', {
    type: 'number',
    className: 'field__input num',
    min: '0',
    max: '50',
    step: '0.01',
    value: String(ivaRateValue),
    onInput: (e) => {
      const n = Number(e.target.value);
      if (Number.isFinite(n)) ivaRateValue = n;
    },
  });

  const serviceRateInput = el('input', {
    type: 'number',
    className: 'field__input num',
    min: '0',
    max: '30',
    step: '0.01',
    value: String(serviceRateValue),
    onInput: (e) => {
      const n = Number(e.target.value);
      if (Number.isFinite(n)) serviceRateValue = n;
    },
  });

  const exchangeRateInput = el('input', {
    type: 'number',
    className: 'field__input num',
    min: '100',
    max: '2000',
    step: '0.01',
    value: String(exchangeRateUsdValue),
    onInput: (e) => {
      const n = Number(e.target.value);
      if (Number.isFinite(n)) exchangeRateUsdValue = n;
    },
  });

  const pricesIncludeTaxCheckbox = el('input', {
    type: 'checkbox',
    className: 'switch__input',
    checked: pricesIncludeTax,
    onChange: (e) => {
      pricesIncludeTax = Boolean(e.target.checked);
    },
  });

  const saveBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary' },
    createIcon('save', { size: 16 }),
    el('span', { text: 'Guardar cambios' })
  );

  const formCard = el(
    'form',
    {
      className: 'card',
      onSubmit: async (e) => {
        e.preventDefault();
        saveBtn.disabled = true;
        saveBtn.textContent = 'Guardando cambios...';
        try {
          const updated = await restaurantService.updateMyRestaurant({
            primary_color: selectedBrandColor,
            currency: selectedCurrency,
            reservations_enabled: reservationsEnabled,
            iva_rate: Number(ivaRateInput.value),
            service_charge_rate: Number(serviceRateInput.value),
            prices_include_tax: Boolean(pricesIncludeTaxCheckbox.checked),
            exchange_rate_usd: Number(exchangeRateInput.value),
          });
          applyBrand({
            brandColor: updated.primary_color,
            logoUrl: resolveRestaurantLogo(updated),
          });
          onRestaurantUpdated(updated);
          showToast('Personalización y configuración fiscal guardadas.', 'success');
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
        } finally {
          saveBtn.disabled = false;
          saveBtn.replaceChildren(
            createIcon('save', { size: 16 }),
            el('span', { text: 'Guardar cambios' })
          );
        }
      },
    },
    el(
      'div',
      { className: 'card-h' },
      el('h2', { className: 'card-h__title', text: 'Identidad y marca' })
    ),
    logoDropzone,
    el(
      'div',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Color de marca principal' }),
      swatchRow,
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
            marginTop: 'var(--space-2)',
          },
        },
        colorPickerInput,
        hexInput,
        aaStatusNode
      )
    ),
    el(
      'div',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Estilo visual de la interfaz' }),
      themeCardsGrid
    ),
    el(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 'var(--space-4)',
          alignItems: 'end',
        },
      },
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'Moneda de la carta' }),
        currencySelect
      ),
      el(
        'label',
        { className: 'switch', style: { paddingBottom: '8px' } },
        reservationsCheckbox,
        el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
        el('span', { className: 't-caption', style: { color: 'var(--fg)', fontWeight: '600' }, text: 'Activar reservas en carta' })
      )
    ),
    el('hr', { className: 'hairline', style: { margin: 'var(--space-2) 0' } }),
    el(
      'div',
      { className: 'card-h' },
      el('h2', { className: 'card-h__title', text: 'Impuestos y Facturación' })
    ),
    el(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          gap: 'var(--space-4)',
          alignItems: 'start',
        },
      },
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'IVA (%)' }),
        ivaRateInput,
        el('span', { className: 't-caption', text: 'Por defecto 13% en Costa Rica.' })
      ),
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'Servicio en mesa (%)' }),
        serviceRateInput,
        el('span', {
          className: 't-caption',
          text: '0% por defecto (desactivado). Actívalo solo si cobras servicio en mesa; no aplica a pedidos casa.',
        })
      ),
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'Tipo de cambio USD (₡ por $1)' }),
        exchangeRateInput,
        el('span', {
          className: 't-caption',
          text: 'Referencia para precios en inglés (EN); el cobro siempre es en CRC.',
        })
      )
    ),
    el(
      'label',
      { className: 'switch' },
      pricesIncludeTaxCheckbox,
      el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
      el('span', {
        className: 't-caption',
        style: { color: 'var(--fg)', fontWeight: '600' },
        text: 'Los precios de la carta ya incluyen impuestos',
      })
    ),
    el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, saveBtn)
  );

  // Columna derecha: vista previa en vivo
  const previewCard = el(
    'aside',
    { className: 'brand-preview-card' },
    el(
      'div',
      {
        style: {
          padding: 'var(--space-3) var(--space-4)',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        },
      },
      el('span', { className: 'label', text: 'VISTA PREVIA EN VIVO' }),
      el('span', { className: 't-caption', text: 'Carta móvil' })
    ),
    el(
      'div',
      { className: 'cl-header', style: { position: 'static' } },
      el(
        'div',
        { className: 'cl-header__left' },
        previewLogoBox,
        el(
          'div',
          { className: 'cl-brand-text' },
          el('div', { className: 'cl-brand-name display', text: restaurant.name }),
          el('div', {
            className: 'cl-brand-sub',
            text: cleanDisplayText(restaurant.description) || 'Cocina de temporada · Costa Rica',
          })
        )
      ),
      el(
        'div',
        { className: 'cl-header__right' },
        el(
          'span',
          { className: 'cl-table-chip' },
          createIcon('map-pin', { size: 12 }),
          el('span', { text: 'Mesa 4' })
        ),
        previewReserveBtn
      )
    ),
    el(
      'div',
      { style: { padding: 'var(--space-4)' } },
      el('span', { className: 'cl-cat__meta', text: 'Carta · Vista previa' }),
      el('h3', {
        className: 'cl-cat__title display',
        style: { marginBottom: 'var(--space-2)' },
        text: 'Entradas',
      }),
      el(
        'div',
        { className: 'dish', style: { borderBottom: '0' } },
        el(
          'div',
          { className: 'dish__photo-wrap' },
          el(
            'div',
            { className: 'dish__photo-fallback' },
            createIcon('utensils', { size: 22 })
          )
        ),
        el(
          'div',
          { className: 'dish__body' },
          el(
            'div',
            { className: 'dish__head' },
            el('span', { className: 'dish__name display', text: 'Ceviche de corvina' }),
            previewPriceNode
          ),
          el('p', {
            className: 'dish__desc',
            text: 'Corvina fresca, limón mandarina, culantro, chile dulce y camote glaseado.',
          }),
          el(
            'div',
            { className: 'dish__footer' },
            el(
              'span',
              { className: 'dish__ar-btn', style: { pointerEvents: 'none' } },
              createIcon('box', { size: 13 }),
              el('span', { text: '3D / AR' })
            ),
            previewAddBtn
          )
        )
      )
    )
  );

  updateContrastAndPreview();

  return el(
    'section',
    { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' } },
    el(
      'header',
      { className: 'ad-head' },
      el(
        'div',
        {},
        el('h1', { className: 'ad-head__title', text: 'Personalización' }),
        el('p', {
          className: 'ad-head__sub',
          text: 'Logotipo, color de marca con contraste AA, estilo visual y reservas en carta',
        })
      )
    ),
    el('div', { className: 'brand-grid' }, formCard, previewCard)
  );
}
