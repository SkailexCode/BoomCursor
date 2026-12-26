/**
 * BoomCursor — renderer/particles.js
 * -------------------------------------------------------------
 * Particules : fumée, débris, étincelles, ondes de choc.
 * Tout est dessiné en espace écran (les tailles sont multipliées
 * par le zoom courant) pour rester lisible à toutes les résolutions.
 */

import { CONFIG } from '../config.js';
import { FONTS } from './theme.js';
import { TAU, clamp } from '../utils/math.js';

const rnd = (a, b) => a + Math.random() * (b - a);

/* Étoile BD « BOOM! » (Style 02) : rayon externe max ≈ 82 unités locales. */
const BOOM_OUTER = [
  [80.8, -14.2], [41.7, 4.7], [75.6, 31.7], [32.6, 26.5], [46.5, 67.5], [13.1, 39.9],
  [2.6, 82.0], [-10.5, 40.7], [-42.1, 70.4], [-30.9, 28.5], [-73.5, 36.4], [-41.4, 7.3],
  [-81.5, -9.1], [-38.7, -16.2], [-63.6, -51.7], [-23.8, -34.6], [-25.6, -77.9],
  [-1.3, -42.0], [20.6, -79.4], [21.6, -36.0], [60.2, -55.6], [37.6, -18.7],
];
const BOOM_MID = [
  [57.8, 5.1], [27.9, 10.9], [45.9, 35.5], [17.6, 24.3], [19.4, 54.7], [1.7, 30.0],
  [-13.2, 56.5], [-14.8, 26.1], [-41.7, 40.4], [-26.6, 14.0], [-56.9, 11.4], [-29.9, -2.6],
  [-54.0, -21.1], [-23.7, -18.4], [-34.0, -47.0], [-10.0, -28.3], [-3.2, -57.9],
  [6.8, -29.2], [28.6, -50.5], [21.5, -20.9], [51.3, -27.0], [29.4, -5.9],
];
const BOOM_INNER = [
  [31.7, -4.5], [15.7, 3.3], [27.1, 17.0], [9.9, 12.6], [9.9, 30.4], [-0.6, 16.0],
  [-12.0, 29.7], [-10.7, 11.9], [-28.3, 15.0], [-15.8, 2.2], [-31.3, -6.7], [-13.6, -8.5],
  [-19.7, -25.2], [-4.9, -15.2], [1.1, -32.0], [6.0, -14.8], [21.4, -23.8], [14.1, -7.5],
];
const BOOM_SHARDS = [
  { pts: [[-78, -50], [-64, -44], [-70, -34]], fill: '#1b1712', stroke: null },
  { pts: [[74, -44], [88, -32], [68, -28]], fill: '#e8590c', stroke: '#1b1712' },
  { pts: [[64, 54], [78, 66], [56, 64]], fill: '#1b1712', stroke: null },
];

