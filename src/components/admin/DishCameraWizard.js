/**
 * =============================================================================
 * MENU3D · ESCÁNER 360° DE PLATILLOS EN VIVO (PANEL 5 · ATRIO)
 * Capa: Presentación / Componentes (src/components/admin/DishCameraWizard.js)
 *
 * Permite escanear platillos en 360° directamente con la cámara o subiendo
 * un video/fotos, construir el modelo 3D/AR sin fondo y previsualizarlo.
 * =============================================================================
 */

import { getCurrencySymbol } from '../../services/menu.service.js';
import { productService } from '../../services/product.service.js';
import { buildDish3DFromCapturedPhotos } from '../../utils/auto-3d-builder.js';
import {
  clearNode,
  el,
  lockBodyScroll,
  svgEl,
  unlockBodyScroll,
} from '../../utils/dom.js';
import { normalizeError } from '../../utils/error-handler.js';
import { translateDishDescriptionToEn } from '../../utils/i18n.js';
import { canvasToBlobSafe } from '../../utils/image-converter.js';
import { createDish360Stage } from '../menu/Dish360Stage.js';
import { createIcon } from '../ui/icons.js';
import { showToast } from '../ui/Toast.js';

const ANGLE_STEPS = [
  {
    index: 0,
    degreeLabel: '0° · Frente',
    title: '1. Frente (0°)',
    hint: 'Apunta al platillo de frente como lo recibe el cliente en su mesa.',
  },
  {
    index: 1,
    degreeLabel: 'Cenital · Arriba',
    title: '2. Arriba (Cenital)',
    hint: 'Inclina la cámara mirando el platillo desde arriba.',
  },
  {
    index: 2,
    degreeLabel: '90° · Lado',
    title: '3. Lado (90°)',
    hint: 'Rodea el platillo hacia el costado para captar su altura y volumen.',
  },
  {
    index: 3,
    degreeLabel: '180° · Detrás',
    title: '4. Detrás (180°)',
    hint: 'Rodea la parte trasera del platillo para completar el giro 360°.',
  },
];

const SCAN_SWEEP_ORDER = [
  {
    slotIndex: 0,
    progressTarget: 25,
    prompt: 'Escaneando 0° Frente... Mantén el plato en el centro y comienza a rodearlo lentamente.',
    readout: '0° FRENTE CAPTURANDO...',
  },
  {
    slotIndex: 2,
    progressTarget: 50,
    prompt: 'Escaneando 90° Lado... Continúa girando alrededor del platillo.',
    readout: '90° PERFIL LATERAL...',
  },
  {
    slotIndex: 3,
    progressTarget: 75,
    prompt: 'Escaneando 180° Detrás... Capturando el reverso del platillo.',
    readout: '180° PARTE TRASERA...',
  },
  {
    slotIndex: 1,
    progressTarget: 100,
    prompt: 'Escaneando vista superior (Arriba)... Eleva la cámara sobre el plato para cerrar el 360°.',
    readout: 'VISTA SUPERIOR CENITAL...',
  },
];

/**
 * Extrae automáticamente los 4 cuadros cardinales desde un video 360°.
 * @param {File} videoFile
 * @returns {Promise<Blob[]>}
 */
