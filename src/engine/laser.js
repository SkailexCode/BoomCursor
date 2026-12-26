/**
 * BoomCursor — engine/laser.js
 * -------------------------------------------------------------
 * Piège laser rotatif : cycle télégraphe (`warning`, ligne fine
 * pointillée) → faisceau actif tournant (`active`) → retour au
 * calme. Piloté par le serveur en multijoueur (même état diffusé
 * à tous via les snapshots), en local en solo.
 */

import { TAU, clamp, lerp } from '../utils/math.js';

/**
 * Le point (x, y) est-il touché par le faisceau qui part de
 * l'émetteur (ox, oy — centre mobile de la zone) dans la
 * direction `angle` jusqu'à `length` ?
 * Collision « pointe » : distance du point au segment ≤ halfWidth.
 */
export function laserHit(x, y, angle, length, halfWidth, ox = 0, oy = 0) {
  const ex = Math.cos(angle) * length;
  const ey = Math.sin(angle) * length;
  const len2 = ex * ex + ey * ey;
  if (len2 < 0.001) return false;
  // Émetteur décalé : la zone mobile ancre le laser sur son centre courant.
  const rx = x - ox;
  const ry = y - oy;
  let t = (rx * ex + ry * ey) / len2;
  t = clamp(t, 0, 1);
  const px = ex * t;
  const py = ey * t;
  return Math.hypot(rx - px, ry - py) <= halfWidth;
}

export class LaserSystem {
  constructor(rng, cfg) {
    this.cfg = cfg?.laser || {};
    this.arena = cfg?.arena || {};
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.phase = 'idle'; // idle | warning | active
    this.angle = 0;
    this.dir = 1;
    this.speed = 0; // rad/s (module), sens porté par dir
    this.phaseLeft = 0;
    this.nextIn = this.cfg.firstAt ?? 22;
  }

  get active() {
    return this.phase === 'active';
  }

  get warning() {
    return this.phase === 'warning';
  }

  #progress(time) {
    const max = this.arena.maxDuration || 182;
    return clamp((time || 0) / max, 0, 1);
  }

  #speedAt(time) {
    return lerp(this.cfg.speedFrom ?? 0.5, this.cfg.speedTo ?? 1.05, this.#progress(time));
  }

  /**
   * @param {number} dt
   * @param {{time:number, events?:Array}} ctx
   */
  update(dt, ctx) {
    if (!(dt > 0)) return;
    const cfg = this.cfg;
    const time = ctx?.time ?? 0;

    if (this.phase === 'idle') {
      this.nextIn -= dt;
      if (this.nextIn <= 0) {
        this.phase = 'warning';
        this.phaseLeft = cfg.warnDuration ?? 1.8;
        this.dir = this.rng() < 0.5 ? -1 : 1;
        this.angle = this.rng() * TAU;
        this.speed = this.#speedAt(time);
        ctx?.events?.push({ type: 'laser-warning', angle: this.angle, dir: this.dir });
      }
      return;
    }

    if (this.phase === 'warning') {
      this.phaseLeft -= dt;
      if (this.phaseLeft <= 0) {
        this.phase = 'active';
        this.phaseLeft = cfg.activeDuration ?? 6.5;
      }
      return;
    }

    // Phase active : rotation régulière, légèrement croissante
    // au fil de la partie.
    this.speed = this.#speedAt(time);
    this.angle = (this.angle + this.dir * this.speed * dt) % TAU;
    if (this.angle < 0) this.angle += TAU;
    this.phaseLeft -= dt;
    if (this.phaseLeft <= 0) {
      this.phase = 'idle';
      const base = lerp(cfg.intervalFrom ?? 30, cfg.intervalTo ?? 22, this.#progress(time));
      this.nextIn = base * (0.85 + this.rng() * 0.3);
    }
  }

  /** État sérialisable (snapshot réseau / rendu). */
  snapshot() {
    return {
      phase: this.phase,
      angle: Math.round(this.angle * 1000) / 1000,
      dir: this.dir,
      speed: Math.round(this.speed * 1000) / 1000,
      left: Math.round(Math.max(0, this.phaseLeft) * 100) / 100,
    };
  }
}
