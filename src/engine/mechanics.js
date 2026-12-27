/**
 * BoomCursor — engine/mechanics.js
 * -------------------------------------------------------------
 * Mécaniques « souris » partagées entre le moteur solo
 * (src/engine/game.js) et le serveur autoritaire
 * (server/game-core.js) : impulsion chargée, mine magnétique,
 * vortex polarisant, frôlement franc. Fonctions pures +
 * champ de mines — zéro DOM, testables unitairement.
 * Toutes les constantes vivent dans CONFIG.mousePlay.
 */

import { CONFIG } from '../config.js';
import { clamp, damp } from '../utils/math.js';

/* ============================================================== */
/* Impulsion chargée (maintenir clic gauche → relâcher)           */
/* ============================================================== */

/** Ratio de charge 0 → 1 (borné à maxMs). */
export function chargeRatio(ms, cfg = CONFIG.mousePlay.charge) {
  if (!(ms > 0)) return 0;
  return clamp(ms / cfg.maxMs, 0, 1);
}

/**
 * Puissance d'une impulsion chargée. Sous tapMs, c'est un dash
 * classique (ratio 0, multiplicateurs à 1) : le tap historique
 * reste strictement identique.
 */
export function chargePower(ms, cfg = CONFIG.mousePlay.charge) {
  const cleanMs = Math.max(0, Number(ms) || 0);
  const ratio = cleanMs >= cfg.tapMs ? chargeRatio(cleanMs, cfg) : 0;
  return {
    ms: cleanMs,
    ratio,
    impulseMult: 1 + ratio * cfg.impulseBonus,
    pushMult: 1 + ratio * cfg.pushBonus,
    radiusMult: 1 + ratio * cfg.radiusBonus,
  };
}

/* ============================================================== */
/* Vortex polarisant (maintenir clic droit)                       */
/* ============================================================== */

/** Accélération d'attraction (px/s²) à une distance donnée du centre. */
export function vortexAccel(dist, cfg = CONFIG.mousePlay.vortex) {
  if (!(dist >= 0) || dist >= cfg.radius) return 0;
  const t = 1 - dist / cfg.radius;
  return cfg.strength * Math.pow(t, 1.35);
}

/* ============================================================== */
/* Frôlement franc                                                */
/* ============================================================== */

/** Vrai si la distance tombe dans la couronne de frôlement (hors contact). */
export function inGrazeBand(
  dist,
  cfg = CONFIG.mousePlay.graze,
  bodyRadius = CONFIG.cursor.bodyRadius,
) {
  return dist >= bodyRadius && dist <= bodyRadius + cfg.band;
}

/* ============================================================== */
/* Mines magnétiques                                              */
/* ============================================================== */

let mineSeq = 0;

/**
 * Champ de mines posées par les joueurs. Une mine active par joueur,
 * cooldown entre poses, armement différé (télégraphe), déclenchement
 * à l'approche de n'importe quel curseur (poseur compris), durée de
 * vie limitée. L'explosion elle-même (kill/poussée/crédit) est
 * appliquée par l'appelant — solo via #explodeMine, serveur via
 * Match — pour coller à chaque moteur de mort existant.
 */
export class MineField {
  constructor(cfg = CONFIG.mousePlay.mine) {
    this.cfg = cfg;
    this.list = [];
    this._nextOkAt = new Map(); // ownerId → temps de jeu (s) de la prochaine pose possible
  }

  reset() {
    this.list.length = 0;
    this._nextOkAt.clear();
  }

  hasMine(ownerId) {
    return this.list.some((m) => m.ownerId === ownerId);
  }

  /**
   * Pose une mine si le joueur n'en a pas déjà une active et si son
   * cooldown est écoulé (temps de jeu en secondes, `time`).
   * @returns {object|null} la mine créée, ou null si refusée.
   */
  place(ownerId, x, y, color, time) {
    if (this.hasMine(ownerId)) return null;
    if (time < (this._nextOkAt.get(ownerId) ?? -Infinity)) return null;
    const m = {
      id: `mine-${++mineSeq}`,
      ownerId,
      x,
      y,
      color: color || '#c92a2a',
      placedAt: time,
      armed: false,
    };
    this.list.push(m);
    this._nextOkAt.set(ownerId, time + this.cfg.cooldown / 1000);
    return m;
  }

  /**
   * Avance le champ. `players` : [{ id, x, y, alive }] en coordonnées monde.
   * @returns {Array<object>} déclenchements : {...mine, expired}
   */
  update(dt, { time, players }) {
    void dt;
    const out = [];
    const cfg = this.cfg;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      const ageMs = (time - m.placedAt) * 1000;
      m.armed = ageMs >= cfg.armMs;
      if (ageMs >= cfg.lifeMs) {
        this.list.splice(i, 1);
        out.push({ ...m, expired: true });
        continue;
      }
      if (!m.armed) continue;
      for (const p of players) {
        if (!p.alive) continue;
        if (Math.hypot(p.x - m.x, p.y - m.y) <= cfg.triggerRadius) {
          this.list.splice(i, 1);
          out.push({ ...m, expired: false });
          break;
        }
      }
    }
    return out;
  }
}

/* ============================================================== */
/* Slow Motion : fondu du facteur de temps (pur, testable)        */
/* ============================================================== */

/**
 * Avance le facteur de temps courant vers sa cible (facteur si le
 * slow motion est actif, sinon 1) avec un fondu de transitionMs.
 * `dtReal` = delta temps réel (s), non ralenti.
 */
export function slowmoStep(current, active, dtReal, cfg = CONFIG.slowmo) {
  const target = active ? cfg.factor : 1;
  const rate = 3 / Math.max(0.05, cfg.transitionMs / 1000);
  return current + (target - current) * damp(rate, Math.max(0, dtReal));
}

/* ============================================================== */
/* Saisie de dynamite : helpers purs                              */
/* ============================================================== */

/** Borne une vélocité de lancer au plafond du config (anti-triche). */
export function clampThrowVelocity(vx, vy, cfg = CONFIG.tntGrab) {
  let x = Number.isFinite(Number(vx)) ? Number(vx) : 0;
  let y = Number.isFinite(Number(vy)) ? Number(vy) : 0;
  const l = Math.hypot(x, y);
  if (l > cfg.maxThrowSpeed && l > 0) {
    x = (x / l) * cfg.maxThrowSpeed;
    y = (y / l) * cfg.maxThrowSpeed;
  }
  return { vx: x, vy: y };
}

/**
 * Dynamite saisissable la plus proche d'un point : dans grabRadius,
 * non tenue. `list` = objets TNT ({id,x,y,heldBy}). Renvoie null si rien.
 */
export function nearestGrabbableTnt(list, x, y, cfg = CONFIG.tntGrab, excludeOwnerId = null) {
  let best = null;
  let bestD = Infinity;
  for (const t of list || []) {
    if (t.heldBy && t.heldBy !== excludeOwnerId) continue;
    const d = Math.hypot(t.x - x, t.y - y);
    if (d <= cfg.grabRadius && d < bestD) {
      best = t;
      bestD = d;
    }
  }
  return best;
}