async function extract360FramesFromVideoFile(videoFile) {
  const objectUrl = URL.createObjectURL(videoFile);
  const tempVideo = document.createElement('video');
  tempVideo.src = objectUrl;
  tempVideo.muted = true;
  tempVideo.playsInline = true;
  tempVideo.crossOrigin = 'anonymous';

  try {
    await new Promise((resolve, reject) => {
      tempVideo.onloadedmetadata = () => resolve();
      tempVideo.onerror = () => reject(new Error('No se pudo leer el video 360°.'));
    });

    const duration = Math.max(0.4, Number(tempVideo.duration) || 4);
    const timeFractions = [
      { slotIndex: 0, time: duration * 0.05 },
      { slotIndex: 2, time: duration * 0.35 },
      { slotIndex: 3, time: duration * 0.65 },
      { slotIndex: 1, time: duration * 0.9 },
    ];

    const extracted = [null, null, null, null];
    const canvas = document.createElement('canvas');
    const size = Math.min(tempVideo.videoWidth || 1024, tempVideo.videoHeight || 1024);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    for (const item of timeFractions) {
      tempVideo.currentTime = Math.min(duration - 0.05, item.time);
      await new Promise((resolve) => {
        tempVideo.onseeked = () => resolve();
      });

      const sx = ((tempVideo.videoWidth || size) - size) / 2;
      const sy = ((tempVideo.videoHeight || size) - size) / 2;
      ctx.drawImage(tempVideo, sx, sy, size, size, 0, 0, size, size);

      const blob = await canvasToBlobSafe(canvas, 'image/jpeg', 0.92);
      extracted[item.slotIndex] = blob;
    }

    return extracted;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Abre el Modal de Escaneo 360° en Vivo del Platillo.
 *
 * @param {{
 *   dishName: string,
 *   initialBlobs?: (Blob | null)[],
 *   confirmButtonLabel?: string,
 *   onConfirmPhotos: (validPhotos: Blob[], isolateRoomBg?: boolean) => Promise<void>
 * }} options
 */
export function openDishPhotosModal({
  dishName,
  initialBlobs = [null, null, null, null],
  confirmButtonLabel = 'Guardar escaneo 360° y convertir a 3D',
  onConfirmPhotos,
}) {
  /** @type {(Blob | null)[]} */
  const capturedBlobs = [...initialBlobs];
  /** @type {(string | null)[]} */
  const previewUrls = capturedBlobs.map((b) => (b ? URL.createObjectURL(b) : null));

  let activeStepIndex = 0;
  let mediaStream = null;
  let currentPreview3DUrl = null;
  let activePreviewStage = null;
  let isolateRoomBg = false;
  let isScanning360 = false;
  let scanIntervalId = null;
  let scanProgressPercent = 0;

  const videoElement = el('video', {
    className: 'camera-stage__video',
    autoplay: true,
    playsinline: true,
    muted: true,
  });

  const scannerBadgeText = el('span', { text: 'ESCÁNER 360° EN VIVO' });
  const scannerBadge = el(
    'div',
    { className: 'scanner-360-badge' },
    el('span', { className: 'scanner-360-badge__dot' }),
    scannerBadgeText
  );

  const scannerReadout = el('div', {
    className: 'scanner-360-Readout',
    text: 'Centra el platillo y pulsa "Iniciar escaneo 360°"',
  });

  const guideRing = el('div', {
    className: 'camera-stage__guide-ring',
    title: 'Centra el platillo dentro del anillo de escaneo 360°',
  });

  // Anillo SVG de progreso 360° construido de forma segura con svgEl
  const RING_CIRCUMFERENCE = 289;
  const progressCircleEl = svgEl('circle', {
    cx: '50',
    cy: '50',
    r: '46',
    fill: 'none',
    stroke: 'var(--camera-scan)',
    'stroke-width': '3.8',
    'stroke-linecap': 'round',
    'stroke-dasharray': String(RING_CIRCUMFERENCE),
    'stroke-dashoffset': String(RING_CIRCUMFERENCE),
    style: 'transition: stroke-dashoffset 0.18s linear;',
  });

  const svgRingEl = svgEl(
    'svg',
    {
      class: 'scanner-360-svg',
      viewBox: '0 0 100 100',
      'aria-hidden': 'true',
    },
    svgEl('circle', {
      cx: '50',
      cy: '50',
      r: '46',
      fill: 'none',
      stroke: 'var(--camera-ring)',
      'stroke-width': '3.2',
    }),
    progressCircleEl
  );

  function setRingProgress(percent) {
    scanProgressPercent = Math.max(0, Math.min(100, percent));
    const offset =
      RING_CIRCUMFERENCE - (scanProgressPercent / 100) * RING_CIRCUMFERENCE;
    progressCircleEl.setAttribute('stroke-dashoffset', String(offset));
  }

  const cameraInstructionText = el('p', {
    className: 'camera-stage__instruction',
    text: 'Rodea el platillo con la cámara (o gira el plato lentamente) tras pulsar "Iniciar escaneo 360°".',
  });

  const cameraStageWrap = el('div', { className: 'camera-stage' });
  const preview3DBox = el('div', { className: 'camera-preview-3d', hidden: true });
  const slotsContainer = el('div', { className: 'angle-slots-grid' });

  function renderScanBtnLabel(text) {
    startScan360Btn.replaceChildren(
      createIcon('rotate-3d', { size: 16 }),
      el('span', { text })
    );
  }

  const startScan360Btn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary',
      onClick: () => {
        if (isScanning360) {
          stopScan360Sweep(false);
        } else {
          startScan360Sweep();
        }
      },
    },
    createIcon('rotate-3d', { size: 16 }),
    el('span', { text: 'Iniciar escaneo 360°' })
  );

  const singleAngleCaptureBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => captureSingleAngleFromVideo(),
    },
    createIcon('camera', { size: 15 }),
    el('span', { text: 'Capturar ángulo puntual' })
  );

  const video360Picker = el('input', {
    type: 'file',
    accept: 'video/*',
    hidden: true,
    onChange: async (e) => {
      const file = e.target.files?.[0];
      video360Picker.value = '';
      if (!file) return;
      try {
        showToast('Procesando video 360° y extrayendo ángulos del platillo...', 'info', 3000);
        scannerReadout.textContent = 'Extrayendo giro 360° del video...';
        const frames = await extract360FramesFromVideoFile(file);
        for (let i = 0; i < 4; i++) {
          if (frames[i]) {
            if (previewUrls[i]) URL.revokeObjectURL(previewUrls[i]);
            capturedBlobs[i] = frames[i];
            previewUrls[i] = URL.createObjectURL(frames[i]);
          }
        }
        setRingProgress(100);
        renderAngleSlots();
        await refreshLive3DPreview(0);
        showToast('Escaneo 360° extraído del video y convertido a 3D.', 'success');
      } catch (err) {
        showToast(normalizeError(err).message, 'error');
      }
    },
  });

  function stopScan360Sweep(completed = false) {
    if (scanIntervalId) {
      clearInterval(scanIntervalId);
      scanIntervalId = null;
    }
    isScanning360 = false;
    guideRing.classList.remove('is-scanning');
    scannerBadge.classList.remove('is-recording');
    renderScanBtnLabel(completed ? 'Repetir escaneo 360°' : 'Iniciar escaneo 360°');
    scannerBadgeText.textContent = completed
      ? 'ESCANEO 360° COMPLETADO (100%)'
      : 'ESCÁNER 360° EN VIVO';
  }

  function stopCamera() {
    stopScan360Sweep(scanProgressPercent >= 100);
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    videoElement.srcObject = null;
  }

  function cleanupModal() {
    stopCamera();
    if (activePreviewStage) {
      activePreviewStage.destroy();
      activePreviewStage = null;
    }
    for (const u of previewUrls) {
      if (u) URL.revokeObjectURL(u);
    }
    if (currentPreview3DUrl) {
      URL.revokeObjectURL(currentPreview3DUrl);
    }
    unlockBodyScroll();
    modalBackdrop.remove();
  }

  async function openCameraScanner(stepIdx = activeStepIndex) {
    activeStepIndex = stepIdx;
    cameraStageWrap.hidden = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      scannerReadout.textContent = 'Cámara no disponible · Usa "Subir video 360°" o sube archivos';
      return;
    }

    if (mediaStream) {
      const step = ANGLE_STEPS[activeStepIndex] || ANGLE_STEPS[0];
      scannerReadout.textContent = `Listo para escanear · ${step.degreeLabel}`;
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 1280 },
        },
        audio: false,
      });
      videoElement.srcObject = mediaStream;
      await videoElement.play();
      scannerReadout.textContent = 'Cámara 360° activa · Pulsa "Iniciar escaneo 360°"';
    } catch {
      scannerReadout.textContent = 'Permiso de cámara denegado · Usa "Subir video 360°"';
      showToast(
        'No se pudo abrir la cámara en vivo. Otorga permiso o usa "Subir video 360°".',
        'info'
      );
    }
  }

  async function grabCurrentVideoBlob() {
    if (!mediaStream || videoElement.readyState < 2) return null;

    const canvas = document.createElement('canvas');
    const size = Math.min(
      videoElement.videoWidth || 1024,
      videoElement.videoHeight || 1024
    );
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const sx = ((videoElement.videoWidth || size) - size) / 2;
    const sy = ((videoElement.videoHeight || size) - size) / 2;
    ctx.drawImage(videoElement, sx, sy, size, size, 0, 0, size, size);

    return canvasToBlobSafe(canvas, 'image/jpeg', 0.92);
  }

  async function startScan360Sweep() {
    if (!mediaStream || videoElement.readyState < 2) {
      await openCameraScanner(0);
      if (!mediaStream) return;
    }

    isScanning360 = true;
    setRingProgress(0);
    guideRing.classList.add('is-scanning');
    scannerBadge.classList.add('is-recording');
    renderScanBtnLabel('Detener escaneo 360°');

    let currentTick = 0;
    const totalTicks = 40;
    const capturedCheckpoints = new Set();

    const initialBlob = await grabCurrentVideoBlob();
    if (initialBlob) {
      capturedCheckpoints.add(0);
      if (previewUrls[0]) URL.revokeObjectURL(previewUrls[0]);
      capturedBlobs[0] = initialBlob;
      previewUrls[0] = URL.createObjectURL(initialBlob);
      renderAngleSlots();
    }

    scanIntervalId = setInterval(async () => {
      if (!isScanning360) return;

      currentTick += 1;
      const pct = Math.min(100, Math.round((currentTick / totalTicks) * 100));
      setRingProgress(pct);
      scannerBadgeText.textContent = `ESCANEANDO 360° · ${pct}%`;

      const stageIdx = Math.min(
        SCAN_SWEEP_ORDER.length - 1,
        Math.floor((pct - 1) / 25)
      );
      const currentStage = SCAN_SWEEP_ORDER[stageIdx] || SCAN_SWEEP_ORDER[0];
      cameraInstructionText.textContent = currentStage.prompt;
      scannerReadout.textContent = `${currentStage.readout} (${pct}%)`;

      if (pct >= 35 && !capturedCheckpoints.has(2)) {
        capturedCheckpoints.add(2);
        const blobSide = await grabCurrentVideoBlob();
        if (blobSide) {
          if (previewUrls[2]) URL.revokeObjectURL(previewUrls[2]);
          capturedBlobs[2] = blobSide;
          previewUrls[2] = URL.createObjectURL(blobSide);
          renderAngleSlots();
        }
      } else if (pct >= 65 && !capturedCheckpoints.has(3)) {
        capturedCheckpoints.add(3);
        const blobBack = await grabCurrentVideoBlob();
        if (blobBack) {
          if (previewUrls[3]) URL.revokeObjectURL(previewUrls[3]);
          capturedBlobs[3] = blobBack;
          previewUrls[3] = URL.createObjectURL(blobBack);
          renderAngleSlots();
        }
      } else if (pct >= 95 && !capturedCheckpoints.has(1)) {
        capturedCheckpoints.add(1);
        const blobTop = await grabCurrentVideoBlob();
        if (blobTop) {
          if (previewUrls[1]) URL.revokeObjectURL(previewUrls[1]);
          capturedBlobs[1] = blobTop;
          previewUrls[1] = URL.createObjectURL(blobTop);
          renderAngleSlots();
        }
      }

      if (pct >= 100) {
        stopScan360Sweep(true);
        scannerReadout.textContent = 'Giro 360° completado · Generando modelo 3D sin fondo...';
        cameraInstructionText.textContent =
          'Escaneo 360° completado. Revisa abajo la vista 3D interactiva del platillo.';
        showToast('Escaneo 360° completado. Creando modelo 3D...', 'success');
        await refreshLive3DPreview(0);
        preview3DBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 140);
  }

  async function captureSingleAngleFromVideo() {
    if (!mediaStream || videoElement.readyState < 2) {
      await openCameraScanner(activeStepIndex);
      return;
    }

    const blob = await grabCurrentVideoBlob();
    if (!blob) return;

    await setAnglePhoto(activeStepIndex, blob);

    const capturedCount = capturedBlobs.filter(Boolean).length;
    setRingProgress(Math.round((capturedCount / 4) * 100));

    const nextEmpty = capturedBlobs.findIndex((b) => b === null);
    if (nextEmpty !== -1) {
      activeStepIndex = nextEmpty;
      scannerReadout.textContent = `Ángulo guardado · Siguiente: ${ANGLE_STEPS[nextEmpty].degreeLabel}`;
      showToast(`Capturado. Siguiente ángulo: ${ANGLE_STEPS[nextEmpty].title}`, 'info', 2200);
    } else {
      scannerReadout.textContent = 'Giro 360° completo (4/4 ángulos)';
      showToast('Escaneo 360° completo. Revisa la vista 3D abajo.', 'success');
    }
  }

  let lastUpdatedAngleIndex = 0;

  async function setAnglePhoto(index, blob) {
    if (!blob) return;
    if (previewUrls[index]) {
      URL.revokeObjectURL(previewUrls[index]);
    }
    capturedBlobs[index] = blob;
    previewUrls[index] = URL.createObjectURL(blob);
    lastUpdatedAngleIndex = index;
    const validCount = capturedBlobs.filter(Boolean).length;
    setRingProgress(Math.round((validCount / 4) * 100));
    renderAngleSlots();
    await refreshLive3DPreview(index);
  }

  function getAngleKeyForIndex(angleIdx) {
    switch (angleIdx) {
      case 1:
        return 'top';
      case 2:
        return 'side';
      case 3:
        return 'back';
      case 0:
      default:
        return 'front';
    }
  }

  async function refreshLive3DPreview(focusAngleIndex = lastUpdatedAngleIndex) {
    const validCount = capturedBlobs.filter(Boolean).length;
    if (validCount === 0) {
      if (activePreviewStage) {
        activePreviewStage.destroy();
        activePreviewStage = null;
      }
      preview3DBox.hidden = true;
      clearNode(preview3DBox);
      return;
    }

    try {
      const { previewGlbUrl, anglesDataUrls, diagnostics } =
        await buildDish3DFromCapturedPhotos({
          photos: [...capturedBlobs],
          dishName: dishName || 'Platillo',
          isolateRoomBg,
        });

      if (currentPreview3DUrl) {
        URL.revokeObjectURL(currentPreview3DUrl);
      }
      currentPreview3DUrl = previewGlbUrl;

      if (activePreviewStage) {
        activePreviewStage.destroy();
        activePreviewStage = null;
      }

      clearNode(preview3DBox);
      preview3DBox.hidden = false;

      const stage360 = createDish360Stage({
        dishName: dishName || 'Platillo',
        angles: anglesDataUrls,
        initialAngleKey: getAngleKeyForIndex(focusAngleIndex),
        compact: true,
        showMissingAnglesNotice: true,
      });
      activePreviewStage = stage360;

      const diagnosticsBanner = el(
        'div',
        {
          style: {
            padding: '0.65rem 1rem',
            fontSize: 'var(--fs-13)',
            borderTop: '1px solid var(--border)',
            background: diagnostics.isComplete360 ? 'var(--brand-soft)' : 'var(--surface)',
            color: 'var(--fg)',
          },
        },
        el('strong', {
          text: diagnostics.isComplete360
            ? 'Escaneo 360° completo sin fondo: '
            : 'Detección automática sin fondo: ',
        }),
        el('span', { text: diagnostics.recommendation })
      );

      const stageHolder = el(
        'div',
        { style: { width: '100%', height: '310px', position: 'relative' } },
        stage360.element
      );

      preview3DBox.append(
        el(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.5rem',
              padding: '0.75rem 1rem',
              background: 'var(--surface-2)',
              borderBottom: '1px solid var(--border)',
            },
          },
          el('span', {
            className: 'label',
            text: `RESULTADO DEL ESCANEO 360° SIN FONDO (${validCount}/4 PUNTOS DE GIRO)`,
          })
        ),
        stageHolder,
        diagnosticsBanner
      );
    } catch {
      // Continúa si aún se está procesando
    }
  }

  function renderAngleSlots() {
    clearNode(slotsContainer);

    for (const step of ANGLE_STEPS) {
      const hasPhoto = Boolean(previewUrls[step.index]);

      const filePicker = el('input', {
        type: 'file',
        accept: 'image/*',
        capture: 'environment',
        hidden: true,
        onChange: async (e) => {
          const file = e.target.files?.[0];
          if (file) {
            await setAnglePhoto(step.index, file);
          }
          filePicker.value = '';
        },
      });

      const slotCard = el(
        'div',
        { className: `angle-slot${hasPhoto ? ' is-captured' : ''}` },
        el(
          'div',
          { className: 'angle-slot__header' },
          el('strong', {
            style: { fontSize: 'var(--fs-13)', color: 'var(--fg)' },
            text: step.title,
          }),
          el('span', {
            className: hasPhoto ? 'pill pill-ok' : 'pill pill-neutral',
            text: hasPhoto ? 'Escaneado' : 'Pendiente',
          })
        ),
        hasPhoto
          ? el('img', {
              className: 'angle-slot__img',
              src: previewUrls[step.index],
              alt: step.title,
            })
          : el(
              'div',
              { className: 'angle-slot__placeholder' },
              el('p', { className: 't-caption', text: step.hint })
            ),
        el(
          'div',
          { style: { display: 'flex', gap: 'var(--space-2)', marginTop: 'auto' } },
          filePicker,
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              style: { flex: '1' },
              onClick: () => {
                activeStepIndex = step.index;
                scannerReadout.textContent = `Apuntando a: ${step.degreeLabel}`;
                openCameraScanner(step.index);
              },
            },
            createIcon(hasPhoto ? 'rotate-3d' : 'camera', { size: 14 }),
            el('span', { text: hasPhoto ? 'Re-escanear' : 'Enfocar' })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              title: 'Subir foto desde dispositivo',
              'aria-label': `Subir foto para ${step.title}`,
              onClick: () => filePicker.click(),
            },
            createIcon('upload', { size: 14 })
          )
        )
      );

      slotsContainer.appendChild(slotCard);
    }
  }

  cameraStageWrap.append(
    el(
      'div',
      { className: 'camera-stage__viewport' },
      videoElement,
      scannerBadge,
      guideRing,
      svgRingEl,
      scannerReadout
    ),
    cameraInstructionText,
    el(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'center',
          gap: 'var(--space-2)',
          flexWrap: 'wrap',
        },
      },
      video360Picker,
      startScan360Btn,
      singleAngleCaptureBtn,
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          onClick: () => video360Picker.click(),
        },
        createIcon('video', { size: 15 }),
        el('span', { text: 'Subir video 360°' })
      )
    )
  );

  renderAngleSlots();
  if (capturedBlobs.some(Boolean)) {
    const validCount = capturedBlobs.filter(Boolean).length;
    setRingProgress(Math.round((validCount / 4) * 100));
    refreshLive3DPreview();
  }

  const confirmBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary',
      onClick: async () => {
        const validCount = capturedBlobs.filter(Boolean).length;
        if (validCount === 0) {
          showToast('Realiza el escaneo 360° o sube un video/imagen del platillo primero.', 'error');
          return;
        }
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Procesando escaneo 360° y creando modelo 3D...';
        try {
          stopCamera();
          await onConfirmPhotos([...capturedBlobs], isolateRoomBg);
          cleanupModal();
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
          confirmBtn.disabled = false;
          confirmBtn.textContent = confirmButtonLabel;
        }
      },
    },
    confirmButtonLabel
  );

  const modalBackdrop = el(
    'div',
    {
      className: 'admin-modal-backdrop',
      onClick: (e) => {
        if (e.target === modalBackdrop) cleanupModal();
      },
    },
    el(
      'div',
      {
        className: 'admin-modal',
        style: {
          width: 'min(100%, 960px)',
          maxHeight: '92dvh',
          overflowY: 'auto',
        },
        role: 'dialog',
        'aria-modal': 'true',
      },
      el(
        'div',
        { className: 'admin-modal__header' },
        el(
          'div',
          {},
          el('span', { className: 'label', text: 'ESCÁNER 360° DEL PLATILLO PARA 3D / AR' }),
          el('h3', {
            className: 'display',
            style: { fontSize: 'var(--fs-24)', marginTop: '4px' },
            text: dishName || 'Escaneo 360° del platillo',
          }),
          el('p', {
            className: 't-caption',
            style: { marginTop: '4px' },
            text: 'Rodea el platillo con la cámara para capturar su volumen y convertirlo a 3D sin fondo.',
          })
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'aria-label': 'Cerrar escáner',
            onClick: () => cleanupModal(),
          },
          createIcon('x', { size: 16 })
        )
      ),
      cameraStageWrap,
      slotsContainer,
      preview3DBox,
      el(
        'div',
        { className: 'admin-modal__actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline',
            onClick: () => cleanupModal(),
          },
          'Cancelar'
        ),
        confirmBtn
      )
    )
  );

  lockBodyScroll();
  document.body.appendChild(modalBackdrop);
  openCameraScanner(0);
}

