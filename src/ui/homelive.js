/**
 * BoomCursor — ui/homelive.js
 * -------------------------------------------------------------
 * L'arène de l'accueil, en plein écran derrière l'interface :
 * grille de points, grande zone circulaire rouge hachurée qui se
 * referme, cercle sûr pointillé, curseurs colorés avec traînées,
 * TNT à mèche et bourrasques de vent.
 *
 * ~30 fps, zéro allocation par frame, arrêt immédiat en partie.
 */

import { TAU } from '../utils/math.js';

const PAPER = '#f2ede3';
const CARD = '#f7f3ea';
const INK = '#1b1712';
const ORANGE = '#e8590c';
const RED = '#c92a2a';
const DOT = '#d8cfbd';

/** #rrggbb + alpha → rgba() : robuste sur tous les navigateurs. */
function alpha(hex, a) {
  const h = (hex || '').replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(27,23,18,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const CURSORS = [
  { name: 'SQUIDUU', color: '#f08c00', a: -0.9, r: 0.52, speed: 0.11, drift: 0.9 },
  { name: 'Aymeric', color: '#1971c2', a: 0.35, r: 0.62, speed: -0.14, drift: 0.7 },
  { name: 'Milo', color: '#2f9e44', a: 2.2, r: 0.46, speed: 0.17, drift: 1.1 },
  { name: 'Lina', color: '#c2255c', a: 3.4, r: 0.58, speed: -0.09, drift: 0.8 },
  { name: 'Pixel', color: '#7048e8', a: 4.6, r: 0.66, speed: 0.13, drift: 1 },
  { name: 'Nao', color: '#0ca678', a: 5.5, r: 0.38, speed: -0.19, drift: 0.85 },
];

export class HomeLive {
  constructor(canvasId = 'home-live') {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.raf = null;
    this.time = 0;
    this.last = 0;
    this.acc = 0;
    this.cycle = 0;
    this.tnt = { x: 0.34, y: 0.7, fuse: 0.6, duration: 4.2 };
    this.boom = { t: 99, x: 0.34, y: 0.7 };
    this.cursors = CURSORS.map((c, i) => ({
      ...c,
      ang: c.a,
      px: 0.5,
      py: 0.5,
      trail: [],
      trailT: i * 0.2,
    }));
  }

  start() {
    if (!this.ctx || this.raf) return;
    this.last = performance.now();
    this.acc = 0;
    try {
      this.#draw();
    } catch {
      /* noop */
    }
    const loop = (now) => {
      const dt = Math.min(0.06, (now - this.last) / 1000);
      this.last = now;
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
    this.cycle += dt;

    for (const c of this.cursors) {
      c.ang += c.speed * dt;
      const wob = Math.sin(this.time * 0.7 + c.a) * 0.06;
      c.px = 0.5 + Math.cos(c.ang) * (c.r + wob);
      c.py = 0.5 + Math.sin(c.ang * c.drift) * (c.r + wob) * 0.78;

      c.trailT += dt;
      if (c.trailT > 0.09) {
        c.trailT = 0;
        c.trail.push([c.px, c.py]);
        if (c.trail.length > 7) c.trail.shift();
      }
    }

    this.tnt.fuse += dt;
    if (this.tnt.fuse > this.tnt.duration) {
      this.tnt.fuse = 0;
      // une caisse près du bord de la zone, jamais sous le bloc central
      const a = Math.random() * TAU;
      this.tnt.x = 0.5 + Math.cos(a) * 0.3;
      this.tnt.y = 0.5 + Math.sin(a) * 0.24;
      this.boom = { t: 0, x: this.tnt.x, y: this.tnt.y };
    }
    this.boom.t += dt;
  }

  /** Palette courante (relue quand le thème change). */
  #palette() {
    const theme = document.documentElement.dataset.theme || 'light';
    if (this._pal && this._pal.theme === theme) return this._pal;
    const cs = getComputedStyle(this.canvas);
    const g = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    this._pal = {
      theme,
      paper: g('--cream', PAPER),
      card: g('--card', CARD),
      ink: g('--ink', INK),
      orange: g('--orange', ORANGE),
      dot: g('--dot', DOT),
    };
    return this._pal;
  }

  #draw() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const P = this.#palette();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || window.innerWidth;
    const cssH = canvas.clientHeight || window.innerHeight;
    const w = Math.round(cssW * dpr);
    const h = Math.round(cssH * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = P.paper;
    ctx.fillRect(0, 0, w, h);

    /* ---------------- grille de points (mise en cache) ---------------- */
    const cacheKey = `${w}x${h}:${dpr}:${P.theme}:${P.dot}`;
    if (!this._dotCanvas || this._dotKey !== cacheKey) {
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (octx) {
        const step = Math.max(20, Math.round(Math.min(cssW, cssH) / 28)) * dpr;
        const rDot = Math.max(1, dpr * 1.1);
        octx.fillStyle = P.dot;
        octx.beginPath();
        for (let y = step / 2; y < h; y += step) {
          for (let x = step / 2; x < w; x += step) {
            octx.moveTo(x + rDot, y);
            octx.arc(x, y, rDot, 0, TAU);
          }
        }
        octx.fill();
      }
      this._dotCanvas = off;
      this._dotKey = cacheKey;
    }
    ctx.drawImage(this._dotCanvas, 0, 0);

    // on centre l'arène sur la zone utile (le rail occupe la gauche)
    const railPx =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rail-w')) || 0;
    const cx = w * 0.5 + (railPx * dpr) / 2;
    const cy = h * 0.47;
    const baseR = Math.min(w * 0.36, h * 0.46);
    const phase = (this.cycle % 26) / 26;
    const zoneR = baseR * (1 - phase * 0.16);

    /* ---------------- anneau hachuré (zone mortelle) ---------------- */
    const outer = Math.hypot(w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(cx, cy, zoneR, 0, TAU, true);
    ctx.clip('evenodd');

    ctx.fillStyle = 'rgba(232,89,12,0.035)';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(201,42,42,0.16)';
    ctx.lineWidth = dpr * 2;
    ctx.beginPath();
    const hatch = Math.max(26, Math.round(Math.min(w, h) / 26));
    const off = (this.time * 7) % hatch;
    for (let d = -outer; d < outer * 2; d += hatch) {
      ctx.moveTo(d + off, -h);
      ctx.lineTo(d + off + w + h, h * 2);
    }
    ctx.stroke();
    ctx.restore();

    /* ---------------- disque sûr ---------------- */
    ctx.beginPath();
    ctx.arc(cx, cy, zoneR, 0, TAU);
    ctx.fillStyle = P.card;
    ctx.fill();

    const glow = ctx.createRadialGradient(cx, cy, zoneR * 0.1, cx, cy, zoneR);
    glow.addColorStop(0, 'rgba(255,255,255,0.5)');
    glow.addColorStop(0.7, 'rgba(255,255,255,0.12)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, zoneR, 0, TAU);
    ctx.strokeStyle = RED;
    ctx.lineWidth = dpr * 2.6;
    ctx.stroke();

    /* ---------------- cercles pointillés internes ---------------- */
    ctx.save();
    ctx.setLineDash([dpr * 4, dpr * 6]);
    ctx.lineDashOffset = -this.time * 9;
    ctx.strokeStyle = alpha(P.ink, 0.26);
    ctx.lineWidth = dpr * 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, zoneR * 0.74, 0, TAU);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.setLineDash([dpr * 2.5, dpr * 5]);
    ctx.strokeStyle = alpha(P.ink, 0.13);
    ctx.lineWidth = dpr * 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, zoneR * 0.42, 0, TAU);
    ctx.stroke();
    ctx.restore();

    /* ---------------- TNT + onde de choc ---------------- */
    const remain = this.tnt.duration - this.tnt.fuse;
    const imminent = remain < 0.85;
    const tx = cx + (this.tnt.x - 0.5) * zoneR * 1.9;
    const ty = cy + (this.tnt.y - 0.5) * zoneR * 1.6;

    ctx.save();
    ctx.globalAlpha = imminent ? 0.15 : 0.07;
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.arc(tx, ty, zoneR * 0.16, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.setLineDash([dpr * 3, dpr * 4]);
    ctx.strokeStyle = imminent ? 'rgba(201,42,42,0.6)' : 'rgba(201,42,42,0.3)';
    ctx.lineWidth = dpr * 1.5;
    ctx.beginPath();
    ctx.arc(tx, ty, zoneR * 0.16, 0, TAU);
    ctx.stroke();
    ctx.restore();

    if (!imminent || Math.sin(this.time * 26) > -0.3) {
      const s = zoneR * (imminent ? 0.028 : 0.024);
      ctx.save();
      ctx.translate(tx + (imminent ? Math.sin(this.time * 40) * dpr : 0), ty);
      ctx.fillStyle = imminent ? RED : ORANGE;
      ctx.strokeStyle = P.ink;
      ctx.lineWidth = dpr * 1.6;
      ctx.beginPath();
      ctx.roundRect(-s, -s, s * 2, s * 2, dpr * 2);
      ctx.fill();
      ctx.stroke();
      // petites stries de caisse
      ctx.strokeStyle = 'rgba(27,23,18,0.35)';
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.moveTo(-s * 0.6, 0);
      ctx.lineTo(s * 0.6, 0);
      ctx.stroke();
      ctx.restore();
    }

    if (this.boom.t < 0.7) {
      const k = this.boom.t / 0.7;
      const bx = cx + (this.boom.x - 0.5) * zoneR * 1.9;
      const by = cy + (this.boom.y - 0.5) * zoneR * 1.6;
      ctx.beginPath();
      ctx.arc(bx, by, zoneR * 0.16 + k * zoneR * 0.5, 0, TAU);
      ctx.strokeStyle = `rgba(232,89,12,${(1 - k) * 0.7})`;
      ctx.lineWidth = dpr * (4 - k * 3);
      ctx.stroke();
    }

    /* ---------------- bourrasques de vent ---------------- */
    ctx.save();
    ctx.strokeStyle = alpha(P.ink, 0.12);
    ctx.lineWidth = dpr * 1.6;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const t = (this.time * 0.18 + i * 0.27) % 1;
      const y = cy + Math.sin(i * 2.1) * zoneR * 0.8;
      const x0 = cx - zoneR + t * zoneR * 2;
      const len = zoneR * (0.1 + (i % 3) * 0.05);
      ctx.globalAlpha = Math.sin(t * Math.PI) * 0.9;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + len, y - len * 0.12);
      ctx.stroke();
    }
    ctx.restore();

    /* ---------------- curseurs ---------------- */
    // sur petit écran ils passent derrière le titre : on les atténue
    const dim = w / dpr < 620 ? 0.4 : 1;
    for (const c of this.cursors) {
      const x = cx + (c.px - 0.5) * zoneR * 2.05;
      const y = cy + (c.py - 0.5) * zoneR * 1.75;

      // traînée
      ctx.save();
      ctx.strokeStyle = c.color;
      ctx.lineWidth = dpr * 2.2;
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.35 * dim;
      ctx.beginPath();
      c.trail.forEach(([px, py], i) => {
        const tx2 = cx + (px - 0.5) * zoneR * 2.05;
        const ty2 = cy + (py - 0.5) * zoneR * 1.75;
        if (i === 0) ctx.moveTo(tx2, ty2);
        else ctx.lineTo(tx2, ty2);
      });
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();

      // flèche
      const s = Math.max(dpr * 5.5, zoneR * 0.045);
      ctx.save();
      ctx.globalAlpha = dim;
      ctx.translate(x, y);
      ctx.rotate(-0.5 + Math.sin(this.time * 0.5 + c.a) * 0.35);
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.78, s * 0.86);
      ctx.lineTo(0, s * 0.5);
      ctx.lineTo(-s * 0.78, s * 0.86);
      ctx.closePath();
      ctx.fillStyle = c.color;
      ctx.fill();
      ctx.lineWidth = dpr * 1.6;
      ctx.strokeStyle = P.ink;
      ctx.stroke();
      ctx.restore();

      // étiquette (masquée sur petit écran pour ne pas gêner la lecture)
      if (w / dpr < 620) continue;
      const label = c.name;
      ctx.save();
      ctx.font = `800 ${Math.round(9.5 * dpr)}px ui-sans-serif, system-ui, -apple-system, Segoe UI, Arial`;
      const tw = ctx.measureText(label).width;
      const padX = dpr * 5;
      const hgt = dpr * 15;
      const bw = tw + padX * 2;
      const bx = x + s * 0.5;
      const by = y + s * 0.9;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, hgt, dpr * 5);
      ctx.fillStyle = P.card;
      ctx.fill();
      ctx.lineWidth = dpr * 1.4;
      ctx.strokeStyle = c.color;
      ctx.stroke();
      ctx.fillStyle = P.ink;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + padX, by + hgt / 2 + dpr * 0.5);
      ctx.restore();
    }

    /* ---------------- petit repère central ---------------- */
    ctx.beginPath();
    ctx.arc(cx, cy, dpr * 3, 0, TAU);
    ctx.fillStyle = alpha(P.ink, 0.18);
    ctx.fill();
  }
}
