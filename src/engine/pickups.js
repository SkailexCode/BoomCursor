/**
 * BoomCursor — engine/pickups.js
 * -------------------------------------------------------------
 * Bonus rares — le risque fait la récompense : ils apparaissent
 * plutôt dans la moitié extérieure de l'arène (donc près du danger
 * ou des AoE), ce qui récompense les joueurs qui bougent.
 *
 *   shield     → absorbe un coup (TNT ou sortie de zone)
 *   overcharge → cooldown de dash divisé par deux pendant 13 s
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, lerp } from '../utils/math.js';

/**
 * Position d'un joueur, quel que soit son format :
 *  - simulation locale : objets `Player` avec `pos {x, y}` ;
 *  - serveur autoritaire : entrées réseau avec `x` / `y` directs.
 * Le ramassage écrit `shield` / `overcharge` sur l'objet passé, donc
 * la même classe sert des deux côtés sans adaptation.
 */
const posX = (pl) => (pl.pos ? pl.pos.x : pl.x);
const posY = (pl) => (pl.pos ? pl.pos.y : pl.y);

export class PickupField {
  constructor(rng, cfg = CONFIG) {
    this.rng = rng;
    this.cfg = cfg.pickups;
    this.list = [];
    this.timer = this.cfg.intervalFrom * 0.6;
    this.seq = 0;
  }

  reset() {
    this.list.length = 0;
    this.timer = this.cfg.intervalFrom * 0.6;
    this.seq = 0;
  }

  #pickType() {
    const types = this.cfg.types;
    const total = types.reduce((s, t) => s + t.weight, 0);
    let r = this.rng() * total;
    for (const t of types) {
      if (r < t.weight) return t;
      r -= t.weight;
    }
    return types[0];
  }

  /**
   * @returns liste d'événements de ramassage
   */
  update(dt, ctx) {
    const { zone, players, events } = ctx;
    const k = clamp(zone.progress, 0, 1);

    // --- apparition ---
    this.timer -= dt;
    if (
      this.timer <= 0 &&
      this.list.length < this.cfg.maxOnField &&
      ctx.time > 6 &&
      zone.radius > 0
    ) {
      const interval = lerp(this.cfg.intervalFrom, this.cfg.intervalTo, k);
      this.timer = interval * this.rng.range(0.85, 1.2);

      let type = this.#pickType();
      // Slow Motion : un seul exemplaire au sol à la fois (lisibilité).
      if (type.id === 'slowmo' && this.list.some((pk) => pk.type === 'slowmo')) {
        type = this.cfg.types.find((tp) => tp.id === 'shield') || type;
      }
      // Position : moitié extérieure de la zone active (risque /
      // récompense), ancrée sur le centre courant — ou sur la
      // trajectoire A -> B pendant un déplacement de la zone.
      const anch = zone.spawnAnchor
        ? zone.spawnAnchor(this.rng())
        : { x: zone.x || 0, y: zone.y || 0, r: zone.radius };
      const r = Math.max(0, anch.r) * this.rng.range(0.55, 0.3 + this.cfg.edgeBias * 1.15);
      const a = this.rng() * TAU;
      const sx = anch.x + Math.cos(a) * r;
      const sy = anch.y + Math.sin(a) * r;
      this.list.push({
        id: `pk${++this.seq}`,
        type: type.id,
        x: sx,
        y: sy,
        life: 0,
        max: type.id === 'slowmo' ? CONFIG.slowmo.lifeMs / 1000 : this.cfg.life,
      });
      events.push({ type: 'pickup-spawn', kind: type.id, x: sx, y: sy });
    }

    // --- expiration ---
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.life += dt;
      if (p.life > p.max) {
        this.list.splice(i, 1);
        events.push({ type: 'pickup-expire', x: p.x, y: p.y, kind: p.type });
      }
    }

    // --- ramassage ---
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      for (const pl of players) {
        if (!pl.alive) continue;
        const d = Math.hypot(posX(pl) - p.x, posY(pl) - p.y);
        if (d < this.cfg.radius + 14) {
          this.list.splice(i, 1);
          pl.pickupsTaken = (pl.pickupsTaken || 0) + 1;
          if (p.type === 'shield') {
            pl.shield = Math.min(1, pl.shield + 1);
          } else if (p.type === 'overcharge') {
            pl.overcharge = this.cfg.overchargeDuration;
          } else if (p.type === 'slowmo') {
            pl.slowmoStock = true;
          }
          events.push({
            type: 'pickup',
            id: p.id,
            kind: p.type,
            x: p.x,
            y: p.y,
            playerId: pl.id,
            name: pl.name,
            isHuman: !(pl.isBot ?? pl.bot) && !pl.isRemote,
            color: pl.color,
          });
          break;
        }
      }
    }

    return this.list;
  }
}
