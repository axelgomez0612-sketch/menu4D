/**
 * =============================================================================
 * MENU3D · PANEL DE GESTIÓN DE EQUIPO OPERATIVO (PESTAÑA "EQUIPO" · /admin)
 * Capa: Presentación / Componentes (src/components/admin/TeamManagementPanel.js)
 *
 * Exclusivo para `restaurant_admin`:
 *  - Crear cuentas de `Mesero / Salón`, `Cocina KDS` y `Pedidos Casa` con
 *    Nombre de usuario y Contraseña segura (mín. 10 caracteres, mayúscula,
 *    minúscula y número).
 *  - Listar colaboradores de su propio restaurante.
 *  - Activar/desactivar cuentas al instante.
 *  - Editar nombre, rol y cambiar contraseña de cualquier colaborador.
 * =============================================================================
 */

import { ROLE_LABELS, ROLES, STAFF_ROLE_OPTIONS } from '../../config/constants.js';
import { staffService } from '../../services/staff.service.js';
import { clearNode, el } from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

function getRolePillClass(role) {
  if (role === ROLES.SALON) return 'pill pill-brand';
  if (role === ROLES.KITCHEN) return 'pill pill-warn';
  return 'pill pill-ok';
}

/**
 * @param {{
 *   staff: Array<any>,
 *   onStaffChanged: (nextStaff: Array<any>) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createTeamManagementPanel({ staff = [], onStaffChanged }) {
  let list = [...staff];
  let showCreateForm = false;

  const totalKpiVal = el('strong', { className: 'kpi__value num', text: '0' });
  const activeKpiVal = el('strong', { className: 'kpi__value num', text: '0' });
  const inactiveKpiVal = el('strong', { className: 'kpi__value num', text: '0' });
  const formHost = el('div', { hidden: true });
  const tableBody = el('tbody');
  const countLabel = el('span', { className: 't-caption num' });

  function updateKpis() {
    const activeCount = list.filter((m) => m.is_active).length;
    totalKpiVal.textContent = String(list.length);
    activeKpiVal.textContent = String(activeCount);
    inactiveKpiVal.textContent = String(list.length - activeCount);
    countLabel.textContent = `${list.length} ${list.length === 1 ? 'cuenta' : 'cuentas'} registradas`;
  }

  function openEditStaffModal(member) {
    const nameInput = el('input', {
      type: 'text',
      className: 'field__input',
      value: member.full_name || '',
      maxLength: '120',
      required: true,
    });

    const roleSelect = el(
      'select',
      { className: 'field__select', required: true },
      ...STAFF_ROLE_OPTIONS.map((opt) =>
        el(
          'option',
          { value: opt.value, selected: opt.value === member.role },
          opt.label
        )
      )
    );
    roleSelect.value = member.role;

    const activeCheckbox = el('input', {
      type: 'checkbox',
      className: 'switch__input',
      checked: Boolean(member.is_active),
    });

    const passInput = el('input', {
      type: 'password',
      className: 'field__input',
      placeholder: 'Dejar vacío para mantener la actual',
      autocomplete: 'new-password',
      maxLength: '128',
    });

    const togglePassBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => {
          const reveal = passInput.type === 'password';
          passInput.type = reveal ? 'text' : 'password';
          togglePassBtn.textContent = reveal ? 'Ocultar' : 'Mostrar';
        },
      },
      'Mostrar'
    );

    const saveBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary' },
      'Guardar cambios'
    );

    const backdrop = el(
      'div',
      {
        className: 'admin-modal-backdrop',
        onClick: (e) => {
          if (e.target === backdrop) backdrop.remove();
        },
      },
      el(
        'div',
        {
          className: 'admin-modal',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': `Editar cuenta de ${member.username}`,
        },
        el(
          'div',
          { className: 'admin-modal__header' },
          el(
            'div',
            {},
            el('span', { className: 'label', text: 'EDITAR COLABORADOR' }),
            el('h3', {
              style: { fontSize: 'var(--fs-20)', fontWeight: 'var(--fw-bold)', marginTop: '2px' },
              text: `@${member.username}`,
            })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'aria-label': 'Cerrar',
              onClick: () => backdrop.remove(),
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
                const updated = await staffService.updateStaffMember({
                  userId: member.id,
                  fullName: nameInput.value,
                  role: roleSelect.value,
                  isActive: Boolean(activeCheckbox.checked),
                  newPassword: passInput.value,
                });
                list = list.map((m) => (m.id === updated.id ? updated : m));
                onStaffChanged(list);
                renderTable();
                showToast(`Cuenta @${updated.username} actualizada.`, 'success');
                backdrop.remove();
              } catch (err) {
                showToast(normalizeError(err).message, 'error');
                saveBtn.disabled = false;
                saveBtn.textContent = 'Guardar cambios';
              }
            },
          },
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Nombre completo' }),
            nameInput
          ),
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Rol asignado' }),
            roleSelect
          ),
          el(
            'label',
            { className: 'field' },
            el('span', {
              className: 'field__label',
              text: 'Nueva contraseña (opcional · mín. 10 caracteres, mayúscula, minúscula y número)',
            }),
            el('div', { className: 'password-field' }, passInput, togglePassBtn)
          ),
          el(
            'label',
            { className: 'switch' },
            activeCheckbox,
            el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' })),
            el('span', { className: 't-caption', style: { color: 'var(--fg)', fontWeight: '600' }, text: 'Cuenta activa para iniciar sesión' })
          ),
          el(
            'div',
            { className: 'admin-modal__actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline',
                onClick: () => backdrop.remove(),
              },
              'Cancelar'
            ),
            saveBtn
          )
        )
      )
    );

    document.body.appendChild(backdrop);
    nameInput.focus();
  }

  function buildCreateForm() {
    clearNode(formHost);

    const fullNameInput = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Ej. Carlos Mora',
      maxLength: '120',
      required: true,
    });

    const usernameInput = el('input', {
      type: 'text',
      className: 'field__input',
      placeholder: 'Ej. mesero.carlos o cocina.carlos',
      autocapitalize: 'none',
      spellcheck: 'false',
      maxLength: '40',
      required: true,
    });

    const roleSelect = el(
      'select',
      { className: 'field__select', required: true },
      ...STAFF_ROLE_OPTIONS.map((opt) => el('option', { value: opt.value }, opt.label))
    );

    const passwordInput = el('input', {
      type: 'password',
      className: 'field__input',
      placeholder: 'Mín. 10 caracteres (Mayús, minús y número)',
      autocomplete: 'new-password',
      minLength: '10',
      maxLength: '128',
      required: true,
    });

    const togglePassBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => {
          const reveal = passwordInput.type === 'password';
          passwordInput.type = reveal ? 'text' : 'password';
          togglePassBtn.textContent = reveal ? 'Ocultar' : 'Mostrar';
        },
      },
      'Mostrar'
    );

    const saveBtn = el(
      'button',
      { type: 'submit', className: 'btn btn-primary' },
      createIcon('plus', { size: 15 }),
      el('span', { text: 'Crear cuenta' })
    );

    formHost.appendChild(
      el(
        'form',
        {
          className: 'card',
          onSubmit: async (e) => {
            e.preventDefault();
            saveBtn.disabled = true;
            saveBtn.textContent = 'Creando cuenta...';
            try {
              const created = await staffService.createStaffMember({
                fullName: fullNameInput.value,
                username: usernameInput.value,
                password: passwordInput.value,
                role: roleSelect.value,
              });
              list = [created, ...list];
              onStaffChanged(list);
              showCreateForm = false;
              formHost.hidden = true;
              syncToggleBtn();
              renderTable();
              showToast(
                `Cuenta @${created.username} creada (${ROLE_LABELS[created.role] || created.role}).`,
                'success'
              );
            } catch (err) {
              showToast(normalizeError(err).message, 'error');
              saveBtn.disabled = false;
              saveBtn.replaceChildren(
                createIcon('plus', { size: 15 }),
                el('span', { text: 'Crear cuenta' })
              );
            }
          },
        },
        el(
          'div',
          { className: 'card-h' },
          el('h3', { className: 'card-h__title', text: 'Nuevo colaborador operativo' })
        ),
        el(
          'div',
          {
            style: {
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 'var(--space-3)',
            },
          },
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Nombre completo' }),
            fullNameInput
          ),
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Nombre de usuario' }),
            usernameInput
          ),
          el(
            'label',
            { className: 'field' },
            el('span', { className: 'field__label', text: 'Rol operativo' }),
            roleSelect
          )
        ),
        el(
          'label',
          { className: 'field' },
          el('span', {
            className: 'field__label',
            text: 'Contraseña segura (mínimo 10 caracteres, 1 mayúscula, 1 minúscula y 1 número)',
          }),
          el('div', { className: 'password-field' }, passwordInput, togglePassBtn)
        ),
        el(
          'div',
          { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' } },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline',
              onClick: () => {
                showCreateForm = false;
                formHost.hidden = true;
                syncToggleBtn();
              },
            },
            'Cancelar'
          ),
          saveBtn
        )
      )
    );
  }

  function renderTable() {
    updateKpis();
    clearNode(tableBody);

    if (list.length === 0) {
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
            'Aún no has creado cuentas operativas. Pulsa "Agregar colaborador" para dar acceso a meseros, cocina o pedidos casa.'
          )
        )
      );
      return;
    }

    for (const member of list) {
      const statusPill = el('span', {
        className: member.is_active ? 'pill pill-ok' : 'pill pill-neutral',
        text: member.is_active ? 'Activa' : 'Desactivada',
      });

      const activeSwitch = el('input', {
        type: 'checkbox',
        className: 'switch__input',
        checked: Boolean(member.is_active),
        'aria-label': `Activar o desactivar cuenta ${member.username}`,
        onChange: async (e) => {
          const nextActive = Boolean(e.target.checked);
          activeSwitch.disabled = true;
          statusPill.className = nextActive ? 'pill pill-ok' : 'pill pill-neutral';
          statusPill.textContent = nextActive ? 'Activa' : 'Desactivada';
          try {
            const updated = await staffService.updateStaffMember({
              userId: member.id,
              fullName: member.full_name || member.username,
              role: member.role,
              isActive: nextActive,
            });
            list = list.map((m) => (m.id === updated.id ? updated : m));
            onStaffChanged(list);
            updateKpis();
            showToast(
              `Cuenta @${updated.username} ${nextActive ? 'activada' : 'desactivada'}.`,
              'success'
            );
          } catch (err) {
            activeSwitch.checked = !nextActive;
            statusPill.className = !nextActive ? 'pill pill-ok' : 'pill pill-neutral';
            statusPill.textContent = !nextActive ? 'Activa' : 'Desactivada';
            showToast(normalizeError(err).message, 'error');
          } finally {
            activeSwitch.disabled = false;
          }
        },
      });

      tableBody.appendChild(
        el(
          'tr',
          {},
          el(
            'td',
            {},
            el('div', { style: { fontWeight: 'var(--fw-bold)' }, text: member.full_name || member.username }),
            el('div', { className: 't-caption', text: `@${member.username}` })
          ),
          el(
            'td',
            {},
            el('span', {
              className: getRolePillClass(member.role),
              text: ROLE_LABELS[member.role] || member.role,
            })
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
                activeSwitch,
                el('span', { className: 'switch__track' }, el('span', { className: 'switch__thumb' }))
              ),
              statusPill
            )
          ),
          el(
            'td',
            { className: 'tbl__num' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => openEditStaffModal(member),
              },
              createIcon('key', { size: 14 }),
              el('span', { text: 'Editar / Clave' })
            )
          )
        )
      );
    }
  }

  const toggleCreateBtn = el('button', {
    type: 'button',
    className: 'btn btn-primary',
    onClick: () => {
      showCreateForm = !showCreateForm;
      if (showCreateForm) buildCreateForm();
      formHost.hidden = !showCreateForm;
      syncToggleBtn();
    },
  });

  function syncToggleBtn() {
    toggleCreateBtn.replaceChildren(
      createIcon(showCreateForm ? 'x' : 'plus', { size: 16 }),
      el('span', { text: showCreateForm ? 'Cerrar formulario' : 'Agregar colaborador' })
    );
  }

  syncToggleBtn();
  renderTable();

  return el(
    'section',
    { style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' } },
    el(
      'header',
      { className: 'ad-head' },
      el(
        'div',
        {},
        el('h1', { className: 'ad-head__title', text: 'Equipo' }),
        el('p', {
          className: 'ad-head__sub',
          text: 'Cuentas independientes por rol operativo con acceso restringido a su panel',
        })
      ),
      toggleCreateBtn
    ),
    el(
      'div',
      { className: 'kpi-grid-3', 'aria-label': 'Resumen de equipo' },
      el('div', { className: 'kpi' }, el('span', { className: 'kpi__label', text: 'Total equipo' }), totalKpiVal),
      el('div', { className: 'kpi' }, el('span', { className: 'kpi__label', text: 'Cuentas activas' }), activeKpiVal),
      el('div', { className: 'kpi' }, el('span', { className: 'kpi__label', text: 'Desactivadas' }), inactiveKpiVal)
    ),
    formHost,
    el(
      'section',
      { className: 'tbl-card' },
      el(
        'div',
        { className: 'tbl-toolbar' },
        el('h2', { className: 'card-h__title', text: 'Personal operativo' }),
        countLabel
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
            el('th', { text: 'Colaborador' }),
            el('th', { text: 'Rol' }),
            el('th', { text: 'Estado' }),
            el('th', { className: 'tbl__num', text: 'Acciones' })
          )
        ),
        tableBody
      )
    )
  );
}
