/**
 * BoomCursor — renderer/arena.js
 * -------------------------------------------------------------
 * L'arène semi-réaliste (référence : public/assets/cercle-realiste.svg) :
 * sol en dégradé radial clair, halo de tempête hors-zone, bande
 * dégradée + hachures `-40°` entre le rayon actuel et le prochain
 * rayon sûr, cercle pointillé bordeaux `#991b1b`, doubles chevrons
 * vers le centre (celui du haut, 270°, toujours masqué pour laisser
 * le badge décompte libre) et décompte en badge verre fumé.
 * Fin de partie mobile : tout le cercle suit le centre courant
 * (zone.x / zone.y) ; la prochaine zone sûre est dessinée en
 * pointillés à sa destination, une flèche discrète la relie au
 * centre pendant le déplacement, avec l'étiquette
 * « LA ZONE SE DÉPLACE ». La fermeture finale referme le cercle
 * jusqu'au rayon final sur le centre courant.
 * Tout est dessiné en coordonnées monde ; les dégradés sont créés
 * par frame (2-3 par rendu, négligeable), les hachures restent un
 * simple motif de traits clippé.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';
import { COLORS, FONTS, isHighContrast } from './theme.js';
import { roundRect } from './cursors.js';
import { getHatchTile } from './spriteArt.js';

// Dégradés d'arène mis en cache (rayons arrondis par tranches) : les
// objets CanvasGradient sont réutilisés entre frames au lieu d'être
// recréés à chaque rendu (même aspect, zéro allocation par frame).
const gradCache = new Map();
function cachedGrad(key, make) {
  let g = gradCache.get(key);
  if (!g) {
    if (gradCache.size > 72) gradCache.clear();
    g = make();
    gradCache.set(key, g);
  }
  return g;
}

// Motif de hachures pré-rendu (tuile bakée), rotatif -40° via
// setTransform ; repli sur les traits si l'API est absente.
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
    const k = 11 / scale / 12; // tuile de 12 unités → ~11 px écran
    pat.setTransform(new DOMMatrix().rotate(-40).scale(k, k));
    hatchPatCache = { key, pat };
    return pat;
  } catch {
    return null;
  }
}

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
  const hc = isHighContrast();
  const state = zone.state || 'classic';
  const mobile = state === 'mobile-warn' || state === 'mobile-move';
  const moving = state === 'mobile-move';
  const next = state === 'classic' ? nextZoneTarget(zone, zone.time ?? time) : null;
  const shrinking = state === 'classic' && !!zone.shrinking && !!next && next < safe - 8;
  const hasTarget = mobile && Number.isFinite(zone.targetX) && Number.isFinite(zone.targetY);
  const tRad = hasTarget ? Math.max(0, zone.targetRadius || 0) : 0;
  const countdown =
    Number.isFinite(zone.nextShrinkIn) &&
    zone.nextShrinkIn > 0 &&
    (shrinking || mobile || state === 'final')
      ? Math.ceil(zone.nextShrinkIn)
      : 0;

  // Couleurs semi-réalistes (référence cercle-realiste.svg) + équivalents HC.
  const dashC = COLORS.bordeaux; // #991b1b (HC : bleu nuit)
  const bandRGB = hc ? '30,58,138' : '220,38,38';
  const edgeRGB = hc ? '30,58,138' : '153,27,27';
  const mainC = hc ? COLORS.redBright : '#ef4444';
  const softC = hc ? COLORS.redBright : '#dc2626';

  // Hachures diagonales -40° (motif pré-rendu, repli traits si besoin).
  const hatchClip = (clipFn) => {
    ctx.save();
    ctx.beginPath();
    clipFn();
    const pat = hatchPattern(ctx, scale, hc);
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fill('evenodd');
    } else {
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
    }
    ctx.restore();
  };

  ctx.save();
  ctx.translate(cx, cy); // tout le dessin est relatif au centre courant

  /* ---------------- halo de tempête (hors-zone) ---------------- */
  const halo = cachedGrad(`h${hc ? 1 : 0}:${Math.round(safe / 4)}`, () => {
    const g = ctx.createRadialGradient(0, 0, safe * 0.82, 0, 0, safe * 1.18);
    g.addColorStop(0, `rgba(${bandRGB},0)`);
    g.addColorStop(0.88, `rgba(${bandRGB},0.3)`);
    g.addColorStop(1, `rgba(${bandRGB},0)`);
    return g;
  });
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, safe * 1.18, 0, TAU);
  ctx.fill();

  /* ---------------- sol de l'arène (dégradé radial) ---------------- */
  const floor = cachedGrad(`f${hc ? 1 : 0}:${Math.round(safe / 4)}`, () => {
    const g = ctx.createRadialGradient(0, -safe * 0.08, safe * 0.1, 0, 0, safe);
    if (hc) {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(1, '#dceaff');
    } else {
      g.addColorStop(0, '#fffdf9');
      g.addColorStop(1, '#f6efe5');
    }
    return g;
  });
  ctx.fillStyle = floor;
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.fill();

  if (shrinking) {
    /* ---------------- bande de tempête dégradée ---------------- */
    const band = cachedGrad(
      `b${hc ? 1 : 0}:${Math.round(next / 4)}:${Math.round(safe / 4)}`,
      () => {
        const g = ctx.createRadialGradient(0, 0, next, 0, 0, safe);
        g.addColorStop(0, `rgba(${bandRGB},0.06)`);
        g.addColorStop(0.8, `rgba(${bandRGB},0.2)`);
        g.addColorStop(1, `rgba(${edgeRGB},0.34)`);
        return g;
      },
    );
    ctx.fillStyle = band;
    ctx.beginPath();
    ctx.arc(0, 0, safe, 0, TAU);
    ctx.arc(0, 0, next, 0, TAU, true);
    ctx.fill();

    /* ---------------- hachures (-40°) ---------------- */
    hatchClip(() => {
      ctx.arc(0, 0, safe, 0, TAU);
      ctx.arc(0, 0, next, 0, TAU, true);
    });

    /* ---------------- prochaine zone sûre pointillée ---------------- */
    ctx.save();
    ctx.setLineDash([px(10), px(8)]);
    ctx.lineDashOffset = -time * px(22); // fourmis en marche vers l'intérieur
    ctx.lineWidth = px(2.2);
    ctx.strokeStyle = dashC;
    ctx.beginPath();
    ctx.arc(0, 0, next, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  if (state === 'final' && safe > 2) {
    /* ---------------- fermeture finale : bande + hachures ---------------- */
    const bandF = cachedGrad(`bf${hc ? 1 : 0}:${Math.round(safe / 4)}`, () => {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, safe);
      g.addColorStop(0, `rgba(${bandRGB},0.04)`);
      g.addColorStop(0.75, `rgba(${bandRGB},0.16)`);
      g.addColorStop(1, `rgba(${edgeRGB},0.34)`);
      return g;
    });
    ctx.fillStyle = bandF;
    ctx.beginPath();
    ctx.arc(0, 0, safe, 0, TAU);
    ctx.fill();
    hatchClip(() => ctx.arc(0, 0, safe, 0, TAU));
  }

  if (hasTarget && tRad > 1) {
    const gx = zone.targetX - cx;
    const gy = zone.targetY - cy;

    /* ---------------- prochaine zone sûre (destination) ---------------- */
    ctx.save();
    ctx.setLineDash([px(10), px(8)]);
    ctx.lineDashOffset = -time * px(22);
    ctx.lineWidth = px(2.2);
    ctx.strokeStyle = dashC;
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
        ctx.strokeStyle = dashC;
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

  /* ---------------- bordures : halo doux + trait + liseré clair ---------------- */
  ctx.strokeStyle = softC;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = px(7); // halo flouté du SVG (plusieurs passes non requises ici)
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = mainC;
  // trait qui pulse dans les 3 dernières secondes avant fermeture
  ctx.lineWidth = px(
    (hc ? 4 : 3.2) + (countdown > 0 && countdown <= 3 ? Math.sin(time * 12) * 0.9 : 0),
  );
  ctx.beginPath();
  ctx.arc(0, 0, safe, 0, TAU);
  ctx.stroke();

  // liseré clair intérieur
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = hc ? '#ffffff' : '#fecaca';
  ctx.lineWidth = px(1);
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0.5, safe - px(2.6)), 0, TAU);
  ctx.stroke();
  ctx.restore();

  /* ---------------- doubles chevrons vers le centre ---------------- */
  if (shrinking) {
    drawChevrons(ctx, 0, 0, (safe + next) / 2, px, time);
  } else if (hasTarget && tRad > 10) {
    // Pendant le déplacement : chevrons autour de la zone cible.
    drawChevrons(ctx, zone.targetX - cx, zone.targetY - cy, tRad + px(12), px, time);
  } else if (state === 'final' && safe > 16) {
    // Fermeture finale : les chevrons convergent vers le centre.
    drawChevrons(ctx, 0, 0, safe * 0.62, px, time);
  }

  /* ---------------- décompte en haut (12h) — badge verre fumé ---------------- */
  if (countdown > 0) {
    const refTop = shrinking && next ? next : safe;
    let pillY = -safe + px(27);
    pillY = Math.min(pillY, -refTop - px(14));
    pillY = Math.max(pillY, -px(20));
    ctx.save();
    const urgent = countdown <= 3;
    const pulse = urgent ? 1 + (0.5 - 0.5 * Math.cos(time * 9)) * 0.14 : 1;
    const pw = px(30);
    const ph2 = px(23);
    ctx.translate(0, pillY);
    ctx.rotate(-0.04);
    ctx.scale(pulse, pulse);
    // verre fumé : fond encre translucide + liseré rosé (référence SVG)
    ctx.globalAlpha = 0.85;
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

  ctx.restore();
}

/**
 * Doubles chevrons semi-réalistes (clair extérieur + couleur intérieure
 * translucide) qui voyagent vers le centre (ccx, ccy) depuis le rayon
 * `mid`. Le chevron du haut (270°) est TOUJOURS masqué : le badge
 * décompte reste propre en permanence.
 */
function drawChevrons(ctx, ccx, ccy, mid, px, time) {
  const travel = (time * 0.55) % 1;
  const drift = px(6) - travel * px(12); // avance vers le centre en boucle
  const armR = clamp(mid * 0.12, px(9), px(30));
  const armT = armR * 0.75;
  const hc = isHighContrast();
  const light = hc ? '#ffffff' : '#fecaca';
  const inner = hc ? '#f97316' : '#ef4444';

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
    if (i === 6) continue; // 270° (haut) : masqué en permanence
    const a = (i / 8) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const tx = -sa;
    const ty = ca;
    const outerR = mid + drift + armR * 0.9;
    chev(outerR, ca, sa, tx, ty, light, 0.9, px(2.6));
    chev(outerR - armR * 1.5, ca, sa, tx, ty, inner, 0.45, px(2.1));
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
