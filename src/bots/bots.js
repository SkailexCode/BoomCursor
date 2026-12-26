/**
 * BoomCursor — bots/bots.js
 * -------------------------------------------------------------
 * IA des 10 bots du mode SOLO. Objectif : des adversaires
 * crédibles, pas des machines parfaites.
 *
 * Principe : « contextual feelers ». À chaque décision, le bot
 * évalue une couronne de directions autour de lui et note chacune
 * selon trois critères :
 *   1. la sécurité vis-à-vis de la zone qui se referme (et de sa
 *      position *future*, pour anticiper),
 *   2. le danger des AoE de TNT (mèche courte = urgence forte),
 *   3. son élan naturel (errance) et la séparation avec les autres
 *      curseurs.
 *
 * Cette approche évite le piège classique du « vecteur de fuite »
 * qui pousse les bots hors de l'arène : une direction qui sort de
 * la zone est toujours très pénalisée, donc ils glissent le long du
 * bord au lieu de s'y écraser.
 *
 * La compétence (0..1) module : réactivité, marge de sécurité,
 * précision du choix, vitesse et compensation du vent.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, lerp } from '../utils/math.js';
import { Player } from '../engine/player.js';

/* Directions évaluées : 12 secteurs de 30°. */
const FEELERS = 12;

export class BotBrain {
  constructor(player, rng, { skill }) {
    this.p = player;
    this.rng = rng;
    this.skill = skill;

    // Réactivité : un bot faible met ~0,4 s à réaliser qu'une TNT vient de tomber.
    this.thinkInterval = lerp(0.4, 0.12, skill);
    this.timer = rng() * 0.3;

    // Vitesse de course (px monde / s) — reste battable par une souris.
    this.speed = lerp(CONFIG.bots.speedFrom, CONFIG.bots.speedTo, skill) * rng.range(0.94, 1.06);

    // Compensation du vent : 0 = subit tout, 1 = parfait.
    this.windReaction = lerp(CONFIG.bots.windReactionMin, CONFIG.bots.windReactionMax, skill);

    // Marge de sécurité perçue autour d'une AoE (px).
    this.margin = lerp(6, 40, skill);

    // Bruit de décision (px) : un bot faible hésite et zigzague.
    this.noise = lerp(CONFIG.bots.noiseMax, 8, skill);

    // Anticipation de la zone (s).
    this.lookahead = lerp(0.8, 1.9, skill);

    // Personnalité : sens de rotation de l'errance.
    this.wanderPhase = rng() * TAU;
    this.wanderDir = rng() < 0.5 ? -1 : 1;
    this.wanderSpeed = rng.range(0.15, 0.4);

    this.target = { x: player.pos.x, y: player.pos.y };
    this.panic = 0;
    this.threat = 0;
  }

  /**
   * @param {number} dt
   * @param {object} ctx { time, zone, tnts, players }
   */
  update(dt, ctx) {
    const p = this.p;
    if (!p.alive) return;

    // Le bot « ramène sa souris » pour compenser une partie du vent.
    p.compensateWind(this.windReaction, dt);

    this.panic = Math.max(0, this.panic - dt * 1.5);
    this.threat = Math.max(0, this.threat - dt * 2.2);

    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = this.thinkInterval * this.rng.range(0.8, 1.25);
      this.#decide(ctx);
    }

