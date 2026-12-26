/**
 * BoomCursor — engine/hazards.js
 * -------------------------------------------------------------
 * Les deux dangers de l'arène :
 *  1. TntField  — caisses de TNT à mèche, AoE d'avertissement, motifs.
 *  2. WindSystem — rafales vectorielles qui dévient les curseurs.
 *
 * Les deux systèmes écrivent leurs événements dans `events` (tableau
 * fourni par le Game) : le rendu et l'audio les consomment ensuite.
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

  /** Difficulté normalisée sur la durée de la partie. */
  #k(time) {
    return clamp(time / (CONFIG.arena.maxDuration * 0.92), 0, 1);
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

  /** Choisit un point dans la zone sûre (marge intérieure). */
  #pointInZone(zoneR, margin = 1.28) {
    const r = Math.sqrt(this.rng()) * Math.max(60, zoneR - margin * 40);
    const a = this.rng() * TAU;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  }

  /**
   * Fait avancer les mèches et déclenche les explosions.
   * @returns liste d'explosions {x, y, radius, wave, power}
   */
  update(dt, ctx) {
    const { time, zone, players, human } = ctx;
    const k = this.#k(time);
    const booms = [];

    // --- 1. mèches ---
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.fuse += dt;

      // bips de décompte : 3, 2, 1
      const remain = t.duration - t.fuse;
      const step = Math.ceil(remain);
      if (step <= 3 && step >= 1 && step !== t.lastBeep) {
        t.lastBeep = step;
        ctx.events.push({ type: 'beep', x: t.x, y: t.y, step, tntId: t.id });
      }

      if (t.fuse >= t.duration) {
        this.list.splice(i, 1);
        booms.push({ x: t.x, y: t.y, radius: t.radius, wave: t.wave, power: t.radius / this.cfg.radiusTo });
        ctx.events.push({
          type: 'boom',
          x: t.x,
          y: t.y,
          radius: t.radius,
          wave: t.wave,
          power: t.radius / this.cfg.radiusTo,
        });
      }
    }

    // --- 2. prochaine vague ---
    this.timer -= dt;
    // Plafond de caisses simultanées proportionnel à la place disponible.
    const maxLive = clamp(Math.round(zone.radius / 48), 3, 14);
    if (this.timer <= 0 && this.list.length < maxLive && time > 1.2) {
      const interval = lerp(this.cfg.intervalFrom, this.cfg.intervalTo, k);
      this.timer = interval * this.rng.range(0.85, 1.15);
      this.spawnWave({ k, time, zone, players, human, ctx });
    }

    return booms;
  }

  /** Crée une vague selon le motif tiré. */
  spawnWave({ k, zone, players, human, ctx }) {
    this.wave++;
    const pattern = this.#weightedPattern(k);
    const count = Math.round(lerp(this.cfg.countFrom, this.cfg.countTo, k));
    const baseDuration = lerp(this.cfg.fuseFrom, this.cfg.fuseTo, k);
    const baseRadius = lerp(this.cfg.radiusFrom, this.cfg.radiusTo, k);
    const zoneR = zone.radius;

    // --- Adaptation à l'espace disponible ---
    // Quand l'arène est minuscule, des AoE de 100 px rendraient la fin de
    // partie purement aléatoire : on réduit le rayon et le nombre de caisses
    // pour que la tension vienne de la zone, pas d'un tapis de bombes.
    const spaceScale = Math.min(1, 0.42 + 0.58 * (zoneR / CONFIG.arena.startRadius));
    const effRadius = baseRadius * spaceScale;

    const humanBias = lerp(this.cfg.humanBiasFrom, this.cfg.humanBiasTo, k);
    const alive = players.filter((p) => p.alive);

    const aimAtHuman =
      human && human.alive && this.rng() < humanBias
        ? { x: human.pos.x, y: human.pos.y }
        : alive.length
          ? { x: this.rng.pick(alive).pos.x, y: this.rng.pick(alive).pos.y }
          : { x: 0, y: 0 };

    const push = (x, y, radiusScale = 1, durationScale = 1) => {
      const r = effRadius * radiusScale * this.rng.range(0.88, 1.12);
      // On garde l'AoE globalement dans l'arène (sinon injouable).
      const d = Math.hypot(x, y);
      const maxD = Math.max(30, zoneR - r * 0.35);
      if (d > maxD) {
        x = (x / d) * maxD;
        y = (y / d) * maxD;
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
          push(-cy * off, cx * off, 0.92, 1);
        }
        break;
      }
      case 'ring': {
        const n = Math.min(zoneR < 220 ? 5 : 7, count + 3);
        const ringR = zoneR * this.rng.range(0.42, 0.66);
        const phase = this.rng() * TAU;
        for (let i = 0; i < n; i++) {
          const a = phase + (i / n) * TAU;
          push(Math.cos(a) * ringR, Math.sin(a) * ringR, 0.95, 1);
        }
        break;
      }
      case 'single':
      default: {
        for (let i = 0; i < count; i++) {
          // 50 % sur un joueur vivant, sinon au hasard dans la zone
          const target = this.rng() < 0.5 ? aimAtHuman : this.#pointInZone(zoneR);
          push(target.x + this.rng.signed() * 60, target.y + this.rng.signed() * 60, 1, 1);
        }
        break;
      }
    }

    ctx.events.push({ type: 'wave', wave: this.wave, pattern, count: this.list.length });
  }

  /** Y a-t-il une AoE dangereuse à cet endroit ? */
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
    this.strength = 0; // px monde / s
    this.envelope = 0; // 0 → 1
    this.elapsed = 0;
    this.duration = 0;
    this.timer = this.cfg.intervalFrom * 0.55;
    this.vx = 0;
    this.vy = 0;
  }

  #k(time) {
    return clamp(time / (CONFIG.arena.maxDuration * 0.92), 0, 1);
  }

  update(dt, ctx) {
    const { time, zone, human } = ctx;
    const k = this.#k(time);

    // --- rafale en cours ---
    if (this.active) {
      this.elapsed += dt;
      const ramp = this.cfg.ramp;
      let env;
      if (this.elapsed < ramp) env = this.elapsed / ramp;
      else if (this.elapsed > this.duration - ramp) env = Math.max(0, (this.duration - this.elapsed) / ramp);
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
        ctx.events.push({ type: 'wind-end' });
      }
      return;
    }

    // --- déclenchement ---
    this.timer -= dt;
    if (this.timer <= 0 && time > 4) {
      const interval = lerp(this.cfg.intervalFrom, this.cfg.intervalTo, k);
      this.timer = interval * this.rng.range(0.8, 1.2);
      this.#startGust(k, human, zone);
      ctx.events.push({
        type: 'wind',
        dirX: this.dirX,
        dirY: this.dirY,
        strength: this.strength,
        duration: this.duration,
      });
    }
  }

  #startGust(k, human, zone) {
    const outwardBias = lerp(this.cfg.outwardBiasFrom, this.cfg.outwardBiasTo, k);
    let angle;
    if (human && human.alive && this.rng() < outwardBias) {
      // Pousse le joueur vers l'extérieur (depuis le centre vers lui)
      const a = Math.atan2(human.pos.y, human.pos.x);
      angle = a + this.rng.signed() * 0.5;
    } else {
      angle = this.rng() * TAU;
    }
    this.dirX = Math.cos(angle);
    this.dirY = Math.sin(angle);
    this.strength = lerp(this.cfg.strengthFrom, this.cfg.strengthTo, k) * this.rng.range(0.85, 1.15);
    this.duration = lerp(this.cfg.durationFrom, this.cfg.durationTo, k) * this.rng.range(0.9, 1.1);
    this.elapsed = 0;
    this.active = true;
    this.envelope = 0;
    // Sert au rendu : les rafales partent souvent du bord vers l'intérieur
    this.origin = { x: 0, y: 0, zoneR: zone.radius };
  }

  /** Intensité normalisée 0 → 1 pour le HUD. */
  get intensity() {
    return inv01(this.strength * this.envelope, 0, this.cfg.strengthTo);
  }
}
