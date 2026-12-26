/**
 * BoomCursor — renderer/cursors.js
 * -------------------------------------------------------------
 * Dessin des curseurs : flèche inclinée, contour noir, pilule de
 * pseudo, traînée qui s'estompe. Exporté pour être réutilisé par
 * l'aperçu de skin dans la modale « Skins ».
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';

/** Silhouette de flèche dans une boîte de 12 × 18.5 (unité de base). */
const ARROW = [
  [0, 0],
  [0, 16],
  [4.5, 12],
  [7.4, 18.5],
  [10.1, 17.4],
  [7.2, 11],
  [12, 10.5],
];
const ARROW_H = 18.5;

/**
 * Dessine la flèche de curseur.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x coin supérieur gauche (px écran)
 * @param {number} y
 * @param {number} size hauteur en px
 * @param {number} tilt rotation en radians
 * @param {string} color couleur de remplissage
 */
export function drawCursorShape(ctx, x, y, size, tilt, color, { outline = 2.2, shadow = true } = {}) {
  const s = size / ARROW_H;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt ?? CONFIG.cursor.tilt);

  const path = () => {
    ctx.beginPath();
    ARROW.forEach(([px, py], i) => {
      const X = px * s;
      const Y = py * s;
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    });
    ctx.closePath();
  };

  if (shadow) {
    ctx.save();
    ctx.translate(1.6, 2.4);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#1b1712';
    path();
    ctx.fill();
    ctx.restore();
  }

  ctx.lineJoin = 'round';
  ctx.lineWidth = outline;
  ctx.strokeStyle = '#1b1712';

  path();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.stroke();

  // petit reflet
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = outline * 0.55;
  ctx.beginPath();
  ctx.moveTo(0.9 * s, 3.4 * s);
  ctx.lineTo(0.9 * s, 11.5 * s);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.restore();
}

/**
 * Traînée du curseur.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Player} player
 * @param {(x:number,y:number)=>[number,number]} project
 * @param {number} scale
 */
export function drawTrail(ctx, player, project, scale) {
  const pts = player.trail;
  if (!pts || pts.length < 2) return;
  const life = CONFIG.cursor.trailLife;
  const style = player.trailStyle || 'fade';
  const color = player.color;

  if (style === 'dots' || style === 'spark') {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const a = 1 - p.age / life;
      if (a <= 0) continue;
      const [sx, sy] = project(p.x, p.y);
      const t = i / pts.length;
      const r = (style === 'spark' ? 2.6 : 3.4) * t * scale * 1.35;
      ctx.globalAlpha = a * 0.5;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.5, r), 0, TAU);
      ctx.fill();
      if (style === 'spark' && i % 4 === 0) {
        ctx.globalAlpha = a * 0.85;
        ctx.fillStyle = '#f2ede3';
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.4, r * 0.36), 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    return;
  }

  // Style 'fade' : ruban continu qui s'amincit.
  // On regroupe les points en 3 bandes d'opacité/épaisseur pour limiter
  // les changements d'état du contexte (perf).
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const bands = 3;
  const per = Math.max(1, Math.ceil((pts.length - 1) / bands));
  for (let b = 0; b < bands; b++) {
    const from = b * per;
    const to = Math.min(pts.length - 1, from + per);
    if (to <= from) break;
    ctx.globalAlpha = 0.18 + (b / bands) * 0.42;
    ctx.lineWidth = Math.max(0.6, (1.2 + (b / bands) * 6) * scale * 1.5);
    ctx.beginPath();
    const [sx0, sy0] = project(pts[from].x, pts[from].y);
    ctx.moveTo(sx0, sy0);
    for (let i = from + 1; i <= to; i++) {
      const [sx, sy] = project(pts[i].x, pts[i].y);
      ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/**
 * Pilule de pseudo sous le curseur.
 */
export function drawNamePill(ctx, sx, sy, name, { isSelf = false } = {}) {
  const label = (name || '').slice(0, 12);
  ctx.save();
  ctx.font = `800 ${isSelf ? 11.5 : 11}px Inter, "Segoe UI", system-ui, sans-serif`;
  const textW = ctx.measureText(label).width;
  const padX = 6.5;
  const h = 17;
  const w = textW + padX * 2;
  const x = sx - w / 2;
  const y = sy;

  // ombre dure
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#1b1712';
  roundRect(ctx, x + 1.5, y + 2, w, h, 8);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = isSelf ? '#fff8ee' : '#f7f3ea';
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#1b1712';
  ctx.stroke();

  ctx.fillStyle = '#1b1712';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, sx, y + h / 2 + 0.5);
  ctx.restore();
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/**
 * Dessine un curseur complet (traînée + flèche + pseudo).
 */
export function drawPlayer(ctx, player, project, scale, { isSelf = false } = {}) {
  if (!player.alive) return;
  const [sx, sy] = project(player.pos.x, player.pos.y);

  drawTrail(ctx, player, project, scale);

  const size = (isSelf ? CONFIG.cursor.size * 1.06 : CONFIG.cursor.size * 0.92) * scale * 1.18;
  const clampedSize = clamp(size, 14, 46);

  // halo léger pour le joueur local (cercles plats : pas de dégradé à recréer)
  if (isSelf) {
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = player.color;
    ctx.beginPath();
    ctx.arc(sx, sy, clampedSize * 1.5, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 0.09;
    ctx.beginPath();
    ctx.arc(sx, sy, clampedSize * 2.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawCursorShape(ctx, sx - clampedSize * 0.18, sy - clampedSize * 0.32, clampedSize, CONFIG.cursor.tilt, player.color, {
    outline: isSelf ? 2.4 : 2,
  });

  drawNamePill(ctx, sx, sy + clampedSize * 0.72, player.name, { isSelf });
}

/** #rrggbb + alpha → rgba(). */
export function hexAlpha(hex, a) {
  if (!hex || hex[0] !== '#') return `rgba(27,23,18,${a})`;
  const h = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
  const n = parseInt(h.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
