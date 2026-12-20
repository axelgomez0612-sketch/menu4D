/**
 * =============================================================================
 * MENU3D · ENRUTADOR SPA DEL CLIENTE CON GUARDIA RBAC ESTRICTA Y CARGA LAZY
 * Capa: Presentación (src/router.js)
 *
 * - Carga cada vista bajo demanda (`import()`) para arranque instantáneo.
 * - Verifica sesión y estado `is_active` en servidor ANTES de renderizar
 *   cualquier ruta protegida (cero flash de contenido).
 * =============================================================================
 */

import { showToast } from './components/ui/Toast.js';
import { authService } from './services/auth.service.js';
import { clearNode } from './utils/dom.js';

export function createRouter(appContainer) {
  let activeCleanup = null;
  let routeToken = 0;

  function replaceUrlAndResolve(targetPath) {
    if (window.location.pathname + window.location.search !== targetPath) {
      window.history.replaceState({}, '', targetPath);
    }
    resolveCurrentRoute();
  }

  async function resolveCurrentRoute() {
    const currentToken = ++routeToken;

    if (typeof activeCleanup === 'function') {
      try {
        activeCleanup();
      } catch {
        // Ignora errores de limpieza
      }
      activeCleanup = null;
    }

    const url = new URL(window.location.href);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const slugParam = url.searchParams.get('r');
    const tableParam = url.searchParams.get('mesa');

    // Pantalla de acceso
    if (pathname === '/login' || (pathname === '/' && !slugParam)) {
      const { renderLoginView } = await import('./views/LoginView.js');
      if (currentToken !== routeToken) return;
      activeCleanup = await renderLoginView({
        container: appContainer,
        navigate,
      });
      return;
    }

    // Guardia estricta ANTES de renderizar cualquier ruta protegida (cero flash)
    if (authService.isProtectedRoute(pathname)) {
      clearNode(appContainer);

      let context = null;
      try {
        context = await authService.getCurrentUserContext({ forceRefresh: true });
      } catch (err) {
        if (currentToken !== routeToken) return;
        await authService.logout().catch(() => {});
        showToast(
          err?.message || 'Tu sesión expiró o la cuenta fue desactivada.',
          'error'
        );
        replaceUrlAndResolve('/login');
        return;
      }

      if (currentToken !== routeToken) return;

      if (!context || !context.role || context.is_active === false) {
        await authService.logout().catch(() => {});
        replaceUrlAndResolve('/login');
        return;
      }

      if (!authService.canRoleAccessRoute(context.role, pathname)) {
        const homeRoute = authService.resolveHomeRouteForContext(context);
        showToast('Redirigiendo a tu panel autorizado.', 'info', 2500);
        replaceUrlAndResolve(homeRoute);
        return;
      }

      if (pathname === '/admin') {
        const { renderRestaurantAdminView } = await import('./views/RestaurantAdminView.js');
        if (currentToken !== routeToken) return;
        activeCleanup = await renderRestaurantAdminView({
          container: appContainer,
          navigate,
          userContext: context,
        });
        return;
      }

      if (pathname === '/salon') {
        const { renderSalonView } = await import('./views/SalonView.js');
        if (currentToken !== routeToken) return;
        activeCleanup = await renderSalonView({
          container: appContainer,
          navigate,
          userContext: context,
        });
        return;
      }

      if (pathname === '/pedidos-casa') {
        const { renderHomeOrdersView } = await import('./views/HomeOrdersView.js');
        if (currentToken !== routeToken) return;
        activeCleanup = await renderHomeOrdersView({
          container: appContainer,
          navigate,
          userContext: context,
        });
        return;
      }

      if (pathname === '/cocina') {
        const { renderKitchenView } = await import('./views/KitchenView.js');
        if (currentToken !== routeToken) return;
        activeCleanup = await renderKitchenView({
          container: appContainer,
          navigate,
          userContext: context,
        });
        return;
      }

      if (pathname === '/superadmin') {
        const { renderSuperAdminView } = await import('./views/SuperAdminView.js');
        if (currentToken !== routeToken) return;
        activeCleanup = await renderSuperAdminView({
          container: appContainer,
          navigate,
          userContext: context,
        });
        return;
      }
    }

    // Carta pública del comensal (`/?r=slug` y opcional `&mesa=N`)
    const { renderPublicMenuView } = await import('./views/PublicMenuView.js');
    if (currentToken !== routeToken) return;
    activeCleanup = await renderPublicMenuView({
      container: appContainer,
      slugParam,
      tableParam,
      navigate,
    });
  }

  function navigate(targetPath) {
    if (window.location.pathname + window.location.search === targetPath) {
      return;
    }
    window.history.pushState({}, '', targetPath);
    resolveCurrentRoute();
  }

  window.addEventListener('popstate', () => {
    resolveCurrentRoute();
  });

  return {
    start: resolveCurrentRoute,
    navigate,
  };
}
