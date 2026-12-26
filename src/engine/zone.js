/**
 * BoomCursor — engine/zone.js
 * -------------------------------------------------------------
 * L'arène circulaire qui se referme. Le rayon sûr est décrit par
 * des keyframes (voir config.zoneKeyframes) interpolées avec un
 * adoucissement : la fermeture est lisible mais de plus en plus
 * rapide.
 *
 * La zone possède son propre horloge (`this.t`) : l'événement
 * « Zone accélérée » la fait avancer plus vite sans décaler le
 * temps de jeu ni les autres systèmes.
 */

import { CONFIG } from '../config.js';
import { clamp, easeInOut, inv01 } from '../utils/math.js';

export class Zone {
  constructor(cfg = CONFIG) {
    this.cfg = cfg;
    this.keyframes = cfg.zoneKeyframes;
    this.reset();
  }

  reset() {
    this.time = 0; // horloge propre de la zone
    this.rate = 1;
    this.rateTimer = 0;
    this.radius = this.cfg.arena.startRadius;
    this.prevRadius = this.radius;
    this.shrinking = false;
    this.shrinkSpeed = 0;
    this.nextShrinkIn = 0;
    this.phase = 0;
  }

  /** Rayon sûr à un instant de l'horloge de zone. */
  radiusAt(time) {
    const kf = this.keyframes;
    if (time <= kf[0].t) return kf[0].r;
    for (let i = 0; i < kf.length - 1; i++) {
      const a = kf[i];
      const b = kf[i + 1];
      if (time >= a.t && time < b.t) {
        const p = inv01(time, a.t, b.t);
        return a.r + (b.r - a.r) * easeInOut(p);
      }
    }
    return kf[kf.length - 1].r;
  }

  /** Accélère temporairement la fermeture (événement d'arène). */
  setRate(rate, duration) {
    this.rate = Math.max(1, rate);
    this.rateTimer = Math.max(0, duration);
  }

  /**
   * @param {number} dt secondes réelles
   */
  update(dt) {
    if (this.rateTimer > 0) {
      this.rateTimer -= dt;
      if (this.rateTimer <= 0) {
        this.rate = 1;
        this.rateTimer = 0;
      }
    }

    this.time += dt * this.rate;
    this.prevRadius = this.radius;
    this.radius = Math.max(this.cfg.arena.minRadius, this.radiusAt(this.time));

    this.shrinkSpeed = dt > 0 ? (this.prevRadius - this.radius) / dt : 0;
    this.shrinking = this.shrinkSpeed > 6;

    const next = this.keyframes.find((k) => k.t > this.time && k.r < this.radius - 0.5);
    this.nextShrinkIn = next ? Math.max(0, next.t - this.time) : 0;
    this.phase = this.keyframes.filter((k) => k.t <= this.time).length;
  }

  /** Progression globale (0 → 1). */
  get progress() {
    return inv01(this.radius, this.cfg.arena.startRadius, this.cfg.arena.minRadius);
  }

  isOutside(x, y, tolerance = 0) {
    return Math.hypot(x, y) > this.radius - tolerance;
  }

  /** Distance signée au bord (négatif = dehors). */
  edgeDistance(x, y) {
    return this.radius - Math.hypot(x, y);
  }

  get hudLabel() {
    return `${Math.round(clamp(this.progress, 0, 1) * 100)}%`;
  }
}
