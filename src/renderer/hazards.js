/**
 * BoomCursor — renderer/hazards.js
 * -------------------------------------------------------------
 * Rendu des dangers et des bonus :
 *  - caisses de TNT (tremble, gonfle, rougit avant la détonation)
 *  - AoE d'avertissement + décompte 3·2·1 + étincelles de mèche
 *  - méga-bombe
 *  - bonus flottants (bouclier, surcharge)
 *  - traînées et chevrons de vent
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

export function drawTnt(ctx, t, project, scale, time) {
  const [bx, by] = project(t.x, t.y);
  const r = t.radius * scale;
  const remain = Math.max(0, t.duration - t.fuse);
  const tRatio = clamp(t.fuse / t.duration, 0, 1);
  const imminent = remain < CONFIG.tnt.blinkUnder;
  const mega = !!t.mega;

  // Tremblement d'anticipation : l'amplitude monte avec l'imminence.
  const stress = imminent ? 1 - remain / CONFIG.tnt.blinkUnder : 0;
  const jitter = stress * (mega ? 4.4 : 3.2);
  const sx = bx + Math.sin(time * 62 + t.x) * jitter;
  const sy = by + Math.cos(time * 55 + t.y) * jitter;

  const pulse = 0.5 + 0.5 * Math.sin(time * (imminent ? 26 : 9));

  ctx.save();

  /* ---------- Zone d'avertissement ---------- */
  const heat = imminent ? 1 : tRatio * 0.7;
  ctx.globalAlpha = (imminent ? 0.12 + pulse * 0.18 : 0.08) + tRatio * 0.06;
  ctx.fillStyle = imminent ? RED : ORANGE;
  ctx.beginPath();
  ctx.arc(sx, sy, r * (1 + stress * 0.03), 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // contour pointillé animé
  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.lineDashOffset = -time * (imminent ? 46 : 26);
  ctx.lineWidth = imminent ? 3 : 2;
  ctx.strokeStyle = imminent ? RED : ORANGE;
  ctx.globalAlpha = imminent ? 0.95 : 0.6;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // arc de progression (temps restant) + liseré de danger
  ctx.save();
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = hexAlpha(INK, 0.5);
  ctx.beginPath();
  ctx.arc(sx, sy, r - 1.5, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - tRatio));
  ctx.stroke();

  if (heat > 0.15) {
    ctx.globalAlpha = heat * 0.5;
    ctx.strokeStyle = RED;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([2, 9]);
    ctx.beginPath();
    ctx.arc(sx, sy, r - 7, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();

  /* ---------- Caisse ---------- */
  const baseSize = mega ? 44 : 26;
  const cs = baseSize * (1 + stress * 0.28); // gonfle avant d'exploser
  const bob = Math.sin(time * (mega ? 3.4 : 5) + (t.x + t.y) * 0.01) * 1.2;
  const cx = sx - cs / 2;
  const cy = sy - cs / 2 + bob;

  // ombre dure
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = INK;
  roundRect(ctx, cx + 2.5, cy + 3.5, cs, cs, 6);
  ctx.fill();
  ctx.globalAlpha = 1;

  // corps : du orange au rouge quand ça va péter
  const bodyColor = imminent
    ? (pulse > 0.5 ? '#e8380f' : '#c92a2a')
    : ORANGE;
  ctx.fillStyle = bodyColor;
  roundRect(ctx, cx, cy, cs, cs, mega ? 8 : 5);
  ctx.fill();
  ctx.lineWidth = mega ? 3.4 : 2.4;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // bandes
  ctx.save();
  roundRect(ctx, cx, cy, cs, cs, mega ? 8 : 5);
  ctx.clip();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#fff';
  ctx.fillRect(cx, cy + cs * 0.42, cs, cs * 0.16);
  ctx.restore();

  // texte
  ctx.fillStyle = '#fff';
  ctx.font = `900 ${mega ? 14 : 9}px Inter, "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TNT', sx, cy + cs / 2 + 0.5);

  // mèche
  ctx.strokeStyle = INK;
  ctx.lineWidth = mega ? 2.6 : 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx + cs - 4, cy + 2);
  ctx.quadraticCurveTo(cx + cs + (mega ? 8 : 4), cy - 8, cx + cs + 1, cy - (mega ? 15 : 11));
  ctx.stroke();

  // étincelles de mèche (2 à 3 points qui dansent)
  const tipX = cx + cs + 1;
  const tipY = cy - (mega ? 15 : 11);
  for (let i = 0; i < (mega ? 5 : 3); i++) {
    const a = time * (7 + i * 2.3) + i * 2.1;
    const rad = (mega ? 4.2 : 2.6) + Math.sin(time * 9 + i) * 1.6;
    ctx.globalAlpha = 0.55 + Math.sin(time * 14 + i * 2) * 0.35;
    ctx.fillStyle = i % 2 ? '#ffd43b' : ORANGE;
    ctx.beginPath();
    ctx.arc(tipX + Math.cos(a) * rad, tipY + Math.sin(a) * rad * 0.7, (mega ? 1.9 : 1.3), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  /* ---------- Décompte 3 / 2 / 1 ---------- */
  const showDigits = remain <= (mega ? 4.02 : 3.02);
  if (showDigits) {
    const digit = Math.max(1, Math.ceil(remain));
    const frac = remain - Math.floor(remain);
    const pop = 1 + (1 - frac) * 0.26;
    const alpha = clamp(remain * 3, 0, 1) * (0.55 + 0.45 * frac);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(sx, sy - cs / 2 - (mega ? 30 : 19));
    ctx.scale(pop, pop);
    ctx.font = `900 ${mega ? 30 : 22}px Inter, "Segoe UI", system-ui, sans-serif`;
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
/* Bonus                                                         */
/* ============================================================== */

export function drawPickup(ctx, pk, project, scale, time) {
  const [sx, sy0] = project(pk.x, pk.y);
  const bob = Math.sin(time * 2.6 + pk.x * 0.01) * 4;
  const sy = sy0 + bob;
  const isShield = pk.type === 'shield';
  const color = isShield ? '#1971c2' : '#f08c00';
  const remain = pk.max - pk.life;
  const dying = remain < 3;
  const blink = dying ? 0.45 + 0.55 * Math.abs(Math.sin(time * 9)) : 1;
  const size = 15;

  ctx.save();
  ctx.globalAlpha = blink;

  // halo
  ctx.globalAlpha = blink * 0.16;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(sx, sy, size * 2.1, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = blink;

  // anneau pointillé qui tourne
  ctx.strokeStyle = hexAlpha(color, 0.55);
  ctx.lineWidth = 1.6;
  ctx.setLineDash([3, 5]);
  ctx.lineDashOffset = time * 26;
  ctx.beginPath();
  ctx.arc(sx, sy, size * 1.55, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);

  // ombre dure
  ctx.globalAlpha = blink * 0.2;
  ctx.fillStyle = INK;
  roundRect(ctx, sx - size + 2, sy - size + 3, size * 2, size * 2, 8);
  ctx.fill();
  ctx.globalAlpha = blink;

  // pastille
  ctx.fillStyle = '#fff';
  roundRect(ctx, sx - size, sy - size, size * 2, size * 2, 8);
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // icône
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (isShield) {
    // bouclier
    ctx.beginPath();
    ctx.moveTo(sx, sy - 8);
    ctx.lineTo(sx + 7, sy - 5);
    ctx.lineTo(sx + 7, sy + 2);
    ctx.quadraticCurveTo(sx + 6, sy + 7, sx, sy + 9);
    ctx.quadraticCurveTo(sx - 6, sy + 7, sx - 7, sy + 2);
    ctx.lineTo(sx - 7, sy - 5);
    ctx.closePath();
    ctx.stroke();
    ctx.globalAlpha = blink * 0.25;
    ctx.fill();
    ctx.globalAlpha = blink;
  } else {
    // éclair
    ctx.beginPath();
    ctx.moveTo(sx + 2, sy - 9);
    ctx.lineTo(sx - 6, sy + 1);
    ctx.lineTo(sx - 0.5, sy + 1);
    ctx.lineTo(sx - 2, sy + 9);
    ctx.lineTo(sx + 6, sy - 2);
    ctx.lineTo(sx + 0.5, sy - 2);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
  void scale;
}

/* ============================================================== */
/* VENT                                                           */
/* ============================================================== */

export class WindVisuals {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.streaks = [];
    this.spawnAcc = 0;
    this.intensity = 0;
    this.dirX = 1;
    this.dirY = 0;
    this.squall = false;
  }

  reset() {
    this.streaks.length = 0;
    this.spawnAcc = 0;
    this.intensity = 0;
    this.squall = false;
  }

  update(dt, wind, zoneRadius) {
    this.intensity = wind.intensity;
    this.dirX = wind.dirX || 1;
    this.dirY = wind.dirY || 0;
    this.squall = !!wind.squall;

    if (wind.active && this.intensity > 0.05) {
      this.spawnAcc += dt * lerp(10, 34, this.intensity) * (this.squall ? 1.6 : 1);
      while (this.spawnAcc >= 1 && this.streaks.length < 160) {
        this.spawnAcc -= 1;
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
      const sp = Math.hypot(s.vx, s.vy) || 1;
      const dx = (s.vx / sp) * -s.len * scale;
      const dy = (s.vy / sp) * -s.len * scale;
      const fade = Math.sin(Math.PI * clamp(t, 0, 1));
      ctx.globalAlpha = fade * (this.squall ? 0.4 : 0.26);
      ctx.strokeStyle = INK;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + dx, sy + dy);
      ctx.stroke();
      ctx.globalAlpha = fade * 0.5;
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
