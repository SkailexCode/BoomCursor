/**
 * BoomCursor — renderer/particles.js
 * -------------------------------------------------------------
 * Particules : fumée, débris, étincelles, ondes de choc.
 * Tout est dessiné en espace écran (les tailles sont multipliées
 * par le zoom courant) pour rester lisible à toutes les résolutions.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';

const rnd = (a, b) => a + Math.random() * (b - a);

export class Particles {
  constructor() {
    this.items = [];
    this.rings = [];
    this.texts = [];
  }

  reset() {
    this.items.length = 0;
    this.rings.length = 0;
    this.texts.length = 0;
  }

  get full() {
    return this.items.length >= CONFIG.feel.particlesMax;
  }

  #push(p) {
    if (this.full) this.items.shift();
    this.items.push(p);
  }

  /* ------------------------------------------------------------ */
  /* Émissions                                                    */
  /* ------------------------------------------------------------ */

  /** Explosion complète : onde de choc + débris + fumée + étincelles. */
  explosion(x, y, radius, power = 1) {
    const p = clamp(power, 0.5, 1.5);

    // ondes de choc
    this.rings.push({ x, y, r: radius * 0.28, rMax: radius * (1.5 + 0.35 * p), life: 0, max: 0.55, w: 5 * p });
    this.rings.push({ x, y, r: radius * 0.14, rMax: radius * 1.05, life: 0, max: 0.34, w: 2.5 * p });

    // fumée
    const smokeCount = Math.round(11 * p);
    for (let i = 0; i < smokeCount; i++) {
      const a = Math.random() * TAU;
      const d = rnd(0.1, 0.65) * radius;
      this.#push({
        kind: 'smoke',
        x: x + Math.cos(a) * d,
        y: y + Math.sin(a) * d,
        vx: Math.cos(a) * rnd(20, 110),
        vy: Math.sin(a) * rnd(20, 110) - rnd(10, 50),
        life: 0,
        max: rnd(0.6, 1.15),
        size: rnd(11, 22) * p,
        grow: rnd(34, 88),
        tone: Math.random() < 0.35 ? 'warm' : 'gray',
      });
    }

    // débris
    const debrisCount = Math.round(20 * p);
    for (let i = 0; i < debrisCount; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(160, 620) * p;
      this.#push({
        kind: 'debris',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: rnd(0.45, 0.95),
        size: rnd(2.5, 5.5) * p,
        rot: Math.random() * TAU,
        vr: rnd(-14, 14),
      });
    }

    // étincelles
    const sparkCount = Math.round(18 * p);
    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(220, 780) * p;
      this.#push({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: rnd(0.22, 0.5),
        size: rnd(1.6, 3.4),
      });
    }
  }

  /** Onde de choc publique (dash, bouclier, événements). */
  ring(x, y, rMax, { color = '#e8590c', width = 3, max = 0.5, from = 8 } = {}) {
    this.rings.push({ x, y, r: from, rMax, life: 0, max, w: width, color });
  }

  /** Gerbe d'étincelles (frôlement réussi, ramassage). */
  burst(x, y, color = '#e8590c', count = 10, spread = 220) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(spread * 0.3, spread);
      this.#push({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: rnd(0.18, 0.42),
        size: rnd(1.8, 3.6),
        color,
      });
    }
  }

  /**
   * Texte flottant (pop de feedback) : « CHAUD ! », « +120 », « BOUCLIER »…
   */
  text(x, y, label, { color = '#1b1712', size = 15, life = 0.9, vy = -46, weight = 900 } = {}) {
    // On limite le nombre de textes simultanés pour rester lisible.
    if (this.texts.length > 14) this.texts.shift();
    this.texts.push({ x, y, label, color, size, life: 0, max: life, vy, weight });
  }

  /** Disparition d'un curseur (style d'explosion du joueur). */
  death(x, y, color, style = 'classic') {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(60, 260);
      this.#push({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: rnd(0.25, 0.6),
        size: rnd(2, 4),
        color,
      });
    }
    this.rings.push({ x, y, r: 6, rMax: 60, life: 0, max: 0.36, w: 2.2, color });

    // Style d'explosion cosmétique (collection)
    if (style === 'confetti') {
      const palette = ['#e8590c', '#1971c2', '#2f9e44', '#c2255c', '#f08c00', '#7048e8'];
      for (let i = 0; i < 22; i++) {
        const a = Math.random() * TAU;
        const sp = rnd(120, 520);
        this.#push({
          kind: 'debris',
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 0,
          max: rnd(0.5, 1),
          size: rnd(3, 6),
          rot: Math.random() * TAU,
          vr: rnd(-16, 16),
          color: palette[Math.floor(Math.random() * palette.length)],
        });
      }
    } else if (style === 'ink') {
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * TAU;
        const sp = rnd(40, 240);
        this.#push({
          kind: 'smoke',
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 0,
          max: rnd(0.6, 1.2),
          size: rnd(8, 16),
          grow: rnd(26, 60),
          tone: 'ink',
        });
      }
    } else if (style === 'star') {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + Math.random() * 0.2;
        const sp = rnd(240, 460);
        this.#push({
          kind: 'spark',
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 0,
          max: rnd(0.4, 0.75),
          size: rnd(3.4, 5),
          color,
        });
      }
    }
  }

  /** Bouffée de poussière quand une caisse de TNT apparaît. */
  puff(x, y) {
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * TAU;
      this.#push({
        kind: 'smoke',
        x: x + Math.cos(a) * 8,
        y: y + Math.sin(a) * 8,
        vx: Math.cos(a) * rnd(15, 55),
        vy: Math.sin(a) * rnd(15, 55),
        life: 0,
        max: rnd(0.4, 0.8),
        size: rnd(6, 13),
        grow: rnd(18, 40),
        tone: 'gray',
      });
    }
  }

  /* ------------------------------------------------------------ */
  /* Simulation                                                   */
  /* ------------------------------------------------------------ */

  update(dt) {
    const items = this.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      p.life += dt;
      if (p.life >= p.max) {
        items.splice(i, 1);
        continue;
      }
      if (p.kind === 'smoke') {
        const drag = Math.exp(-2.2 * dt);
        p.vx *= drag;
        p.vy *= drag;
        p.vy -= 12 * dt; // léger courant ascendant
        p.size += p.grow * dt;
      } else if (p.kind === 'debris') {
        const drag = Math.exp(-3.4 * dt);
        p.vx *= drag;
        p.vy *= drag;
        p.rot += p.vr * dt;
      } else {
        const drag = Math.exp(-5 * dt);
        p.vx *= drag;
        p.vy *= drag;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dt;
      if (r.life >= r.max) this.rings.splice(i, 1);
    }

    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life += dt;
      t.y += t.vy * dt;
      t.vy *= Math.exp(-2.2 * dt);
      if (t.life >= t.max) this.texts.splice(i, 1);
    }
  }

  /* ------------------------------------------------------------ */
  /* Rendu                                                        */
  /* ------------------------------------------------------------ */

  /**
   * @param {CanvasRenderingContext2D} ctx en espace écran
   * @param {(x:number,y:number)=>[number,number]} project
   * @param {number} scale zoom monde → écran
   */
  draw(ctx, project, scale) {
    // --- ondes de choc ---
    for (const r of this.rings) {
      const t = r.life / r.max;
      const [sx, sy] = project(r.x, r.y);
      const rad = (r.r + (r.rMax - r.r) * (1 - Math.pow(1 - t, 2.2))) * scale;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.lineWidth = Math.max(0.6, r.w * (1 - t * 0.7));
      ctx.strokeStyle = r.color || '#e8590c';
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // --- particules ---
    for (const p of this.items) {
      const t = p.life / p.max;
      const [sx, sy] = project(p.x, p.y);
      const size = Math.max(0.6, p.size * scale);

      if (p.kind === 'smoke') {
        const a = (1 - t) * (p.tone === 'warm' ? 0.2 : p.tone === 'ink' ? 0.5 : 0.16);
        ctx.globalAlpha = a;
        ctx.fillStyle = p.tone === 'warm' ? '#c9b39c' : p.tone === 'ink' ? '#1b1712' : '#9c9384';
        ctx.beginPath();
        ctx.arc(sx, sy, size, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'debris') {
        ctx.save();
        ctx.globalAlpha = 1 - t * t;
        ctx.translate(sx, sy);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color || '#1b1712';
        ctx.fillRect(-size * 0.5, -size * 0.35, size, size * 0.7);
        ctx.restore();
      } else {
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = p.color || '#e8590c';
        ctx.beginPath();
        ctx.arc(sx, sy, size, 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // --- textes flottants ---
    for (const t of this.texts) {
      const k = t.life / t.max;
      const [sx, sy] = project(t.x, t.y);
      const pop = 1 + Math.max(0, 0.35 - k * 1.2);
      ctx.save();
      ctx.globalAlpha = k < 0.15 ? k / 0.15 : 1 - Math.pow(k, 2.4);
      ctx.translate(sx, sy);
      ctx.scale(pop, pop);
      ctx.font = `900 ${t.size}px Inter, "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#f2ede3';
      ctx.strokeText(t.label, 0, 0);
      ctx.fillStyle = t.color;
      ctx.fillText(t.label, 0, 0);
      ctx.restore();
    }
  }
}
