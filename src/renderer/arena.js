/**
 * BoomCursor — renderer/arena.js
 * -------------------------------------------------------------
 * Rendu de la zone en quatre phases. Tout part du cercle courant
 * mobile (x, y, radius) : la tempête recouvre l'extérieur, la prochaine
 * zone reste en pointillés bordeaux et le couloir vers la cible est
 * lisible sans transformer la tempête en zone sûre.
 */

import { TAU, clamp } from '../utils/math.js';
import { COLORS, FONTS, isHighContrast } from './theme.js';
import { roundRect } from './cursors.js';
import { getHatchTile } from './spriteArt.js';

const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);

let hatchPatCache = null;
function hatchPattern(ctx, scale, hc) {
  try {
    if (typeof DOMMatrix === 'undefined') return null;
    const bucket = Math.round(scale * 200);
    const key = `${hc ? 1 : 0}:${bucket}`;
    if (hatchPatCache?.key === key) return hatchPatCache.pat;
    const tile = getHatchTile(hc);
    if (!tile) return null;
    const pat = ctx.createPattern(tile, 'repeat');
    if (!pat || typeof pat.setTransform !== 'function') return null;
    const k = 11 / scale / 12;
    pat.setTransform(new DOMMatrix().rotate(-40).scale(k, k));
    hatchPatCache = { key, pat };
    return pat;
  } catch {
    return null;
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx transformé en espace monde
 * @param {object} p { zone, time, scale }
 */
export function drawArena(ctx, { zone, time, scale }) {
  const cx = finite(zone.x);
  const cy = finite(zone.y);
  const safe = Math.max(0, finite(zone.radius));
  const px = (v) => v / Math.max(0.0001, scale || 1);
  const hc = isHighContrast();
  const state = zone.state || 'classic';
  const clock = zone.clock || (zone.moving ? 'moving' : 'wait');
  const waiting = clock === 'wait';
  const moving = clock === 'moving';
  const hasTarget =
    state !== 'closed' &&
    Number.isFinite(zone.targetX) &&
    Number.isFinite(zone.targetY) &&
    Number.isFinite(zone.targetRadius);
  const targetX = hasTarget ? zone.targetX - cx : 0;
  const targetY = hasTarget ? zone.targetY - cy : 0;
  const targetR = hasTarget ? Math.max(0, zone.targetRadius) : 0;
  const phaseLeft = Math.max(0, finite(zone.phaseLeft, finite(zone.nextShrinkIn)));
  const countdown = waiting && phaseLeft > 0 ? Math.ceil(phaseLeft) : 0;
  const dashC = COLORS.bordeaux;
  const mainC = hc ? '#c2410c' : '#ef4444';
  const softC = hc ? '#1d4ed8' : '#dc2626';
  const stormRGB = hc ? '30,58,138' : '153,27,27';
  const outer = Math.max(4000, safe * 4 + 1000);

  ctx.save();
  ctx.translate(cx, cy);

  /* ---------------- tempête partout hors du cercle courant ---------------- */
  ctx.save();
  ctx.beginPath();
  ctx.rect(-outer, -outer, outer * 2, outer * 2);
  if (safe > 0) {
    ctx.moveTo(safe, 0);
    ctx.arc(0, 0, safe, 0, TAU, true);
  }
  ctx.fillStyle = `rgba(${stormRGB},${hc ? 0.16 : 0.2})`;
  ctx.fill('evenodd');
  ctx.clip('evenodd');

  // Hachures diagonales, clippées hors zone. Le motif baké évite des
  // milliers de traits à fort zoom ; le repli reste autonome.
  const pat = hatchPattern(ctx, scale, hc);
  ctx.globalAlpha = hc ? 0.8 : 0.65;
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(-outer, -outer, outer * 2, outer * 2);
  } else {
    ctx.rotate((-40 * Math.PI) / 180);
    ctx.strokeStyle = COLORS.hatch;
    ctx.lineWidth = px(hc ? 1.8 : 1.25);
    ctx.beginPath();
    const hatchOuter = outer * 1.5;
    for (let x = -hatchOuter; x <= hatchOuter; x += px(13)) {
      ctx.moveTo(x, -hatchOuter);
      ctx.lineTo(x, hatchOuter);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Halo rouge/orange autour du bord, sans masquer la tempête extérieure.
  if (safe > 0) {
    ctx.save();
    ctx.globalAlpha = hc ? 0.34 : 0.25;
    ctx.strokeStyle = softC;
    ctx.lineWidth = px(30);
    ctx.beginPath();
    ctx.arc(0, 0, safe + px(5), 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- sol de la zone sûre ---------------- */
  if (safe > 0.5) {
    const floor = ctx.createRadialGradient(0, -safe * 0.08, safe * 0.1, 0, 0, safe);
    if (hc) {
      floor.addColorStop(0, '#ffffff');
      floor.addColorStop(1, '#dceaff');
    } else {
      floor.addColorStop(0, '#fffdf9');
      floor.addColorStop(1, '#f6efe5');
    }
    ctx.fillStyle = floor;
    ctx.beginPath();
    ctx.arc(0, 0, safe, 0, TAU);
    ctx.fill();
  }

  /* ---------------- fantôme estompé du cercle précédent ---------------- */
  const previous = zone.previous;
  if (
    (state === 'shift' || state === 'half') &&
    previous &&
    Number.isFinite(previous.x) &&
    Number.isFinite(previous.y) &&
    previous.r > 0
  ) {
    ctx.save();
    ctx.globalAlpha = hc ? 0.28 : 0.18;
    ctx.strokeStyle = dashC;
    ctx.lineWidth = px(1.6);
    ctx.setLineDash([px(5), px(9)]);
    ctx.beginPath();
    ctx.arc(previous.x - cx, previous.y - cy, previous.r, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- prochaine zone sûre en pointillés bordeaux ---------------- */
  if (hasTarget && (targetR > 0.5 || state === 'final')) {
    ctx.save();
    ctx.setLineDash([px(10), px(8)]);
    ctx.lineDashOffset = -time * px(22);
    ctx.lineWidth = px(2.2);
    ctx.strokeStyle = dashC;
    ctx.globalAlpha = moving ? 0.95 : 0.78 + 0.18 * Math.sin(time * 5);
    ctx.beginPath();
    ctx.arc(targetX, targetY, Math.max(state === 'final' ? px(3) : 0.5, targetR), 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- couloir et flèche half / shift ---------------- */
  const dist = hasTarget ? Math.hypot(targetX, targetY) : 0;
  const exceeds = hasTarget && (dist + targetR > safe + px(4) || dist > safe + px(4));
  const showTrail =
    (state === 'half' || state === 'shift') && hasTarget && exceeds && dist > px(24);
  if (showTrail) {
    const ux = targetX / dist;
    const uy = targetY / dist;
    const ang = Math.atan2(uy, ux);
    const tip = Math.max(px(16), dist - Math.min(targetR * 0.35, dist * 0.3));
    ctx.save();
    ctx.setLineDash([px(7), px(7)]);
    ctx.lineDashOffset = -time * px(26);
    ctx.lineWidth = px(1.6);
    ctx.strokeStyle = dashC;
    ctx.globalAlpha = 0.58;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ux * px(14), uy * px(14));
    ctx.lineTo(ux * tip, uy * tip);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = px(2);
    const ah = px(11);
    ctx.beginPath();
    ctx.moveTo(
      ux * tip + Math.cos(ang + Math.PI - 0.42) * ah,
      uy * tip + Math.sin(ang + Math.PI - 0.42) * ah,
    );
    ctx.lineTo(ux * tip, uy * tip);
    ctx.lineTo(
      ux * tip + Math.cos(ang + Math.PI + 0.42) * ah,
      uy * tip + Math.sin(ang + Math.PI + 0.42) * ah,
    );
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- double bordure rouge du cercle courant ---------------- */
  if (safe > 0.5) {
    ctx.save();
    ctx.strokeStyle = softC;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = px(7);
    ctx.beginPath();
    ctx.arc(0, 0, safe, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = mainC;
    ctx.lineWidth = px(
      (hc ? 4 : 3.2) + (countdown > 0 && countdown <= 3 ? Math.sin(time * 12) * 0.8 : 0),
    );
    ctx.beginPath();
    ctx.arc(0, 0, safe, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = hc ? '#ffffff' : '#fecaca';
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = px(1);
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0.5, safe - px(2.6)), 0, TAU);
    ctx.stroke();
    ctx.restore();
  } else {
    // Le point final reste visible sans jamais créer un rayon sûr.
    ctx.fillStyle = mainC;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.5, px(2.5)), 0, TAU);
    ctx.fill();
  }

  /* ---------------- chevrons vers l'intérieur ---------------- */
  if (safe > 18 && state !== 'closed') {
    drawChevrons(ctx, 0, 0, Math.max(px(14), safe * 0.74), px, time);
  }

  /* ---------------- décompte au-dessus, chevron supérieur masqué ---------------- */
  if (countdown > 0) {
    const pillY = -safe - px(19);
    ctx.save();
    const urgent = countdown <= 3;
    const pulse = urgent ? 1 + (0.5 - 0.5 * Math.cos(time * 9)) * 0.12 : 1;
    const pw = px(30);
    const ph2 = px(23);
    ctx.translate(0, pillY);
    ctx.rotate(-0.04);
    ctx.scale(pulse, pulse);
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = '#1c1917';
    roundRect(ctx, -pw / 2, -ph2 / 2, pw, ph2, px(7));
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = px(1.2);
    ctx.strokeStyle = hc ? '#ffffff' : '#fca5a5';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${px(13)}px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(countdown), 0, px(1));
    ctx.restore();
  }

  /* ---------------- alerte sobre pendant shift ---------------- */
  if (state === 'shift') {
    const ux = dist > 0 ? targetX / dist : 0;
    const uy = dist > 0 ? targetY / dist : 0;
    const along = dist > 0 ? dist * 0.5 : 0;
    let labelX = ux * along - uy * px(28);
    let labelY = uy * along + ux * px(28);
    if (dist <= px(24)) {
      labelX = 0;
      labelY = safe * 0.38;
    }
    // Ne jamais passer sous le badge de décompte en haut.
    labelY = Math.max(labelY, -safe + px(52));
    const label = 'LA ZONE SE DÉPLACE';
    ctx.save();
    ctx.font = `800 ${px(11)}px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
    const tw = ctx.measureText(label).width;
    ctx.translate(labelX, labelY);
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = hc ? '#1e3a8a' : '#1b1712';
    roundRect(ctx, -tw / 2 - px(8), -px(10), tw + px(16), px(20), px(8));
    ctx.fill();
    ctx.globalAlpha = 0.98;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, px(1));
    ctx.restore();
  }

  ctx.restore();
}

/** Doubles chevrons qui avancent vers le centre ; celui de 12h est masqué. */
function drawChevrons(ctx, ccx, ccy, mid, px, time) {
  const travel = (time * 0.55) % 1;
  const drift = px(6) - travel * px(12);
  const armR = clamp(mid * 0.12, px(9), px(30));
  const armT = armR * 0.75;
  const hc = isHighContrast();
  const light = hc ? '#ffffff' : '#fecaca';
  const inner = hc ? '#1d4ed8' : '#ef4444';

  const chev = (R, ca, sa, tx, ty, color, alpha, w) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(ccx + ca * R + tx * armT, ccy + sa * R + ty * armT);
    ctx.lineTo(ccx + ca * (R - armR), ccy + sa * (R - armR));
    ctx.lineTo(ccx + ca * R - tx * armT, ccy + sa * R - ty * armT);
    ctx.stroke();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < 8; i++) {
    if (i === 6) continue; // 270° : le décompte dispose de cette place
    const a = (i / 8) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const tx = -sa;
    const ty = ca;
    const outerR = mid + drift + armR * 0.9;
    chev(outerR, ca, sa, tx, ty, light, 0.9, px(2.6));
    chev(outerR - armR * 1.5, ca, sa, tx, ty, inner, 0.48, px(2.1));
  }
  ctx.restore();
}
