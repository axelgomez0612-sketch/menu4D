/**
 * =============================================================================
 * MENU3D · GENERADOR DE CÓDIGOS QR FIJOS POR MESA (ATRIO · SINCRONIZADO)
 * Capa: Presentación / Componentes (src/components/admin/QrTableGenerator.js)
 *
 * - Lee y guarda `restaurant.table_count` directamente en `public.restaurants`.
 * - Genera QRs fijos por mesa (`/?r=slug&mesa=N`) + QR para Pedidos desde Casa.
 * =============================================================================
 */

import { qrService } from '../../services/qr.service.js';
import { restaurantService } from '../../services/restaurant.service.js';
import { clearNode, el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import {
  generateQrDataUrl,
  renderPrintableTableCardPng,
  triggerBlobDownload,
} from '../../utils/qr-generator.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function getLegacyLocalTableCount(restaurantId) {
  try {
    const raw = window.localStorage?.getItem(`menu3d.table_count.${restaurantId}`);
    const parsed = Number.parseInt(raw || '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function mirrorLocalTableCount(restaurantId, count) {
  try {
    window.localStorage?.setItem(`menu3d.table_count.${restaurantId}`, String(count));
  } catch {
    // Ignora si el almacenamiento está restringido
  }
}

/**
 * @param {{
 *   restaurant: {
 *     id: string,
 *     name: string,
 *     slug: string,
 *     primary_color?: string,
 *     table_count?: number
 *   },
 *   onTableCountSaved?: (newCount: number) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createQrTableGenerator({ restaurant, onTableCountSaved }) {
  const dbCount = Number(restaurant.table_count ?? 0);
  const initialCount = dbCount > 0 ? dbCount : getLegacyLocalTableCount(restaurant.id);

  const countInput = el('input', {
    type: 'number',
    className: 'field__input num',
    min: '1',
    max: '200',
    placeholder: 'Ej. 14',
    value: initialCount > 0 ? String(initialCount) : '',
    style: { width: '140px' },
  });

  const saveBtn = el(
    'button',
    {
      type: 'submit',
      className: 'btn btn-primary',
    },
    createIcon('save', { size: 15 }),
    el('span', { text: 'Guardar mesas' })
  );

  const homeQrWrap = el('div', { className: 'card' });
  const gridContainer = el('div', { className: 'qr-grid' });

  async function renderHomeOrderQrCard() {
    clearNode(homeQrWrap);
    const homeUrl = qrService.buildHomeMenuUrl(restaurant.slug);

    let qrPreview = '';
    try {
      qrPreview = await generateQrDataUrl(homeUrl, { width: 220 });
    } catch {
      qrPreview = '';
    }

    homeQrWrap.append(
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--space-4)',
          },
        },
        el(
          'div',
          {
            style: {
              flex: '1',
              minWidth: '240px',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-2)',
            },
          },
          el('span', { className: 'label', text: 'PEDIDOS DESDE CASA · REDES SOCIALES' }),
          el('h3', {
            style: { fontSize: 'var(--fs-16)', fontWeight: 'var(--fw-bold)' },
            text: 'Enlace y QR para domicilio o retiro',
          }),
          el('p', {
            className: 't-caption',
            text: 'Comparte este enlace en WhatsApp o Instagram. Sin parámetro de mesa, los pedidos entran directo en Pedidos casa.',
          }),
          el(
            'div',
            { style: { display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: 'var(--space-1)' } },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: async () => {
                  try {
                    const blob = await renderPrintableTableCardPng({
                      url: homeUrl,
                      restaurantName: restaurant.name,
                      tableLabel: 'CASA',
                      primaryColor: restaurant.primary_color,
                    });
                    triggerBlobDownload(blob, `QR-${restaurant.slug}-pedidos-casa.png`);
                    showToast('Tarjeta QR de Pedidos desde Casa descargada.', 'success');
                  } catch (err) {
                    showToast(normalizeError(err).message, 'error');
                  }
                },
              },
              createIcon('download', { size: 15 }),
              el('span', { text: 'Descargar QR' })
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(homeUrl);
                    showToast('Enlace de Pedidos desde Casa copiado.', 'success');
                  } catch {
                    showToast(homeUrl, 'info', 5000);
                  }
                },
              },
              createIcon('copy', { size: 15 }),
              el('span', { text: 'Copiar enlace' })
            ),
            el(
              'a',
              {
                href: `/?r=${encodeURIComponent(restaurant.slug)}`,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'btn btn-outline btn-sm',
              },
              createIcon('external-link', { size: 15 }),
              el('span', { text: 'Abrir carta' })
            )
          )
        ),
        qrPreview
          ? el('img', {
              className: 'qr-card__img',
              src: qrPreview,
              alt: 'Código QR para pedidos desde casa',
            })
          : null
      )
    );
  }

  async function renderSavedTables(tableCount) {
    clearNode(gridContainer);

    if (!tableCount || tableCount < 1) {
      gridContainer.appendChild(
        el(
          'div',
          {
            className: 'card',
            style: { gridColumn: '1 / -1', textAlign: 'center', padding: 'var(--space-8)' },
          },
          el('p', {
            className: 't-body',
            style: { color: 'var(--muted)' },
            text: 'Ingresa la cantidad de mesas del salón y pulsa "Guardar mesas" para generar sus códigos QR fijos.',
          })
        )
      );
      return;
    }

    try {
      const items = await qrService.generateTableQrBatch({
        restaurantSlug: restaurant.slug,
        fromTable: 1,
        toTable: tableCount,
      });

      for (const item of items) {
        const card = el(
          'article',
          { className: 'qr-card' },
          el('strong', {
            style: { fontSize: 'var(--fs-15)', fontWeight: 'var(--fw-bold)' },
            text: `Mesa ${item.tableLabel}`,
          }),
          el('img', {
            className: 'qr-card__img',
            src: item.previewDataUrl,
            alt: `Código QR fijo para Mesa ${item.tableLabel}`,
          }),
          el(
            'div',
            { className: 'qr-card__actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: async () => {
                  try {
                    await qrService.downloadTableCardPng({
                      restaurantName: restaurant.name,
                      restaurantSlug: restaurant.slug,
                      tableLabel: item.tableLabel,
                      primaryColor: restaurant.primary_color,
                    });
                    showToast(`Tarjeta QR de Mesa ${item.tableLabel} descargada.`, 'success');
                  } catch (err) {
                    showToast(normalizeError(err).message, 'error');
                  }
                },
              },
              createIcon('download', { size: 14 }),
              el('span', { text: 'QR' })
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                title: `Copiar enlace Mesa ${item.tableLabel}`,
                'aria-label': `Copiar enlace Mesa ${item.tableLabel}`,
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(item.url);
                    showToast(`Enlace de Mesa ${item.tableLabel} copiado.`, 'success');
                  } catch {
                    showToast(item.url, 'info', 5000);
                  }
                },
              },
              createIcon('copy', { size: 14 })
            ),
            el(
              'a',
              {
                href: item.url,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'btn btn-outline btn-sm',
              },
              createIcon('external-link', { size: 14 }),
              el('span', { text: 'Ver carta' })
            )
          )
        );
        gridContainer.appendChild(card);
      }
    } catch (err) {
      showToast(normalizeError(err).message, 'error');
    }
  }

  const form = el(
    'form',
    {
      className: 'qr-controls',
      onSubmit: async (e) => {
        e.preventDefault();
        const parsed = Number.parseInt(countInput.value, 10);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 200) {
          showToast('Escribe una cantidad de mesas válida (entre 1 y 200).', 'error');
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Sincronizando...';
        try {
          await restaurantService.updateMyRestaurant({ table_count: parsed });
          mirrorLocalTableCount(restaurant.id, parsed);
          if (typeof onTableCountSaved === 'function') {
            onTableCountSaved(parsed);
          }
          await renderSavedTables(parsed);
          showToast(
            `Sincronizado: ${parsed} ${parsed === 1 ? 'mesa configurada' : 'mesas configuradas'}.`,
            'success'
          );
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
        } finally {
          saveBtn.disabled = false;
          saveBtn.replaceChildren(
            createIcon('save', { size: 15 }),
            el('span', { text: 'Guardar mesas' })
          );
        }
      },
    },
    el(
      'div',
      { style: { flex: '1', minWidth: '240px' } },
      el('span', { className: 'label', text: 'MESAS DEL SALÓN · QR PERMANENTE' }),
      el('h3', {
        style: { fontSize: 'var(--fs-16)', fontWeight: 'var(--fw-bold)', marginTop: '4px' },
        text: 'Cantidad de mesas',
      }),
      el('p', {
        className: 't-caption',
        style: { marginTop: '2px' },
        text: 'Sincronizado en Supabase. El código QR de cada mesa no cambia aunque actualices tus platillos.',
      })
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Total de mesas' }),
      countInput
    ),
    saveBtn
  );

  renderHomeOrderQrCard();
  renderSavedTables(initialCount);

  return el(
    'section',
    { className: 'qr-panel' },
    el(
      'header',
      { className: 'ad-head' },
      el(
        'div',
        {},
        el('h1', { className: 'ad-head__title', text: 'Mesas y QRs' }),
        el('p', {
          className: 'ad-head__sub',
          text: 'Códigos QR permanentes por mesa y enlace de pedidos a domicilio',
        })
      )
    ),
    homeQrWrap,
    form,
    gridContainer
  );
}
