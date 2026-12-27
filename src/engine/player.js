/**
 * BoomCursor — engine/player.js
 * -------------------------------------------------------------
 * Le curseur : une seule entité pour le joueur et les bots.
 *
 * Modèle de mouvement (identique pour tous, ce qui rend le jeu
 * "lisible" et les bots crédibles) :
 *
 *   base    = position contrôlée (souris pour l'humain, IA pour les bots)
 *   offset  = dérive cumulée du vent + poussées (force extérieure)
 *   aim     = base + offset          → point réellement visé
 *   pos     = aim lissé              → position jugée / affichée
 *
 * Le vent n'est jamais "avalé" par la souris : le joueur doit
 * physiquement ramener son curseur pour compenser, et les bots font
 * pareil avec une qualité variable.
 *
 * Le Dash (clic gauche) ajoute une impulsion nette sur `base` : il
 * sert à s'extraire d'une AoE ou à bousculer les autres curseurs.
 */

import { CONFIG } from '../config.js';
import { clamp, damp } from '../utils/math.js';

let nextId = 1;

export class Player {
  constructor({
    name,
    isBot = false,
    skin,
    color,
    trail = 'fade',
    form = 'arrow',
    blast = 'classic',
    x = 0,
    y = 0,
  }) {
    this.id = isBot ? `bot-${nextId++}` : 'you';
    this.name = name;
    this.isBot = isBot;
    this.skin = skin || 'orange';
    this.color = color || '#e8590c';
    this.trailStyle = trail;
    this.form = form || 'arrow';
    this.blast = blast || 'classic';

    this.base = { x, y };
    this.offset = { x: 0, y: 0 };
    this.pos = { x, y };
    this.aim = { x, y };
    this.vel = { x: 0, y: 0 };
    this.spawn = { x, y };
    this.lastDir = { x: 1, y: 0 };

    this.alive = true;
    this.deathCause = null;
    this.deathTime = 0;
    this.rank = 0;
    this.killer = null;

    this.trail = [];
    this.trailTimer = 0;
    this.hurtFlash = 0;

    /* --- mécaniques actives --- */
    this.dashCd = 0; // cooldown restant
    this.dashFlash = 0; // animation du dash
    this.dashVector = { x: 1, y: 0 };
    this.overcharge = 0; // s restantes de surcharge
    this.shield = 0; // nb de coups absorbés
    this.pushCd = 0; // anti ping-pong des poussées
    this.invuln = 0; // s d'invulnérabilité post-bouclier
    this.pushedBy = null; // { id, name, until } : crédit de KO au dash
    this.lastNearMiss = 0;
    this.nearMisses = 0;

    /* --- mécaniques souris (src/engine/mechanics.js) --- */
    this.charging = false; // impulsion chargée en cours (maintien clic)
    this.chargeMs = 0; // durée de maintien courante (ms, pilotée par le jeu)
    this.chargeRatio = 0; // 0 → 1, pour l'anneau de charge (rendu)
    this.vortexing = false; // canalisation du vortex en cours
    this.mineCd = 0; // cooldown de pose de mine restant (s)
    this.vortexCd = 0; // cooldown de vortex restant (s)
    this._vortexT = 0; // temps de canalisation courant (s)
    this.grazes = 0; // frôlements francs réussis
    this.slowmoStock = false; // bonus Slow Motion en réserve (1 max)

    /* --- stats --- */
    this.kills = 0;
    this.dodges = 0;

    this.ai = null;
    this.persona = null;
  }

  reset(x = this.spawn.x, y = this.spawn.y) {
    this.base.x = x;
    this.base.y = y;
    this.offset.x = 0;
    this.offset.y = 0;
    this.pos.x = x;
    this.pos.y = y;
    this.aim.x = x;
    this.aim.y = y;
    this.vel.x = 0;
    this.vel.y = 0;
    this.spawn.x = x;
    this.spawn.y = y;
    // Par défaut, un dash part vers l'intérieur : impossible de se
    // suicider sur le mur avant d'avoir bougé la souris.
    const d = Math.hypot(x, y) || 1;
    this.lastDir.x = -x / d;
    this.lastDir.y = -y / d;
    this.alive = true;
    this.deathCause = null;
    this.deathTime = 0;
    this.killer = null;
    this.trail.length = 0;
    this.rank = 0;
    this.hurtFlash = 0;
    this.kills = 0;
    this.dodges = 0;
    this.nearMisses = 0;
    this.lastNearMiss = 0;
    this.dashCd = 0;
    this.dashFlash = 0;
    this.overcharge = 0;
    this.shield = 0;
    this.invuln = 0;
    this.pushedBy = null;
    this.pushCd = 0;
    this.charging = false;
    this.chargeMs = 0;
    this.chargeRatio = 0;
    this.vortexing = false;
    this.mineCd = 0;
    this.vortexCd = 0;
    this._vortexT = 0;
    this.grazes = 0;
    this.slowmoStock = false;
  }

