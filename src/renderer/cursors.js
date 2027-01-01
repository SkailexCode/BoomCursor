/**
 * BoomCursor — renderer/cursors.js
 * -------------------------------------------------------------
 * Dessin des curseurs : flèche inclinée (3 formes), contour noir,
 * pilule de pseudo, traînée (5 styles), jauge de dash et bouclier.
 * Exporté pour être réutilisé par l'aperçu de la collection.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';
import { FONTS, isHighContrast } from './theme.js';
import { getCursorSprite } from './spriteArt.js';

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

/** Déformation du polygone selon la forme choisie. */
const FORM_SCALE = {
  arrow: [1, 1],
  needle: [0.66, 1.06],
  chunky: [1.26, 0.96],
};

/**
 * Dessine la flèche de curseur.
 */
export function drawCursorShape(
  ctx,
  x,
  y,
  size,
  tilt,
  color,
  { outline = 2.2, shadow = true, form = 'arrow', stretch = 1 } = {},
) {
  const s = size / ARROW_H;
  const [fx, fy] = FORM_SCALE[form] || FORM_SCALE.arrow;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt ?? CONFIG.cursor.tilt);
  if (stretch && stretch !== 1) ctx.scale(1, stretch); // étirement selon la vitesse

  // Sprite semi-réaliste pré-rendu (dégradé satiné clair→normal→foncé,
  // biseau encre, ombre douce) : l'apex reste exactement en (0,0),
  // la hitbox ne bouge pas. Repli vectoriel si canvas indisponible.
  const sprite = getCursorSprite(form, color);
  if (sprite) {
    const ss = size / ARROW_H;
    ctx.drawImage(
      sprite.canvas,
      -sprite.axU * ss,
      -sprite.ayU * ss,
      sprite.wU * ss,
      sprite.hU * ss,
    );
    ctx.restore();
    return;
  }

  const path = () => {
    // Coins arrondis (courbes douces) sauf la pointe (0,0) gardée exacte : hitbox intacte.
    const P = ARROW.map(([px, py]) => [(px - (12 - 12 * fx) / 2) * s * fx, py * s * fy]);
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    ctx.beginPath();
    ctx.moveTo(P[0][0], P[0][1]);
    const m01 = mid(P[0], P[1]);
    ctx.lineTo(m01[0], m01[1]);
    for (let i = 1; i < P.length; i++) {
      const m = mid(P[i], P[(i + 1) % P.length]);
      ctx.quadraticCurveTo(P[i][0], P[i][1], m[0], m[1]);
    }
    ctx.closePath();
  };

  if (shadow) {
    ctx.save();
    ctx.translate(1.6 + (stretch - 1) * 9, 2.4 + (stretch - 1) * 11); // ombre dynamique
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#1b1712';
    path();
    ctx.fill();
    ctx.restore();
  }

  ctx.lineJoin = form === 'chunky' ? 'round' : 'round';
  ctx.lineWidth = outline * (form === 'chunky' ? 1.15 : 1) * (isHighContrast() ? 1.5 : 1);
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
  ctx.moveTo(0.9 * s * fx, 3.4 * s);
  ctx.lineTo(0.9 * s * fx, 11.5 * s);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.restore();
}

/* ============================================================== */
/* Traînées                                                      */
/* ============================================================== */

