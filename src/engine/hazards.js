/**
 * BoomCursor — engine/hazards.js
 * -------------------------------------------------------------
 * Les deux dangers de l'arène :
 *  1. TntField  — caisses de TNT à mèche, AoE d'avertissement, motifs.
 *  2. WindSystem — rafales vectorielles qui dévient les curseurs.
 *
 * Les deux systèmes écrivent leurs événements dans `events` (tableau
 * fourni par le Game) : le rendu et l'audio les consomment ensuite.
 * Le directeur d'événements (engine/events.js) peut forcer une vague,
 * une méga-bombe ou une bourrasque.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, inv01, lerp } from '../utils/math.js';

/* ============================================================== */
/* TNT                                                            */
/* ============================================================== */

export class TntField {
  constructor(rng, cfg = CONFIG) {
    this.rng = rng;
    this.cfg = cfg.tnt;
    this.list = [];
    this.timer = 0;
    this.wave = 0;
  }

  reset() {
    this.list.length = 0;
    this.wave = 0;
    this.timer = this.cfg.intervalFrom * 0.7;
  }

  #k(zoneTime) {
    return clamp(zoneTime / (CONFIG.arena.maxDuration * 0.92), 0, 1);
  }

  #weightedPattern(k) {
    const p = this.cfg.patterns;
    const entries = Object.entries(p).map(([name, [a, b]]) => [name, lerp(a, b, k)]);
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let r = this.rng() * total;
    for (const [name, w] of entries) {
      if (r < w) return name;
      r -= w;
    }
    return 'single';
  }

  #pointInZone(zoneR, margin = 1.28, cx = 0, cy = 0) {
    const r = Math.sqrt(this.rng()) * Math.max(60, zoneR - margin * 40);
    const a = this.rng() * TAU;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  }

  /**
   * Fait avancer les mèches et déclenche les explosions.
   * @returns liste d'explosions {x, y, radius, wave, power, mega}
   */
  update(dt, ctx) {
    const { zone } = ctx;
    const k = this.#k(zone.time);
    const booms = [];

    // --- 1. mèches ---
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];

      // --- chute d'un météore : il descend vers sa cible avant
      // de devenir une dynamite classique (mèche en attente) ---
      if (t.meteor && t.fall > 0) {
        t.fall -= dt;
        const kp = 1 - Math.max(0, t.fall) / t.fallTotal;
        t.x = lerp(t.sx, t.tx, kp);
        t.y = lerp(t.sy, t.ty, kp);
        if (t.fall <= 0) {
          t.meteor = false;
          t.fall = 0;
          t.vx = 0;
          t.vy = 0;
        }
        continue;
      }

      t.fuse += dt;

      // --- vol d'une dynamite lancée : friction + rebond aux limites ---
      // (une dynamite tenue est positionnée par son porteur avant update)
      if (!t.heldBy && (t.vx || t.vy)) {
        const gcfg = CONFIG.tntGrab;
        const WR = CONFIG.arena.worldRadius;
        t.x += t.vx * dt;
        t.y += t.vy * dt;
        const dampF = Math.exp(-gcfg.friction * dt);
        t.vx *= dampF;
        t.vy *= dampF;
        const dd = Math.hypot(t.x, t.y);
        if (dd > WR && dd > 0) {
          const nx = t.x / dd;
          const ny = t.y / dd;
          t.x = nx * WR;
          t.y = ny * WR;
          const vn = t.vx * nx + t.vy * ny;
          if (vn > 0) {
            t.vx -= (1 + gcfg.bounce) * vn * nx;
            t.vy -= (1 + gcfg.bounce) * vn * ny;
          }
        }
        if (Math.hypot(t.vx, t.vy) < 4) {
          t.vx = 0;
          t.vy = 0;
        }
      }

      // bips de décompte : 3, 2, 1 (plus grave et plus fort pour la méga)
      const remain = t.duration - t.fuse;
      const step = Math.ceil(remain);
      if (step <= 3 && step >= 1 && step !== t.lastBeep) {
        t.lastBeep = step;
        ctx.events.push({ type: 'beep', x: t.x, y: t.y, step, mega: !!t.mega });
      }
      // crépitement de mèche
      t.crackle = (t.crackle || 0) + dt;
      if (t.crackle > 0.22) {
        t.crackle = 0;
        ctx.events.push({ type: 'fuse', x: t.x, y: t.y, mega: !!t.mega });
      }

      if (t.fuse >= t.duration) {
        this.list.splice(i, 1);
        const power = t.mega ? 1.5 : t.radius / this.cfg.radiusTo;
        booms.push({
          id: t.id,
          x: t.x,
          y: t.y,
          radius: t.radius,
          wave: t.wave,
          power,
          mega: !!t.mega,
        });
        ctx.events.push({
          type: 'boom',
          x: t.x,
          y: t.y,
          radius: t.radius,
          wave: t.wave,
          power,
          mega: !!t.mega,
        });
      }
    }

    // --- 2. prochaine vague ---
    this.timer -= dt;
    const maxLive = clamp(Math.round(zone.radius / 48), 3, 14);
    if (this.timer <= 0 && this.list.length < maxLive && ctx.time > 1.2) {
      const interval = lerp(this.cfg.intervalFrom, this.cfg.intervalTo, k);
      this.timer = interval * this.rng.range(0.85, 1.15);
      this.spawnWave(ctx);
    }

    return booms;
  }

  /** Vague normale (motif tiré au sort). */
  spawnWave(ctx) {
    return this.#spawn(ctx, this.#weightedPattern(this.#k(ctx.zone.time)));
  }

  /** Vague forcée d'un motif précis (événements). */
  spawnPattern(ctx, pattern) {
    return this.#spawn(ctx, pattern);
  }

  #spawn(ctx, pattern) {
    const { zone, players, human } = ctx;
    const k = this.#k(zone.time);
    this.wave++;
    const count = Math.round(lerp(this.cfg.countFrom, this.cfg.countTo, k));
    const baseDuration = lerp(this.cfg.fuseFrom, this.cfg.fuseTo, k);
    const baseRadius = lerp(this.cfg.radiusFrom, this.cfg.radiusTo, k);
    const zoneR = zone.radius;
    // Ancrage mobile : les motifs se posent dans la zone active
    // (centre courant, ou sur sa trajectoire A -> B en fin de partie).
    const anchor = zone.spawnAnchor
      ? zone.spawnAnchor(this.rng())
      : { x: zone.x || 0, y: zone.y || 0, r: zoneR };
    const ax = anchor.x;
    const ay = anchor.y;
    const aR = Math.max(40, anchor.r);

    // --- Adaptation à l'espace disponible ---
    const spaceScale = Math.min(1, 0.42 + 0.58 * (zoneR / CONFIG.arena.startRadius));
    const effRadius = baseRadius * spaceScale;

    const humanBias = lerp(this.cfg.humanBiasFrom, this.cfg.humanBiasTo, k);
    const alive = players.filter((p) => p.alive);
    const aimAtHuman =
      human && human.alive && this.rng() < humanBias
        ? { x: human.pos.x, y: human.pos.y }
        : alive.length
          ? { x: this.rng.pick(alive).pos.x, y: this.rng.pick(alive).pos.y }
          : { x: ax, y: ay };

    const push = (x, y, radiusScale = 1, durationScale = 1) => {
      const r = effRadius * radiusScale * this.rng.range(0.88, 1.12);
      const d = Math.hypot(x - ax, y - ay);
      const maxD = Math.max(30, aR - r * 0.35);
      if (d > maxD && d > 0) {
        x = ax + ((x - ax) / d) * maxD;
        y = ay + ((y - ay) / d) * maxD;
      }
      this.list.push({
        id: `t${this.wave}_${this.list.length}_${Math.floor(this.rng() * 1e6)}`,
        x,
        y,
        radius: r,
        fuse: 0,
        duration: baseDuration * durationScale,
        wave: this.wave,
        lastBeep: 99,
        crackle: 0,
        mega: false,
      });
    };

    switch (pattern) {
      case 'cluster': {
        const n = Math.min(zoneR < 180 ? 4 : 6, count + 2);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + this.rng() * 0.6;
          const d = this.rng.range(40, 150);
          push(aimAtHuman.x + Math.cos(a) * d, aimAtHuman.y + Math.sin(a) * d, 0.86, 1.08);
        }
        break;
      }
      case 'line': {
        const a = this.rng() * TAU;
        const step = effRadius * 1.55;
        const n = Math.min(6, count + 2);
        const cx = Math.cos(a);
        const cy = Math.sin(a);
        for (let i = 0; i < n; i++) {
          const off = (i - (n - 1) / 2) * step;
          push(ax - cy * off, ay + cx * off, 0.92, 1);
        }
        break;
      }
      case 'cross': {
        // Croix qui laisse des quadrants sûrs : lisible et exigeant.
        const step = effRadius * 1.35;
        push(ax, ay, 1, 1.05);
        push(ax + step, ay, 0.9, 1);
        push(ax - step, ay, 0.9, 1);
        push(ax, ay + step, 0.9, 1);
        push(ax, ay - step, 0.9, 1);
        break;
      }
      case 'ring': {
        const n = Math.min(zoneR < 220 ? 5 : 7, count + 3);
        const ringR = zoneR * this.rng.range(0.42, 0.66);
        const phase = this.rng() * TAU;
        // mini zone sûre au centre : c'est le trou de l'anneau
        for (let i = 0; i < n; i++) {
          const a = phase + (i / n) * TAU;
          push(ax + Math.cos(a) * ringR, ay + Math.sin(a) * ringR, 0.95, 1);
        }
        break;
      }
      case 'single':
      default: {
        for (let i = 0; i < count; i++) {
          const target = this.rng() < 0.5 ? aimAtHuman : this.#pointInZone(zoneR, 1.28, ax, ay);
          push(target.x + this.rng.signed() * 60, target.y + this.rng.signed() * 60, 1, 1);
        }
        break;
      }
    }

    ctx.events.push({ type: 'wave', wave: this.wave, pattern, count: this.list.length });
    return pattern;
  }

  /** Méga-bombe : grosse, lente, annoncée. */
  spawnMega(ctx) {
    const { zone, players, human } = ctx;
    this.wave++;
    const m = this.cfg.mega;
    const spaceScale = Math.min(1, 0.5 + 0.5 * (zone.radius / CONFIG.arena.startRadius));
    const r = m.radius * spaceScale;
    const alive = players.filter((p) => p.alive);
    const target =
      human && human.alive && this.rng() < 0.55
        ? { x: human.pos.x, y: human.pos.y }
        : alive.length
          ? { x: this.rng.pick(alive).pos.x, y: this.rng.pick(alive).pos.y }
          : { x: zone.x || 0, y: zone.y || 0 };
    // On la pose un peu à côté pour laisser une chance de fuir,
    // puis on la rabat dans la zone active (centre mobile inclus).
    const a = this.rng() * TAU;
    const d = Math.min(zone.radius * 0.35, 120);
    const anch = zone.spawnAnchor
      ? zone.spawnAnchor(0.5)
      : { x: zone.x || 0, y: zone.y || 0, r: zone.radius };
    let mx = target.x + Math.cos(a) * d;
    let my = target.y + Math.sin(a) * d;
    const md = Math.hypot(mx - anch.x, my - anch.y);
    const mMax = Math.max(24, anch.r - r * 0.3);
    if (md > mMax && md > 0) {
      mx = anch.x + ((mx - anch.x) / md) * mMax;
      my = anch.y + ((my - anch.y) / md) * mMax;
    }
    this.list.push({
      id: `mega_${this.wave}`,
      x: mx,
      y: my,
      radius: r,
      fuse: 0,
      duration: m.duration,
      wave: this.wave,
      lastBeep: 99,
      crackle: 0,
      mega: true,
    });
    ctx.events.push({ type: 'wave', wave: this.wave, pattern: 'mega', count: this.list.length });
    return 'mega';
  }

  /**
   * Tempête de météores : plusieurs météores tombent en même temps
   * depuis le bord de la carte vers des cibles dans la zone active.
   * Pendant la chute ils sont inertes (pas de mèche), puis explosent
   * comme des dynamites classiques.
   */
  spawnMeteor(ctx, { count, fallTime, blastRadius }) {
    const { zone, players, human } = ctx;
    this.wave++;
    const alive = players.filter((p) => p.alive);
    const anchor = zone.spawnAnchor
      ? zone.spawnAnchor(this.rng())
      : { x: zone.x || 0, y: zone.y || 0, r: zone.radius };
    const aR = Math.max(40, anchor.r);

    // Météores répartis sur le bord de la carte, cibles dans la zone.
    for (let i = 0; i < count; i++) {
      const angle = this.rng() * TAU;
      const edge = CONFIG.arena.worldRadius;
      const sx = Math.cos(angle) * edge;
      const sy = Math.sin(angle) * edge;

      const aim =
        human && human.alive && this.rng() < 0.4
          ? { x: human.pos.x, y: human.pos.y }
          : alive.length
            ? { x: this.rng.pick(alive).pos.x, y: this.rng.pick(alive).pos.y }
            : { x: anchor.x, y: anchor.y };

      // Cible recentrée dans la zone active.
      const d = Math.hypot(aim.x - anchor.x, aim.y - anchor.y);
      const maxD = Math.max(20, aR - blastRadius * 0.4);
      const tx = d > maxD && d > 0 ? anchor.x + ((aim.x - anchor.x) / d) * maxD : aim.x;
      const ty = d > maxD && d > 0 ? anchor.y + ((aim.y - anchor.y) / d) * maxD : aim.y;

      this.list.push({
        id: `meteor_${this.wave}_${i}`,
        x: sx,
        y: sy,
        sx,
        sy,
        tx,
        ty,
        radius: blastRadius,
        fuse: 0,
        duration: lerp(this.cfg.fuseFrom, this.cfg.fuseTo, this.#k(zone.time)),
        wave: this.wave,
        lastBeep: 99,
        crackle: 0,
        mega: false,
        meteor: true,
        fall: fallTime * this.rng.range(0.8, 1.2),
        fallTotal: fallTime,
      });
    }

    ctx.events.push({
      type: 'wave',
      wave: this.wave,
      pattern: 'meteor',
      count: this.list.length,
    });
    return 'meteor';
  }

  dangerAt(x, y, margin = 0) {
    for (const t of this.list) {
      const d = Math.hypot(x - t.x, y - t.y);
      if (d < t.radius + margin) return t;
    }
    return null;
  }
}

