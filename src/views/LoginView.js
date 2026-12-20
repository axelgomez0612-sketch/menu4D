/**
 * =============================================================================
 * MENU3D · VISTA DE INICIO DE SESIÓN POR NOMBRE DE USUARIO (ATRIO EDITORIAL)
 * Capa: Presentación / Vistas (src/views/LoginView.js)
 *
 * Seguridad:
 *  - Solicita Nombre de usuario (ej. `axel.naranjo`, `cocina.ferretto`) y
 *    contraseña, normalizando e internamente resolviendo `@menu3d.internal`.
 *  - Al entrar a `/login`, cierra cualquier sesión anterior abierta.
 * =============================================================================
 */

import { resetBrandToThemeDefault } from '../components/ui/brand-theme.js';
import { createIcon } from '../components/ui/icons.js';
import { showToast } from '../components/ui/Toast.js';
import { authService } from '../services/auth.service.js';
import { themeService } from '../services/theme.service.js';
import { clearNode, el } from '../utils/dom.js';
import { normalizeError } from '../utils/error-handler.js';

/**
 * @param {{
 *   container: HTMLElement,
 *   navigate: (path: string) => void
 * }} params
 */
export async function renderLoginView({ container, navigate }) {
  themeService.resetToPlatformTheme('Iniciar sesión · Menu4D-CR');
  resetBrandToThemeDefault();
  clearNode(container);

  // Cerramos cualquier sesión previa para exigir credenciales activas
  try {
    window.localStorage?.removeItem('menu3d.auth.token');
    await authService.logout();
  } catch {
    // Ignora si no había sesión previa
  }

  const usernameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: 'ej. axel.naranjo o cocina.ferretto',
    autocomplete: 'username',
    autocapitalize: 'none',
    spellcheck: 'false',
    required: true,
    maxLength: '120',
  });

  const passwordInput = el('input', {
    type: 'password',
    className: 'field__input',
    placeholder: 'Contraseña',
    autocomplete: 'current-password',
    required: true,
  });

  const submitBtn = el(
    'button',
    {
      type: 'submit',
      className: 'btn btn-primary btn-block',
    },
    'Iniciar sesión'
  );

  const formError = el('p', {
    className: 't-caption',
    role: 'alert',
    hidden: true,
    style: { color: 'var(--danger)', margin: '0', fontWeight: '600' },
  });

  const form = el(
    'form',
    {
      className: 'auth-card__form',
      onSubmit: async (e) => {
        e.preventDefault();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verificando credenciales...';
        formError.hidden = true;
        formError.textContent = '';

        try {
          const context = await authService.login(
            usernameInput.value,
            passwordInput.value
          );
          showToast('Sesión iniciada correctamente.', 'success');
          navigate(authService.resolveHomeRouteForContext(context));
        } catch (err) {
          const message = normalizeError(err).message;
          formError.textContent = message;
          formError.hidden = false;
          showToast(message, 'error');
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Iniciar sesión';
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
      el('span', { className: 'field__label', text: 'Contraseña' }),
      passwordInput
    ),
    formError,
    submitBtn
  );

  const screen = el(
    'main',
    { id: 'main-content', className: 'auth-screen panel-enter' },
    el(
      'section',
      { className: 'auth-card' },
      el(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '0.5rem' } },
        el(
          'div',
          { className: 'atrio-brand-mark' },
          el(
            'span',
            { className: 'atrio-brand-mark__box' },
            createIcon('utensils', { size: 14 })
          ),
          el('span', { className: 'atrio-brand-mark__name display', text: 'Menu4D-CR' })
        ),
        el('h1', {
          className: 'auth-card__title',
          style: { marginTop: '0.5rem' },
          text: 'Acceso operativo',
        }),
        el('p', {
          className: 't-caption',
          text: 'Ingresa con tu nombre de usuario y contraseña asignados para tu rol.',
        })
      ),
      form,
      el('hr', { className: 'hairline' }),
      el(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
          },
        },
        el('span', {
          className: 't-caption',
          text: 'Explorar la carta pública de muestra',
        }),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            onClick: () => navigate('/?r=ferrettos-rest&mesa=4'),
          },
          createIcon('eye', { size: 15 }),
          el('span', { text: 'Ver carta' })
        )
      )
    )
  );

  container.appendChild(screen);
  usernameInput.focus();

  return () => {};
}