function pathPoly(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Dessine l'explosion BD ; `t` = vie restante écoulée (0..1). */
function drawComicBoom(ctx, sx, sy, p, t, scale) {
  const popT = clamp(t / 0.32, 0, 1);
  const pop = 0.25 + 0.75 * easeOutBack(popT); // pop-out rapide, léger dépassement
  const fadeIn = clamp(t / 0.06, 0, 1);
  const fadeOut = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
  const alpha = fadeIn * clamp(fadeOut, 0, 1);
  // Calée sur le vrai rayon AoE : le polygone externe ≈ 82 unités de rayon max.
  const s = ((p.radius * scale) / 82) * pop;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(sx, sy);
  ctx.scale(s, s);
  ctx.rotate((1 - popT) * -0.22); // élan tournant du pop
  ctx.lineJoin = 'round';

  // phase 1 : flash blanc bref, calé sur l'AoE
  if (t < 0.1) {
    ctx.globalAlpha = alpha * (1 - t / 0.1) * 0.9;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 96, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = alpha;
  }

  // éclats triangulaires projetés vers l'extérieur
  for (const sh of BOOM_SHARDS) {
    const cx = sh.pts.reduce((a, q) => a + q[0], 0) / sh.pts.length;
    const cy = sh.pts.reduce((a, q) => a + q[1], 0) / sh.pts.length;
    const len = Math.hypot(cx, cy) || 1;
    const out = t * 16;
    ctx.save();
    ctx.translate((cx / len) * out, (cy / len) * out);
    pathPoly(ctx, sh.pts);
    ctx.fillStyle = sh.fill;
    ctx.fill();
    if (sh.stroke) {
      ctx.strokeStyle = sh.stroke;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.restore();
  }

  // couche externe orange
  pathPoly(ctx, BOOM_OUTER);
  ctx.fillStyle = '#e8590c';
  ctx.fill();
  ctx.strokeStyle = '#1b1712';
  ctx.lineWidth = 5;
  ctx.stroke();

  // couche intermédiaire jaune
  pathPoly(ctx, BOOM_MID);
  ctx.fillStyle = '#facc15';
  ctx.fill();
  ctx.strokeStyle = '#1b1712';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  // cœur blanc
  pathPoly(ctx, BOOM_INNER);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // texte central incliné
  ctx.save();
  ctx.rotate((-6 * Math.PI) / 180);
  ctx.fillStyle = '#1b1712';
  ctx.font = `800 16px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('BOOM!', 0, 1);
  ctx.restore();

  ctx.restore();
}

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

  /** Explosion BD (Style 02) : une étoile comic calée sur le rayon AoE réel. */
  explosion(x, y, radius, power = 1) {
    const p = clamp(power, 0.5, 1.5);
    // marque de brûlure au sol (dessous, persiste quelques secondes)
    this.#push({ kind: 'scorch', x, y, vx: 0, vy: 0, life: 0, max: 3.4, radius, size: radius * 0.62 });
    this.#push({
      kind: 'comicBoom',
      x,
      y,
      vx: 0,
      vy: 0,
      life: 0,
      max: 0.52 + (p - 1) * 0.08,
      radius,
      power: p,
    });
    // fumée qui s'élève
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(30, 150) * p;
      this.#push({
        kind: 'smoke',
        x: x + Math.cos(a) * radius * 0.3,
        y: y + Math.sin(a) * radius * 0.3,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 30,
        life: 0,
        max: rnd(0.7, 1.4),
        size: rnd(10, 22) * (0.7 + p * 0.4),
        grow: rnd(30, 70),
        tone: 'warm',
      });
    }
    // débris projetés
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(180, 520) * p;
      this.#push({
        kind: 'debris',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: rnd(0.5, 1.1),
        size: rnd(3, 7),
        rot: Math.random() * TAU,
        vr: rnd(-18, 18),
        color: '#1b1712',
      });
    }
    // étincelles
    this.burst(x, y, '#e8590c', 8, 420 * p);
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
    // croix fantôme éphémère de l'élimination
    this.#push({ kind: 'ghostX', x, y, vx: 0, vy: 0, life: 0, max: 0.7, size: 24, color });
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
      const size = Math.max(0.6, (p.size || 0) * scale);

      if (p.kind === 'comicBoom') {
        drawComicBoom(ctx, sx, sy, p, t, scale);
      } else if (p.kind === 'scorch') {
        const rr = Math.max(1, p.size * scale * (1 + t * 0.12));
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.3;
        ctx.fillStyle = '#1b1712';
        ctx.beginPath();
        ctx.ellipse(sx, sy, rr, rr * 0.72, 0.4, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = (1 - t) * 0.16;
        ctx.beginPath();
        ctx.ellipse(sx, sy, rr * 1.25, rr * 0.9, 0.4, 0, TAU);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'ghostX') {
        const gs = Math.max(4, (p.size || 26) * scale * (0.6 + t * 0.7));
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.85;
        ctx.strokeStyle = p.color || '#1b1712';
        ctx.lineWidth = Math.max(1.5, 3 * scale);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sx - gs, sy - gs);
        ctx.lineTo(sx + gs, sy + gs);
        ctx.moveTo(sx + gs, sy - gs);
        ctx.lineTo(sx - gs, sy + gs);
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'smoke') {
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
      ctx.font = `800 ${t.size}px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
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