export function drawTrail(ctx, player, project, scale) {
  const pts = player.trail;
  if (!pts || pts.length < 2) return;
  const life = CONFIG.cursor.trailLife;
  const style = player.trailStyle || 'fade';
  const color = player.color;

  // Ruban organique : courbe lissée par points médians (plus de polyline anguleuse)
  const smoothStroke = (list) => {
    if (!list || list.length < 2) return;
    const sp = list.map((p) => project(p.x, p.y));
    ctx.beginPath();
    ctx.moveTo(sp[0][0], sp[0][1]);
    for (let i = 1; i < sp.length - 1; i++) {
      const mx = (sp[i][0] + sp[i + 1][0]) / 2;
      const my = (sp[i][1] + sp[i + 1][1]) / 2;
      ctx.quadraticCurveTo(sp[i][0], sp[i][1], mx, my);
    }
    const last = sp[sp.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  };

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

  if (style === 'comet') {
    // Comète : ruban qui s'affine et s'efface vers la queue.
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const bands = 4;
    const per = Math.max(1, Math.ceil((pts.length - 1) / bands));
    for (let b = 0; b < bands; b++) {
      const from = b * per;
      const to = Math.min(pts.length - 1, from + per + 1);
      if (to <= from) break;
      const t = (b + 1) / bands; // 0 queue → 1 tête
      ctx.globalAlpha = 0.1 + t * 0.45;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(0.8, (2 + t * 8) * scale * 1.5);
      smoothStroke(pts.slice(from, to + 1));
    }
    // cœur clair sur la moitié avant
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(0.8, 2.4 * scale * 1.5);
    smoothStroke(pts.slice(Math.floor(pts.length * 0.55)));
    ctx.globalAlpha = 1;
    return;
  }

  if (style === 'zigzag') {
    // Éclair : polyline décalée perpendiculairement
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1, 2.6 * scale * 1.6);
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const [sx, sy] = project(p.x, p.y);
      const jitter = Math.sin(i * 1.7 + p.age * 40) * 3.2 * scale * 2;
      const X = sx + jitter;
      const Y = sy + Math.cos(i * 2.1) * 2.4 * scale * 2;
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }

  // style 'fade' : ruban continu (3 bandes pour limiter les changements d'état)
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
    smoothStroke(pts.slice(from, to + 1));
  }
  ctx.globalAlpha = 1;
}

/* ============================================================== */
/* Pilule de pseudo                                              */
/* ============================================================== */

