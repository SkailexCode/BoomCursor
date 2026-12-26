/**
 * BoomCursor — renderer/hazards.js
 * -------------------------------------------------------------
 * Rendu des dangers : caisses de TNT + AoE d'avertissement +
 * décompte, et effets visuels des rafales de vent.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, lerp } from '../utils/math.js';
import { roundRect, hexAlpha } from './cursors.js';

const INK = '#1b1712';
const ORANGE = '#e8590c';
const CREAM = '#f2ede3';
const RED = '#c92a2a';

/* ============================================================== */
/* TNT                                                            */
/* ============================================================== */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x,y,radius,duration,fuse}} t
 * @param {(x:number,y:number)=>[number,number]} project
 * @param {number} scale
 * @param {number} time
 */
export function drawTnt(ctx, t, project, scale, time) {
  const [sx, sy] = project(t.x, t.y);
  const r = t.radius * scale;
  const remain = Math.max(0, t.duration - t.fuse);
  const tRatio = clamp(t.fuse / t.duration, 0, 1);
  const imminent = remain < CONFIG.tnt.blinkUnder;
  const pulse = 0.5 + 0.5 * Math.sin(time * (imminent ? 26 : 9));

  ctx.save();

  // --- Zone d'avertissement ---
  ctx.globalAlpha = (imminent ? 0.1 + pulse * 0.16 : 0.09) + tRatio * 0.05;
  ctx.fillStyle = imminent ? RED : ORANGE;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // contour pointillé animé
  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.lineDashOffset = -time * 26;
  ctx.lineWidth = imminent ? 2.6 : 2;
  ctx.strokeStyle = imminent ? RED : ORANGE;
  ctx.globalAlpha = imminent ? 0.95 : 0.6;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // arc de progression (temps restant)
  ctx.save();
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = hexAlpha(INK, 0.5);
  ctx.beginPath();
  ctx.arc(sx, sy, r - 1.5, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - tRatio));
  ctx.stroke();
  ctx.restore();

  // --- Caisse ---
  const cs = 26;
  const bob = Math.sin(time * 5 + (t.x + t.y) * 0.01) * 1.2;
  const cx = sx - cs / 2;
  const cy = sy - cs / 2 + bob;

  // ombre dure
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = INK;
  roundRect(ctx, cx + 2.5, cy + 3.5, cs, cs, 5);
  ctx.fill();
  ctx.globalAlpha = 1;

  // corps
  ctx.fillStyle = imminent && pulse > 0.5 ? '#f0660f' : ORANGE;
  roundRect(ctx, cx, cy, cs, cs, 5);
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // bandes
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, cx, cy, cs, cs, 5);
  ctx.clip();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#fff';
  ctx.fillRect(cx, cy + cs * 0.42, cs, cs * 0.16);
  ctx.restore();

  // texte TNT
  ctx.fillStyle = '#fff';
  ctx.font = '900 9px Inter, "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TNT', sx, cy + cs / 2 + bob * 0 + 0.5);

  // mèche
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx + cs - 4, cy + 2);
  ctx.quadraticCurveTo(cx + cs + 4, cy - 6, cx + cs + 1, cy - 11);
  ctx.stroke();
  // étincelle de mèche
  const sparkR = 1.8 + pulse * 1.6;
  ctx.fillStyle = '#ffd43b';
  ctx.beginPath();
  ctx.arc(cx + cs + 1, cy - 11, sparkR, 0, TAU);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.arc(cx + cs + 1, cy - 11, sparkR * 2.1, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // --- Décompte 3 / 2 / 1 ---
  if (remain <= 3.02) {
    const digit = Math.max(1, Math.ceil(remain));
    const frac = remain - Math.floor(remain); // 1 → 0 dans la seconde
    const pop = 1 + (1 - frac) * 0.22;
    const alpha = clamp(remain * 3, 0, 1) * (0.55 + 0.45 * frac);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(sx, sy - cs / 2 - 19);
    ctx.scale(pop, pop);
    ctx.font = '900 22px Inter, "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = CREAM;
    ctx.strokeText(String(digit), 0, 0);
    ctx.fillStyle = digit === 1 ? RED : INK;
    ctx.fillText(String(digit), 0, 0);
    ctx.restore();
  }

  ctx.restore();
}

/* ============================================================== */
/* VENT                                                           */
/* ============================================================== */

/**
 * Traînées et chevrons qui matérialisent une rafale.
 * Système purement visuel — la physique vit dans engine/hazards.js.
 */
export class WindVisuals {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.streaks = [];
    this.spawnAcc = 0;
    this.intensity = 0;
    this.dirX = 1;
    this.dirY = 0;
  }

  reset() {
    this.streaks.length = 0;
    this.spawnAcc = 0;
    this.intensity = 0;
  }

  update(dt, wind, zoneRadius) {
    this.intensity = wind.intensity;
    this.dirX = wind.dirX || 1;
    this.dirY = wind.dirY || 0;

    if (wind.active && this.intensity > 0.05) {
      this.spawnAcc += dt * lerp(16, 54, this.intensity);
      while (this.spawnAcc >= 1 && this.streaks.length < 130) {
        this.spawnAcc -= 1;
        // Apparition dans un disque légèrement plus large que l'arène :
        // les traînées traversent visiblement la zone de jeu.
        const a = Math.random() * TAU;
        const rad = Math.sqrt(Math.random()) * zoneRadius * 1.15;
        const speed = lerp(520, 1500, Math.random()) * (0.6 + this.intensity);
        this.streaks.push({
          x: Math.cos(a) * rad,
          y: Math.sin(a) * rad,
          vx: this.dirX * speed,
          vy: this.dirY * speed,
          len: lerp(18, 64, Math.random()) * (0.7 + this.intensity),
          life: 0,
          max: lerp(0.35, 0.72, Math.random()),
          w: lerp(1.4, 3.2, Math.random()),
        });
      }
    } else {
      this.spawnAcc = 0;
    }

    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const s = this.streaks[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.life >= s.max) this.streaks.splice(i, 1);
    }
  }

  draw(ctx, project, scale) {
    if (!this.streaks.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    for (const s of this.streaks) {
      const t = s.life / s.max;
      const [sx, sy] = project(s.x, s.y);
      const dx = (s.vx / Math.hypot(s.vx, s.vy)) * -s.len * scale;
      const dy = (s.vy / Math.hypot(s.vx, s.vy)) * -s.len * scale;
      const fade = Math.sin(Math.PI * clamp(t, 0, 1));
      ctx.globalAlpha = fade * 0.42;
      ctx.strokeStyle = INK;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + dx, sy + dy);
      ctx.stroke();
      // pointe
      ctx.globalAlpha = fade * 0.55;
      ctx.strokeStyle = ORANGE;
      ctx.lineWidth = Math.max(1, s.w * 0.7);
      ctx.beginPath();
      ctx.moveTo(sx + dx * 0.86, sy + dy * 0.86);
      ctx.lineTo(sx + dx, sy + dy);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}