  /* ------------------------------------------------------------ */
  /* Contrôle                                                     */
  /* ------------------------------------------------------------ */

  /** Mode Pointer Lock : on empile les mouvements relatifs. */
  addMouseDelta(dx, dy, sensitivity = 1) {
    this.base.x += dx * sensitivity;
    this.base.y += dy * sensitivity;
  }

  /** Mode repli : le curseur suit directement le pointeur. */
  setBasePosition(x, y) {
    this.base.x = x;
    this.base.y = y;
  }

  /** Dérive imposée par le vent (cumulée dans l'offset). */
  addWind(vx, vy, dt) {
    this.offset.x += vx * dt;
    this.offset.y += vy * dt;
  }

  /** Poussée ponctuelle (onde de choc, explosion, bousculade). */
  /**
   * Poussée (onde de choc, souffle de TNT).
   * Une partie de l'impulsion déplace réellement le curseur (`base`) :
   * c'est ce qui permet de projeter quelqu'un hors de la zone ou dans
   * une TNT. Le reste est un élan visuel qui retombe (`offset`).
   */
  push(dx, dy, strength) {
    const l = Math.hypot(dx, dy) || 1;
    const nx = dx / l;
    const ny = dy / l;
    // Anti ping-pong : une deuxième poussée rapprochée est amortie.
    const resist = this.pushCd > 0 ? 0.42 : 1;
    this.pushCd = 0.55;
    strength *= resist;
    const grounded = strength * 0.55;
    this.base.x += nx * grounded;
    this.base.y += ny * grounded;
    this.offset.x += nx * strength * 0.5;
    this.offset.y += ny * strength * 0.5;
  }

  /**
   * Rappel de la dérive vers zéro : c'est le « recentrage » du curseur.
   */
  decayOffset(rate, dt) {
    const k = damp(rate, dt);
    this.offset.x -= this.offset.x * k;
    this.offset.y -= this.offset.y * k;
  }

  /** Compensation du vent par un bot (qualité `amount` : 0 → 1). */
  compensateWind(amount, dt) {
    this.decayOffset(4.8 * amount, dt);
  }

