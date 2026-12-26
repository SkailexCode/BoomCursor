/**
 * BoomCursor — replay/recorder.js
 * -------------------------------------------------------------
 * Enregistre une partie en données légères (snapshots 20–30 Hz +
 * événements horodatés) pour le lecteur interactif et l'export
 * JSON. 100 % navigateur : aucune donnée n'est envoyée au serveur.
 *
 * La dernière partie terminée reste disponible jusqu'au début de
 * la partie suivante (nettoyée à ce moment-là).
 */

import { CONFIG } from '../config.js';

const REPLAY_VERSION = 1;

export class ReplayRecorder {
  constructor() {
    this.recording = false;
    this.frames = [];
    this.events = [];
    this.meta = null;
    this.lastData = null; // dernière partie terminée (JSON prêt à l'emploi)
  }

  /** Débute une nouvelle partie (archive l'ancienne en `lastData`). */
  begin(mode = 'solo') {
    if (this.frames.length) this.finalize();
    this.frames = [];
    this.events = [];
    this.recording = true;
    this.meta = {
      version: REPLAY_VERSION,
      app: 'BoomCursor',
      mode,
      startedAt: new Date().toISOString(),
      snapshotHz: CONFIG.replay.snapshotHz,
      duration: 0,
      players: [],
    };
  }

  /** Ajoute un snapshot complet de l'état rendu (copies légères). */
  recordFrame(frame) {
    if (!this.recording) return;
    this.frames.push(frame);
    if (this.frames.length > CONFIG.replay.maxSnapshots) this.frames.shift();
    if (!this.meta.players.length && Array.isArray(frame.players)) {
      this.meta.players = frame.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isHuman: !!p.isHuman,
      }));
    }
    this.meta.duration = frame.t || 0;
  }

  /** Ajoute un événement (filtrage scalaire fait par l'émetteur). */
  recordEvent(ev) {
    if (!this.recording) return;
    this.events.push(ev);
    if (this.events.length > 20000) this.events.shift();
  }

  /** Clôture la partie en cours → `lastData` (objet JSON sérialisable). */
  finalize() {
    if (!this.frames.length) {
      this.recording = false;
      return this.lastData;
    }
    const duration = this.frames[this.frames.length - 1].t || 0;
    this.lastData = {
      meta: { ...this.meta, duration },
      duration,
      frames: this.frames,
      events: this.events,
    };
    this.frames = [];
    this.events = [];
    this.recording = false;
    return this.lastData;
  }

  /** La partie courante (en cours/finalisée) est-elle exploitable ? */
  hasData() {
    return !!(this.lastData && this.lastData.frames && this.lastData.frames.length > 2);
  }

  /** Vide tout (nouvelle partie, retour menu prolongé…). */
  clear() {
    this.frames = [];
    this.events = [];
    this.lastData = null;
    this.recording = false;
  }

  toJSON() {
    return this.finalize();
  }
}
