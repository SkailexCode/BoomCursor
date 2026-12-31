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
import { COLORS, isHighContrast } from './theme.js';
import {
  getTntSprite,
  getGlowSprite,
  fusePoint,
  FUSE_TIP,
  SPARK_RAYS,
  SPARK_DOTS,
} from './spriteArt.js';

const INK = '#1b1712';
const ORANGE = '#e8590c';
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
  const falling = !!t.meteor && t.fall > 0;

  // Tremblement d'anticipation : l'amplitude monte avec l'imminence.
  const stress = imminent ? 1 - remain / CONFIG.tnt.blinkUnder : 0;
  const jitter = stress * (mega ? 4.4 : 3.2);
  const sx = bx + Math.sin(time * 62 + t.x) * jitter;
  const sy = by + Math.cos(time * 55 + t.y) * jitter;

  const pulse = 0.5 + 0.5 * Math.sin(time * (imminent ? 26 : 9));

  ctx.save();

  /* ---------- Météore en chute : traînée incandescente ---------- */
  if (falling) {
    const speed = Math.hypot(t.tx - t.sx, t.ty - t.sy) / Math.max(0.1, t.fallTotal);
    const trailLen = clamp(speed * 0.9, 40, 140) * scale;
    const a = Math.atan2(t.ty - t.sy, t.tx - t.sx);
    const ex = sx - Math.cos(a) * trailLen;
    const ey = sy - Math.sin(a) * trailLen;
    const grad = ctx.createLinearGradient(ex, ey, sx, sy);
    grad.addColorStop(0, 'rgba(255,140,40,0)');
    grad.addColorStop(0.5, 'rgba(255,150,50,0.55)');
    grad.addColorStop(1, 'rgba(255,220,140,0.95)');
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = grad;
    ctx.lineWidth = clamp(r * 0.5, 6, 22);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    // halo de tête
    ctx.globalAlpha = 0.4 + 0.2 * Math.sin(time * 30);
    ctx.fillStyle = 'rgba(255,210,120,0.9)';
    ctx.beginPath();
    ctx.arc(sx, sy, clamp(r * 0.7, 5, 24), 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /* ---------- En chute : tête incandescente, pas d'AoE encore ---------- */
  if (falling) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#2b2118';
    ctx.beginPath();
    ctx.arc(sx, sy, clamp(r * 0.34, 4, 14), 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffb84d';
    ctx.beginPath();
    ctx.arc(sx, sy, clamp(r * 0.2, 3, 10), 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }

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

  // Corps semi-réaliste pré-rendu (bâtons en dégradés satinés, sangles
  // et rivets, étiquette kraft « TNT », ombre douce au sol) : baké une
  // fois sur offscreen canvas (spriteArt.js), simple blit ici.
  const tntBody = getTntSprite();
  if (tntBody) {
    ctx.drawImage(tntBody.canvas, -tntBody.ox, -tntBody.oy, tntBody.w, tntBody.h);
  }

  // rougissement progressif sous stress
  if (stress > 0.02) {
    ctx.globalAlpha = stress * 0.28;
    ctx.fillStyle = '#e02424';
    roundRect(ctx, -41, -46, 82, 92, 10);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Mèche semi-réaliste (SVG) : elle se consume de la pointe libre
  // (28,-88) vers les bâtons. Le front de brûlure porte halo, volutes
  // de fumée et étincelles animées au scintillement du timer.
  const burned = clamp(tRatio, 0, 1);
  const sparkV = 1 - burned;
  const [spx, spy] = fusePoint(sparkV);
  const fuseSeg = (v0, v1) => {
    ctx.beginPath();
    for (let i = 0; i <= 14; i++) {
      const [fx, fy] = fusePoint(v0 + ((v1 - v0) * i) / 14);
      if (i === 0) ctx.moveTo(fx, fy);
      else ctx.lineTo(fx, fy);
    }
  };
  ctx.lineCap = 'round';
  // partie déjà consumée (sombre, côté pointe libre)
  ctx.strokeStyle = '#57534e';
  ctx.lineWidth = 5;
  ctx.globalAlpha = 0.9;
  fuseSeg(sparkV, 1);
  ctx.stroke();
  ctx.globalAlpha = 1;
  // partie restante : base encre + doré + pointillés orange (fidèle SVG)
  ctx.lineWidth = 6.5;
  ctx.strokeStyle = '#292524';
  fuseSeg(0, sparkV);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#a16207';
  fuseSeg(0, sparkV);
  ctx.stroke();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = '#d97706';
  ctx.setLineDash([3, 4]);
  fuseSeg(0, sparkV);
  ctx.stroke();
  ctx.setLineDash([]);

  // volutes de fumée qui s'échappent du front de brûlure
  ctx.strokeStyle = '#78716c';
  ctx.lineWidth = 3;
  for (const [off, ph] of [
    [0, 0],
    [-7, 2.1],
  ]) {
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.moveTo(spx + off, spy - 3);
    ctx.quadraticCurveTo(
      spx + off - 6 + Math.sin(time * 2.6 + ph) * 3,
      spy - 16,
      spx + off - 3 + Math.sin(time * 3.4 + ph) * 4,
      spy - 30,
    );
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // étincelles : géométrie du SVG translatée sur le front de brûlure,
  // scintillement déterministe par tranches de 1/24 s (saccade réelle).
  const frame = Math.floor(time * 24);
  const hash = (i) => {
    const x = Math.sin(i * 127.1 + frame * 311.7 + t.x * 0.37) * 43758.5453;
    return x - Math.floor(x);
  };
  const flick = 0.8 + hash(7) * 0.45 + stress * 0.35;
  const glow = getGlowSprite();
  if (glow) {
    const gw = 46 * flick * (1 + stress * 0.5);
    ctx.drawImage(glow, spx - gw / 2, spy - gw / 2, gw, gw);
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < SPARK_RAYS.length; i++) {
    const ray = SPARK_RAYS[i];
    const f = 0.7 + hash(i) * 0.55;
    ctx.strokeStyle = ray.c;
    ctx.lineWidth = ray.w;
    ctx.globalAlpha = 0.75 + hash(i + 31) * 0.25;
    ctx.beginPath();
    ctx.moveTo(spx + (ray.x1 - FUSE_TIP[0]) * f, spy + (ray.y1 - FUSE_TIP[1]) * f);
    ctx.lineTo(spx + (ray.x2 - FUSE_TIP[0]) * f, spy + (ray.y2 - FUSE_TIP[1]) * f);
    ctx.stroke();
  }
  ctx.fillStyle = '#fde047';
  for (let i = 0; i < SPARK_DOTS.length; i++) {
    const d = SPARK_DOTS[i];
    const f = 0.7 + hash(i + 53) * 0.55;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(spx + (d.x - FUSE_TIP[0]) * f, spy + (d.y - FUSE_TIP[1]) * f, d.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // cœur incandescent du front de brûlure
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.arc(spx, spy, 4.4 * flick, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.arc(spx, spy, 2.8 * flick, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(spx, spy, 1.5 * flick, 0, TAU);
  ctx.fill();

  // (sangles + étiquette kraft : bakées dans le sprite du corps)

  ctx.restore();

  /* Pas de chiffre sur la dynamite (Style 03) : l'imminence se lit au tremblement. */

  ctx.restore();
}

/* ============================================================== */
/* Bonus                                                         */
/* ============================================================== */

/**
 * Laser rotatif semi-réaliste (espace monde, ctx déjà transformé).
 * `warning` : fine ligne pointillée pulsante qui défile ;
 * `active` : halo doux + cœur coloré + cœur blanc (référence SVG),
 * émetteur central ancré sur le centre mobile de la zone.
 * @param {{phase:string, angle:number, width:number, left:number}} laser
 */
/**
 * Mine magnétique : pastille sombre à 3 bâtons, cœur qui clignote
 * (lent pendant l'armement, rapide armée), cercle de déclenchement
 * pointillé et anneau de la couleur du poseur. Lisible en 1 seconde,
 * aucun danger sans télégraphe (armement + cercle affichés).
 */
export function drawMine(ctx, m, project, scale, time) {
  const cfg = CONFIG.mousePlay.mine;
  const [sx, sy] = project(m.x, m.y);
  const s = clamp(scale, 0.45, 2.2);
  const armed = m.armed === true || (time - (m.placedAt ?? 0)) * 1000 >= cfg.armMs;
  const armRatio = clamp(((time - (m.placedAt ?? 0)) * 1000) / cfg.armMs, 0, 1);

  ctx.save();

  // --- zones au sol ---
  if (armed) {
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.arc(sx, sy, cfg.killRadius * scale, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = RED;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    ctx.lineDashOffset = -time * 26;
    ctx.beginPath();
    ctx.arc(sx, sy, cfg.triggerRadius * scale, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  } else {
    // armement en cours : arc de progression autour de la mine
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(sx, sy, 24 * s, -Math.PI / 2, -Math.PI / 2 + TAU * armRatio);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // --- arcs magnétiques tournants ---
  ctx.strokeStyle = m.color || INK;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.85;
  for (let i = 0; i < 4; i++) {
    const a0 = time * 1.9 + (i * TAU) / 4;
    ctx.beginPath();
    ctx.arc(sx, sy, 21 * s, a0, a0 + 0.7);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // --- corps : socle + 3 mini-bâtons de dynamite ---
  const bodyR = 13 * s;
  ctx.fillStyle = '#2b2118';
  ctx.beginPath();
  ctx.arc(sx, sy + 3 * s, bodyR, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let i = -1; i <= 1; i++) {
    ctx.save();
    ctx.translate(sx + i * 6.5 * s, sy + 2 * s);
    ctx.rotate(i * 0.26);
    ctx.fillStyle = '#c1442e';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    roundRect(ctx, -3.4 * s, -13 * s, 6.8 * s, 15 * s, 3 * s);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // --- cœur clignotant (rythme = état d'armement) ---
  const blink = armed ? (Math.sin(time * 14) > 0 ? 1 : 0.2) : 0.45 + 0.3 * Math.sin(time * 4);
  ctx.globalAlpha = blink;
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.arc(sx, sy + 3 * s, 4.2 * s, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.restore();
}

export function drawLaser(ctx, laser, zoneRadius, time, scale, ox = 0, oy = 0) {
  if (!laser || !zoneRadius) return;
  const px = (v) => v / scale;
  const ex = Math.cos(laser.angle) * zoneRadius;
  const ey = Math.sin(laser.angle) * zoneRadius;
  const hc = isHighContrast();
  const glowC = hc ? '#2563eb' : '#ef4444';
  const coreC = hc ? '#3b82f6' : '#ef4444';
  ctx.save();
  ctx.translate(ox, oy); // émetteur = centre mobile de la zone
  ctx.lineCap = 'round';
  const beam = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
  };
  if (laser.phase === 'warning') {
    const pulse = 0.45 + 0.3 * Math.sin(time * 11);
    ctx.save();
    ctx.setLineDash([px(12), px(9)]);
    ctx.lineDashOffset = -time * px(34);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = COLORS.laserWarn;
    ctx.lineWidth = px(1.8);
    beam();
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 0.35 + pulse * 0.6;
    ctx.fillStyle = coreC;
    ctx.beginPath();
    ctx.arc(0, 0, px(5), 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  } else if (laser.phase === 'active') {
    // halo lumineux : passes successives (flou doux, aucun shadowBlur)
    ctx.strokeStyle = glowC;
    for (const [w, a] of [
      [13, 0.1],
      [9, 0.16],
      [6, 0.22],
    ]) {
      ctx.globalAlpha = a;
      ctx.lineWidth = px(w);
      beam();
      ctx.stroke();
    }
    // cœur coloré puis cœur blanc
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = coreC;
    ctx.lineWidth = px(4.5);
    beam();
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = px(1.8);
    beam();
    ctx.stroke();
    // émetteur central (hub de la référence SVG)
    ctx.fillStyle = '#292524';
    ctx.beginPath();
    ctx.arc(0, 0, px(9), 0, TAU);
    ctx.fill();
    ctx.strokeStyle = hc ? '#ffffff' : '#fca5a5';
    ctx.lineWidth = px(1.5);
    ctx.stroke();
    ctx.fillStyle = coreC;
    ctx.beginPath();
    ctx.arc(0, 0, px(4.5), 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, px(2), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

export function drawPickup(ctx, pk, project, scale, time) {
  const [sx, sy0] = project(pk.x, pk.y);
  const bob = Math.sin(time * 2.6 + pk.x * 0.01) * 4;
  const sy = sy0 + bob;
  const isShield = pk.type === 'shield';
  const isSlow = pk.type === 'slowmo';
  const color = isShield ? '#1971c2' : isSlow ? '#7048e8' : '#f08c00';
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
  } else if (isSlow) {
    // sablier : deux triangles + caps (lisible, daltonien-friendly
    // car la forme diffère des deux autres pastilles)
    ctx.beginPath();
    ctx.moveTo(sx - 7, sy - 9);
    ctx.lineTo(sx + 7, sy - 9);
    ctx.lineTo(sx, sy);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx - 7, sy + 9);
    ctx.lineTo(sx + 7, sy + 9);
    ctx.lineTo(sx, sy);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx - 8, sy - 10);
    ctx.lineTo(sx + 8, sy - 10);
    ctx.moveTo(sx - 8, sy + 10);
    ctx.lineTo(sx + 8, sy + 10);
    ctx.stroke();
    // anneau pulsant supplémentaire (rare : il se remarque)
    ctx.globalAlpha = blink * (0.35 + 0.3 * Math.sin(time * 5));
    ctx.beginPath();
    ctx.arc(sx, sy, size * 2.5 + Math.sin(time * 5) * 3, 0, TAU);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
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
