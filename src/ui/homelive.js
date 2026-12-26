/**
 * BoomCursor — ui/homelive.js
 * -------------------------------------------------------------
 * Miniature d'arène vivante de l'accueil : la zone se referme en
 * boucle, cinq curseurs dérivent, une TNT clignote puis explose.
 *
 * C'est un canvas 156 × 156 (DPR-aware) qui tourne à ~30 fps et
 * s'arrête dès que l'accueil n'est plus visible : zéro coût quand
 * on joue.
 */

import { CONFIG } from '../config.js';
import { TAU } from '../utils/math.js';

const CURSOR_COLORS = ['#e8590c', '#1971c2', '#2f9e44', '#c2255c', '#7048e8'];

export class HomeLive {
  constructor(canvasId = 'home-live') {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.raf = null;
    this.time = 0;
    this.last = 0;
    this.acc = 0;
    this.tnt = { x: 0.5, y: 0.42, fuse: 0, duration: 2.6 };
    this.boom = { t: 99, x: 0.5, y: 0.42 };
    this.cursors = CURSOR_COLORS.map((color, i) => ({
      color,
      angle: (i / CURSOR_COLORS.length) * TAU,
      radius: 0.42 + (i % 3) * 0.12,
      speed: 0.35 + (i % 4) * 0.12,
      px: 0.5,
      py: 0.5,
    }));
    this.zoneT = 0;
  }

  start() {
    if (!this.ctx || this.raf) return;
    this.last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.06, (now - this.last) / 1000);
      this.last = now;
      // 30 fps suffit : c'est une vignette
      this.acc += dt;
      if (this.acc >= 1 / 30) {
        this.#update(this.acc);
        this.#draw();
        this.acc = 0;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  #update(dt) {
    this.time += dt;
    this.zoneT += dt;
    // la zone se referme puis repart (boucle de 9 s)
    const phase = (this.zoneT % 9) / 9;

    for (const c of this.cursors) {
      c.angle += c.speed * dt * 0.55;
      const r = Math.min(c.radius, 0.72 - phase * 0.34);
      c.px = 0.5 + Math.cos(c.angle) * r;
      c.py = 0.5 + Math.sin(c.angle * 1.13) * r * 0.92;
    }

    this.tnt.fuse += dt;
    if (this.tnt.fuse > this.tnt.duration) {
      this.tnt.fuse = 0;
      this.tnt.x = 0.28 + Math.random() * 0.44;
      this.tnt.y = 0.28 + Math.random() * 0.44;
      this.boom = { t: 0, x: this.tnt.x, y: this.tnt.y };
    }
    this.boom.t += dt;
  }

  #draw() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 78;
    const size = Math.round(cssW * dpr);
    if (canvas.width !== size) {
      canvas.width = size;
      canvas.height = size;
    } else if (canvas.height !== size) {
      canvas.height = size;
    }

    const w = canvas.width;
    const h = canvas.height;
    const S = Math.min(w, h);
    const cx = w / 2;
    const cy = h / 2;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const phase = (this.zoneT % 9) / 9;
    const zoneR = S * (0.42 - phase * 0.14);

    /* hachures de mort (coin supérieur droit) */
    ctx.save();
    ctx.strokeStyle = 'rgba(201,42,42,0.28)';
    ctx.lineWidth = dpr * 1.4;
    ctx.beginPath();
    const off = (this.time * 8) % (S * 0.16);
    for (let d = -S; d < S * 2; d += S * 0.16) {
      ctx.moveTo(d + off, 0);
      ctx.lineTo(d + off - S * 0.5, S * 0.5);
    }
    ctx.stroke();
    ctx.restore();

    /* disque sûr */
    ctx.beginPath();
    ctx.arc(cx, cy, zoneR, 0, TAU);
    ctx.fillStyle = '#f2ede3';
    ctx.fill();
    ctx.lineWidth = dpr * 2;
    ctx.strokeStyle = '#1b1712';
    ctx.stroke();

    /* cercle de fermeture (visible : c'est le signal du jeu) */
    ctx.save();
    ctx.setLineDash([dpr * 2.5, dpr * 3.5]);
    ctx.lineDashOffset = -this.time * 10;
    ctx.strokeStyle = '#e8590c';
    ctx.lineWidth = dpr * 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(dpr * 4, zoneR * 0.72), 0, TAU);
    ctx.stroke();
    ctx.restore();

    /* TNT qui clignote */
    const tntP = this.tnt.fuse / this.tnt.duration;
    const imminent = this.tnt.duration - this.tnt.fuse < 0.8;
    if (!imminent || Math.sin(this.time * 30) > -0.2) {
      const tx = this.tnt.x * w;
      const ty = this.tnt.y * h;
      const s = S * (0.055 + tntP * 0.02);
      ctx.fillStyle = '#e8590c';
      ctx.strokeStyle = '#1b1712';
      ctx.lineWidth = dpr * 1.6;
      ctx.beginPath();
      ctx.rect(tx - s, ty - s, s * 2, s * 2);
      ctx.fill();
      ctx.stroke();
    }

    /* onde de choc */
    if (this.boom.t < 0.55) {
      const k = this.boom.t / 0.55;
      ctx.beginPath();
      ctx.arc(this.boom.x * w, this.boom.y * h, S * (0.04 + k * 0.3), 0, TAU);
      ctx.strokeStyle = `rgba(232,89,12,${1 - k})`;
      ctx.lineWidth = dpr * (3 - k * 2);
      ctx.stroke();
    }

    /* curseurs */
    for (const c of this.cursors) {
      const x = c.px * w;
      const y = c.py * h;
      const r = dpr * 3.1;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = c.color;
      ctx.fill();
      ctx.lineWidth = dpr * 1.3;
      ctx.strokeStyle = '#1b1712';
      ctx.stroke();
    }
  }
}
