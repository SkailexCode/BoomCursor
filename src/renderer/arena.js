/**
 * BoomCursor — renderer/arena.js
 * -------------------------------------------------------------
 * L'arène : intérieur crème traversé par la grille de points (CSS),
 * bordure pointillée, et anneau extérieur hachuré rouge/orange qui
 * se referme. Tout est dessiné en coordonnées monde.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';

const INK = '#1b1712';

/** Cache du dégradé central (invalidé quand le rayon change vraiment). */
const lightCache = { gradient: null, safe: 0 };
const ORANGE = '#e8590c';
const RED = '#c92a2a';

/**
 * @param {CanvasRenderingContext2D} ctx transformé en espace monde
 * @param {object} p { zone, time, scale, shrinking }
 */
export function drawArena(ctx, { zone, time, scale }) {
  const safe = Math.max(1, zone.radius);
  const outer = CONFIG.arena.worldRadius + 140;
  const px = (v) => v / scale; // épaisseur écran constante

  /* ---------------- lumière intérieure (donne du volume) ---------------- */
  // Dégradé mis en cache : recréer un radialGradient à chaque frame sur
  // un grand disque est inutilement coûteux.
  if (!lightCache.gradient || Math.abs(lightCache.safe - safe) > 4) {
    lightCache.gradient = ctx.createRadialGradient(0, 0, safe * 0.1, 0, 0, safe * 1.02);
    lightCache.gradient.addColorStop(0, 'rgba(255,255,255,0.42)');
    lightCache.gradient.addColorStop(0.65, 'rgba(255,255,255,0.16)');
    lightCache.gradient.addColorStop(1, 'rgba(255,255,255,0)');
    lightCache.safe = safe;
  }
  ctx.fillStyle = lightCache.gradient;
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.fill();

  /* ---------------- anneau hachuré (zone mortelle) ---------------- */
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, outer, 0, TAU);
  ctx.arc(0, 0, safe, 0, TAU, true);
  ctx.clip();

  // teinte de fond
  ctx.fillStyle = 'rgba(232,89,12,0.06)';
  ctx.fillRect(-outer, -outer, outer * 2, outer * 2);

  // hachures diagonales
  const step = 22;
  ctx.strokeStyle = 'rgba(201,42,42,0.26)';
  ctx.lineWidth = px(1.7);
  ctx.beginPath();
  for (let d = -outer * 1.6; d < outer * 1.6; d += step) {
    ctx.moveTo(d, -outer * 1.2);
    ctx.lineTo(d + outer * 2.4, outer * 1.2);
  }
  ctx.stroke();

  // second jeu de hachures plus fines, plus orange
  ctx.strokeStyle = 'rgba(232,89,12,0.16)';
  ctx.lineWidth = px(1);
  ctx.beginPath();
  for (let d = -outer * 1.6 + step / 2; d < outer * 1.6; d += step * 2) {
    ctx.moveTo(d, outer * 1.2);
    ctx.lineTo(d + outer * 2.4, -outer * 1.2);
  }
  ctx.stroke();
  ctx.restore();

  /* ---------------- bord : halo + trait plein ---------------- */
  const pulse = 0.5 + 0.5 * Math.sin(time * 3.4);

  ctx.save();
  ctx.lineWidth = px(14);
  ctx.strokeStyle = `rgba(217,72,15,${0.06 + pulse * 0.06})`;
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.stroke();

  ctx.lineWidth = px(3.2);
  ctx.strokeStyle = RED;
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.stroke();
  ctx.restore();

  /* ---------------- cercle sûr en pointillés ---------------- */
  ctx.save();
  ctx.setLineDash([px(9), px(9)]);
  ctx.lineDashOffset = -time * 14;
  ctx.lineWidth = px(2.2);
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.arc(0, 0, safe - px(5.5), 0, TAU);
  ctx.stroke();
  ctx.restore();

  /* ---------------- petites graduations tous les 30° ---------------- */
  ctx.save();
  ctx.strokeStyle = 'rgba(27,23,18,0.22)';
  ctx.lineWidth = px(1.6);
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    const r1 = safe + px(1);
    const r2 = safe + px(i % 2 === 0 ? 9 : 5);
    ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
  }
  ctx.stroke();
  ctx.restore();

  /* ---------------- repère central discret ---------------- */
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = INK;
  ctx.lineWidth = px(1.4);
  ctx.beginPath();
  ctx.arc(0, 0, px(16), 0, TAU);
  ctx.moveTo(-px(26), 0);
  ctx.lineTo(px(26), 0);
  ctx.moveTo(0, -px(26));
  ctx.lineTo(0, px(26));
  ctx.stroke();
  ctx.restore();

  /* ---------------- prochaine zone fantôme ---------------- */
  // Anticipation : un cercle très léger montre où la zone va arriver.
  const next = nextZoneTarget(zone, time);
  if (next && next < safe - 8) {
    ctx.save();
    ctx.setLineDash([px(3), px(10)]);
    ctx.lineWidth = px(1.6);
    ctx.strokeStyle = 'rgba(201,42,42,0.32)';
    ctx.beginPath();
    ctx.arc(0, 0, next, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
}

/** Rayon visé par le prochain palier (pour l'aperçu fantôme). */
function nextZoneTarget(zone, time) {
  const kf = zone.keyframes || CONFIG.zoneKeyframes;
  const next = kf.find((k) => k.t > time && k.r < zone.radius - 6);
  return next ? clamp(next.r, CONFIG.arena.minRadius, CONFIG.arena.startRadius) : null;
}
