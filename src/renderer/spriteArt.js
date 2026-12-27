/**
 * BoomCursor — renderer/spriteArt.js
 * -------------------------------------------------------------
 * Direction semi-réaliste : les éléments lourds (dégradés satinés,
 * ombres douces façon feGaussianBlur, fumées radiales) sont
 * PRÉ-RENDUS une fois sur des canvas hors-écran, puis simplement
 * blit chaque frame (drawImage) — 60 FPS constants même à 15
 * joueurs et plusieurs explosions simultanées.
 *
 * Références fidèles : public/assets/curseur-realiste.svg,
 * dynamite-realiste.svg, explosion-realiste.svg, cercle-realiste.svg,
 * laser-realiste.svg. Les variantes contraste élevé sont bakées
 * séparément (bleu / orange / blanc / noir).
 *
 * Aucune logique de jeu ici : uniquement du pré-rendu visuel.
 */

import { clamp } from '../utils/math.js';
import { COLORS, isHighContrast } from './theme.js';

/* ============================================================== */
/* Utilitaires                                                    */
/* ============================================================== */

function makeCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function hexRgb(hex) {
  let h = String(hex || '#888888');
  if (h.length === 4) h = `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  const n = parseInt(h.slice(1), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(hex, target, t) {
  const a = hexRgb(hex);
  const b = hexRgb(target);
  const k = clamp(t, 0, 1);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * k)},${Math.round(a[1] + (b[1] - a[1]) * k)},${Math.round(a[2] + (b[2] - a[2]) * k)})`;
}

