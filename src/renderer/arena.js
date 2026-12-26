/**
 * BoomCursor — renderer/arena.js
 * -------------------------------------------------------------
 * L'arène (Style 01) : intérieur `#fff5f5`, double bordure rouge,
 * et pendant la fermeture, anneau hachuré `-40°` entre le rayon
 * actuel et le prochain rayon sûr, cercle pointillé bordeaux,
 * doubles chevrons vers le centre et décompte en haut.
 * Fin de partie mobile : tout le cercle suit le centre courant
 * (zone.x / zone.y) ; la prochaine zone sûre est dessinée en
 * pointillés bordeaux à sa destination, une flèche discrète la
 * relie au centre pendant le déplacement, avec l'étiquette
 * « LA ZONE SE DÉPLACE ». La fermeture finale referme le cercle
 * jusqu'au rayon final sur le centre courant.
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
  const cx = zone.x || 0; // centre COURANT (mobile en fin de partie)
  const cy = zone.y || 0;
  const safe = Math.max(1, zone.radius);
  const px = (v) => v / scale; // épaisseur écran constante
  const state = zone.state || 'classic';
  const mobile = state === 'mobile-warn' || state === 'mobile-move';
  const moving = state === 'mobile-move';
  const next = state === 'classic' ? nextZoneTarget(zone, zone.time ?? time) : null;
  const shrinking = state === 'classic' && !!zone.shrinking && !!next && next < safe - 8;
  const hasTarget =
    mobile && Number.isFinite(zone.targetX) && Number.isFinite(zone.targetY);
  const tRad = hasTarget ? Math.max(0, zone.targetRadius || 0) : 0;
  const countdown =
    Number.isFinite(zone.nextShrinkIn) &&
    zone.nextShrinkIn > 0 &&
    (shrinking || mobile || state === 'final')
      ? Math.ceil(zone.nextShrinkIn)
      : 0;

  ctx.save();
  ctx.translate(cx, cy); // tout le dessin est relatif au centre courant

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

  if (hasTarget && tRad > 1) {
    const gx = zone.targetX - cx;
    const gy = zone.targetY - cy;

    /* ---------------- prochaine zone sûre (destination) ---------------- */
    ctx.save();
    ctx.setLineDash([px(10), px(8)]);
    ctx.lineDashOffset = -time * px(22);
    ctx.lineWidth = px(1.8);
    ctx.strokeStyle = COLORS.bordeaux;
    ctx.globalAlpha = moving ? 0.95 : 0.75 + 0.25 * Math.sin(time * 5);
    ctx.beginPath();
    ctx.arc(gx, gy, tRad, 0, TAU);
    ctx.stroke();
    ctx.restore();

    if (moving) {
      /* ---------------- flèche discrète vers la destination ---------------- */
      const dist = Math.hypot(gx, gy);
      if (dist > px(30)) {
        const ux = gx / dist;
        const uy = gy / dist;
        const ang = Math.atan2(uy, ux);
        const tip = Math.max(px(20), dist - tRad * 0.4);
        const exx = ux * tip;
        const eyy = uy * tip;

        ctx.save();
        ctx.setLineDash([px(7), px(7)]);
        ctx.lineDashOffset = -time * px(26);
        ctx.lineWidth = px(1.6);
        ctx.strokeStyle = COLORS.bordeaux;
        ctx.globalAlpha = 0.55;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ux * px(16), uy * px(16));
        ctx.lineTo(exx, eyy);
        ctx.stroke();
        ctx.setLineDash([]);
        // pointe de flèche
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = px(2);
        const ah = px(11);
        const a1 = ang + Math.PI - 0.42;
        const a2 = ang + Math.PI + 0.42;
        ctx.beginPath();
        ctx.moveTo(exx + Math.cos(a1) * ah, eyy + Math.sin(a1) * ah);
        ctx.lineTo(exx, eyy);
        ctx.lineTo(exx + Math.cos(a2) * ah, eyy + Math.sin(a2) * ah);
        ctx.stroke();
        ctx.restore();

        /* étiquette discrète, à mi-chemin vers la destination */
        const label = 'LA ZONE SE DÉPLACE';
        const along = Math.min(dist * 0.5, tip * 0.55);
        ctx.save();
        ctx.font = `800 ${px(11)}px ${FONTS.display}, "Segoe UI", system-ui, sans-serif`;
        const tw = ctx.measureText(label).width;
        ctx.translate(ux * along, uy * along - px(20));
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = '#1b1712';
        roundRect(ctx, -tw / 2 - px(8), -px(10), tw + px(16), px(20), px(8));
        ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = '#f7f3ea';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 0, px(1));
        ctx.restore();
      }
    }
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

  /* ---------------- doubles chevrons vers le centre ---------------- */
  if (shrinking) {
    drawChevrons(ctx, 0, 0, (safe + next) / 2, px, time, countdown > 0);
  } else if (hasTarget && tRad > 10) {
    // Pendant le déplacement : chevrons autour de la zone cible.
    drawChevrons(ctx, zone.targetX - cx, zone.targetY - cy, tRad + px(12), px, time, false);
  } else if (state === 'final' && safe > 16) {
    // Fermeture finale : les chevrons convergent vers le centre.
    drawChevrons(ctx, 0, 0, safe * 0.62, px, time, false);
  }

  /* ---------------- décompte en haut (12h) ---------------- */
  if (countdown > 0) {
    const refTop = shrinking && next ? next : safe;
    let pillY = -safe + px(27);
    pillY = Math.min(pillY, -refTop - px(14));
    pillY = Math.max(pillY, -px(20));
    ctx.save();
    ctx.fillStyle = COLORS.chevron;
    const urgent = countdown <= 3;
    const pulse = urgent ? 1 + (0.5 - 0.5 * Math.cos(time * 9)) * 0.14 : 1;
    const pw = px(46);
    const ph2 = px(31);
    ctx.translate(0, pillY);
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

  ctx.restore();
}

/**
 * Doubles chevrons (extérieur saturé, intérieur 0.35) qui voyagent
 * vers le centre (ccx, ccy) depuis le rayon `mid`.
 * `skipTop` masque le chevron du haut (place au décompte).
 */
function drawChevrons(ctx, ccx, ccy, mid, px, time, skipTop) {
  // Boucle d'avancement vers le centre : les chevrons « voyagent » en continu.
  const travel = (time * 0.55) % 1;
  const drift = px(8) - travel * px(12);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COLORS.chevron;
  for (let i = 0; i < 8; i++) {
    if (i === 6 && skipTop) continue; // haut masqué par le décompte
    const a = (i / 8) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    // chevron extérieur (opacité pleine)
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.lineWidth = px(3);
    ctx.translate(ccx + ca * (mid + drift + px(9)), ccy + sa * (mid + drift + px(9)));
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
    ctx.translate(ccx + ca * (mid + drift - px(1)), ccy + sa * (mid + drift - px(1)));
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
}

/** Rayon visé par le prochain palier (pour l'anneau de fermeture). */
function nextZoneTarget(zone, time) {
  const t = Number.isFinite(zone?.time) ? zone.time : time;
  const kf = zone.keyframes || CONFIG.zoneKeyframes;
  const next = kf.find((k) => k.t > t && k.r < zone.radius - 6);
  return next ? clamp(next.r, CONFIG.arena.minRadius, CONFIG.arena.startRadius) : null;
}