export function drawNamePill(ctx, sx, sy, name, { isSelf = false } = {}) {
  const label = (name || '').slice(0, 12);
  ctx.save();
  ctx.font = `800 ${isSelf ? 11.5 : 11}px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
  const textW = ctx.measureText(label).width;
  const padX = 6.5;
  const h = 17;
  const w = textW + padX * 2;
  const x = sx - w / 2;
  const y = sy;

  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#1b1712';
  roundRect(ctx, x + 1.5, y + 2, w, h, 8);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = isSelf ? '#fff8ee' : '#f7f3ea';
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.lineWidth = isHighContrast() ? 3 : 2;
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
 * Jauge de dash dessinée en arc autour du curseur + état du bouclier.
 */
function drawStatusRings(ctx, sx, sy, radius, player, isSelf, time) {
  const ready = player.dashReady;
  const ratio = player.dashRatio;

  // anneau de fond
  ctx.save();
  ctx.lineWidth = isSelf ? 3 : 2.2;
  ctx.strokeStyle = 'rgba(27,23,18,0.16)';
  ctx.beginPath();
  ctx.arc(sx, sy, radius, 0, TAU);
  ctx.stroke();

  if (!ready) {
    ctx.strokeStyle = 'rgba(27,23,18,0.5)';
    ctx.beginPath();
    ctx.arc(sx, sy, radius, -Math.PI / 2, -Math.PI / 2 + TAU * ratio);
    ctx.stroke();
  } else {
    // prêt : arc plein qui pulse
    const pulse = 0.55 + 0.45 * Math.sin(time * 6);
    ctx.globalAlpha = isSelf ? 0.55 + pulse * 0.45 : 0.35 + pulse * 0.3;
    ctx.strokeStyle = player.overcharge > 0 ? '#f08c00' : player.color;
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();

  // impulsion chargée : anneau qui se remplit (plein = relâche !)
  const cr = player.chargeRatio || 0;
  if (cr > 0.02) {
    const full = cr >= 0.999;
    ctx.save();
    ctx.lineWidth = isSelf ? 3.4 : 2.6;
    ctx.strokeStyle = full ? '#f76707' : player.color;
    ctx.beginPath();
    ctx.arc(sx, sy, radius + 8, -Math.PI / 2, -Math.PI / 2 + TAU * cr);
    ctx.stroke();
    if (full) {
      ctx.strokeStyle = '#f76707';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = -time * 46;
      ctx.beginPath();
      ctx.arc(sx, sy, radius + 13, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // vortex en canalisation : 3 arcs tournants autour du lanceur
  if (player.vortexing) {
    ctx.save();
    ctx.strokeStyle = '#7048e8';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const a0 = time * 2.6 + (i * TAU) / 3;
      ctx.beginPath();
      ctx.arc(sx, sy, radius + 17, a0, a0 + 1.15);
      ctx.stroke();
    }
    ctx.restore();
  }

  // bouclier actif
  if (player.shield > 0) {
    ctx.save();
    ctx.strokeStyle = '#1971c2';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([4, 5]);
    ctx.lineDashOffset = -time * 30;
    ctx.beginPath();
    ctx.arc(sx, sy, radius + 5, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Dessine un curseur complet (traînée + flèche + pseudo + jauge).
 */
// Palette hautement distincte pour le mode daltonien (couleurs
// éloignées, détectables en protanopie/deutéranopie/tritanopie).
const DISTINCT_PALETTE = [
  '#c92a2a',
  '#1971c2',
  '#2b8a3e',
  '#9c36b5',
  '#e8590c',
  '#0c7373',
  '#a61e4d',
  '#495057',
];

export function drawPlayer(
  ctx,
  player,
  project,
  scale,
  { isSelf = false, time = 0, showName = true, distinct = false, colorIndex = 0 } = {},
) {
  if (!player.alive) return;
  const [sx, sy] = project(player.pos.x, player.pos.y);

  // Mode couleurs distinctes : on remplace temporairement la couleur
  // du curseur par une palette daltonienne (équipe ou index).
  const savedColor = player.color;
  if (distinct) {
    player.color = DISTINCT_PALETTE[colorIndex % DISTINCT_PALETTE.length];
  }

  drawTrail(ctx, player, project, scale);

  const size = (isSelf ? CONFIG.cursor.size * 1.06 : CONFIG.cursor.size * 0.92) * scale * 1.18;
  const clampedSize = clamp(size, 14, 46);

  // halo léger pour le joueur local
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

  // traînée de dash (traits radiaux)
  if (player.dashFlash > 0) {
    ctx.save();
    ctx.globalAlpha = player.dashFlash * 0.6;
    ctx.strokeStyle = player.color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      const a = Math.atan2(-player.dashVector.y, -player.dashVector.x) + i * 0.28;
      const len = clampedSize * (1.6 + i * 0.1);
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a) * clampedSize * 0.4, sy + Math.sin(a) * clampedSize * 0.4);
      ctx.lineTo(sx + Math.cos(a) * len, sy + Math.sin(a) * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawStatusRings(ctx, sx, sy, clampedSize * 1.05, player, isSelf, time);

  // Étirement + inclinaison selon la vitesse (lue dans la traînée récente)
  let speed = 0;
  let lean = 0;
  const tr = player.trail;
  if (tr && tr.length > 1) {
    const a = tr[tr.length - 1];
    const b = tr[tr.length - 2];
    const dtv = Math.max(0.004, Math.abs((a.age || 0) - (b.age || 0)));
    speed = Math.hypot(a.x - b.x, a.y - b.y) / dtv;
    const [ax, ay] = project(a.x, a.y);
    const [bx2, by2] = project(b.x, b.y);
    lean = clamp((ax - bx2) * 0.0022, -0.22, 0.22) + clamp((ay - by2) * 0.0012, -0.1, 0.1);
  }
  const stretch = 1 + clamp(speed / 2800, 0, 0.38);

  drawCursorShape(
    ctx,
    sx - clampedSize * 0.18,
    sy - clampedSize * 0.32,
    clampedSize,
    CONFIG.cursor.tilt + lean,
    player.color,
    {
      outline: isSelf ? 2.4 : 2,
      form: player.form,
      stretch,
    },
  );

  if (showName) drawNamePill(ctx, sx, sy + clampedSize * 0.72, player.name, { isSelf });

  // On restaure la couleur d'origine (le remplacement n'est que visuel).
  if (distinct) player.color = savedColor;
}

/** #rrggbb + alpha → rgba(). */
export function hexAlpha(hex, a) {
  if (!hex || hex[0] !== '#') return `rgba(27,23,18,${a})`;
  const h = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
  const n = parseInt(h.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
