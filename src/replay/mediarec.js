/**
 * BoomCursor — replay/mediarec.js
 * -------------------------------------------------------------
 * Enregistrement vidéo 100 % navigateur de la partie en cours :
 * `canvas.captureStream(60)` + piste audio du jeu
 * (`AudioContext.createMediaStreamDestination`, branchée sur le
 * master de l'AudioEngine) → `MediaRecorder`.
 *
 * Détection de codec par priorité : MP4 → WebM/VP9+opus →
 * WebM/VP8+opus → WebM. Message clair si rien n'est supporté.
 *
 * Les chunks sont conservés dans un buffer circulaire borné en
 * temps (`CONFIG.recording.keepSec`) : l'export « partie
 * complète » et l'export « 15 dernières secondes » partent du
 * même enregistrement, en 1 clic depuis l'écran de fin.
 */

import { CONFIG } from '../config.js';

const MIME_CANDIDATES = [
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

/** Premier mimeType supporté, ou null si l'export est impossible. */
export function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      /* suite de la liste */
    }
  }
  return null;
}

export function mimeExtension(mime) {
  return mime && mime.includes('mp4') ? 'mp4' : 'webm';
}

/** Déclenche le téléchargement d'un blob sous un nom donné. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export class MatchRecorder {
  /**
   * @param {HTMLCanvasElement} canvas canvas de jeu
   * @param {object} audio AudioEngine (fournit streamDestination())
   */
  constructor(canvas, audio) {
    this.canvas = canvas;
    this.audio = audio;
    this.recorder = null;
    this.chunks = []; // { t: ms (performance.now), data: Blob }
    this.startedAt = 0;
    this.mime = null;
    this.running = false;
  }

  /** Export vidéo possible dans ce navigateur ? */
  static isSupported() {
    return pickMimeType() !== null;
  }

  get supported() {
    return this.mime !== null || pickMimeType() !== null;
  }

  /** Démarre l'enregistrement (idempotent, reset le buffer). */
  start() {
    this.stop();
    this.chunks = [];
    const mime = pickMimeType();
    this.mime = mime;
    if (!mime || !this.canvas?.captureStream) {
      this.running = false;
      return false;
    }
    try {
      const fps = CONFIG.recording.fps || 60;
      const stream = this.canvas.captureStream(fps);
      // Piste audio du jeu (si l'AudioEngine est débloqué).
      const dest = this.audio?.streamDestination?.();
      if (dest) {
        for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
      }
      this.recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: CONFIG.recording.maxBitrate || 4500000,
        audioBitsPerSecond: 128000,
      });
      this.startedAt = performance.now();
      this.recorder.ondataavailable = (e) => {
        if (e.data && e.data.size) {
          this.chunks.push({ t: performance.now(), data: e.data });
          this.#prune();
        }
      };
      this.recorder.start(CONFIG.recording.timesliceMs || 400);
      this.running = true;
      return true;
    } catch {
      this.recorder = null;
      this.running = false;
      return false;
    }
  }

  /** Buffer circulaire : on ne garde que les `keepSec` récentes. */
  #prune() {
    const keepMs = (CONFIG.recording.keepSec || 600) * 1000;
    const cutoff = performance.now() - keepMs;
    while (this.chunks.length > 1 && this.chunks[0].t < cutoff) this.chunks.shift();
  }

  /** Arrête l'enregistreur (les chunks restent exportables jusqu'au prochain start). */
  stop() {
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        /* déjà arrêté */
      }
    }
    this.recorder = null;
    this.running = false;
  }

  hasData() {
    return this.chunks.length > 0;
  }

  /**
   * Assemble un blob exportable.
   * @param {{lastSec?: number}} opts lastSec = n dernières secondes
   *   (le tout premier chunk est toujours inclus : il porte
   *   l'en-tête du conteneur, indispensable à la lecture).
   */
  async buildBlob({ lastSec = 0 } = {}) {
    // Laisse arriver le dernier chunk en attente avant d'assembler.
    await new Promise((r) => setTimeout(r, 60));
    if (!this.chunks.length) return null;
    let parts;
    if (lastSec > 0) {
      const cutoff = performance.now() - lastSec * 1000;
      const recent = this.chunks.filter((c) => c.t >= cutoff);
      parts = [
        this.chunks[0].data,
        ...recent.filter((c) => c !== this.chunks[0]).map((c) => c.data),
      ];
    } else {
      parts = this.chunks.map((c) => c.data);
    }
    return new Blob(parts, { type: this.mime || 'video/webm' });
  }
}