/**
 * Formulario para agregar un platillo nuevo con escaneo 360° opcional.
 * @param {{
 *   restaurant: { id: string, name: string, currency: string },
 *   categories: Array<{ id: string, name: string }>,
 *   onDishCreated: (newDish: any) => void
 * }} props
 * @returns {HTMLElement}
 */
export function createDishCameraWizard({
  restaurant,
  categories,
  onDishCreated,
}) {
  /** @type {(Blob | null)[]} */
  let pendingPhotos = [null, null, null, null];

  const nameInput = el('input', {
    type: 'text',
    className: 'field__input',
    placeholder: 'Ej. Ceviche de corvina',
    required: true,
    maxLength: '120',
  });

  const priceInput = el('input', {
    type: 'number',
    className: 'field__input num',
    step: '0.01',
    min: '0',
    placeholder: '6500',
    required: true,
  });

  const currencySymbol = getCurrencySymbol(restaurant?.currency || 'CRC');

  const categorySelect = el(
    'select',
    { className: 'field__select', required: true },
    ...categories.map((cat) => el('option', { value: cat.id }, cat.name))
  );

  const descriptionInput = el('textarea', {
    className: 'field__textarea',
    placeholder: 'Ingredientes y descripción del platillo...',
    maxLength: '600',
    rows: '2',
  });

  const descriptionEnInput = el('textarea', {
    className: 'field__textarea',
    placeholder: 'English description (optional · auto-translated if left empty)...',
    maxLength: '600',
    rows: '2',
  });

  const autoTranslateNewBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-subtle btn-sm',
      onClick: () => {
        const translated = translateDishDescriptionToEn(descriptionInput.value);
        if (!translated) {
          showToast('Escribe primero la descripción en español.', 'info');
          return;
        }
        descriptionEnInput.value = translated;
      },
    },
    el('span', { text: 'Auto-traducir a EN' })
  );

  const photosBadge = el('span', {
    className: 't-caption',
    text: 'Opcional: guarda ahora o abre la cámara para escanear en 360°.',
  });

  function renderScanTriggerLabel(count) {
    openModalBtn.replaceChildren(
      createIcon('rotate-3d', { size: 15 }),
      el('span', {
        text:
          count > 0
            ? `Escaneo 360° listo (${count}/4) · Repetir`
            : 'Escanear en 360° (Opcional)',
      })
    );
  }

  const openModalBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline',
      onClick: () => {
        openDishPhotosModal({
          dishName: nameInput.value || 'Nuevo platillo',
          initialBlobs: pendingPhotos,
          confirmButtonLabel: 'Adjuntar escaneo 360° al platillo',
          onConfirmPhotos: async (slotPhotos) => {
            pendingPhotos = slotPhotos;
            const validCount = slotPhotos.filter(Boolean).length;
            photosBadge.textContent = `Escaneo 360° listo (${validCount}/4 ángulos) para convertir a 3D al guardar.`;
            renderScanTriggerLabel(validCount);
          },
        });
      },
    },
    createIcon('rotate-3d', { size: 15 }),
    el('span', { text: 'Escanear en 360° (Opcional)' })
  );

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-primary' },
    createIcon('plus', { size: 15 }),
    el('span', { text: 'Guardar platillo' })
  );

  return el(
    'form',
    {
      className: 'card',
      onSubmit: async (e) => {
        e.preventDefault();
        const hasAnyPhoto = pendingPhotos.some(Boolean);
        submitBtn.disabled = true;
        submitBtn.textContent = hasAnyPhoto
          ? 'Guardando y procesando 3D...'
          : 'Guardando platillo...';

        try {
          const created = await productService.createDishFromCamera({
            categoryId: categorySelect.value,
            name: nameInput.value,
            description: descriptionInput.value,
            descriptionEn: descriptionEnInput.value,
            price: priceInput.value,
            photos: pendingPhotos,
            make3D: hasAnyPhoto,
          });

          showToast(
            hasAnyPhoto
              ? `"${created.name}" guardado con su modelo 3D/AR.`
              : `"${created.name}" agregado a la carta.`,
            'success'
          );

          nameInput.value = '';
          priceInput.value = '';
          descriptionInput.value = '';
          descriptionEnInput.value = '';
          pendingPhotos = [null, null, null, null];
          photosBadge.textContent =
            'Opcional: guarda ahora o abre la cámara para escanear en 360°.';
          renderScanTriggerLabel(0);
          onDishCreated(created);
        } catch (err) {
          showToast(normalizeError(err).message, 'error');
        } finally {
          submitBtn.disabled = false;
          submitBtn.replaceChildren(
            createIcon('plus', { size: 15 }),
            el('span', { text: 'Guardar platillo' })
          );
        }
      },
    },
    el(
      'div',
      { className: 'card-h' },
      el('h3', { className: 'card-h__title', text: 'Nuevo platillo' })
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
          text: `Precio (${currencySymbol} ${restaurant?.currency || 'CRC'})`,
        }),
        priceInput
      )
    ),
    el(
      'label',
      { className: 'field' },
      el('span', { className: 'field__label', text: 'Ingredientes y descripción (ES)' }),
      descriptionInput
    ),
    el(
      'div',
      { className: 'field' },
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
          },
        },
        el('span', { className: 'field__label', text: 'Descripción en inglés (EN · opcional)' }),
        autoTranslateNewBtn
      ),
      descriptionEnInput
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
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' } },
        openModalBtn,
        photosBadge
      ),
      submitBtn
    )
  );
}
