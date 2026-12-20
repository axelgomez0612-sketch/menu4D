/**
 * =============================================================================
 * MENU3D · PANEL 6 · SUPERADMIN (/superadmin · ATRIO)
 * Capa: Presentación / Vistas (src/views/SuperAdminView.js)
 *
 * Incluye:
 *  - Barra superior unificada Atrio (role: 'superadmin')
 *  - Encabezado "Plataforma" + botón primario "Crear restaurante" (drawer 420px)
 *  - 4 KPIs globales
 *  - Tabla con buscador en vivo (debounce 150ms), filtro de estado, switch de
 *    suscripción optimista y acciones limpias (Ver carta, Colores, Logo, Clave, Borrar)
 * =============================================================================
 */

import { openCreateTenantDrawer } from '../components/admin/TenantFormModal.js';
import {
  getRestaurantInitials,
  resetBrandToThemeDefault,
} from '../components/ui/brand-theme.js';
import { createIcon } from '../components/ui/icons.js';
import { createOpsTopbar } from '../components/ui/OpsTopbar.js';
import { showToast } from '../components/ui/Toast.js';
import { ROLES, SUPPORTED_CURRENCIES } from '../config/constants.js';
import { authService } from '../services/auth.service.js';
import { getCurrencySymbol } from '../services/menu.service.js';
import { modelUploadService } from '../services/model-upload.service.js';
import { productService } from '../services/product.service.js';
import { restaurantService } from '../services/restaurant.service.js';
import { themeService } from '../services/theme.service.js';
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';
import {
  notifyLiveSync,
  resolveRestaurantLogo,
  subscribeToLiveChanges,
} from '../utils/live-sync.js';

/**
 * @param {{
 *   container: HTMLElement,
 *   navigate: (path: string) => void
 * }} params
 */
