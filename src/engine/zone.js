/**
 * BoomCursor — engine/zone.js
 * -------------------------------------------------------------
 * L'arène circulaire qui se referme. Le rayon sûr est décrit par
 * des keyframes (voir config.zoneKeyframes) interpolées avec un
 * adoucissement : la fermeture est lisible mais de plus en plus
 * rapide.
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
    this.time = 0;
    this.radius = this.cfg.arena.startRadius;
    this.prevRadius = this.radius;
    this.shrinking = false;
    this.nextShrinkIn = 0;
    this.lastPhase = 0;
  }

  /** Rayon sûr à un instant donné (sans effet de bord). */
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

  update(dt, time) {
    this.time = time;
    this.prevRadius = this.radius;
    this.radius = Math.max(this.cfg.arena.minRadius, this.radiusAt(time));

    // Vitesse de fermeture (px/s) pour le HUD / les effets.
    this.shrinkSpeed = dt > 0 ? (this.prevRadius - this.radius) / dt : 0;
    this.shrinking = this.shrinkSpeed > 6;

    // Compte à rebours avant le prochain palier.
    const next = this.keyframes.find((k) => k.t > time && k.r < this.radius - 0.5);
    this.nextShrinkIn = next ? Math.max(0, next.t - time) : 0;

    // Phase courante (0 → keyframes.length) : sert aux annonces.
    this.phase = this.keyframes.filter((k) => k.t <= time).length;
  }

  /** Progression globale de la partie (0 → 1). */
  get progress() {
    return inv01(this.radius, this.cfg.arena.startRadius, this.cfg.arena.minRadius);
  }

  /**
   * Un point est-il dehors ?
   * `tolerance` permet une petite marge de grâce (0 par défaut : mort nette).
   */
  isOutside(x, y, tolerance = 0) {
    return Math.hypot(x, y) > this.radius - tolerance;
  }

  /** Distance signée au bord (négatif = dehors). */
  edgeDistance(x, y) {
    return this.radius - Math.hypot(x, y);
  }

  /** Message court pour le HUD. */
  get hudLabel() {
    const p = Math.round(clamp(this.progress, 0, 1) * 100);
    return `${p}%`;
  }
}
