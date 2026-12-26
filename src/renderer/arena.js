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

const RED = '#e02424';
const BORDEAUX = '#7f1d1d';
const CHEVRON_RED = '#991b1b';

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
  ctx.fillStyle = '#fff5f5';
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
    ctx.strokeStyle = 'rgba(224,36,36,0.28)';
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
    ctx.lineWidth = px(1.8);
    ctx.strokeStyle = BORDEAUX;
    ctx.beginPath();
    ctx.arc(0, 0, next, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- double bordure rouge ---------------- */
  ctx.strokeStyle = RED;
  ctx.lineWidth = px(4);
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.stroke();

  ctx.save();
  ctx.globalAlpha = 0.6;
  ctx.strokeStyle = RED;
  ctx.lineWidth = px(1.4);
  ctx.beginPath();
  ctx.arc(0, 0, safe - px(10), 0, TAU);
  ctx.stroke();
  ctx.restore();

  if (shrinking) {
    /* ---------------- doubles chevrons vers le centre ---------------- */
    const mid = (safe + next) / 2;
    // Léger mouvement vers l'intérieur, en douceur (allers-retours).
    const drift = px(6) - (0.5 + 0.5 * Math.sin(time * 1.7)) * px(5);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = CHEVRON_RED;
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
      ctx.fillStyle = CHEVRON_RED;
      ctx.font = `900 ${px(20)}px Inter, "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(countdown), 0, cy);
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