export async function renderSuperAdminView({ container, navigate }) {
  themeService.resetToPlatformTheme('Plataforma · Menu4D-CR');
  resetBrandToThemeDefault();
  clearNode(container);

  try {
    await authService.requireRole(ROLES.SUPERADMIN);
  } catch (err) {
    showToast(normalizeError(err).message, 'error');
    navigate('/login');
    return () => {};
  }

  let tenants = [];
  try {
    tenants = await restaurantService.listAllTenants();
  } catch (err) {
    showToast(normalizeError(err).message, 'error');
  }

  let platformProductMetrics = null;
  let searchDebounceTimer = null;

  const activeMetricValue = el('strong', { className: 'kpi__value num', text: '0' });
  const activeMetricSub = el('span', { className: 'kpi__delta', text: '0 registrados' });
  const dishesMetricValue = el('strong', { className: 'kpi__value num', text: '--' });
  const dishes3DMetricValue = el('strong', { className: 'kpi__value num', text: '--' });
  const pausedMetricValue = el('strong', { className: 'kpi__value num', text: '0' });

  const tableBody = el('tbody');
  const resultsLabel = el('span', { className: 't-caption num' });

  const searchInput = el('input', {
    type: 'search',
    className: 'field__input',
    placeholder: 'Buscar por restaurante o usuario...',
    'aria-label': 'Buscar restaurantes',
    onInput: () => {
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        renderTenantsTable();
      }, 150);
    },
  });

  const statusFilter = el(
    'select',
    {
      className: 'field__select',
      'aria-label': 'Filtrar por estado de suscripción',
      style: { width: 'auto', minWidth: '160px' },
      onChange: () => renderTenantsTable(),
    },
    el('option', { value: 'all' }, 'Todos los estados'),
    el('option', { value: 'active' }, 'Activas'),
    el('option', { value: 'paused' }, 'Pausadas')
  );

  function updateMetrics() {
    const activeCount = tenants.filter((t) => t.is_active).length;
    const pausedCount = tenants.length - activeCount;
    activeMetricValue.textContent = String(activeCount);
    activeMetricSub.textContent = `de ${tenants.length} registrados`;
    pausedMetricValue.textContent = String(pausedCount);
    dishesMetricValue.textContent = platformProductMetrics
      ? String(platformProductMetrics.dishCount)
      : '--';
    dishes3DMetricValue.textContent = platformProductMetrics
      ? String(platformProductMetrics.dishes3DCount)
      : '--';
  }

  async function refreshPlatformProductMetrics() {
    try {
      platformProductMetrics = await productService.getPlatformMetrics();
    } catch {
      platformProductMetrics = null;
    }
    updateMetrics();
  }

  function openColorsModal(tenant) {
    const currencySelect = el(
      'select',
      { className: 'field__select' },
      ...SUPPORTED_CURRENCIES.map((curr) =>
        el(
          'option',
          {
            value: curr.code,
            selected: curr.code === (tenant.currency || 'CRC'),
          },
          curr.label
        )
      )
    );
    currencySelect.value = tenant.currency || 'CRC';

    const primaryInput = el('input', {
      type: 'color',
      className: 'field__input',
      value: tenant.primary_color || '#8A3A13',
      style: { height: '46px', padding: '2px', cursor: 'pointer' },
    });

    const bgInput = el('input', {
      type: 'color',
      className: 'field__input',
      value: tenant.bg_color || '#FAF8F4',
      style: { height: '46px', padding: '2px', cursor: 'pointer' },
    });

    const textInput = el('input', {
      type: 'color',
      className: 'field__input',
      value: tenant.text_color || '#1F1A16',
      style: { height: '46px', padding: '2px', cursor: 'pointer' },
    });

    const saveBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary' },
      'Guardar cambios'
    );

    const modalBackdrop = el(
      'div',
      {
        className: 'admin-modal-backdrop',
        onClick: (e) => {
          if (e.target === modalBackdrop) modalBackdrop.remove();
        },
      },
      el(
        'div',
        {
          className: 'admin-modal',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': `Personalización de ${tenant.name}`,
        },
        el(
          'div',
          { className: 'admin-modal__header' },
          el(
            'div',
            {},
            el('span', { className: 'label', text: 'PERSONALIZACIÓN' }),
            el('h3', {
              style: { fontSize: 'var(--fs-20)', fontWeight: 'var(--fw-bold)', marginTop: '2px' },
              text: tenant.name,
            })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'aria-label': 'Cerrar',
              onClick: () => modalBackdrop.remove(),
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
              saveBtn.disabled = true;
              saveBtn.textContent = 'Guardando...';
              try {
                const updated = await restaurantService.updateTenant(tenant.id, {
                  currency: currencySelect.value,
                  primary_color: primaryInput.value,
                  bg_color: bgInput.value,
                  text_color: textInput.value,
                });
                tenants = tenants.map((t) =>
                  t.id === updated.id ? { ...t, ...updated } : t
                );
                showToast(`Colores y moneda de "${tenant.name}" actualizados.`, 'success');
                modalBackdrop.remove();
                renderTenantsTable();
              } catch (err) {
                showToast(normalizeError(err).message, 'error');
                saveBtn.disabled = false;
                saveBtn.textContent = 'Guardar cambios';
              }
            },
          },
          el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Moneda' }), currencySelect),
          el(
            'div',
            { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--space-3)' } },
            el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Marca' }), primaryInput),
            el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Fondo' }), bgInput),
            el('label', { className: 'field' }, el('span', { className: 'field__label', text: 'Texto' }), textInput)
          ),
          el(
            'div',
            { className: 'admin-modal__actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline',
                onClick: () => modalBackdrop.remove(),
              },
              'Cancelar'
            ),
            saveBtn
          )
        )
      )
    );

    document.body.appendChild(modalBackdrop);
  }

  function openCredentialsModal(tenant) {
    const usernameInput = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Ej. admin.laceiba',
      value: tenant.owner_username || '',
      autocapitalize: 'none',
      spellcheck: 'false',
      maxLength: '40',
      required: true,
    });

    const fullNameInput = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Nombre del responsable',
      value: tenant.owner_full_name || tenant.name || '',
      maxLength: '120',
    });

    const passInput = el('input', {
      type: 'password',
      className: 'field__input',
      placeholder: 'Mín. 10 caracteres (Mayús, minús y número)',
      required: true,
      minLength: '10',
      maxLength: '128',
      autocomplete: 'new-password',
    });

    const togglePasswordBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'aria-pressed': 'false',
        onClick: () => {
          const showPassword = passInput.type === 'password';
          passInput.type = showPassword ? 'text' : 'password';
          togglePasswordBtn.textContent = showPassword ? 'Ocultar' : 'Mostrar';
          togglePasswordBtn.setAttribute('aria-pressed', String(showPassword));
          passInput.focus();
        },
      },
      'Mostrar'
    );

    const saveBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary' },
      'Guardar acceso'
    );

    const modalBackdrop = el(
      'div',
      {
        className: 'admin-modal-backdrop',
        onClick: (e) => {
          if (e.target === modalBackdrop) modalBackdrop.remove();
        },
      },
      el(
        'div',
        {
          className: 'admin-modal',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': `Credenciales de acceso para ${tenant.name}`,
        },
        el(
          'div',
          { className: 'admin-modal__header' },
          el(
            'div',
            {},
            el('span', { className: 'label', text: 'ACCESO DEL ADMINISTRADOR' }),
            el('h3', {
              style: { fontSize: 'var(--fs-20)', fontWeight: 'var(--fw-bold)', marginTop: '2px' },
              text: tenant.name,
            })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'aria-label': 'Cerrar',
              onClick: () => modalBackdrop.remove(),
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
              saveBtn.disabled = true;
              saveBtn.textContent = 'Guardando...';
              try {
                const updatedOwner = await restaurantService.assignTenantOwner({
                  restaurantId: tenant.id,
                  username: usernameInput.value,
                  fullName: fullNameInput.value || tenant.name,
                  password: passInput.value,
                });
                tenant.owner_username = updatedOwner?.username || usernameInput.value.trim().toLowerCase();
                tenant.owner_full_name = updatedOwner?.full_name || fullNameInput.value || tenant.name;
                showToast(`Acceso actualizado (@${tenant.owner_username}) para ${tenant.name}.`, 'success');
                modalBackdrop.remove();
                renderTenantsTable();
              } catch (err) {
                showToast(normalizeError(err).message, 'error');
                saveBtn.disabled = false;
                saveBtn.textContent = 'Guardar acceso';
              }
            },
          },
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Nombre de usuario' }),
            usernameInput
          ),
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Nombre del responsable' }),
            fullNameInput
          ),
          el(
            'label',
            { className: 'field' },
            el('span', {
              className: 'field__label',
              text: 'Contraseña segura (mín. 10 caracteres, mayúscula, minúscula y número)',
            }),
            el(
              'div',
              { className: 'password-field' },
              passInput,
              togglePasswordBtn
            )
          ),
          el(
            'div',
            { className: 'admin-modal__actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline',
                onClick: () => modalBackdrop.remove(),
              },
              'Cancelar'
            ),
            saveBtn
          )
        )
      )
    );

    document.body.appendChild(modalBackdrop);
    usernameInput.focus();
  }

  function buildTenantRow(tenant) {
    const resolvedLogoUrl = resolveRestaurantLogo(tenant);
    const logoNode = resolvedLogoUrl
      ? el('img', {
          className: 'cl-logo__img',
          src: resolvedLogoUrl,
          alt: tenant.name,
        })
      : el('span', {
          className: 'cl-logo__monogram',
          style: {
            backgroundColor: tenant.primary_color || undefined,
          },
          text: getRestaurantInitials(tenant.name),
        });

    const statusPill = el('span', {
      className: tenant.is_active ? 'pill pill-ok' : 'pill pill-neutral',
      text: tenant.is_active ? 'Activa' : 'Pausada',
    });

    const subCheckbox = el('input', {
      type: 'checkbox',
      className: 'switch__input',
      checked: Boolean(tenant.is_active),
      'aria-label': `Suscripción de ${tenant.name}`,
      onChange: async (e) => {
        const nextActive = Boolean(e.target.checked);
        subCheckbox.disabled = true;
        statusPill.className = nextActive ? 'pill pill-ok' : 'pill pill-neutral';
        statusPill.textContent = nextActive ? 'Activa' : 'Pausada';

        tenants = tenants.map((t) =>
          t.id === tenant.id ? { ...t, is_active: nextActive } : t
        );
        updateMetrics();

        try {
          const updated = await restaurantService.setSubscriptionStatus(
            tenant.id,
            nextActive
          );
          tenants = tenants.map((t) =>
            t.id === updated.id ? { ...t, ...updated } : t
          );
          updateMetrics();
          showToast(
            `${updated.name}: suscripción ${nextActive ? 'activa' : 'pausada'}.`,
            'success'
          );
        } catch (err) {
          subCheckbox.checked = !nextActive;
          statusPill.className = !nextActive ? 'pill pill-ok' : 'pill pill-neutral';
          statusPill.textContent = !nextActive ? 'Activa' : 'Pausada';
          tenants = tenants.map((t) =>
            t.id === tenant.id ? { ...t, is_active: !nextActive } : t
          );
          updateMetrics();
          showToast(normalizeError(err).message, 'error');
        } finally {
          subCheckbox.disabled = false;
        }
      },
    });

    const changeLogoInput = el('input', {
      type: 'file',
      accept: 'image/*',
      hidden: true,
      onChange: async (e) => {
        const file = e.target.files?.[0];
        changeLogoInput.value = '';
        if (!file) return;
        try {
          showToast('Subiendo logotipo...', 'info', 2000);
          const uploadedLogo = await modelUploadService.uploadRestaurantLogo({
            restaurantId: tenant.id,
            restaurantName: tenant.name,
            restaurantSlug: tenant.slug,
            file,
          });
          if (uploadedLogo.publicUrl) {
            const updated = await restaurantService.updateTenant(tenant.id, {
              logo_url: uploadedLogo.publicUrl,
            });
            tenants = tenants.map((t) =>
              t.id === updated.id ? { ...t, ...updated } : t
            );
          } else if (uploadedLogo.dataUrl) {
            tenants = tenants.map((t) =>
              t.id === tenant.id ? { ...t, logo_url: uploadedLogo.dataUrl } : t
            );
            notifyLiveSync({
              type: 'restaurant_updated',
              restaurantId: tenant.id,
              slug: tenant.slug,
            });
          }
          showToast('Logotipo actualizado.', 'success');
          renderTenantsTable();
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
        }
      },
    });

    let confirmDelete = false;
    const deleteBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-danger-outline btn-sm',
        title: `Eliminar ${tenant.name}`,
        onClick: async () => {
          if (!confirmDelete) {
            confirmDelete = true;
            deleteBtn.replaceChildren(el('span', { text: 'Confirmar' }));
            setTimeout(() => {
              if (deleteBtn.isConnected && confirmDelete) {
                confirmDelete = false;
                deleteBtn.replaceChildren(createIcon('trash', { size: 14 }));
              }
            }, 3500);
            return;
          }

          deleteBtn.disabled = true;
          deleteBtn.textContent = '...';
          try {
            await restaurantService.deleteTenant(tenant.id);
            tenants = tenants.filter((t) => t.id !== tenant.id);
            showToast(`Restaurante "${tenant.name}" eliminado.`, 'info');
            renderTenantsTable();
          } catch (err) {
            confirmDelete = false;
            deleteBtn.disabled = false;
            deleteBtn.replaceChildren(createIcon('trash', { size: 14 }));
            showToast(normalizeError(err).message, 'error');
          }
        },
      },
      createIcon('trash', { size: 14 })
    );

    const currSymbol = getCurrencySymbol(tenant.currency || 'CRC');

    return el(
      'tr',
      {},
      el(
        'td',
        {},
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-3)' } },
          el('div', { className: 'cl-logo' }, logoNode),
          el(
            'div',
            {},
            el('div', { style: { fontWeight: 'var(--fw-bold)' }, text: tenant.name }),
            el('div', {
              className: 't-caption',
              text: tenant.owner_username
                ? `@${tenant.owner_username}`
                : tenant.owner_email || 'Sin usuario asignado',
            })
          )
        )
      ),
      el(
        'td',
        { className: 'num' },
        el('span', { text: `${currSymbol} ${tenant.currency || 'CRC'}` })
      ),
      el(
        'td',
        {},
        el(
          'div',
          { style: { display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' } },
          el(
            'label',
            { className: 'switch' },
            subCheckbox,
            el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' }))
          ),
          statusPill
        )
      ),
      el(
        'td',
        {},
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap', justifyContent: 'flex-end' } },
          changeLogoInput,
          el(
            'a',
            {
              href: `/?r=${encodeURIComponent(tenant.slug)}&mesa=1`,
              target: '_blank',
              rel: 'noopener noreferrer',
              className: 'btn btn-outline btn-sm',
              title: 'Abrir carta pública',
            },
            createIcon('external-link', { size: 14 }),
            el('span', { text: 'Carta' })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => openColorsModal(tenant),
            },
            createIcon('palette', { size: 14 }),
            el('span', { text: 'Colores' })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => changeLogoInput.click(),
            },
            createIcon('image', { size: 14 }),
            el('span', { text: 'Logo' })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => openCredentialsModal(tenant),
            },
            createIcon('key', { size: 14 }),
            el('span', { text: 'Clave' })
          ),
          deleteBtn
        )
      )
    );
  }

  function renderTenantsTable() {
    updateMetrics();
    clearNode(tableBody);

    const query = searchInput.value.trim().toLocaleLowerCase();
    const status = statusFilter.value;
    const filtered = tenants.filter((t) => {
      const matchesQuery = `${t.name || ''} ${t.owner_username || ''} ${t.owner_email || ''} ${t.slug || ''}`
        .toLocaleLowerCase()
        .includes(query);
      const matchesStatus =
        status === 'all' || (status === 'active' ? t.is_active : !t.is_active);
      return matchesQuery && matchesStatus;
    });

    resultsLabel.textContent = `${filtered.length} de ${tenants.length} restaurantes`;

    if (filtered.length === 0) {
      tableBody.appendChild(
        el(
          'tr',
          {},
          el(
            'td',
            {
              colSpan: '4',
              style: { textAlign: 'center', padding: 'var(--space-8)', color: 'var(--muted)' },
            },
            tenants.length === 0
              ? 'No hay restaurantes registrados aún. Pulsa "Crear restaurante" para comenzar.'
              : 'Ningún restaurante coincide con los filtros actuales.'
          )
        )
      );
      return;
    }

    for (const tenant of filtered) {
      tableBody.appendChild(buildTenantRow(tenant));
    }
  }

  const topbar = createOpsTopbar({
    activePanel: 'superadmin',
    role: 'superadmin',
    restaurantSlug: tenants[0]?.slug || null,
    navigate,
    onLogout: async () => {
      await authService.logout();
      navigate('/login');
    },
  });

  // TODO: Agregar KPIs de MRR y pedidos mensuales por restaurante cuando el backend
  //       exponga agregados financieros globales en restaurantService.
  const page = el(
    'main',
    { id: 'main-content', className: 'sa-page panel-enter' },
    el(
      'header',
      { className: 'ad-head' },
      el(
        'div',
        {},
        el('h1', { className: 'ad-head__title', text: 'Plataforma' }),
        el('p', { className: 'ad-head__sub', text: 'Global · Menu4D-CR' })
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary',
          onClick: () =>
            openCreateTenantDrawer({
              onCreated: (newTenant) => {
                tenants = [newTenant, ...tenants];
                renderTenantsTable();
                refreshPlatformProductMetrics();
              },
            }),
        },
        createIcon('plus', { size: 16 }),
        el('span', { text: 'Crear restaurante' })
      )
    ),
    el(
      'section',
      { className: 'kpi-grid-4', 'aria-label': 'Métricas de plataforma' },
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Restaurantes activos' }),
        activeMetricValue,
        activeMetricSub
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Platillos publicados' }),
        dishesMetricValue,
        el('span', { className: 'kpi__delta', text: 'Catálogo global' })
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Modelos 3D / AR' }),
        dishes3DMetricValue,
        el('span', { className: 'kpi__delta', text: 'Platillos interactivos' })
      ),
      el(
        'div',
        { className: 'kpi' },
        el('span', { className: 'kpi__label', text: 'Suscripciones pausadas' }),
        pausedMetricValue,
        el('span', { className: 'kpi__delta', text: 'Inactivos temporalmente' })
      )
    ),
    el(
      'section',
      { className: 'tbl-card' },
      el(
        'div',
        { className: 'tbl-toolbar' },
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flex: '1', flexWrap: 'wrap' } },
          el('div', { className: 'search-input-wrap' }, createIcon('search', { size: 15 }), searchInput),
          statusFilter
        ),
        resultsLabel
      ),
      el(
        'table',
        { className: 'tbl tbl--responsive' },
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { text: 'Restaurante' }),
            el('th', { text: 'Moneda' }),
            el('th', { text: 'Suscripción' }),
            el('th', { className: 'tbl__num', text: 'Acciones' })
          )
        ),
        tableBody
      )
    )
  );

  container.append(topbar, page);
  renderTenantsTable();
  refreshPlatformProductMetrics();

  const unsubscribeLive = subscribeToLiveChanges({
    onUpdate: async () => {
      try {
        tenants = await restaurantService.listAllTenants();
        renderTenantsTable();
        refreshPlatformProductMetrics();
      } catch {
        // Ignora errores silenciosos
      }
    },
  });

  return () => {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    unsubscribeLive();
  };
}
