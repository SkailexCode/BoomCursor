/**
 * BoomCursor — engine/zone.js
 * -------------------------------------------------------------
 * Machine de zone autoritaire, partagée par le solo, les replays et
 * le serveur Node. Une phase a toujours deux horloges :
 *
 *   state = classic | half | shift | final | closed
 *   clock = wait | moving | closed
 *
 * `wait` laisse le cercle courant immobile pendant que la prochaine
 * zone est annoncée ; `moving` interpole centre et rayon entre `_from`
 * et la cible. Tous les réglages chiffrés viennent de CONFIG.ZONE_PHASES.
 * Le temps reçu par update() est déjà affecté par timeScale : la Slow
 * Motion ralentit donc les pauses comme les déplacements.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, easeInOut, lerp, makeRng } from '../utils/math.js';

const EPS = 1e-7;

export class Zone {
  constructor(cfg = CONFIG, rng = null) {
    this.cfg = cfg;
    this.phases = cfg.ZONE_PHASES;
    if (!this.phases) throw new Error('CONFIG.ZONE_PHASES est requis');
    this.rng = rng || makeRng((Math.random() * 0xffffffff) >>> 0);
    this.reset();
  }

  reset() {
    const p = this.phases;
    this.time = 0;
    this.rate = 1;
    this.rateTimer = 0;

    this.x = 0;
    this.y = 0;
    this.radius = p.classic.startRadius;
    this.targetX = 0;
    this.targetY = 0;
    this.targetRadius = this.radius;
    this.previous = { x: 0, y: 0, r: this.radius };
    this._from = { x: this.x, y: this.y, r: this.radius };

    this.state = 'classic';
    this.clock = 'wait';
    this.stateTime = 0;
    this.phase = 0;
    this.phaseLeft = p.classic.wait;
    this._phaseDuration = p.classic.wait;
    this.movesDone = 0;
    this.prevRadius = this.radius;
    this.prevX = this.x;
    this.prevY = this.y;
    this.shrinkSpeed = 0;
    this.shrinking = false;
    this.nextShrinkIn = this.phaseLeft;
    // Les valeurs réseau sont invalidées à chaque nouvelle manche.
    this._sx = undefined;
    this._sy = undefined;
    this._sr = undefined;
    this._phaseLeft = undefined;
    this._netInitialized = false;

    this._pickTarget('classic');
    this._applyDebugStartPhase();
    this._syncClock();
  }

  /** Accélère temporairement toutes les horloges de zone. */
  setRate(rate, duration) {
    this.rate = Math.max(1, rate);
    this.rateTimer = Math.max(0, duration);
  }

  /** Option temporaire de test, sans modifier le cycle normal. */
  _applyDebugStartPhase() {
    const debug = this.cfg.DEBUG_START_PHASE;
    if (!debug) return;
    const p = this.phases;
    if (!['half', 'shift', 'final'].includes(debug)) return;

    this.previous = { x: this.x, y: this.y, r: this.radius };
    if (debug === 'half') {
      this.radius = p.classic.endRadius;
      this.state = 'half';
      this.phase = 1;
      this.phaseLeft = p.half.wait;
    } else if (debug === 'shift') {
      this.radius = p.shift.radius;
      this.state = 'shift';
      this.phase = 2;
      this.movesDone = 0;
      this.phaseLeft = this._range(p.shift.waitMin, p.shift.waitMax);
    } else {
      this.radius = p.shift.radius;
      this.state = 'final';
      this.phase = p.shift.count + 2;
      this.movesDone = p.shift.count;
      this.phaseLeft = p.final.wait;
    }
    this.previous = { x: this.x, y: this.y, r: this.radius };
    this.clock = 'wait';
    this.stateTime = 0;
    this._phaseDuration = this.phaseLeft;
    this._pickTarget(this.state);
  }

  _range(min, max) {
    if (typeof this.rng.range === 'function') return this.rng.range(min, max);
    return min + (max - min) * this.rng();
  }

  get moving() {
    return this.clock === 'moving';
  }

  /** Les phases avec une destination sont les phases mobiles. */
  get mobile() {
    return this.state === 'half' || this.state === 'shift';
  }

  get duration() {
    if (this.clock === 'wait') return this._phaseDuration;
    if (this.clock === 'moving') {
      return this.state === 'classic'
        ? this.phases.classic.duration
        : this.state === 'half'
          ? this.phases.half.duration
          : this.state === 'shift'
            ? this.phases.shift.duration
            : this.phases.final.duration;
    }
    return 0;
  }

  _setClock(clock, duration) {
    this.clock = clock;
    this.stateTime = 0;
    this._phaseDuration = Math.max(0, duration);
    this.phaseLeft = this._phaseDuration;
    if (clock === 'moving') this._from = { x: this.x, y: this.y, r: this.radius };
  }

  _enterPhase(state) {
    const p = this.phases;
    this.previous = { x: this.x, y: this.y, r: this.radius };
    this.state = state;
    this.phase++;
    let wait = 0;
    if (state === 'half') wait = p.half.wait;
    else if (state === 'shift') wait = this._range(p.shift.waitMin, p.shift.waitMax);
    else if (state === 'final') wait = p.final.wait;
    this._pickTarget(state);
    this._setClock('wait', wait);
  }

  _beginMoving() {
    const p = this.phases;
    const duration =
      this.state === 'classic'
        ? p.classic.duration
        : this.state === 'half'
          ? p.half.duration
          : this.state === 'shift'
            ? p.shift.duration
            : p.final.duration;
    this._setClock('moving', duration);
  }

  _completeMoving() {
    this.x = this.targetX;
    this.y = this.targetY;
    this.radius = this.targetRadius;
    this.stateTime = this._phaseDuration;
    this.phaseLeft = 0;

    if (this.state === 'classic') {
      this._enterPhase('half');
    } else if (this.state === 'half') {
      this._enterPhase('shift');
    } else if (this.state === 'shift') {
      this.movesDone++;
      if (this.movesDone >= this.phases.shift.count) this._enterPhase('final');
      else this._enterPhase('shift');
    } else if (this.state === 'final') {
      this.previous = { x: this.x, y: this.y, r: this.radius };
      this.state = 'closed';
      this.clock = 'closed';
      this.phase++;
      this.radius = this.phases.final.radius;
      this.targetRadius = this.radius;
      this.phaseLeft = 0;
      this.nextShrinkIn = 0;
    }
  }

  _interpolate(progress) {
    const p = easeInOut(clamp(progress, 0, 1));
    this.x = lerp(this._from.x, this.targetX, p);
    this.y = lerp(this._from.y, this.targetY, p);
    this.radius = Math.max(0, lerp(this._from.r, this.targetRadius, p));
  }

  /**
   * Avance l'horloge de zone. Les transitions sont traitées dans une
   * boucle pour qu'un dt long ne fasse pas perdre de temps.
   */
  update(dt) {
    if (!(dt > 0)) {
      this._syncClock();
      return;
    }
    this.prevRadius = this.radius;
    this.prevX = this.x;
    this.prevY = this.y;

    if (this.rateTimer > 0) {
      this.rateTimer = Math.max(0, this.rateTimer - dt);
      if (this.rateTimer === 0) this.rate = 1;
    }
    let remaining = dt * this.rate;
    this.time += remaining;

    let guard = 0;
    while (remaining > EPS && this.state !== 'closed' && guard++ < 32) {
      if (this.clock === 'wait') {
        const available = Math.max(0, this.phaseLeft);
        if (remaining < available) {
          this.phaseLeft -= remaining;
          this.stateTime += remaining;
          remaining = 0;
        } else {
          remaining -= available;
          this.phaseLeft = 0;
          this._beginMoving();
        }
      } else if (this.clock === 'moving') {
        const available = Math.max(0, this._phaseDuration - this.stateTime);
        if (remaining < available) {
          this.stateTime += remaining;
          this.phaseLeft = Math.max(0, this._phaseDuration - this.stateTime);
          this._interpolate(this._phaseDuration > 0 ? this.stateTime / this._phaseDuration : 1);
          remaining = 0;
        } else {
          remaining -= available;
          this.stateTime = this._phaseDuration;
          this._interpolate(1);
          this._completeMoving();
        }
      } else {
        remaining = 0;
      }
    }
    this._syncClock(dt);
  }

  _syncClock(dt = 0) {
    this.nextShrinkIn = this.clock === 'wait' ? Math.max(0, this.phaseLeft) : 0;
    this.shrinkSpeed = dt > 0 ? (this.prevRadius - this.radius) / dt : 0;
    this.shrinking = this.state !== 'closed' && (this.clock === 'moving' || this.shrinkSpeed > 6);
  }

  /** Progression globale, y compris pendant les déplacements. */
  get progress() {
    const total = this.phases.shift.count + 3;
    if (this.state === 'closed') return 1;
    const duration = this.duration;
    const fraction =
      this.clock === 'moving' && duration > 0 ? clamp(this.stateTime / duration, 0, 1) : 0;
    return clamp((this.phase + fraction) / total, 0, 1);
  }

  get hudLabel() {
    return `${Math.round(this.progress * 100)}%`;
  }

  /**
   * Estimation du cercle futur utilisée par les bots. Pendant wait,
   * la destination est anticipée (sauf final, où le centre ne bouge
   * pas) ; pendant moving, on suit le couloir interpolé.
   */
  futureCircle(ahead = 0) {
    if (this.state === 'closed') return { x: this.x, y: this.y, r: 0 };
    if (this.clock === 'wait') {
      if (ahead <= 0 || this.state === 'final') return { x: this.x, y: this.y, r: this.radius };
      return { x: this.targetX, y: this.targetY, r: this.targetRadius };
    }
    const duration = this.duration;
    const p = duration > 0 ? clamp((this.stateTime + Math.max(0, ahead)) / duration, 0, 1) : 1;
    const e = easeInOut(p);
    return {
      x: lerp(this._from.x, this.targetX, e),
      y: lerp(this._from.y, this.targetY, e),
      r: lerp(this._from.r, this.targetRadius, e),
    };
  }

  /** Compatibilité avec les anciens appels de prévision de rayon. */
  radiusAt(time) {
    return this.futureCircle(Math.max(0, time - this.time)).r;
  }

  /**
   * Ancrage sûr pour les dynamites et bonus. On suit le couloir quand
   * le cercle interpolé tient dans la zone active ; sinon on retombe
   * sur le cercle courant, jamais dans la tempête vide.
   */
  spawnAnchor(u = 0.5) {
    const t = clamp(u, 0, 1);
    const desired = {
      x: lerp(this.x, this.targetX, t),
      y: lerp(this.y, this.targetY, t),
      r: Math.max(0, lerp(this.radius, this.targetRadius, t)),
    };
    const d = Math.hypot(desired.x - this.x, desired.y - this.y);
    if (this.radius > 0 && d + desired.r <= this.radius + EPS) return desired;
    return { x: this.x, y: this.y, r: Math.max(0, this.radius) };
  }

  /** Point de spawn uniforme dans le cercle courant actif. */
  spawnPoint(spawnFactor = this.cfg.arena.spawnRadiusFactor) {
    const usable = Math.max(0, this.radius - Math.min(24, this.radius * 0.08));
    const r = usable * spawnFactor * this._range(0.7, 1);
    const a = this.rng() * TAU;
    return { x: this.x + Math.cos(a) * r, y: this.y + Math.sin(a) * r };
  }

  _worldMargin(kind) {
    return kind === 'classic'
      ? 0
      : kind === 'half'
        ? this.phases.half.boundsMargin
        : this.phases.shift.boundsMargin;
  }

  _insideWorld(x, y, r, margin) {
    return Math.hypot(x, y) + r <= this.cfg.arena.worldRadius - margin + EPS;
  }

  _validTarget(x, y, r, kind, completeShift = true) {
    const p = this.phases;
    const d = Math.hypot(x - this.x, y - this.y);
    if (!this._insideWorld(x, y, r, this._worldMargin(kind))) return false;
    if (kind === 'classic') {
      return d + r + p.classic.containmentMargin <= this.radius + EPS;
    }
    if (kind === 'half') {
      const overlap = p.half.minOverlap;
      return (
        d < this.radius + r - overlap &&
        d > Math.abs(this.radius - r) + overlap &&
        d + r > this.radius + overlap &&
        d + this.radius > r + overlap
      );
    }
    if (kind === 'shift') {
      if (d < p.shift.minDistance * 0.55) return false;
      if (completeShift) return d >= this.radius + r + p.shift.gap - EPS;
      // Repli « fort décalage » si la carte ne permet pas la séparation
      // complète : le centre cible reste hors du cercle actuel.
      return d > this.radius + p.shift.gap && d >= this.radius + r * 0.5;
    }
    return true;
  }

  _pickTarget(kind) {
    const p = this.phases;
    if (kind === 'final') {
      this.targetX = this.x;
      this.targetY = this.y;
      this.targetRadius = p.final.radius;
      return;
    }

    const r =
      kind === 'classic'
        ? Math.min(p.classic.endRadius, Math.max(0, this.radius - p.classic.containmentMargin))
        : p.shift.radius;
    let desired;
    if (kind === 'classic') {
      desired = Math.max(0, this.radius - r - p.classic.containmentMargin) * 0.55;
    } else if (kind === 'half') {
      desired = this.radius * p.half.offsetFactor;
    } else {
      desired = Math.max(
        p.shift.minDistance,
        (this.radius + r) * p.shift.offsetFactor,
        this.radius + r + p.shift.gap,
      );
      desired = Math.min(p.shift.maxDistance, desired);
    }

    const candidates = [];
    const add = (angle, distance) =>
      candidates.push({
        x: this.x + Math.cos(angle) * distance,
        y: this.y + Math.sin(angle) * distance,
      });
    for (let i = 0; i < 36; i++) {
      const a = this.rng() * TAU;
      const d = desired * this._range(0.72, 1.18);
      add(a, d);
    }
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU;
      add(a, desired);
      if (kind === 'shift') add(a, this.radius + r + p.shift.gap);
    }

    const choose = (completeShift) => {
      for (const c of candidates) {
        if (this._validTarget(c.x, c.y, r, kind, completeShift)) {
          this.targetX = c.x;
          this.targetY = c.y;
          this.targetRadius = r;
          return true;
        }
      }
      return false;
    };
    if (choose(kind === 'shift')) return;
    if (kind === 'shift' && choose(false)) return;

    // Dernier repli déterministe : on conserve une cible jouable et on
    // la rapproche du centre si les contraintes sont incompatibles.
    const maxCenter = Math.max(0, this.cfg.arena.worldRadius - r - this._worldMargin(kind));
    const d = Math.hypot(this.x, this.y);
    const scale = d > maxCenter && d > 0 ? maxCenter / d : 1;
    this.targetX = this.x * scale;
    this.targetY = this.y * scale;
    this.targetRadius = r;
  }

  isOutside(x, y, tolerance = 0) {
    // À rayon zéro, même le centre n'est plus une position sûre.
    if (this.state === 'closed' || this.radius <= 0) return true;
    return Math.hypot(x - this.x, y - this.y) > Math.max(0, this.radius - tolerance);
  }

  edgeDistance(x, y) {
    return this.radius - Math.hypot(x - this.x, y - this.y);
  }
}
