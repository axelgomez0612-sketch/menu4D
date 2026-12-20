/**
 * =============================================================================
 * MENU3D · CONSTRUCTORES DOM SEGUROS (ANTI-XSS)
 * Capa: Utilidades (src/utils/dom.js)
 *
 * Crea elementos HTML y SVG de forma declarativa asignando texto exclusivamente
 * mediante `textContent` o nodos de texto. Prohíbe el uso de `innerHTML` con
 * contenido dinámico proveniente de la base de datos o de la URL.
 * =============================================================================
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Crea un elemento HTML de forma segura.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, any>} [props]
 * @param {...(Node | string | number | null | undefined | false)} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);

  if (props && typeof props === 'object') {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;

      if (key === 'className' || key === 'class') {
        node.className = String(value);
      } else if (key === 'text') {
        node.textContent = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dKey, dVal] of Object.entries(value)) {
          if (dVal !== undefined && dVal !== null) {
            node.dataset[dKey] = String(dVal);
          }
        }
      } else if (key === 'style' && typeof value === 'object') {
        for (const [sKey, sVal] of Object.entries(value)) {
          if (sVal !== undefined && sVal !== null) {
            const kebabKey = sKey.startsWith('--')
              ? sKey
              : sKey.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            node.style.setProperty(kebabKey, String(sVal));
          }
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        const eventName = key.slice(2).toLowerCase();
        node.addEventListener(eventName, value);
      } else if (
        key in node &&
        (typeof value === 'boolean' || key === 'value' || key === 'checked' || key === 'disabled')
      ) {
        node[key] = value;
      } else {
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }

  appendChildren(node, children);
  return node;
}

/**
 * Crea un elemento SVG con su namespace correspondiente.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...(Node | null | undefined | false)} children
 * @returns {SVGElement}
 */
export function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null && value !== false) {
      node.setAttribute(key, String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Vacía un contenedor DOM de forma segura.
 * @param {Element} container
 */
export function clearNode(container) {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

/**
 * Atrapa el foco de teclado dentro de un contenedor modal o bottom-sheet.
 * @param {HTMLElement} container
 * @returns {() => void} Función para desactivar el trap
 */
export function trapFocus(container) {
  const focusableSelector =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function handleKeyDown(e) {
    if (e.key !== 'Tab') return;
    const focusables = Array.from(container.querySelectorAll(focusableSelector));
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  container.addEventListener('keydown', handleKeyDown);
  return () => container.removeEventListener('keydown', handleKeyDown);
}

let activeBodyScrollLocks = 0;

/**
 * Bloquea estrictamente el scroll del documento de fondo mientras haya
 * al menos un modal, hoja inferior o visor 3D abierto.
 */
export function lockBodyScroll() {
  if (typeof document === 'undefined') return;
  activeBodyScrollLocks += 1;
  document.documentElement.classList.add('modal-open');
  document.body.classList.add('modal-open');
}

/**
 * Libera un bloqueo de scroll de fondo (solo quita `modal-open` cuando
 * todos los modales activos se hayan cerrado).
 */
export function unlockBodyScroll() {
  if (typeof document === 'undefined') return;
  activeBodyScrollLocks = Math.max(0, activeBodyScrollLocks - 1);
  if (activeBodyScrollLocks === 0) {
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
  }
}

