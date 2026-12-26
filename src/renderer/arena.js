/**
 * BoomCursor — renderer/arena.js
 * -------------------------------------------------------------
 * L'arène (Style 01) : intérieur `#fff5f5`, double bordure rouge,
 * et pendant la fermeture, anneau hachuré `-40°` entre le rayon
 * actuel et le prochain rayon sûr, cercle pointillé bordeaux,
 * doubles chevrons vers le centre et décompte en haut.
 * Tout est dessiné en coordonnées monde.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';
import { COLORS, FONTS, isHighContrast } from './theme.js';
import { roundRect } from './cursors.js';

// Palette lue en direct sur COLORS à chaque frame (bascule
// contraste élevé immédiate, sans rechargement).

/**
 * @param {CanvasRenderingContext2D} ctx transformé en espace monde
 * @param {object} p { zone, time, scale }
 */
export function drawArena(ctx, { zone, time, scale }) {
  const safe = Math.max(1, zone.radius);
  const px = (v) => v / scale; // épaisseur écran constante
  const next = nextZoneTarget(zone, zone.time ?? time);
  const shrinking = !!zone.shrinking && next && next < safe - 8;
  const countdown =
    shrinking && Number.isFinite(zone.nextShrinkIn) && zone.nextShrinkIn > 0
      ? Math.ceil(zone.nextShrinkIn)
      : 0;

  ctx.save();

  /* ---------------- remplissage intérieur ---------------- */
  ctx.fillStyle = COLORS.zoneFill;
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.fill();

  if (shrinking) {
    /* ---------------- anneau hachuré (-40°) ---------------- */
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, safe, 0, TAU);
    ctx.arc(0, 0, next, 0, TAU, true);
    ctx.clip();
    ctx.rotate((-40 * Math.PI) / 180);
    const hatchOuter = safe * 1.45;
    ctx.strokeStyle = COLORS.hatch;
    ctx.lineWidth = px(1.3);
    ctx.beginPath();
    for (let x = -hatchOuter; x <= hatchOuter; x += px(11)) {
      ctx.moveTo(x, -hatchOuter);
      ctx.lineTo(x, hatchOuter);
    }
    ctx.stroke();
    ctx.restore();

    /* ---------------- prochaine zone sûre pointillée ---------------- */
    ctx.save();
    ctx.setLineDash([px(10), px(8)]);
    ctx.lineDashOffset = -time * px(22); // fourmis en marche vers l'intérieur
    ctx.lineWidth = px(1.8);
    ctx.strokeStyle = COLORS.bordeaux;
    ctx.beginPath();
    ctx.arc(0, 0, next, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- double bordure rouge ---------------- */
  ctx.strokeStyle = COLORS.redBright;
  // bordure qui pulse dans les 3 dernières secondes avant fermeture
  ctx.lineWidth = px(4 + (countdown > 0 && countdown <= 3 ? Math.sin(time * 12) * 0.9 : 0) + (isHighContrast() ? 1.2 : 0));
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.stroke();

  ctx.save();
  ctx.globalAlpha = 0.6;
  ctx.strokeStyle = COLORS.redBright;
  ctx.lineWidth = px(1.4);
  ctx.beginPath();
  ctx.arc(0, 0, safe - px(10), 0, TAU);
  ctx.stroke();
  ctx.restore();

  if (shrinking) {
    /* ---------------- doubles chevrons vers le centre ---------------- */
    const mid = (safe + next) / 2;
    // Boucle d'avancement vers le centre : les chevrons « voyagent » en continu.
    const travel = (time * 0.55) % 1;
    const drift = px(8) - travel * px(12);
    const warnAlpha = countdown > 0 && countdown <= 3 ? 1 : 0.6;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.chevron;
    for (let i = 0; i < 8; i++) {
      if (i === 6 && countdown > 0) continue; // haut masqué par le décompte
      const a = (i / 8) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      // chevron extérieur (opacité pleine)
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.lineWidth = px(3);
      ctx.translate(ca * (mid + drift + px(9)), sa * (mid + drift + px(9)));
      ctx.rotate(a + Math.PI / 2); // +y local pointe vers le centre
      ctx.beginPath();
      ctx.moveTo(-px(11), -px(6));
      ctx.lineTo(0, px(10));
      ctx.lineTo(px(11), -px(6));
      ctx.stroke();
      ctx.restore();

      // chevron intérieur (opacité 0.35)
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = px(2.4);
      ctx.translate(ca * (mid + drift - px(1)), sa * (mid + drift - px(1)));
      ctx.rotate(a + Math.PI / 2);
      const s = px(8);
      ctx.beginPath();
      ctx.moveTo(-s, -s * 0.55);
      ctx.lineTo(0, s * 0.8);
      ctx.lineTo(s, -s * 0.55);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    /* ---------------- décompte en haut (12h) ---------------- */
    if (countdown > 0) {
      let cy = -safe + px(27);
      cy = Math.min(cy, -next - px(14));
      cy = Math.max(cy, -px(20));
      ctx.save();
      ctx.fillStyle = COLORS.chevron;
      const urgent = countdown <= 3;
      const pulse = urgent ? 1 + (0.5 - 0.5 * Math.cos(time * 9)) * 0.14 : 1;
      const pw = px(46);
      const ph2 = px(31);
      ctx.translate(0, cy);
      ctx.rotate(-0.04);
      ctx.scale(pulse, pulse);
      // pilule sous le chiffre
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = '#1b1712';
      roundRect(ctx, -pw / 2 + px(2), -ph2 / 2 + px(3), pw, ph2, px(9));
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#f7f3ea';
      roundRect(ctx, -pw / 2, -ph2 / 2, pw, ph2, px(9));
      ctx.fill();
      ctx.lineWidth = px(2.4);
      ctx.strokeStyle = '#1b1712';
      ctx.stroke();
      ctx.fillStyle = urgent ? COLORS.redBright : COLORS.chevron;
      ctx.font = `800 ${px(19)}px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(countdown), 0, px(1));
      ctx.restore();
    }
  }

  ctx.restore();
}

/** Rayon visé par le prochain palier (pour l'anneau de fermeture). */
function nextZoneTarget(zone, time) {
  const t = Number.isFinite(zone?.time) ? zone.time : time;
  const kf = zone.keyframes || CONFIG.zoneKeyframes;
  const next = kf.find((k) => k.t > t && k.r < zone.radius - 6);
  return next ? clamp(next.r, CONFIG.arena.minRadius, CONFIG.arena.startRadius) : null;
}
