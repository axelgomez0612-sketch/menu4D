/**
 * =============================================================================
 * MENU3D · PREVISUALIZADOR 3D MULTI-ÁNGULO ESTILO CARTEAR
 * Capa: Presentación / Componentes (src/components/menu/Dish360Stage.js)
 *
 * Replica el diseño minimalista CarteAR (#F3F6F3, insignia "EXPLORA EN 3D" con
 * ícono de cubo sin recortes y dock inferior flotante con "Frente", "Arriba",
 * "Lado", "Detrás").
 * =============================================================================
 */

import { el, svgEl } from '../../utils/dom.js';

function createRealScaleCubeIcon() {
  return svgEl(
    'svg',
    {
      width: '14',
      height: '14',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('path', {
      d: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z',
    }),
    svgEl('polyline', { points: '3.27 6.96 12 12.01 20.73 6.96' }),
    svgEl('line', { x1: '12', y1: '22.08', x2: '12', y2: '12' })
  );
}

const STAGE_ANGLES = [
  { key: 'front', label: 'Frente', yaw: 0, pitch: 8 },
  { key: 'top', label: 'Arriba', yaw: 0, pitch: 66 },
  { key: 'side', label: 'Lado', yaw: 90, pitch: 8 },
  { key: 'back', label: 'Detrás', yaw: 180, pitch: 8 },
];

export function createDish360Stage({
  dishName = 'Platillo',
  angles,
  initialAngleKey = 'front',
  compact = false,
}) {
  const hasFront = Boolean(angles?.front);
  const hasTop = Boolean(angles?.top);
  const hasSide = Boolean(angles?.side);
  const hasBack = Boolean(angles?.back);
  const supportsFull360Turn = hasFront && (hasSide || hasBack);

  let targetYaw = 0;
  let currentYaw = 0;
  let targetPitch = 8;
  let currentPitch = 8;
  let targetZoom = 1;
  let currentZoom = 1;

  let velocityYaw = 0;
  let isDragging = false;
  let activeAngleKey = 'front';
  let rafId = null;
  let isDestroyed = false;

  if (initialAngleKey === 'top' && hasTop) {
    targetPitch = 66;
    currentPitch = 66;
    activeAngleKey = 'top';
  } else if (initialAngleKey === 'side' && hasSide) {
    targetYaw = 90;
    currentYaw = 90;
    activeAngleKey = 'side';
  } else if (initialAngleKey === 'back' && hasBack) {
    targetYaw = 180;
    currentYaw = 180;
    activeAngleKey = 'back';
  }

  // Insignia superior izquierda "EXPLORA EN 3D" sin recortes
  const scalePill = el(
    'div',
    { className: 'ar-sheet__scale-pill' },
    createRealScaleCubeIcon(),
    el('span', { text: 'EXPLORA EN 3D' })
  );

  const floorShadow = el('div', { className: 'stage360__floor-shadow' });

  const primaryImg = el('img', {
    className: 'stage360__img-main',
    src: angles.front,
    alt: `${dishName} - Vista 3D`,
    draggable: false,
  });

  const secondaryImg = el('img', {
    className: 'stage360__img-secondary',
    src: angles.front,
    alt: '',
    'aria-hidden': 'true',
    draggable: false,
  });

  const turntableGroup = el(
    'div',
    { className: 'stage360__turntable' },
    floorShadow,
    primaryImg,
    secondaryImg
  );

  const angleButtonsMap = new Map();

  function updateAngleButtonsUI() {
    for (const [key, btn] of angleButtonsMap.entries()) {
      const isActive = key === activeAngleKey;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  function selectAngle(key) {
    const def = STAGE_ANGLES.find((d) => d.key === key) || STAGE_ANGLES[0];
    const normCurrent = ((currentYaw % 360) + 360) % 360;
    let delta = def.yaw - normCurrent;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    targetYaw = currentYaw + delta;
    targetPitch = def.pitch;
    velocityYaw = 0;
    activeAngleKey = def.key;
    updateAngleButtonsUI();
  }

  const anglesDock = el(
    'div',
    {
      className: 'ar-sheet__angles-dock',
      role: 'group',
      'aria-label': 'Ángulos de vista 3D del platillo',
    },
    ...STAGE_ANGLES.map((def) => {
      const isActive = def.key === activeAngleKey;
      const btn = el(
        'button',
        {
          type: 'button',
          className: `ar-sheet__angle-btn ${isActive ? 'is-active' : ''}`,
          'aria-pressed': isActive ? 'true' : 'false',
          onClick: (e) => {
            e.stopPropagation();
            selectAngle(def.key);
          },
        },
        def.label
      );
      angleButtonsMap.set(def.key, btn);
      return btn;
    })
  );

  const stageElement = el(
    'div',
    {
      className: `stage360 ${compact ? 'stage360--compact' : ''}`,
      tabIndex: 0,
      role: 'region',
      'aria-label': `Visor 3D interactivo de ${dishName}`,
    },
    scalePill,
    turntableGroup,
    anglesDock
  );

  let currentPrimarySrc = angles.front;

  function resolveViewForAngles(yawDeg, pitchDeg) {
    if (pitchDeg >= 42) {
      return {
        key: 'top',
        src: angles.top || angles.front,
        isTopView: true,
      };
    }

    if (!supportsFull360Turn) {
      return {
        key: 'front',
        src: angles.front,
        localYaw: Math.max(-36, Math.min(36, yawDeg)),
        isTopView: false,
      };
    }

    const normYaw = ((yawDeg % 360) + 360) % 360;
    if (normYaw <= 45 || normYaw >= 315) {
      const localYaw = normYaw >= 315 ? normYaw - 360 : normYaw;
      return {
        key: 'front',
        src: angles.front,
        localYaw: localYaw * 0.65,
        isTopView: false,
      };
    }
    if (normYaw > 45 && normYaw < 135) {
      return {
        key: 'side',
        src: angles.side || angles.front,
        localYaw: (normYaw - 90) * 0.65,
        isTopView: false,
      };
    }
    if (normYaw >= 135 && normYaw <= 225) {
      return {
        key: 'back',
        src: angles.back || angles.side || angles.front,
        localYaw: (normYaw - 180) * 0.65,
        isTopView: false,
      };
    }
    return {
      key: 'side',
      src: angles.side || angles.back || angles.front,
      localYaw: (normYaw - 270) * 0.65,
      isTopView: false,
    };
  }

  let lastPointerX = 0;
  let lastPointerY = 0;

  stageElement.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    stageElement.setPointerCapture(e.pointerId);
    isDragging = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    velocityYaw = 0;
  });

  stageElement.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    const deltaYaw = dx * 0.65;
    targetYaw += deltaYaw;
    velocityYaw = deltaYaw * 0.85;
    targetPitch = Math.max(-12, Math.min(72, targetPitch + dy * 0.35));
  });

  function stopDrag() {
    isDragging = false;
  }

  stageElement.addEventListener('pointerup', stopDrag);
  stageElement.addEventListener('pointercancel', stopDrag);

  function renderFrame() {
    if (isDestroyed) return;

    if (!isDragging && Math.abs(velocityYaw) > 0.05) {
      targetYaw += velocityYaw;
      velocityYaw *= 0.92;
    }

    currentYaw += (targetYaw - currentYaw) * 0.16;
    currentPitch += (targetPitch - currentPitch) * 0.16;
    currentZoom += (targetZoom - currentZoom) * 0.18;

    const viewState = resolveViewForAngles(currentYaw, currentPitch);

    if (viewState.key !== activeAngleKey) {
      activeAngleKey = viewState.key;
      updateAngleButtonsUI();
    }

    if (viewState.src !== currentPrimarySrc) {
      secondaryImg.src = currentPrimarySrc;
      secondaryImg.style.opacity = '0.32';
      currentPrimarySrc = viewState.src;
      primaryImg.src = currentPrimarySrc;
      requestAnimationFrame(() => {
        secondaryImg.style.opacity = '0';
      });
    }

    const localYaw = viewState.localYaw || 0;
    const tiltX = viewState.isTopView
      ? Math.max(0, 66 - currentPitch) * 0.4
      : -currentPitch * 0.32;

    primaryImg.style.transform = `scale(${currentZoom.toFixed(
      3
    )}) perspective(1100px) rotateX(${tiltX.toFixed(
      2
    )}deg) rotateY(${localYaw.toFixed(2)}deg)`;

    rafId = requestAnimationFrame(renderFrame);
  }

  function resetView() {
    selectAngle('front');
  }

  function destroy() {
    isDestroyed = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  rafId = requestAnimationFrame(renderFrame);

  return {
    element: stageElement,
    setAngleKey: selectAngle,
    resetView,
    destroy,
  };
}