/** Éclaircit vers le blanc — stop « clair » du dégradé corps. */
export const tint = (hex, t) => mix(hex, '#ffffff', t);
/** Assombrit vers le noir — stop « foncé » du dégradé corps. */
export const shade = (hex, t) => mix(hex, '#000000', t);

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function linGrad(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function radGrad(ctx, x, y, r, stops) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

/* ============================================================== */
/* Curseur semi-réaliste                                          */
/*                                                                */
/* Même silhouette que renderer/cursors.js (boîte 12 × 18.5,     */
/* pointe = apex en (0,0) exact : la hitbox ne bouge pas).       */
/* Recette du SVG de référence : ombre douce décalée, biseau     */
/* #1c1917, corps dégradé clair→normal→foncé adapté à la couleur */
/* du joueur, reflet interne blanc, gloss satiné.                */
/* ============================================================== */

const CURSOR_PTS = [
  [0, 0],
  [0, 16],
  [4.5, 12],
  [7.4, 18.5],
  [10.1, 17.4],
  [7.2, 11],
  [12, 10.5],
];
const FORM_SCALE = {
  arrow: [1, 1],
  needle: [0.66, 1.06],
  chunky: [1.26, 0.96], // « Arrondie »
};
const CURSOR_SS = 10; // sur-échantillonnage du bake
const cursorCache = new Map();

function cursorPath(ctx, P) {
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  ctx.beginPath();
  ctx.moveTo(P[0][0], P[0][1]); // apex (0,0) gardé exact
  const m01 = mid(P[0], P[1]);
  ctx.lineTo(m01[0], m01[1]);
  for (let i = 1; i < P.length; i++) {
    const m = mid(P[i], P[(i + 1) % P.length]);
    ctx.quadraticCurveTo(P[i][0], P[i][1], m[0], m[1]);
  }
  ctx.closePath();
}

function bakeCursor(form, color, hc) {
  const [fx, fy] = FORM_SCALE[form] || FORM_SCALE.arrow;
  const P = CURSOR_PTS.map(([px, py]) => [(px - (12 - 12 * fx) / 2) * fx, py * fy]);
  const minX = Math.min(...P.map((p) => p[0]));
  const maxX = Math.max(...P.map((p) => p[0]));
  const minY = 0;
  const maxY = Math.max(...P.map((p) => p[1]));
  const pad = 2.6; // place pour le biseau + l'ombre portée
  const wU = maxX - minX + pad * 2;
  const hU = maxY - minY + pad * 2;
  const c = makeCanvas(wU * CURSOR_SS, hU * CURSOR_SS);
  if (!c) return null;
  const ctx = c.getContext('2d');

  // Ombre douce : silhouette bakée en petit puis étirée (flou doux
  // sans ctx.filter, déterministe sur tous les navigateurs).
  const shC = makeCanvas(wU * 3, hU * 3);
  if (shC) {
    const sctx = shC.getContext('2d');
    sctx.translate((pad - minX) * 3, (pad - minY) * 3);
    sctx.scale(3, 3);
    sctx.translate(1.05, 1.55);
    cursorPath(sctx, P);
    sctx.fillStyle = '#1c1917';
    sctx.fill();
  }

  ctx.translate((pad - minX) * CURSOR_SS, (pad - minY) * CURSOR_SS);
  ctx.scale(CURSOR_SS, CURSOR_SS);
  ctx.lineJoin = 'round';

  if (shC) {
    ctx.save();
    ctx.globalAlpha = hc ? 0.4 : 0.3;
    ctx.drawImage(shC, minX - pad, minY - pad, wU, hU);
    ctx.restore();
  }

  // Biseau : gros trait encre sous le corps (fidèle au SVG).
  cursorPath(ctx, P);
  ctx.strokeStyle = hc ? '#000000' : '#1c1917';
  ctx.lineWidth = hc ? 1.3 : 0.95;
  ctx.stroke();

  // Corps : dégradé diagonal clair → normal → foncé de la couleur joueur.
  cursorPath(ctx, P);
  ctx.fillStyle = linGrad(ctx, 0, 0, 12 * fx, 18.5 * fy, [
    [0, tint(color, hc ? 0.55 : 0.38)],
    [0.42, color],
    [1, shade(color, hc ? 0.5 : 0.42)],
  ]);
  ctx.fill();
  ctx.strokeStyle = hc ? '#000000' : '#292524';
  ctx.lineWidth = hc ? 0.62 : 0.48;
  ctx.stroke();

  // Reflet interne : même silhouette réduite (0.95), trait blanc doux.
  const cxp = 6 * fx;
  const cyp = 9 * fy;
  ctx.save();
  ctx.translate(cxp, cyp + 0.07);
  ctx.scale(0.94, 0.94);
  ctx.translate(-cxp, -cyp);
  cursorPath(ctx, P);
  ctx.strokeStyle = '#ffffff';
  ctx.globalAlpha = hc ? 0.65 : 0.45;
  ctx.lineWidth = 0.34;
  ctx.stroke();
  ctx.restore();

  // Gloss satiné : dégradé blanc en haut-gauche, clippé au corps.
  ctx.save();
  cursorPath(ctx, P);
  ctx.clip();
  ctx.globalAlpha = hc ? 0.75 : 0.58;
  ctx.fillStyle = linGrad(ctx, 0, 0, 7 * fx, 11 * fy, [
    [0, 'rgba(255,255,255,0.9)'],
    [0.65, 'rgba(255,255,255,0.15)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
  ctx.globalAlpha = hc ? 0.8 : 0.55;
  ctx.fillStyle = radGrad(ctx, 1.8 * fx, 3.2 * fy, 5 * fx, [
    [0, 'rgba(255,255,255,0.85)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  ctx.beginPath();
  ctx.arc(1.8 * fx, 3.2 * fy, 5 * fx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  return { canvas: c, wU, hU, axU: pad - minX, ayU: pad - minY };
}

/**
 * Sprite curseur baké (cache par forme + couleur + contraste).
 * `axU/ayU` = position de l'apex en unités locales depuis le coin
 * haut-gauche du sprite : à blit en (-axU*s, -ayU*s).
 */
export function getCursorSprite(form, color, hcOverride = null) {
  const hc = hcOverride ?? isHighContrast();
  const key = `${form}|${color}|${hc ? 1 : 0}`;
  let spr = cursorCache.get(key);
  if (!spr) {
    spr = bakeCursor(form, color, hc);
    if (spr) cursorCache.set(key, spr);
  }
  return spr;
}

/* ============================================================== */
/* Dynamite semi-réaliste (corps baké ; mèche/étincelles live)    */
/*                                                                */
/* Coordonnées du SVG de référence (viewBox -72 -140 154×212),   */
/* origine au centre du fagot. La mèche et les étincelles sont   */
/* dessinées en direct par hazards.js (front de brûlure animé).  */
/* ============================================================== */

export const TNT_VIEW = { w: 154, h: 212, ox: 72, oy: 140 };
/** Mèche SVG : M 0,-48 C -2,-70 10,-86 28,-88. */
export const FUSE_P = [
  [0, -48],
  [-2, -70],
  [10, -86],
  [28, -88],
];
export const FUSE_TIP = [28, -88];

/** Point de la mèche à v ∈ [0,1] (0 = bâtons, 1 = pointe libre). */
export function fusePoint(v) {
  const [p0, p1, p2, p3] = FUSE_P;
  const u = 1 - v;
  return [
    u * u * u * p0[0] + 3 * u * u * v * p1[0] + 3 * u * v * v * p2[0] + v * v * v * p3[0],
    u * u * u * p0[1] + 3 * u * u * v * p1[1] + 3 * u * v * v * p2[1] + v * v * v * p3[1],
  ];
}

/** Étincelles du SVG (absolues ; le front de brûlure fait la translation). */
export const SPARK_RAYS = [
  { x1: 21.7, y1: -91.0, x2: 13.5, y2: -94.8, c: '#fff7cc', w: 2.0 },
  { x1: 23.5, y1: -95.8, x2: 17.0, y2: -107.1, c: '#f97316', w: 1.4 },
  { x1: 29.0, y1: -99.0, x2: 30.4, y2: -115.9, c: '#fde047', w: 1.4 },
  { x1: 32.5, y1: -93.4, x2: 49.9, y2: -114.0, c: '#fff7cc', w: 2.0 },
  { x1: 36.7, y1: -90.3, x2: 43.5, y2: -92.1, c: '#fde047', w: 1.4 },
  { x1: 38.3, y1: -84.2, x2: 48.7, y2: -80.5, c: '#f97316', w: 1.4 },
  { x1: 31.7, y1: -82.1, x2: 42.8, y2: -64.3, c: '#fff7cc', w: 2.0 },
  { x1: 25.7, y1: -79.3, x2: 19.2, y2: -55.2, c: '#f97316', w: 1.4 },
  { x1: 18.5, y1: -82.5, x2: 14.1, y2: -80.0, c: '#fde047', w: 1.4 },
  { x1: 21.0, y1: -87.8, x2: 6.0, y2: -87.2, c: '#fff7cc', w: 2.0 },
];
export const SPARK_DOTS = [
  { x: 9.9, y: -96.5, r: 1.4 },
  { x: 31.3, y: -125.9, r: 1.4 },
  { x: 50.2, y: -94.0, r: 1.4 },
  { x: 45.0, y: -60.9, r: 1.4 },
  { x: 5.5, y: -75.0, r: 1.4 },
];

let glowSprite = null;
/** Halo radial baké du front de brûlure (sparkGlow du SVG). */
export function getGlowSprite() {
  if (glowSprite) return glowSprite;
  const c = makeCanvas(96, 96);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = radGrad(ctx, 48, 48, 48, [
    [0, 'rgba(254,240,138,0.95)'],
    [0.4, 'rgba(249,115,22,0.55)'],
    [1, 'rgba(249,115,22,0)'],
  ]);
  ctx.fillRect(0, 0, 96, 96);
  glowSprite = c;
  return c;
}

const tntCache = new Map();

function bakeTntBody(hc) {
  const SS = 2;
  const c = makeCanvas(TNT_VIEW.w * SS, TNT_VIEW.h * SS);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.translate(TNT_VIEW.ox * SS, TNT_VIEW.oy * SS);
  ctx.scale(SS, SS);
  ctx.lineJoin = 'round';

  const stops = hc
    ? {
        center: [
          [0, '#9a3412'],
          [0.22, '#ea580c'],
          [0.4, '#fdba74'],
          [0.62, '#f97316'],
          [1, '#7c2d12'],
        ],
        left: [
          [0, '#7c2d12'],
          [0.35, '#c2410c'],
          [0.58, '#fb923c'],
          [1, '#431407'],
        ],
        right: [
          [0, '#431407'],
          [0.4, '#ea580c'],
          [0.66, '#f97316'],
          [1, '#7c2d12'],
        ],
        strap: [
          [0, '#44403c'],
          [0.35, '#000000'],
          [1, '#0c0a09'],
        ],
        kraft: [
          [0, '#ffffff'],
          [0.55, '#f5f5f4'],
          [1, '#d6d3d1'],
        ],
        edge: '#431407',
      }
    : {
        center: [
          [0, '#7f1d1d'],
          [0.22, '#dc2626'],
          [0.4, '#f87171'],
          [0.62, '#dc2626'],
          [1, '#5c1111'],
        ],
        left: [
          [0, '#5c1111'],
          [0.35, '#b91c1c'],
          [0.58, '#ef4444'],
          [1, '#450a0a'],
        ],
        right: [
          [0, '#450a0a'],
          [0.4, '#b91c1c'],
          [0.66, '#dc2626'],
          [1, '#5c1111'],
        ],
        strap: [
          [0, '#44403c'],
          [0.35, '#292524'],
          [1, '#0c0a09'],
        ],
        kraft: [
          [0, '#f5efe2'],
          [0.55, '#e7dcc8'],
          [1, '#cfc1a5'],
        ],
        edge: '#450a0a',
      };

  // Ombre douce au sol (dégradé elliptique, aucun flou temps réel).
  ctx.save();
  ctx.translate(4, 54);
  ctx.scale(1, 11 / 46);
  ctx.fillStyle = radGrad(ctx, 0, 0, 46, [
    [0, 'rgba(28,25,23,0.30)'],
    [0.7, 'rgba(28,25,23,0.16)'],
    [1, 'rgba(28,25,23,0)'],
  ]);
  ctx.beginPath();
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Bâton gauche puis droit (derrière), centre devant.
  const stick = (x, y, w, h, r, gradName, sw) => {
    rr(ctx, x, y, w, h, r);
    ctx.fillStyle = linGrad(ctx, x, y, x + w, y, stops[gradName]);
    ctx.fill();
    ctx.strokeStyle = stops.edge;
    ctx.lineWidth = sw;
    ctx.stroke();
  };
  stick(-39, -44, 26, 92, 9, 'left', 1.6);
  ctx.fillStyle = hc ? '#9a3412' : '#7f1d1d';
  ctx.beginPath();
  ctx.ellipse(-26, -42, 12, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = stops.edge;
  ctx.beginPath();
  ctx.ellipse(-26, -42, 8, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  stick(13, -44, 26, 92, 9, 'right', 1.6);
  ctx.fillStyle = hc ? '#9a3412' : '#7f1d1d';
  ctx.beginPath();
  ctx.ellipse(26, -42, 12, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = stops.edge;
  ctx.beginPath();
  ctx.ellipse(26, -42, 8, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  stick(-14.5, -50, 29, 102, 10, 'center', 1.8);
  ctx.fillStyle = hc ? '#c2410c' : '#991b1b';
  ctx.beginPath();
  ctx.ellipse(0, -47, 13.5, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = stops.edge;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = stops.edge;
  ctx.beginPath();
  ctx.ellipse(0, -47, 9, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Reflets satinés verticaux.
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = hc ? 0.4 : 0.28;
  rr(ctx, -8, -39, 4.5, 80, 2.2);
  ctx.fill();
  ctx.globalAlpha = hc ? 0.3 : 0.18;
  rr(ctx, -32, -34, 3.2, 68, 1.6);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Sangles : ombre portée puis dégradé + liseré + rivets.
  ctx.fillStyle = '#1c1917';
  ctx.globalAlpha = 0.28;
  rr(ctx, -41, -13, 82, 14, 2);
  ctx.fill();
  rr(ctx, -41, 18, 82, 14, 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  for (const sy of [-22, 10]) {
    rr(ctx, -41, sy, 82, 12, 3);
    ctx.fillStyle = linGrad(ctx, 0, sy, 0, sy + 12, stops.strap);
    ctx.fill();
    ctx.strokeStyle = '#0c0a09';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.18;
    rr(ctx, -39, sy + 2, 78, 2.4, 1);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  for (const [rx, ry] of [
    [-33, -16],
    [33, -16],
    [-33, 16],
    [33, 16],
  ]) {
    ctx.fillStyle = '#a8a29e';
    ctx.beginPath();
    ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1c1917';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // Étiquette kraft « TNT » (ombre décalée + dégradé papier).
  ctx.fillStyle = '#1c1917';
  ctx.globalAlpha = 0.28;
  rr(ctx, -26, -7, 52, 20, 3);
  ctx.fill();
  ctx.globalAlpha = 1;
  rr(ctx, -26, -9, 52, 20, 3);
  ctx.fillStyle = linGrad(ctx, 0, -9, 0, 11, stops.kraft);
  ctx.fill();
  ctx.strokeStyle = hc ? '#000000' : '#57534e';
  ctx.lineWidth = hc ? 1.8 : 1.2;
  ctx.stroke();
  ctx.fillStyle = '#1c1917';
  ctx.font = '900 12.5px "Arial Black", "DejaVu Sans", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TNT', 0, 1.5);

  return { canvas: c, w: TNT_VIEW.w, h: TNT_VIEW.h, ox: TNT_VIEW.ox, oy: TNT_VIEW.oy };
}

/** Corps de dynamite baké (sans mèche ni étincelles : animés en direct). */
export function getTntSprite(hcOverride = null) {
  const hc = hcOverride ?? isHighContrast();
  const key = hc ? 1 : 0;
  let spr = tntCache.get(key);
  if (!spr) {
    spr = bakeTntBody(hc);
    if (spr) tntCache.set(key, spr);
  }
  return spr;
}

/* ============================================================== */
/* Tuile de hachures (arène) : motif pré-rendu, répété en        */
/* pattern rotatif — zéro trait redessiné par frame.             */
/* ============================================================== */

const hatchTileCache = new Map();

/**
 * Tuile 12×12 unités (rendue ×4) : ligne verticale à cheval sur le
 * bord x=0 (dessinée des deux côtés → couture invisible).
 */
export function getHatchTile(hcOverride = null) {
  const hc = hcOverride ?? isHighContrast();
  const key = hc ? 1 : 0;
  let tile = hatchTileCache.get(key);
  if (tile) return tile;
  const SS = 4;
  const c = makeCanvas(12 * SS, 12 * SS);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = COLORS.hatch;
  const w = 2.6 * SS;
  ctx.fillRect(0, 0, w / 2, 12 * SS);
  ctx.fillRect(12 * SS - w / 2, 0, w / 2, 12 * SS);
  hatchTileCache.set(key, c);
  return c;
}

/* ============================================================== */
/* Explosion semi-réaliste (3 sprites bakés 216×216)              */
/*                                                                */
/* - smoke : halo + nuages sombres radiaux (dissipation + fade)  */
/* - fire  : anneau AoE, langues de feu, cœur, traînées, débris, */
/*           texte BOOM! — pop-out à l'apparition                */
/* - scorch: marque de brûlure au sol (décalée, ellipse)         */
/* L'anneau principal (r=85 unités) est calé sur le vrai rayon   */
/* de dégâts : échelle = rayon / 85.                             */
/* ============================================================== */

const EXP_SIZE = 216;
const EXP_HALF = 108;
const SMOKE_CIRCLES = [
  [-48, -26, 36],
  [46, -24, 38],
  [-42, 32, 34],
  [44, 28, 36],
  [0, -48, 38],
  [6, 44, 32],
  [-64, 4, 28],
  [66, 2, 30],
  [-24, -44, 26],
  [26, 42, 24],
];
const TONGUE_CIRCLES = [
  [-26, -18, 30],
  [24, -16, 28],
  [-22, 16, 26],
  [24, 18, 25],
  [0, -28, 30],
  [0, 22, 24],
  [-34, 2, 24],
  [36, 2, 24],
];
const STREAKS = [
  [41.7, 5.1, 67.5, 8.3, '#fef08a', 2.2],
  [44.6, 22.7, 69.5, 35.4, '#f97316', 1.4],
  [39.6, 42.4, 60.0, 64.4, '#fb923c', 2.2],
  [16.4, 38.7, 38.3, 90.2, '#fef08a', 1.4],
  [2.6, 49.9, 3.6, 67.9, '#fb923c', 2.2],
  [-17.0, 55.5, -22.8, 74.6, '#f97316', 1.4],
  [-25.3, 33.5, -53.0, 70.3, '#fef08a', 2.2],
  [-41.9, 27.2, -82.2, 53.4, '#f97316', 1.4],
  [-56.5, 13.0, -66.3, 15.3, '#fb923c', 2.2],
  [-41.7, -5.1, -77.4, -9.5, '#fef08a', 1.4],
  [-44.6, -22.7, -78.4, -40.0, '#fb923c', 2.2],
  [-39.6, -42.4, -66.8, -71.7, '#f97316', 1.4],
  [-16.4, -38.7, -26.6, -62.6, '#fef08a', 2.2],
  [-2.6, -49.9, -4.1, -77.9, '#f97316', 1.4],
  [17.0, -55.5, 25.7, -84.2, '#fb923c', 2.2],
  [25.3, -33.5, 59.0, -78.3, '#fef08a', 1.4],
  [41.9, -27.2, 57.0, -37.0, '#fb923c', 2.2],
  [56.5, -13.0, 76.0, -17.5, '#f97316', 1.4],
];
const DEBRIS = [
  // x, y, w, h, rotation°, centre x, centre y, couleur
  [-83.0, -58.5, 10, 5, 32, -78, -56, '#292524'],
  [70.0, -52.5, 12, 5, -24, 76, -50, '#1c1917'],
  [76.5, 39.5, 11, 5, 48, 82, 42, '#292524'],
  [-84.5, 45.8, 9, 4.5, -36, -80, 48, '#44403c'],
  [-24.0, -84.0, 8, 4, 72, -20, -82, '#7f1d1d'],
  [32.5, -80.0, 7, 4, -55, 36, -78, '#b91c1c'],
  [37.5, 72.0, 9, 4, 18, 42, 74, '#44403c'],
  [-58.0, 70.0, 8, 4, -65, -54, 72, '#991b1b'],
];

const expCache = new Map();

function bakeExplosion(hc) {
  const SS = 2;
  const mk = () => {
    const c = makeCanvas(EXP_SIZE * SS, EXP_SIZE * SS);
    if (!c) return null;
    const ctx = c.getContext('2d');
    ctx.translate(EXP_HALF * SS, EXP_HALF * SS);
    ctx.scale(SS, SS);
    return { c, ctx };
  };

  /* --- marque de brûlure (ellipse au sol, décalée bas) --- */
  const sc = mk();
  if (!sc) return null;
  {
    const { ctx } = sc;
    ctx.save();
    ctx.translate(0, 14);
    ctx.scale(1, 56 / 74);
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = radGrad(ctx, 0, 0, 74, [
      [0, 'rgba(28,25,23,0.6)'],
      [0.6, 'rgba(41,37,36,0.28)'],
      [1, 'rgba(41,37,36,0)'],
    ]);
    ctx.beginPath();
    ctx.arc(0, 0, 74, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* --- fumée : halo chaud + nuages sombres radiaux --- */
  const sm = mk();
  if (!sm) return null;
  {
    const { ctx } = sm;
    ctx.globalAlpha = 0.65;
    ctx.fillStyle = radGrad(ctx, 0, 0, 92, [
      [0, hc ? 'rgba(234,88,12,0.65)' : 'rgba(251,146,60,0.6)'],
      [0.65, 'rgba(234,88,12,0.18)'],
      [1, 'rgba(234,88,12,0)'],
    ]);
    ctx.beginPath();
    ctx.arc(0, 0, 92, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.88;
    const smokeStops = hc
      ? [
          [0, '#57534e'],
          [0.55, '#292524'],
          [1, 'rgba(12,10,9,0.75)'],
        ]
      : [
          [0, '#78716c'],
          [0.55, '#44403c'],
          [1, 'rgba(28,25,23,0.7)'],
        ];
    for (const [x, y, r] of SMOKE_CIRCLES) {
      const g = ctx.createRadialGradient(x - r * 0.18, y - r * 0.22, r * 0.1, x, y, r);
      for (const [o, col] of smokeStops) g.addColorStop(o, col);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* --- feu : anneau AoE, langues, cœur, traînées, débris, BOOM! --- */
  const fr = mk();
  if (!fr) return null;
  {
    const { ctx } = fr;
    ctx.lineCap = 'round';
    // anneau doux extérieur (passes successives = halo sans flou coûteux)
    const ringC = hc ? '#2563eb' : '#fb923c';
    for (const [w, a] of [
      [11, 0.1],
      [7, 0.16],
      [4, 0.26],
    ]) {
      ctx.globalAlpha = a * 0.7;
      ctx.strokeStyle = hc ? '#dbeafe' : '#fff7ed';
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.arc(0, 0, 86, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = ringC;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 85, 0, Math.PI * 2);
    ctx.stroke();

    // langues de feu
    ctx.globalAlpha = 0.92;
    const tongueStops = hc
      ? [
          [0, '#ffffff'],
          [0.42, '#fdba74'],
          [0.82, '#f97316'],
          [1, 'rgba(194,65,12,0)'],
        ]
      : [
          [0, '#fef08a'],
          [0.42, '#fb923c'],
          [0.82, '#c2410c'],
          [1, 'rgba(124,45,18,0)'],
        ];
    for (const [x, y, r] of TONGUE_CIRCLES) {
      const g = ctx.createRadialGradient(x - r * 0.1, y - r * 0.12, r * 0.1, x, y, r);
      for (const [o, col] of tongueStops) g.addColorStop(o, col);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // cœur incandescent
    ctx.globalAlpha = 1;
    ctx.fillStyle = radGrad(
      ctx,
      -2,
      -2,
      34,
      hc
        ? [
            [0, '#ffffff'],
            [0.38, '#ffffff'],
            [0.76, '#fb923c'],
            [1, 'rgba(234,88,12,0)'],
          ]
        : [
            [0, '#ffffff'],
            [0.38, '#fef08a'],
            [0.76, '#f97316'],
            [1, 'rgba(220,38,38,0)'],
          ],
    );
    ctx.beginPath();
    ctx.arc(-2, -2, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = radGrad(ctx, -3, -4, 18, [
      [0, 'rgba(255,255,255,0.95)'],
      [1, 'rgba(255,255,255,0)'],
    ]);
    ctx.beginPath();
    ctx.arc(-3, -4, 18, 0, Math.PI * 2);
    ctx.fill();

    // traînées d'étincelles
    ctx.globalAlpha = 0.88;
    for (const [x1, y1, x2, y2, col, w] of STREAKS) {
      ctx.strokeStyle = hc && col === '#fef08a' ? '#ffffff' : col;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // débris projetés
    for (const [, , w, h, rot, cxp, cyp, col] of DEBRIS) {
      ctx.save();
      ctx.translate(cxp, cyp);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.fillStyle = hc
        ? col === '#7f1d1d' || col === '#b91c1c' || col === '#991b1b'
          ? '#2563eb'
          : '#111827'
        : col;
      rr(ctx, -w / 2, -h / 2, w, h, 1.2);
      ctx.fill();
      ctx.restore();
    }

    // texte BOOM! incliné (stroke derrière, puis remplissage)
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.rotate((-6 * Math.PI) / 180);
    ctx.font = '900 18px "Arial Black", "DejaVu Sans", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = hc ? '#ffffff' : '#fef08a';
    ctx.strokeText('BOOM!', 0, 6);
    ctx.fillStyle = hc ? '#000000' : '#1c1917';
    ctx.fillText('BOOM!', 0, 6);
    ctx.restore();
  }

  return { fire: fr.c, smoke: sm.c, scorch: sc.c, size: EXP_SIZE, half: EXP_HALF };
}

/** Sprites d'explosion bakés (feu / fumée / brûlure), variante HC incluse. */
export function getExplosionSprites(hcOverride = null) {
  const hc = hcOverride ?? isHighContrast();
  const key = hc ? 1 : 0;
  let spr = expCache.get(key);
  if (!spr) {
    spr = bakeExplosion(hc);
    if (spr) expCache.set(key, spr);
  }
  return spr;
}
