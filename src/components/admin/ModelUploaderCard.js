/**
 * =============================================================================
 * MENU3D · CARGADOR DE MODELOS 3D CON INSPECCIÓN DE MAGIC BYTES (SUPER ADMIN)
 * Capa: Presentación / Componentes (src/components/admin/ModelUploaderCard.js)
 *
 * Verifica ANTES de la subida:
 *  - Tamaño < 5.00 MB
 *  - Cabecera binaria glTF (`0x46546C67`, versión 2) para `.glb`
 *  - Cabecera binaria ZIP sin comprimir (`0x04034B50`) para `.usdz`
 * =============================================================================
 */

import { modelUploadService } from '../../services/model-upload.service.js';
import { productService } from '../../services/product.service.js';
import { el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

/**
 * @param {{
 *   restaurant: { id: string, name: string, currency: string },
 *   categories: Array<{ id: string, name: string }>,
 *   onProductCreated: (product: any) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createModelUploaderCard({
  restaurant,
  categories,
  onProductCreated,
}) {
  let verifiedGlbFile = null;
  let verifiedUsdzFile = null;
  let selectedPhotoFile = null;

  const nameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: 'Ej. Lomo en salsa de café',
    required: true,
    maxLength: '120',
  });

  const priceInput = el('input', {
    type: 'number',
    className: 'field__input num',
    step: '0.01',
    min: '0',
    placeholder: '14500',
    required: true,
  });

  const categorySelect = el(
    'select',
    { className: 'field__select', required: true },
    ...categories.map((c) => el('option', { value: c.id }, c.name))
  );

  const descriptionInput = el('textarea', {
    className: 'field__textarea',
    placeholder: 'Ingredientes, técnica de cocción y notas de cata...',
    maxLength: '600',
  });

  const signatureCheckbox = el('input', {
    type: 'checkbox',
    className: 'switch__input',
    checked: true,
  });

  const glbStatus = el('p', {
    className: 't-caption',
    text: 'Esperando archivo .glb (máx. 5 MB · Magic Bytes 0x46546C67)',
  });

  const glbInput = el('input', {
    type: 'file',
    accept: '.glb,model/gltf-binary',
    hidden: true,
    onChange: async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await modelUploadService.inspectModelFile(file, 'glb');
        verifiedGlbFile = file;
        glbZone.classList.add('is-verified');
        const mb = (res.byteLength / (1024 * 1024)).toFixed(2);
        glbStatus.textContent = `Verificado: ${file.name} (${mb} MB · Magic ${res.magicHex} glTF v${res.version})`;
      } catch (err) {
        verifiedGlbFile = null;
        glbZone.classList.remove('is-verified');
        glbStatus.textContent = `Rechazado: ${normalizeError(err).message}`;
        showToast(normalizeError(err).message, 'error');
      }
    },
  });

  const glbZone = el(
    'div',
    { className: 'upload-dropzone', style: { flexDirection: 'column', alignItems: 'flex-start' } },
    el('span', { className: 'label', text: 'MODELO 3D ANDROID / WEB (.GLB)' }),
    glbStatus,
    glbInput,
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => glbInput.click(),
      },
      createIcon('upload', { size: 15 }),
      el('span', { text: 'Seleccionar .glb' })
    )
  );

  const usdzStatus = el('p', {
    className: 't-caption',
    text: 'Opcional: archivo .usdz para iPhone/iPad (máx. 5 MB)',
  });

  const usdzInput = el('input', {
    type: 'file',
    accept: '.usdz,model/vnd.usdz+zip',
    hidden: true,
    onChange: async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await modelUploadService.inspectModelFile(file, 'usdz');
        verifiedUsdzFile = file;
        usdzZone.classList.add('is-verified');
        const mb = (res.byteLength / (1024 * 1024)).toFixed(2);
        usdzStatus.textContent = `Verificado: ${file.name} (${mb} MB · Magic ${res.magicHex})`;
      } catch (err) {
        verifiedUsdzFile = null;
        usdzZone.classList.remove('is-verified');
        usdzStatus.textContent = `Rechazado: ${normalizeError(err).message}`;
        showToast(normalizeError(err).message, 'error');
      }
    },
  });

  const usdzZone = el(
    'div',
    { className: 'upload-dropzone', style: { flexDirection: 'column', alignItems: 'flex-start' } },
    el('span', { className: 'label', text: 'MODELO 3D iOS QUICK LOOK (.USDZ)' }),
    usdzStatus,
    usdzInput,
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => usdzInput.click(),
      },
      createIcon('upload', { size: 15 }),
      el('span', { text: 'Seleccionar .usdz' })
    )
  );

  const photoStatus = el('p', {
    className: 't-caption',
    text: 'Acepta JPG, PNG o WebP (se optimiza automáticamente)',
  });

  const photoInput = el('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp,image/avif,.jpg,.jpeg,.png,.webp,.avif',
    hidden: true,
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      selectedPhotoFile = file;
      photoZone.classList.add('is-verified');
      const kb = Math.round(file.size / 1024);
      photoStatus.textContent = `Lista para convertir a WebP: ${file.name} (${kb} KB)`;
    },
  });

  const photoZone = el(
    'div',
    { className: 'upload-dropzone', style: { flexDirection: 'column', alignItems: 'flex-start' } },
    el('span', { className: 'label', text: 'FOTOGRAFÍA 2D (JPG / PNG / WEBP)' }),
    photoStatus,
    photoInput,
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => photoInput.click(),
      },
      createIcon('image', { size: 15 }),
      el('span', { text: 'Seleccionar fotografía' })
    )
  );

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary' },
    'Publicar platillo 3D'
  );

  return el(
    'form',
    {
      className: 'card',
      onSubmit: async (e) => {
        e.preventDefault();
        if (categories.length === 0) {
          showToast('Crea primero al menos una categoría para este restaurante.', 'error');
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = 'Subiendo activos 3D...';

        try {
          let image2dPublicUrl = null;
          let glbPublicUrl = null;
          let usdzPublicUrl = null;

          if (selectedPhotoFile) {
            const uploadedImg = await modelUploadService.uploadProductImageWebp({
              file: selectedPhotoFile,
              productName: nameInput.value,
              targetRestaurantId: restaurant.id,
            });
            image2dPublicUrl = uploadedImg.publicUrl;
          }

          if (verifiedGlbFile) {
            const uploadedGlb = await modelUploadService.uploadGlbModel({
              restaurantId: restaurant.id,
              productName: nameInput.value,
              file: verifiedGlbFile,
            });
            glbPublicUrl = uploadedGlb.publicUrl;
          }

          if (verifiedUsdzFile) {
            const uploadedUsdz = await modelUploadService.uploadUsdzModel({
              restaurantId: restaurant.id,
              productName: nameInput.value,
              file: verifiedUsdzFile,
            });
            usdzPublicUrl = uploadedUsdz.publicUrl;
          }

          const createdProduct = await productService.createProductAsSuperAdmin({
            restaurant_id: restaurant.id,
            category_id: categorySelect.value,
            name: nameInput.value,
            description: descriptionInput.value,
            price: priceInput.value,
            image_2d_url: image2dPublicUrl,
            model_glb_url: glbPublicUrl,
            model_usdz_url: usdzPublicUrl,
            is_signature: Boolean(signatureCheckbox.checked && glbPublicUrl),
            is_available: true,
          });

          showToast(`Platillo "${createdProduct.name}" creado correctamente.`, 'success');
          nameInput.value = '';
          priceInput.value = '';
          descriptionInput.value = '';
          selectedPhotoFile = null;
          verifiedGlbFile = null;
          verifiedUsdzFile = null;
          photoZone.classList.remove('is-verified');
          glbZone.classList.remove('is-verified');
          usdzZone.classList.remove('is-verified');
          photoStatus.textContent = 'Acepta JPG, PNG o WebP (se optimiza automáticamente)';
          glbStatus.textContent = 'Esperando archivo .glb (máx. 5 MB · Magic Bytes 0x46546C67)';
          usdzStatus.textContent = 'Opcional: archivo .usdz para iPhone/iPad (máx. 5 MB)';

          onProductCreated(createdProduct);
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Publicar platillo 3D';
        }
      },
    },
    el(
      'div',
      {},
      el('span', {
        className: 'label',
        text: `PIPELINE 3D · CARPETA /${restaurant.id.slice(0, 8)}/models/`,
      }),
      el('h3', {
        style: { fontSize: 'var(--fs-18)', fontWeight: 'var(--fw-bold)', marginTop: '4px' },
        text: `Nuevo platillo 3D para ${restaurant.name}`,
      })
    ),
    el(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 'var(--space-3)',
        },
      },
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'Nombre del platillo' }),
        nameInput
      ),
      el(
        'label',
        { className: 'field' },
        el('span', { className: 'field__label', text: 'Categoría' }),
        categorySelect
      ),
      el(
        'label',
        { className: 'field' },
        el('span', {
          className: 'field__label',
          text: `Precio (${restaurant.currency || 'CRC'})`,
        }),
        priceInput
      )
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Descripción gastronómica' }),
      descriptionInput
    ),
    el(
      'div',
      {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 'var(--space-3)',
        },
      },
      photoZone,
      glbZone,
      usdzZone
    ),
    el(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 'var(--space-3)',
        },
      },
      el(
        'label',
        { className: 'switch' },
        signatureCheckbox,
        el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
        el('span', {
          className: 't-caption',
          text: 'Destacar como plato 3D principal',
        })
      ),
      submitBtn
    )
  );
}
