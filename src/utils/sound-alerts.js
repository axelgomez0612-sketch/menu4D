/**
 * =============================================================================
 * MENU4D-CR · ALERTAS SONORAS NATIVAS (WEB AUDIO API · CERO ARCHIVOS EXTERNOS)
 * Capa: Utilidades (src/utils/sound-alerts.js)
 *
 * - Tono A (doble pulso suave): nueva comanda entrante en /salon, /pedidos-casa o /cocina.
 * - Tono B (tono de atención distinto): llamado al mesero o solicitud de cuenta.
 * - Desbloquea el AudioContext en la primera interacción del usuario y guarda
 *   la preferencia (activado/silenciado) en localStorage.
 * =============================================================================
 */

const STORAGE_KEY = 'menu4d.sound.enabled';

let audioCtx = null;
let unlockBound = false;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  return audioCtx;
}

/**
 * Registra un desbloqueo único de AudioContext al primer gesto del usuario.
 */
export function initSoundUnlock() {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;

  const unlock = () => {
    try {
      const ctx = getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      // Ignora si el navegador restringe audio
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

/**
 * Indica si las alertas sonoras están activas (por defecto true).
 * @returns {boolean}
 */
export function isSoundEnabled() {
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

/**
 * Guarda la preferencia de sonido en localStorage y desbloquea AudioContext si se activa.
 * @param {boolean} enabled
 * @returns {boolean}
 */
export function setSoundEnabled(enabled) {
  const next = Boolean(enabled);
  try {
    window.localStorage?.setItem(STORAGE_KEY, String(next));
  } catch {
    // Ignora límites de almacenamiento
  }
  if (next) {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }
  return next;
}

function playTonePulse(ctx, { frequency, startTime, duration, volume = 0.14, type = 'sine' }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(volume, startTime + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

/**
 * Tono A: doble pulso suave y limpio para nueva comanda entrante.
 */
export function playNewOrderAlert() {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime + 0.02;
    playTonePulse(ctx, { frequency: 587.33, startTime: now, duration: 0.14, volume: 0.14, type: 'sine' });
    playTonePulse(ctx, { frequency: 880.0, startTime: now + 0.16, duration: 0.22, volume: 0.15, type: 'sine' });
  } catch {
    // Ignora si el dispositivo silencia Web Audio
  }
}

/**
 * Tono B: timbre de atención distinguible para llamados al mesero y solicitudes de cuenta.
 */
export function playWaiterAlert() {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime + 0.02;
    playTonePulse(ctx, { frequency: 783.99, startTime: now, duration: 0.11, volume: 0.14, type: 'triangle' });
    playTonePulse(ctx, { frequency: 659.25, startTime: now + 0.13, duration: 0.11, volume: 0.13, type: 'triangle' });
    playTonePulse(ctx, { frequency: 1046.5, startTime: now + 0.26, duration: 0.24, volume: 0.15, type: 'triangle' });
  } catch {
    // Ignora si el dispositivo silencia Web Audio
  }
}