/* ============================================================== */
/* VENT                                                           */
/* ============================================================== */

export class WindSystem {
  constructor(rng, cfg = CONFIG) {
    this.rng = rng;
    this.cfg = cfg.wind;
    this.reset();
  }

  reset() {
    this.active = false;
    this.dirX = 1;
    this.dirY = 0;
    this.strength = 0;
    this.envelope = 0;
    this.elapsed = 0;
    this.duration = 0;
    this.timer = this.cfg.intervalFrom * 0.55;
    this.vx = 0;
    this.vy = 0;
    this.squall = false;
  }

  #k(zoneTime) {
    return clamp(zoneTime / (CONFIG.arena.maxDuration * 0.92), 0, 1);
  }

  update(dt, ctx) {
    const { zone, human } = ctx;
    const k = this.#k(zone.time);

    if (this.active) {
      this.elapsed += dt;
      const ramp = this.cfg.ramp;
      let env;
      if (this.elapsed < ramp) env = this.elapsed / ramp;
      else if (this.elapsed > this.duration - ramp)
        env = Math.max(0, (this.duration - this.elapsed) / ramp);
      else env = 1;
      this.envelope = clamp(env, 0, 1);

      const s = this.strength * this.envelope;
      this.vx = this.dirX * s;
      this.vy = this.dirY * s;

      if (this.elapsed >= this.duration) {
        this.active = false;
        this.envelope = 0;
        this.vx = 0;
        this.vy = 0;
        this.squall = false;
        ctx.events.push({ type: 'wind-end' });
      }
      return;
    }

    this.timer -= dt;
    if (this.timer <= 0 && ctx.time > 4) {
      const interval = lerp(this.cfg.intervalFrom, this.cfg.intervalTo, k);
      this.timer = interval * this.rng.range(0.8, 1.2);
      this.#startGust(k, human, zone, 1);
      ctx.events.push({
        type: 'wind',
        dirX: this.dirX,
        dirY: this.dirY,
        strength: this.strength,
        duration: this.duration,
        squall: false,
      });
    }
  }

  /** Bourrasque forcée (événement) : plus forte, plus longue. */
  forceGust(k, human, zone, mult = 1.6) {
    this.#startGust(k, human, zone, mult);
    this.squall = mult > 1.2;
    return { dirX: this.dirX, dirY: this.dirY, strength: this.strength, duration: this.duration };
  }

  #startGust(k, human, zone, mult = 1) {
    const outwardBias = lerp(this.cfg.outwardBiasFrom, this.cfg.outwardBiasTo, k);
    let angle;
    if (human && human.alive && this.rng() < outwardBias) {
      angle = Math.atan2(human.pos.y, human.pos.x) + this.rng.signed() * 0.5;
    } else {
      angle = this.rng() * TAU;
    }
    this.dirX = Math.cos(angle);
    this.dirY = Math.sin(angle);
    this.strength =
      lerp(this.cfg.strengthFrom, this.cfg.strengthTo, k) * this.rng.range(0.85, 1.15) * mult;
    this.duration =
      lerp(this.cfg.durationFrom, this.cfg.durationTo, k) *
      this.rng.range(0.9, 1.1) *
      (mult > 1.2 ? 1.2 : 1);
    this.elapsed = 0;
    this.active = true;
    this.envelope = 0;
    this.origin = { x: 0, y: 0, zoneR: zone.radius };
  }

  get intensity() {
    return inv01(this.strength * this.envelope, 0, this.cfg.strengthTo);
  }
}
