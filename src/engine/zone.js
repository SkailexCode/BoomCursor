/**
 * BoomCursor — engine/zone.js
 * -------------------------------------------------------------
 * L'arène circulaire qui se referme. Deux temps :
 *
 *  1. Phases classiques : le rayon sûr suit les keyframes
 *     (config.zoneKeyframes) par paliers, centre fixe (0,0).
 *  2. Fin de partie mobile (zoneEndgame, façon Fortnite) :
 *     quand le rayon classique devient petit, le cercle se
 *     DÉPLACE en continu vers un nouveau centre (2-3 fois,
 *     poursuite du pointillé), puis se referme jusqu'à 0.
 *
 * Le centre courant (x, y) et la cible (targetX, targetY,
 * targetRadius) sont la source unique : collisions, bots,
 * spawns et rendu lisent TOUJOURS ces coordonnées (jamais
 * l'origine fixe). En multijoueur, l'état est calculé côté
 * serveur et diffusé par les snapshots ; le client interpole
 * via les mêmes champs (voir game.netApply).
 *
 * La zone possède son horloge propre (`this.time`, phases
 * classiques) : l'événement « Zone accélérée » l'avance plus
 * vite sans décaler le temps de jeu ni les autres systèmes.
 * Les phases mobiles/finale, elles, battent au temps réel.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, easeInOut, inv01, lerp, makeRng } from '../utils/math.js';

export class Zone {
  /**
   * @param {object} cfg configuration complète (CONFIG)
   * @param {Function} [rng] générateur (rebindé au départ de chaque
   *   partie, comme les autres systèmes : `zone.rng = game.rng`)
   */
  constructor(cfg = CONFIG, rng = null) {
    this.cfg = cfg;
    this.end = cfg.zoneEndgame || null;
    this.keyframes = cfg.zoneKeyframes;
    this.rng = rng || makeRng((Math.random() * 0xffffffff) >>> 0);
    this.reset();
  }

  reset() {
    this.time = 0; // horloge propre (phases classiques uniquement)
    this.rate = 1;
    this.rateTimer = 0;
    this.x = 0; // centre courant
    this.y = 0;
    this.radius = this.cfg.arena.startRadius;
    this.targetX = 0; // prochaine zone sûre (pointillés)
    this.targetY = 0;
    this.targetRadius = this.radius;
    this.prevRadius = this.radius;
    this.prevX = this.x;
    this.prevY = this.y;
    this.shrinking = false;
    this.shrinkSpeed = 0;
    this.nextShrinkIn = 0;
    this.phase = 0;
    this.state = 'classic'; // classic | mobile-warn | mobile-move | final | closed
    this.stateTime = 0;
    this.phaseLeft = 0;
    this.movesDone = 0;
    this._from = { x: 0, y: 0, r: this.radius };
  }

  /** Rayon sûr (phases classiques) à un instant de l'horloge de zone. */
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

  /** Accélère temporairement la fermeture classique (événement d'arène). */
  setRate(rate, duration) {
    this.rate = Math.max(1, rate);
    this.rateTimer = Math.max(0, duration);
  }

  get moving() {
    return this.state === 'mobile-move';
  }

  get mobile() {
    return this.state === 'mobile-warn' || this.state === 'mobile-move';
  }

  /**
   * Point d'ancrage des apparitions (dynamites, bonus) : en phase
   * mobile, un point de la trajectoire centre → cible ; sinon le
   * centre courant. `u` ∈ [0,1] choisit la position sur le trajet.
   */
  spawnAnchor(u = 0.5) {
    if (this.mobile) {
      const t = clamp(u, 0, 1);
      return {
        x: lerp(this.x, this.targetX, t),
        y: lerp(this.y, this.targetY, t),
        r: lerp(this.radius, this.targetRadius, t),
      };
    }
    return { x: this.x, y: this.y, r: this.radius };
  }

  /** Choisit la destination du prochain déplacement (dans la carte). */
  _pickTarget() {
    const eg = this.end;
    const R = Math.max(eg.finalRadius ?? 0, this.radius * (eg.moveRadiusFactor ?? 0.88));
    const maxCenter = Math.max(
      0,
      (this.cfg.arena.worldRadius || 700) - R - (eg.boundsMargin ?? 40),
    );
    const minDist = eg.targetDistanceMin ?? 260;
    let best = { x: this.x, y: this.y };
    for (let i = 0; i < 10; i++) {
      const a = this.rng() * TAU;
      const d = this.rng.range(minDist, eg.targetDistanceMax ?? 460);
      let nx = this.x + Math.cos(a) * d;
      let ny = this.y + Math.sin(a) * d;
      const len = Math.hypot(nx, ny);
      if (len > maxCenter && len > 0) {
        nx *= maxCenter / len;
        ny *= maxCenter / len;
      }
      best = { x: nx, y: ny };
      if (Math.hypot(nx - this.x, ny - this.y) >= minDist * 0.6) break;
    }
    this.targetX = best.x;
    this.targetY = best.y;
    this.targetRadius = R;
  }

  _enterMobileWarn() {
    this._pickTarget();
    this.state = 'mobile-warn';
    this.phaseLeft = this.end.moveWarnDuration ?? 2.5;
    this.stateTime = 0;
    this.phase = this.keyframes.length;
  }

  _enterFinal() {
    this._from = { x: this.x, y: this.y, r: this.radius };
    this.targetX = this.x;
    this.targetY = this.y;
    this.targetRadius = this.end.finalRadius ?? 0;
    this.state = 'final';
    this.stateTime = 0;
    this.phaseLeft = this.end.finalDuration ?? 10;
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

    this.prevRadius = this.radius;
    this.prevX = this.x;
    this.prevY = this.y;
    const eg = this.end;

    if (this.state === 'classic') {
      this.time += dt * this.rate;
      this.radius = Math.max(this.cfg.arena.minRadius, this.radiusAt(this.time));

      const next = this.keyframes.find((k) => k.t > this.time && k.r < this.radius - 0.5);
      this.nextShrinkIn = next ? Math.max(0, next.t - this.time) : 0;
      this.phase = this.keyframes.filter((k) => k.t <= this.time).length;

      // Bascule en fin de partie mobile dès que le cercle est petit.
      if (eg?.enable && this.radius <= (eg.mobileStartRadius ?? 170) + 0.5) {
        this._enterMobileWarn();
      }
    } else if (this.state === 'mobile-warn') {
      // Pause ciblée : la prochaine zone sûre (pointillés) est affichée.
      this.phaseLeft -= dt;
      this.nextShrinkIn = Math.max(0, this.phaseLeft);
      if (this.phaseLeft <= 0) {
        this.state = 'mobile-move';
        this.stateTime = 0;
        this._from = { x: this.x, y: this.y, r: this.radius };
        this.nextShrinkIn = 0;
      }
    } else if (this.state === 'mobile-move') {
      // Déplacement continu A → B (centre + léger rétrécissement).
      this.stateTime += dt;
      const dur = Math.max(0.1, eg.moveDuration ?? 8);
      const p = easeInOut(clamp(this.stateTime / dur, 0, 1));
      this.x = lerp(this._from.x, this.targetX, p);
      this.y = lerp(this._from.y, this.targetY, p);
      this.radius = Math.max(eg.finalRadius ?? 0, lerp(this._from.r, this.targetRadius, p));
      this.nextShrinkIn = 0;
      if (this.stateTime >= dur) {
        this.x = this.targetX;
        this.y = this.targetY;
        this.radius = this.targetRadius;
        this.movesDone++;
        if (this.movesDone >= (eg.moves ?? 3)) this._enterFinal();
        else this._enterMobileWarn();
      }
    } else if (this.state === 'final') {
      // Fermeture complète : l'effondrement s'accélère jusqu'à finalRadius.
      this.stateTime += dt;
      const dur = Math.max(0.1, eg.finalDuration ?? 10);
      const p = clamp(this.stateTime / dur, 0, 1);
      this.radius = Math.max(eg.finalRadius ?? 0, lerp(this._from.r, this.targetRadius, p * p));
      this.nextShrinkIn = Math.max(0, dur - this.stateTime);
      this.phaseLeft = this.nextShrinkIn;
      if (p >= 1) {
        this.state = 'closed';
        this.radius = this.targetRadius;
        this.nextShrinkIn = 0;
        this.phaseLeft = 0;
      }
    }
    // 'closed' : rayon final (0) — plus rien n'est sûr.

    this.shrinkSpeed = dt > 0 ? (this.prevRadius - this.radius) / dt : 0;
    this.shrinking = this.shrinkSpeed > 6 || this.state === 'mobile-move';
  }

  /** Progression globale (0 → 1), continue des phases classiques à la fermeture. */
  get progress() {
    const start = this.cfg.arena.startRadius;
    const minR = this.cfg.arena.minRadius;
    if (this.state === 'classic' || !this.end?.enable) {
      return inv01(this.radius, start, minR);
    }
    const base = inv01(this.end.mobileStartRadius ?? 170, start, minR);
    const span = Math.max(1, this.end.mobileStartRadius ?? 170);
    return clamp(base + (1 - base) * (1 - this.radius / span), 0, 1);
  }

  isOutside(x, y, tolerance = 0) {
    return Math.hypot(x - this.x, y - this.y) > this.radius - tolerance;
  }

  /** Distance signée au bord depuis le centre courant (négatif = dehors). */
  edgeDistance(x, y) {
    return this.radius - Math.hypot(x - this.x, y - this.y);
  }

  get hudLabel() {
    return `${Math.round(clamp(this.progress, 0, 1) * 100)}%`;
  }
}
