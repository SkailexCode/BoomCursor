/**
 * BoomCursor — ui/homelive.js
 * -------------------------------------------------------------
 * L'arène « en direct » de l'accueil : dessinée dans le héros
 * (canvas pleine largeur). La zone se referme en boucle, des
 * curseurs dérivent, une TNT clignote puis explose, le vent passe.
 *
 * ~30 fps, aucune allocation par frame, et le canvas est
 * automatiquement remis à l'échelle (DPR + redimensionnement).
 * La boucle s'arrête dès qu'on quitte l'accueil.
 */

import { TAU } from '../utils/math.js';

const CURSOR_COLORS = ['#e8590c', '#1971c2', '#2f9e44', '#c2255c', '#7048e8', '#f08c00', '#0ca678', '#b02020'];

export class HomeLive {
  constructor(canvasId = 'home-live') {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.raf = null;
    this.time = 0;
    this.last = 0;
    this.acc = 0;
    this.zoneT = 0;
    this.tnt = { x: 0.62, y: 0.44, fuse: 0.8, duration: 2.8 };
    this.boom = { t: 99, x: 0.62, y: 0.44 };
    this.cursors = CURSOR_COLORS.map((color, i) => ({
      color,
      angle: (i / CURSOR_COLORS.length) * TAU,
      radius: 0.34 + (i % 4) * 0.11,
      speed: 0.28 + (i % 5) * 0.09,
      wobble: 1 + (i % 3) * 0.16,
      px: 0,
      py: 0,
    }));
  }

  start() {
    if (!this.ctx || this.raf) return;
    this.last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.06, (now - this.last) / 1000);
      this.last = now;
      this.acc += dt;
      // 30 fps suffit pour une vignette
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

    for (const c of this.cursors) {
      c.angle += c.speed * dt * 0.6;
      c.px = 0.5 + Math.cos(c.angle) * c.radius;
      c.py = 0.5 + Math.sin(c.angle * c.wobble) * c.radius * 0.9;
    }

    this.tnt.fuse += dt;
    if (this.tnt.fuse > this.tnt.duration) {
      this.tnt.fuse = 0;
      this.tnt.x = 0.2 + Math.random() * 0.6;
      this.tnt.y = 0.24 + Math.random() * 0.5;
      this.boom = { t: 0, x: this.tnt.x, y: this.tnt.y };
    }
    this.boom.t += dt;
  }

  #draw() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || canvas.width || 480;
    const cssH = canvas.clientHeight || canvas.height || 240;
    const w = Math.round(cssW * dpr);
    const h = Math.round(cssH * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    // Héros très large (tablette / bandeau) : on décale l'arène à droite
    // pour laisser respirer le titre à gauche, comme un key art.
    const wide = w / h > 1.9;
    const cx = w * (wide ? 0.68 : 0.5);
    const cy = h * (wide ? 0.5 : 0.47);
    const S = Math.max(w, h);
    // Le disque tient dans le cadre (un léger débord en bas sous le titre
    // donne l'impression qu'on est déjà dans l'arène).
    const baseR = Math.min(w * (wide ? 0.3 : 0.42), h * 0.5);
    const phase = (this.zoneT % 10) / 10;
    const zoneR = baseR * (0.96 - phase * 0.22);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    /* --- hachures de zone mortelle --- */
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(cx, cy, zoneR, 0, TAU, true);
    ctx.clip('evenodd');
    ctx.fillStyle = 'rgba(232,89,12,0.05)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(201,42,42,0.22)';
    ctx.lineWidth = dpr * 1.5;
    ctx.beginPath();
    const step = S * 0.05;
    const off = (this.time * 6) % step;
    for (let d = -S; d < S * 2; d += step) {
      ctx.moveTo(d + off, -h);
      ctx.lineTo(d + off + w + h, h * 2);
    }
    ctx.stroke();
    ctx.restore();

    /* --- disque sûr --- */
    ctx.beginPath();
    ctx.arc(cx, cy, zoneR, 0, TAU);
    ctx.fillStyle = '#f2ede3';
    ctx.fill();
    ctx.lineWidth = dpr * 2.2;
    ctx.strokeStyle = '#c92a2a';
    ctx.stroke();

    /* --- cercle pointillé qui se referme --- */
    ctx.save();
    ctx.setLineDash([dpr * 3, dpr * 4.5]);
    ctx.lineDashOffset = -this.time * 12;
    ctx.strokeStyle = '#1b1712';
    ctx.lineWidth = dpr * 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(dpr * 6, zoneR * 0.74), 0, TAU);
    ctx.stroke();
    ctx.restore();

    /* --- TNT imminente --- */
    const remain = this.tnt.duration - this.tnt.fuse;
    const imminent = remain < 0.75;
    const tx = cx + (this.tnt.x - 0.5) * zoneR * 1.7;
    const ty = cy + (this.tnt.y - 0.5) * zoneR * 1.5;
    const wobble = imminent ? Math.sin(this.time * 46) * dpr * 1.6 : 0;
    // AoE d'avertissement
    ctx.save();
    ctx.globalAlpha = imminent ? 0.16 : 0.08;
    ctx.fillStyle = 'rgba(201,42,42,1)';
    ctx.beginPath();
    ctx.arc(tx, ty, S * 0.055, 0, TAU);
    ctx.fill();
    ctx.restore();
    if (!imminent || Math.sin(this.time * 30) > -0.25) {
      const s = S * 0.016 * (1 + (imminent ? 0.2 : 0));
      ctx.save();
      ctx.translate(tx + wobble, ty);
      ctx.fillStyle = imminent ? '#c92a2a' : '#e8590c';
      ctx.strokeStyle = '#1b1712';
      ctx.lineWidth = dpr * 1.6;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-s, -s, s * 2, s * 2, dpr * 2) : ctx.rect(-s, -s, s * 2, s * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    /* --- onde de choc --- */
    if (this.boom.t < 0.6) {
      const k = this.boom.t / 0.6;
      const bx = cx + (this.boom.x - 0.5) * zoneR * 1.7;
      const by = cy + (this.boom.y - 0.5) * zoneR * 1.5;
      ctx.beginPath();
      ctx.arc(bx, by, S * 0.03 + k * S * 0.13, 0, TAU);
      ctx.strokeStyle = `rgba(232,89,12,${(1 - k) * 0.85})`;
      ctx.lineWidth = dpr * (3.4 - k * 2.6);
      ctx.stroke();
    }

    /* --- curseurs --- */
    for (const c of this.cursors) {
      const x = cx + (c.px - 0.5) * zoneR * 1.75;
      const y = cy + (c.py - 0.5) * zoneR * 1.55;
      const r = dpr * Math.max(2.6, S * 0.006);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = c.color;
      ctx.fill();
      ctx.lineWidth = dpr * 1.4;
      ctx.strokeStyle = '#1b1712';
      ctx.stroke();
      // micro traînée
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(c.angle) * r * 3.4, y - Math.cos(c.angle * 0.8) * r * 3.4);
      ctx.lineTo(x, y);
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = c.color;
      ctx.lineWidth = r * 0.9;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}
