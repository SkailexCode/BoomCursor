/**
 * BoomCursor — renderer/hazards.js
 * -------------------------------------------------------------
 * Rendu des dangers et des bonus :
 *  - dynamite Style 03 (fagot de 3 bâtons, tremble avant la détonation)
 *  - AoE d'avertissement orange pointillée
 *  - méga-bombe
 *  - bonus flottants (bouclier, surcharge)
 *  - traînées et chevrons de vent
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, lerp } from '../utils/math.js';
import { roundRect, hexAlpha } from './cursors.js';
import { COLORS, FONTS, isHighContrast } from './theme.js';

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

  /* ---------- Zone d'avertissement (Style 03) ---------- */
  // fond léger + secteur qui se remplit progressivement avec la mèche
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = COLORS.aoeFill;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 0.24;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.arc(sx, sy, r, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(tRatio, 0, 1));
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // contour pointillé orange (plus épais quand la détonation approche)
  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.lineDashOffset = -time * 26;
  ctx.lineWidth = 2.5 + stress * 3;
  ctx.strokeStyle = ORANGE;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // anneau d'alerte dans la dernière seconde
  if (imminent) {
    ctx.save();
    ctx.globalAlpha = 0.35 + pulse * 0.4;
    ctx.strokeStyle = '#e02424';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sx, sy, r + 7 + pulse * 3, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- Dynamite (Style 03 : fagot de 3 bâtons) ---------- */
  // Échelle adaptée à la taille réelle de la bombe (rayon écran de l'AoE).
  const ds = clamp(r / 120, 0.34, 0.95) * (1 + stress * 0.16 + (imminent ? pulse * 0.05 : 0));
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.sin(time * 63 + t.x) * 0.035 * stress); // tremblement avant explosion
  ctx.scale(ds * (1 + stress * 0.05), ds * (1 - stress * 0.12)); // squash de dernière seconde

  // ombre au sol
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.ellipse(0, 48, 44, 8, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // 3 bâtons rouges (centre devant), contour noir épais
  ctx.lineWidth = 4.5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  const hc = isHighContrast();
  const sticks = [
    { x: -38, y: -42, w: 24, h: 86, fill: hc ? '#c2410c' : '#b91c1c' },
    { x: 14, y: -42, w: 24, h: 86, fill: hc ? '#c2410c' : '#b91c1c' },
    { x: -13, y: -46, w: 26, h: 92, fill: hc ? '#ea580c' : '#ef4444' },
  ];
  for (const s of sticks) {
    ctx.fillStyle = s.fill;
    roundRect(ctx, s.x, s.y, s.w, s.h, 9);
    ctx.fill();
    ctx.stroke();
  }

  // reflets verticaux sur les bâtons gauche et centre
  ctx.fillStyle = '#fca5a5';
  roundRect(ctx, -31, -34, 4, 58, 2);
  ctx.fill();
  roundRect(ctx, -5, -38, 4, 68, 2);
  ctx.fill();

  // rougissement progressif sous stress
  if (stress > 0.02) {
    ctx.globalAlpha = stress * 0.28;
    ctx.fillStyle = '#e02424';
    roundRect(ctx, -41, -46, 82, 92, 10);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // mèche qui se consume en temps réel : consumée pâle, restante encre,
  // étincelle étoile posée sur le front de brûlure (flicker continu).
  const fusePt = (u) => {
    const v = 1 - u;
    return [
      3 * v * v * u * -2 + 3 * v * u * u * 6 + u * u * u * 16,
      v * v * v * -42 + 3 * v * v * u * -60 + 3 * v * u * u * -72 + u * u * u * -74,
    ];
  };
  const burned = clamp(tRatio, 0, 1);
  ctx.lineCap = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#c9b48a'; // partie déjà consumée
  ctx.beginPath();
  for (let i = 0; i <= 10; i++) {
    const [fx, fy] = fusePt((burned * i) / 10);
    if (i === 0) ctx.moveTo(fx, fy);
    else ctx.lineTo(fx, fy);
  }
  ctx.stroke();
  ctx.strokeStyle = INK; // partie restante
  ctx.beginPath();
  for (let i = 0; i <= 12; i++) {
    const [fx, fy] = fusePt(burned + ((1 - burned) * i) / 12);
    if (i === 0) ctx.moveTo(fx, fy);
    else ctx.lineTo(fx, fy);
  }
  ctx.stroke();

  // étincelle étoile sur le front de brûlure
  const [tipX, tipY] = fusePt(burned);
  const flick = 1 + Math.sin(time * 42 + t.x) * 0.16 + stress * 0.35;
  const sparkLocal = [
    [13.9, 0.2], [4.7, 1.8], [7.7, 10.7], [0.8, 4.4], [-4.3, 12.3],
    [-3.8, 3.0], [-13.1, 4.0], [-5.5, -1.5], [-12.0, -8.2], [-3.0, -5.6],
    [-1.9, -14.9], [1.7, -6.2], [9.6, -11.1], [5.1, -2.9],
  ];
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.scale(flick, flick);
  ctx.rotate(Math.sin(time * 31 + t.y) * 0.25);
  ctx.beginPath();
  sparkLocal.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = '#facc15';
  ctx.strokeStyle = ORANGE;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 2 sangles noires
  ctx.fillStyle = INK;
  ctx.fillRect(-41, -19, 82, 12);
  ctx.fillRect(-41, 12, 82, 12);

  // étiquette centrale
  ctx.fillStyle = CREAM;
  roundRect(ctx, -24, -6, 48, 18, 3);
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `800 17px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TNT', 0, 3.5);

  ctx.restore();

  /* Pas de chiffre sur la dynamite (Style 03) : l'imminence se lit au tremblement. */

  ctx.restore();
}

/* ============================================================== */
/* Bonus                                                         */
/* ============================================================== */

/**
 * Laser rotatif (espace monde, ctx déjà transformé).
 * `warning` : fine ligne pointillée pulsante qui défile ;
 * `active` : faisceau net centre → bord qui tourne.
 * @param {{phase:string, angle:number, width:number, left:number}} laser
 */
export function drawLaser(ctx, laser, zoneRadius, time, scale, ox = 0, oy = 0) {
  if (!laser || !zoneRadius) return;
  const px = (v) => v / scale;
  const ex = Math.cos(laser.angle) * zoneRadius;
  const ey = Math.sin(laser.angle) * zoneRadius;
  ctx.save();
  ctx.translate(ox, oy); // émetteur = centre mobile de la zone
  ctx.lineCap = 'round';
  if (laser.phase === 'warning') {
    const pulse = 0.45 + 0.3 * Math.sin(time * 11);
    ctx.save();
    ctx.setLineDash([px(12), px(9)]);
    ctx.lineDashOffset = -time * px(34);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = COLORS.laserWarn;
    ctx.lineWidth = px(1.8);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 0.35 + pulse * 0.6;
    ctx.fillStyle = COLORS.laserWarn;
    ctx.beginPath();
    ctx.arc(0, 0, px(5), 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  } else if (laser.phase === 'active') {
    // halo chaud
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = COLORS.laserGlow;
    ctx.lineWidth = px(11);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // cœur du faisceau
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = COLORS.laserCore;
    ctx.lineWidth = px(3.2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // liseré fin
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = COLORS.laserGlow;
    ctx.lineWidth = px(1.1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // émetteur central
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(0, 0, px(7), 0, TAU);
    ctx.fill();
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = px(2);
    ctx.stroke();
    ctx.fillStyle = COLORS.laserCore;
    ctx.beginPath();
    ctx.arc(0, 0, px(2.6), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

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
          phase: Math.random() * TAU,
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
      // ligne de courant courbe (tangage perpendiculaire qui ondule)
      const sway = Math.sin(s.life * 7 + (s.phase || 0)) * 12 * scale;
      const dlen = Math.hypot(dx, dy) || 1;
      const perpX = (-dy / dlen) * sway;
      const perpY = (dx / dlen) * sway;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + dx * 0.5 + perpX, sy + dy * 0.5 + perpY, sx + dx, sy + dy);
      ctx.stroke();
      // poussière emportée en tête de la bourrasque
      ctx.globalAlpha = fade * 0.55;
      ctx.fillStyle = ORANGE;
      ctx.beginPath();
      ctx.arc(sx + dx, sy + dy, Math.max(1, s.w * 0.9), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}
