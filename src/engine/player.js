/**
 * BoomCursor — engine/player.js
 * -------------------------------------------------------------
 * Le curseur : une seule entité pour le joueur et les bots.
 *
 * Modèle de mouvement (identique pour tous, ce qui rend le jeu
 * "lisible" et les bots crédibles) :
 *
 *   base    = position contrôlée (souris pour l'humain, IA pour les bots)
 *   offset  = dérive cumulée du vent (force extérieure, non contrôlée)
 *   aim     = base + offset          → point réellement visé
 *   pos     = aim lissé              → position jugée / affichée
 *
 * Le vent n'est donc jamais "avalé" par la souris : le joueur doit
 * physiquement ramener son curseur pour compenser, et les bots font
 * pareil avec une qualité variable.
 */

import { CONFIG } from '../config.js';
import { clamp, damp } from '../utils/math.js';

let nextId = 1;

export class Player {
  constructor({ name, isBot = false, skin, color, trail = 'fade', x = 0, y = 0 }) {
    this.id = isBot ? `bot-${nextId++}` : 'you';
    this.name = name;
    this.isBot = isBot;
    this.skin = skin || 'orange';
    this.color = color || '#e8590c';
    this.trailStyle = trail;

    this.base = { x, y };
    this.offset = { x: 0, y: 0 };
    this.pos = { x, y };
    this.aim = { x, y };
    this.vel = { x: 0, y: 0 };
    this.spawn = { x, y };

    this.alive = true;
    this.deathCause = null;
    this.deathTime = 0;
    this.rank = 0;

    this.trail = [];
    this.trailTimer = 0;
    this.hurtFlash = 0;
    this.connected = true;

    // Stats utiles pour l'écran de fin / le futur multijoueur.
    this.kills = 0;
    this.dodges = 0;

    // Paramètres IA (remplis par bots.js)
    this.ai = null;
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
    this.alive = true;
    this.deathCause = null;
    this.deathTime = 0;
    this.trail.length = 0;
    this.rank = 0;
    this.hurtFlash = 0;
    this.kills = 0;
    this.dodges = 0;
  }

  /* ------------------------------------------------------------ */
  /* Contrôle                                                     */
  /* ------------------------------------------------------------ */

  /**
   * Mode Pointer Lock : on empile les mouvements relatifs, déjà
   * convertis en unités monde et plafonnés par le Game.
   */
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

  /**
   * Rappel de la dérive vers zéro : c'est le « recentrage » du curseur
   * (le joueur qui ramène la souris, le bot qui anticipe).
   * Plus le taux est élevé, plus la rafale est vite absorbée.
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
  /* Simulation                                                   */
  /* ------------------------------------------------------------ */

  /**
   * @param {number} dt
   * @param {{sharpness:number, bounds:number}} opts
   */
  step(dt, opts) {
    const bounds = opts.bounds ?? CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding;

    // aim = base + dérive du vent
    this.aim.x = this.base.x + this.offset.x;
    this.aim.y = this.base.y + this.offset.y;

    // Lissage (indépendant du framerate)
    const k = damp(opts.sharpness ?? CONFIG.cursor.followSharpness, dt);
    const px = this.pos.x;
    const py = this.pos.y;
    this.pos.x += (this.aim.x - this.pos.x) * k;
    this.pos.y += (this.aim.y - this.pos.y) * k;
    this.vel.x = (this.pos.x - px) / (dt || 1e-6);
    this.vel.y = (this.pos.y - py) / (dt || 1e-6);

    // Garde-fou : on ne laisse pas le curseur s'échapper à l'infini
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

    // Traînée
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

  /** Élimination. Renvoie true si la mort vient d'être appliquée. */
  kill(cause, time) {
    if (!this.alive) return false;
    this.alive = false;
    this.deathCause = cause;
    this.deathTime = time;
    this.hurtFlash = 1;
    return true;
  }

  /** Vitesse instantanée (px/s) — utilisée pour l'audio du vent, les fx. */
  get speed() {
    return Math.hypot(this.vel.x, this.vel.y);
  }
}

/** Fabrique un joueur humain à partir du profil local. */
export function createHumanPlayer({ name, skin, color, trail }) {
  const p = new Player({ name, isBot: false, skin, color, trail });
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
