/**
 * =============================================================================
 * MENU3D · DRAWER LATERAL DERECHO PARA CREAR RESTAURANTE (PANEL 6 · SUPERADMIN)
 * Capa: Presentación / Componentes (src/components/admin/TenantFormModal.js)
 *
 * Drawer lateral de 420px:
 *  - Nombre, moneda (CRC por defecto), logotipo opcional
 *  - Nombre de usuario, nombre completo y contraseña segura del administrador
 *  - Color de marca inicial (swatches + selector de color)
 * =============================================================================
 */

import { DEFAULT_THEME, SUPPORTED_CURRENCIES } from '../../config/constants.js';
import { modelUploadService } from '../../services/model-upload.service.js';
import { restaurantService } from '../../services/restaurant.service.js';
import { el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { notifyLiveSync } from '../../utils/live-sync.js';
import { slugify } from '../../utils/sanitize.js';
import { BRAND_SWATCHES } from '../ui/brand-theme.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

/**
 * Abre el drawer lateral derecho (420px) para registrar un nuevo restaurante.
 * @param {{ onCreated: (tenant: any) => void }} props
 */
export function openCreateTenantDrawer({ onCreated }) {
  let selectedLogoFile = null;
  let logoPreviewObjectUrl = null;
  let selectedBrandColor = BRAND_SWATCHES[0].hex;

  const nameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: 'Ej. La Ceiba Cocina',
    required: true,
    maxLength: '120',
  });

  const currencySelect = el(
    'select',
    { className: 'field__select', required: true },
    ...SUPPORTED_CURRENCIES.map((curr) =>
      el(
        'option',
        {
          value: curr.code,
          selected: curr.code === 'CRC',
        },
        curr.label
      )
    )
  );
  currencySelect.value = 'CRC';

  const ownerFullNameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: 'Ej. Laura Méndez (opcional)',
    maxLength: '120',
  });

  const ownerUsernameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: 'Ej. admin.laceiba',
    autocapitalize: 'none',
    spellcheck: 'false',
    required: true,
    maxLength: '40',
  });

  const ownerPasswordInput = el('input', {
    type: 'password',
    className: 'field__input',
    placeholder: 'Mín. 10 caracteres (Mayús, minús y número)',
    autocomplete: 'new-password',
    required: true,
    minLength: '10',
    maxLength: '128',
  });

  const togglePasswordBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => {
        const reveal = ownerPasswordInput.type === 'password';
        ownerPasswordInput.type = reveal ? 'text' : 'password';
        togglePasswordBtn.textContent = reveal ? 'Ocultar' : 'Mostrar';
      },
    },
    'Mostrar'
  );

  const colorInput = el('input', {
    type: 'color',
    className: 'field__input',
    value: selectedBrandColor,
    style: { width: '52px', height: '38px', padding: '2px', cursor: 'pointer' },
    onInput: (e) => {
      selectedBrandColor = String(e.target.value || BRAND_SWATCHES[0].hex).toUpperCase();
      syncSwatches();
    },
  });

  const swatchBtns = new Map();
  function syncSwatches() {
    for (const [hex, btn] of swatchBtns.entries()) {
      btn.classList.toggle('is-active', hex === selectedBrandColor);
    }
  }

  const swatches = el(
    'div',
    { className: 'swatch-grid' },
    ...BRAND_SWATCHES.map((sw) => {
      const btn = el('button', {
        type: 'button',
        className: `swatch-btn${sw.hex === selectedBrandColor ? ' is-active' : ''}`,
        style: { backgroundColor: sw.hex },
        title: sw.label,
        'aria-label': `Color ${sw.label}`,
        onClick: () => {
          selectedBrandColor = sw.hex;
          colorInput.value = sw.hex;
          syncSwatches();
        },
      });
      swatchBtns.set(sw.hex, btn);
      return btn;
    }),
    colorInput
  );

  const logoPreviewBox = el(
    'div',
    { className: 'cl-logo', style: { flexShrink: '0' } },
    el('span', { className: 'cl-logo__monogram' }, createIcon('image', { size: 16 }))
  );

  const logoNameHint = el('span', {
    className: 't-caption',
    text: 'Opcional · PNG, JPG o WebP',
  });

  const logoFileInput = el('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      selectedLogoFile = file;
      if (logoPreviewObjectUrl) URL.revokeObjectURL(logoPreviewObjectUrl);
      logoPreviewObjectUrl = URL.createObjectURL(file);
      logoPreviewBox.replaceChildren(
        el('img', {
          className: 'cl-logo__img',
          src: logoPreviewObjectUrl,
          alt: 'Vista previa del logo',
        })
      );
      logoNameHint.textContent = file.name;
    },
  });

  function closeDrawer() {
    if (logoPreviewObjectUrl) {
      URL.revokeObjectURL(logoPreviewObjectUrl);
      logoPreviewObjectUrl = null;
    }
    document.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') closeDrawer();
  }
  document.addEventListener('keydown', onKeyDown);

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary' },
    'Crear restaurante'
  );

  const form = el(
    'form',
    {
      style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', flex: '1' },
      onSubmit: async (e) => {
        e.preventDefault();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Creando restaurante...';

        try {
          const autoSlug = slugify(nameInput.value);

          let created = await restaurantService.createTenant({
            name: nameInput.value,
            slug: autoSlug,
            primary_color: selectedBrandColor,
            bg_color: DEFAULT_THEME.bgColor,
            text_color: DEFAULT_THEME.textColor,
            currency: currencySelect.value || 'CRC',
            is_active: true,
          });

          if (selectedLogoFile) {
            try {
              const uploadedLogo = await modelUploadService.uploadRestaurantLogo({
                restaurantId: created.id,
                restaurantName: created.name,
                restaurantSlug: created.slug,
                file: selectedLogoFile,
              });
              if (uploadedLogo.publicUrl) {
                const updatedLogo = await restaurantService.updateTenant(
                  created.id,
                  { logo_url: uploadedLogo.publicUrl }
                );
                created = { ...created, ...updatedLogo };
              } else if (uploadedLogo.dataUrl) {
                created = { ...created, logo_url: uploadedLogo.dataUrl };
              }
            } catch {
              // No interrumpe la creación del restaurante si falló la subida del logo
            }
          }

          try {
            const ownerResult = await restaurantService.assignTenantOwner({
              restaurantId: created.id,
              username: ownerUsernameInput.value,
              fullName: ownerFullNameInput.value || created.name,
              password: ownerPasswordInput.value,
            });
            created.owner_username = ownerResult?.username || ownerUsernameInput.value.trim().toLowerCase();
            created.owner_full_name = ownerResult?.full_name || ownerFullNameInput.value || created.name;
          } catch (ownerErr) {
            showToast(normalizeError(ownerErr).message, 'error');
          }

          notifyLiveSync({
            type: 'restaurant_updated',
            restaurantId: created.id,
            slug: created.slug,
          });

          showToast(
            `Restaurante "${created.name}" creado (${created.currency}).`,
            'success',
            5000
          );
          onCreated(created);
          closeDrawer();
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Crear restaurante';
        }
      },
    },
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Nombre del restaurante' }),
      nameInput
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Moneda' }),
      currencySelect
    ),
    el(
      'div',
      {
        className: 'upload-dropzone',
        role: 'button',
        tabIndex: '0',
        style: { padding: 'var(--space-3)' },
        onClick: () => logoFileInput.click(),
        onKeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            logoFileInput.click();
          }
        },
      },
      logoPreviewBox,
      el(
        'div',
        { style: { flex: '1', display: 'flex', flexDirection: 'column', gap: '2px' } },
        el('strong', { style: { fontSize: 'var(--fs-13)' }, text: 'Subir logotipo' }),
        logoNameHint
      ),
      createIcon('upload', { size: 16 }),
      logoFileInput
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Nombre de usuario del administrador' }),
      ownerUsernameInput
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Nombre del responsable' }),
      ownerFullNameInput
    ),
    el(
      'label',
      { className: 'field' },
      el('span', {
        className: 'field__label',
        text: 'Contraseña segura (mín. 10 caracteres, mayúscula, minúscula y número)',
      }),
      el('div', { className: 'password-field' }, ownerPasswordInput, togglePasswordBtn)
    ),
    el(
      'div',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Color de marca inicial' }),
      swatches
    ),
    el(
      'div',
      {
        style: {
          marginTop: 'auto',
          paddingTop: 'var(--space-4)',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 'var(--space-2)',
        },
      },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline',
          onClick: () => closeDrawer(),
        },
        'Cancelar'
      ),
      submitBtn
    )
  );

  const backdrop = el(
    'div',
    {
      className: 'drawer-backdrop',
      onClick: (e) => {
        if (e.target === backdrop) closeDrawer();
      },
    },
    el(
      'aside',
      {
        className: 'drawer-panel',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Crear nuevo restaurante',
      },
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-3)',
          },
        },
        el(
          'div',
          {},
          el('span', { className: 'label', text: 'NUEVO RESTAURANTE' }),
          el('h2', {
            style: { fontSize: 'var(--fs-20)', fontWeight: 'var(--fw-bold)', marginTop: '2px' },
            text: 'Alta en la plataforma',
          })
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'aria-label': 'Cerrar',
            onClick: () => closeDrawer(),
          },
          createIcon('x', { size: 16 })
        )
      ),
      form
    )
  );

  document.body.appendChild(backdrop);
  nameInput.focus();
}

/**
 * Compatibilidad con llamadas previas: devuelve un botón disparador del drawer.
 * @param {{ onCreated: (tenant: any) => void }} props
 */
export function createTenantCreationCard({ onCreated }) {
  return el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary',
      onClick: () => openCreateTenantDrawer({ onCreated }),
    },
    createIcon('plus', { size: 16 }),
    el('span', { text: 'Crear restaurante' })
  );
}