    const urgency = 1 + clamp(this.panic, 0, 1) * 0.35;
    p.steerTo(this.target.x, this.target.y, this.speed * urgency, dt);
  }

  /* ------------------------------------------------------------ */
  /* Décision                                                     */
  /* ------------------------------------------------------------ */

  #decide(ctx) {
    const p = this.p;
    const { zone, tnts, players, time } = ctx;

    // --- Rayon cible : on vise l'intérieur du rayon FUTUR ---
    const futureR = zone.radiusAt(time + this.lookahead);
    const desiredR = Math.max(36, futureR - 28 - this.margin * 0.5);

    // --- Errance : un cap qui tourne lentement ---
    this.wanderPhase += this.wanderDir * this.wanderSpeed * this.thinkInterval;
    const wanderX = Math.cos(this.wanderPhase);
    const wanderY = Math.sin(this.wanderPhase);

    // Limites : `softLimit` est le rayon de confort, `hardLimit` la mort.
    const hardLimit = Math.max(20, zone.radius - 8);
    const softLimit = Math.min(desiredR, hardLimit - 26);
    const probe = clamp(desiredR * 0.55, 90, 240); // distance de sondage
    let bestScore = -Infinity;
    let bestDir = null;

    for (let i = 0; i < FEELERS; i++) {
      const a = (i / FEELERS) * TAU;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const px = p.pos.x + dx * probe;
      const py = p.pos.y + dy * probe;

      let score = 0;

      /* ---- 1. Sécurité de la zone (priorité absolue) ---- */
      const rp = Math.hypot(px, py);
      if (rp > hardLimit) {
        // VETO : cette direction mène à la mort instantanée.
        score -= 100000 + (rp - hardLimit) * 50;
      } else if (rp > softLimit) {
        // au-delà du confort : répulsion forte mais pas rédhibitoire
        score -= (rp - softLimit) * 26;
      } else {
        // léger attrait vers le centre, pour ne pas coller au bord
        score += (1 - rp / Math.max(1, softLimit)) * 80;
      }
      // Déjà trop près du bord : fuite vers l'intérieur, coûte que coûte.
      const rNow = Math.hypot(p.pos.x, p.pos.y);
      if (rNow > softLimit) {
        const inwardX = -p.pos.x / (rNow || 1);
        const inwardY = -p.pos.y / (rNow || 1);
        score += (dx * inwardX + dy * inwardY) * 900;
      }

      /* ---- 2. Danger des TNT ---- */
      for (const t of tnts) {
        const boomR = t.radius + this.margin;
        const d = Math.hypot(px - t.x, py - t.y);
        if (d < boomR) {
          const remain = Math.max(0, t.duration - t.fuse);
          const urgency = clamp(2.6 - remain * 0.55, 0.5, 2.6);
          score -= (1 - d / boomR) * 640 * urgency;
        }
        // Bonus : s'éloigner du centre de l'AoE (même hors de la zone)
        const dNow = Math.hypot(p.pos.x - t.x, p.pos.y - t.y);
        if (dNow < boomR * 1.35) {
          const ax = (p.pos.x - t.x) / (dNow || 1);
          const ay = (p.pos.y - t.y) / (dNow || 1);
          score += (dx * ax + dy * ay) * 120;
        }
      }

      /* ---- 3. Séparation (évite les amas de curseurs) ---- */
      for (const o of players) {
        if (o === p || !o.alive) continue;
        const ox = px - o.pos.x;
        const oy = py - o.pos.y;
        const d2 = ox * ox + oy * oy;
        if (d2 < 70 * 70 && d2 > 1) score -= (1 - Math.sqrt(d2) / 70) * 130;
      }

      /* ---- 4. Élan / personnalité + bruit ---- */
      score += (dx * wanderX + dy * wanderY) * 70;
      score += this.rng.signed() * this.noise * 3;

      if (score > bestScore) {
        bestScore = score;
        bestDir = { dx, dy };
      }
    }

    // --- Danger résiduel : sert à l'urgence de course ---
    let maxDanger = 0;
    for (const t of tnts) {
      const boomR = t.radius + this.margin;
      const d = Math.hypot(p.pos.x - t.x, p.pos.y - t.y);
      if (d < boomR) {
        const remain = Math.max(0, t.duration - t.fuse);
        maxDanger = Math.max(maxDanger, clamp(1 - d / boomR, 0, 1) * clamp(1.4 - remain * 0.35, 0.2, 1.4));
      }
    }
    const outOfZone = clamp((Math.hypot(p.pos.x, p.pos.y) - desiredR) / 80, 0, 1.6);
    this.panic = clamp(Math.max(this.panic, maxDanger, outOfZone), 0, 1);

    // --- Cible finale ---
    if (bestDir) {
      const step = lerp(220, 380, this.skill);
      this.target.x = p.pos.x + bestDir.dx * step + this.rng.signed() * this.noise * 0.35;
      this.target.y = p.pos.y + bestDir.dy * step + this.rng.signed() * this.noise * 0.35;
    }
  }
}

/**
 * Crée les 10 bots du mode SOLO avec des noms uniques.
 */
export function createBots(rng, count = CONFIG.bots.count) {
  const names = [...CONFIG.bots.names];
  const bots = [];
  const skins = CONFIG.skins;

  for (let i = 0; i < count; i++) {
    const nameIdx = Math.floor(rng() * names.length);
    const name = names.splice(nameIdx, 1)[0] || `Bot${i}`;
    const skin = skins[Math.floor(rng() * skins.length)];
    const skill = lerp(CONFIG.bots.skillMin, CONFIG.bots.skillMax, rng());

    // Deux « gros » bots pour maintenir la tension en fin de partie.
    const boosted = i < 2 ? 0.12 : 0;
    const finalSkill = clamp(skill + boosted, 0.2, 0.99);

    const angle = (i / count) * TAU + rng() * 0.3;
    const radius = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor * rng.range(0.75, 1);
    const player = new Player({
      name,
      isBot: true,
      skin: skin.id,
      color: skin.color,
      trail: skin.trail,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });

    const brain = new BotBrain(player, rng, { skill: finalSkill });
    player.ai = brain;
    bots.push(player);
  }

  return bots;
}