  /** Déplacement direct du point de contrôle (utilisé par les bots). */
  steerTo(tx, ty, speed, dt) {
    const dx = tx - this.base.x;
    const dy = ty - this.base.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.001) return;
    const step = Math.min(d, speed * dt);
    this.base.x += (dx / d) * step;
    this.base.y += (dy / d) * step;
  }

  /* ------------------------------------------------------------ */
  /* Dash                                                         */
  /* ------------------------------------------------------------ */

  /** Cooldown courant (allégé par la surcharge). */
  get cooldownMax() {
    const f = this.overcharge > 0 ? CONFIG.dash.overchargeFactor : 1;
    return CONFIG.dash.cooldown * f;
  }

  get dashReady() {
    return this.alive && this.dashCd <= 0;
  }

  /** Remplissage 0 → 1 du cooldown, pour l'arc autour du curseur. */
  get dashRatio() {
    const max = this.cooldownMax;
    return clamp(1 - this.dashCd / max, 0, 1);
  }

  /**
   * Déclenche le dash dans une direction (normalisée).
   * @returns {boolean} true si le dash est parti
   */
  dash(dirX, dirY, impulseMult = 1) {
    if (!this.alive || this.dashCd > 0) return false;
    const l = Math.hypot(dirX, dirY);
    let nx;
    let ny;
    if (l < CONFIG.dash.minDirectionSpeed) {
      // Curseur immobile : on part dans la dernière direction connue.
      nx = this.lastDir.x;
      ny = this.lastDir.y;
    } else {
      nx = dirX / l;
      ny = dirY / l;
    }
    this.lastDir.x = nx;
    this.lastDir.y = ny;
    this.dashVector.x = nx;
    this.dashVector.y = ny;
    this.dashCd = this.cooldownMax;
    this.dashFlash = 0.28;

    const imp = CONFIG.dash.impulse * (impulseMult > 0 ? impulseMult : 1);
    this.base.x += nx * imp;
    this.base.y += ny * imp;
    // On avance aussi la position affichée pour un ressenti instantané.
    this.pos.x += nx * imp * 0.72;
    this.pos.y += ny * imp * 0.72;
    return true;
  }

  /* ------------------------------------------------------------ */
  /* Simulation                                                   */
  /* ------------------------------------------------------------ */

  step(dt, opts) {
    const bounds = opts.bounds ?? CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding;

    // timers
    if (this.dashCd > 0) this.dashCd = Math.max(0, this.dashCd - dt);
    if (this.overcharge > 0) this.overcharge = Math.max(0, this.overcharge - dt);
    if (this.dashFlash > 0) this.dashFlash = Math.max(0, this.dashFlash - dt * 3.4);
    if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt);
    if (this.pushCd > 0) this.pushCd = Math.max(0, this.pushCd - dt);
    if (this.mineCd > 0) this.mineCd = Math.max(0, this.mineCd - dt);
    if (this.vortexCd > 0) this.vortexCd = Math.max(0, this.vortexCd - dt);

    // aim = base + dérive (vent, poussées)
    this.aim.x = this.base.x + this.offset.x;
    this.aim.y = this.base.y + this.offset.y;

    // lissage indépendant du framerate
    const k = damp(opts.sharpness ?? CONFIG.cursor.followSharpness, dt);
    const px = this.pos.x;
    const py = this.pos.y;
    this.pos.x += (this.aim.x - this.pos.x) * k;
    this.pos.y += (this.aim.y - this.pos.y) * k;
    this.vel.x = (this.pos.x - px) / (dt || 1e-6);
    this.vel.y = (this.pos.y - py) / (dt || 1e-6);
    if (Math.hypot(this.vel.x, this.vel.y) > 40) {
      const vl = Math.hypot(this.vel.x, this.vel.y);
      this.lastDir.x = this.vel.x / vl;
      this.lastDir.y = this.vel.y / vl;
    }

    // garde-fou : pas d'échappée infinie
    const d = Math.hypot(this.pos.x, this.pos.y);
    if (d > bounds) {
      const r = bounds / d;
      this.pos.x *= r;
      this.pos.y *= r;
      this.base.x *= r;
      this.base.y *= r;
      this.offset.x *= r;
      this.offset.y *= r;
    }

    // traînée
    this.trailTimer += dt;
    if (this.trailTimer > 0.012) {
      this.trailTimer = 0;
      this.trail.push({ x: this.pos.x, y: this.pos.y, age: 0 });
      if (this.trail.length > CONFIG.cursor.trailPoints) this.trail.shift();
    }
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const p = this.trail[i];
      p.age += dt;
      if (p.age > CONFIG.cursor.trailLife) this.trail.splice(i, 1);
    }

    if (this.hurtFlash > 0) this.hurtFlash = Math.max(0, this.hurtFlash - dt * 3);
  }

  /**
   * Élimination (ou absorption par un bouclier). `force` est réservé à
   * la fermeture complète de la zone et ignore les protections.
   * @returns {'dead'|'shielded'}
   */
  kill(cause, time, force = false) {
    if (!this.alive) return 'dead';
    // La fermeture complète de la zone ignore bouclier et invulnérabilité.
    if (!force && this.invuln > 0) return 'shielded';
    if (!force && this.shield > 0) {
      this.shield--;
      this.invuln = CONFIG.pickups.shieldInvuln;
      this.hurtFlash = 1;
      return 'shielded';
    }
    if (force) {
      this.shield = 0;
      this.invuln = 0;
    }
    this.alive = false;
    this.deathCause = cause;
    this.deathTime = time;
    this.hurtFlash = 1;
    return 'dead';
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.y);
  }
}

/** Fabrique un joueur humain à partir du profil local. */
export function createHumanPlayer({ name, skin, color, trail, form, blast }) {
  const p = new Player({ name, isBot: false, skin, color, trail, form, blast });
  p.id = 'you';
  return p;
}

export const clampToArena = (x, y, radius) => {
  const d = Math.hypot(x, y);
  if (d <= radius) return { x, y };
  return { x: (x / d) * radius, y: (y / d) * radius };
};

export const __resetIds = () => {
  nextId = 1;
};
