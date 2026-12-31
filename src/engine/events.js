/**
 * BoomCursor — engine/events.js
 * -------------------------------------------------------------
 * Directeur d'événements d'arène : donne un arc dramatique à la
 * partie en alternant des moments forts annoncés proprement.
 *
 *   rain  → pluie de TNT (plusieurs vagues rapprochées)
 *   gust  → bourrasque (rafale de vent majorée)
 *   rush  → zone accélérée (l'horloge de la zone avance plus vite)
 *   mega  → méga-bombe lente à grand rayon
 *
 * Les événements sont pondérés selon la progression : la méga-bombe
 * et la pluie arrivent surtout en seconde moitié de partie.
 */

import { CONFIG } from '../config.js';
import { clamp, lerp } from '../utils/math.js';

export class EventDirector {
  constructor(rng, cfg = CONFIG) {
    this.rng = rng;
    this.cfg = cfg.events;
    this.reset();
  }

  reset() {
    this.timer = this.cfg.firstAt;
    this.interval = this.cfg.intervalFrom;
    this.active = null; // { id, label, icon, remaining, duration }
    this.lastId = null;
    this.upcoming = this.#pick(0);
    this.rainLeft = 0;
    this.rainTimer = 0;
    this.count = 0;
  }

  /** Temps restant avant le prochain événement (pour la barre de tension). */
  get nextIn() {
    return Math.max(0, this.timer);
  }

  #k(zone) {
    return clamp(zone.progress, 0, 1);
  }

  #pick(k) {
    const list = this.cfg.list;
    const total = list.reduce((s, e) => s + lerp(e.weight[0], e.weight[1], k), 0);
    let r = this.rng() * total;
    let chosen = list[0];
    for (const e of list) {
      const w = lerp(e.weight[0], e.weight[1], k);
      if (r < w) {
        chosen = e;
        break;
      }
      r -= w;
    }
    // On évite deux fois le même événement d'affilée : ça casse la
    // répétition et rend chaque annonce plus lisible.
    if (chosen.id === this.lastId && list.length > 1) {
      const others = list.filter((e) => e.id !== this.lastId);
      chosen = others[Math.floor(this.rng() * others.length)];
    }
    return chosen;
  }

  update(dt, ctx) {
    const { zone, events } = ctx;
    const k = this.#k(zone);

    /* --- pluie de TNT : vagues échelonnées --- */
    if (this.rainLeft > 0) {
      this.rainTimer -= dt;
      if (this.rainTimer <= 0) {
        this.rainLeft--;
        this.rainTimer = this.cfg.rain.spacing;
        // Motifs variés pendant la pluie : c'est le moment "waouh".
        const pool = ['single', 'line', 'cross', 'cluster'];
        ctx.tnt.spawnPattern(ctx, pool[Math.floor(this.rng() * pool.length)]);
      }
    }

    /* --- durée de vie de l'événement affiché --- */
    if (this.active) {
      this.active.remaining -= dt;
      if (this.active.remaining <= 0) {
        events.push({ type: 'arena-event-end', id: this.active.id });
        this.active = null;
      }
    }

    /* --- déclenchement --- */
    this.timer -= dt;
    if (this.timer > 0) return;

    this.interval = lerp(this.cfg.intervalFrom, this.cfg.intervalTo, k);
    this.timer = this.interval;
    this.#fire(ctx, k);
    // On pré-tire le suivant : le HUD peut l'annoncer à l'avance.
    this.upcoming = this.#pick(k);
  }

  #fire(ctx, k) {
    const ev = this.upcoming || this.#pick(k);
    this.lastId = ev.id;
    this.count++;
    let duration = 2.4;

    switch (ev.id) {
      case 'rain': {
        this.rainLeft = this.cfg.rain.waves;
        this.rainTimer = 0.25;
        duration = this.cfg.rain.waves * this.cfg.rain.spacing + 0.6;
        break;
      }
      case 'gust': {
        const g = ctx.wind.forceGust(k, ctx.human, ctx.zone, this.cfg.gust.strength);
        ctx.events.push({ type: 'wind', ...g, squall: true });
        duration = g.duration;
        break;
      }
      case 'rush': {
        ctx.zone.setRate(this.cfg.rush.rate, this.cfg.rush.duration);
        duration = this.cfg.rush.duration;
        break;
      }
      case 'mega': {
        ctx.tnt.spawnMega(ctx);
        duration = CONFIG.tnt.mega.duration * 0.8;
        break;
      }
      case 'meteor': {
        ctx.tnt.spawnMeteor(ctx, {
          count: this.cfg.meteor.count,
          fallTime: this.cfg.meteor.fallTime,
          blastRadius: this.cfg.meteor.blastRadius,
        });
        duration = this.cfg.meteor.fallTime + 0.8;
        break;
      }
      case 'fog': {
        // Effet visuel côté client (masque autour du joueur) :
        // le serveur n'a rien à simuler, juste à annoncer la durée.
        duration = this.cfg.fog.duration;
        break;
      }
      default:
        break;
    }

    this.active = {
      id: ev.id,
      label: ev.label,
      icon: ev.icon,
      remaining: duration,
      duration,
      at: ctx.time,
    };

    ctx.events.push({
      type: 'arena-event',
      id: ev.id,
      label: ev.label,
      icon: ev.icon,
      duration,
    });
  }
}
