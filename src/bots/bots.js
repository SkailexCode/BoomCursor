/**
 * BoomCursor — bots/bots.js
 * -------------------------------------------------------------
 * IA des 10 bots du mode SOLO. Objectif : des adversaires
 * crédibles, expressifs, pas des machines parfaites.
 *
 * Principe : « contextual feelers ». À chaque décision, le bot
 * évalue une couronne de directions autour de lui et note chacune
 * selon :
 *   1. la sécurité vis-à-vis de la zone (et de sa position future),
 *   2. le danger des AoE de TNT (mèche courte = urgence forte),
 *   3. l'attrait d'un bonus proche (risque/récompense),
 *   4. son élan naturel (errance) et la séparation avec les autres.
 *
 * Une direction qui sort de la zone est toujours très pénalisée :
 * les bots glissent le long du bord au lieu de s'y écraser.
 *
 * Chaque bot a une **personnalité** (prudent, agressif, nerveux,
 * fantôme) qui module prudence, vitesse, errance et usage du dash.
 * Il peut aussi dasher pour s'extraire in extremis d'une AoE.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp, lerp } from '../utils/math.js';
import { Player } from '../engine/player.js';

const FEELERS = 12;

export class BotBrain {
  constructor(player, rng, { skill, persona }) {
    this.p = player;
    this.rng = rng;
    this.skill = skill;
    this.persona = persona || CONFIG.bots.personas[0];

    // Réactivité : un bot faible met ~0,4 s à réaliser qu'une TNT vient de tomber.
    this.thinkInterval =
      lerp(0.4, 0.12, skill) * lerp(1.15, 0.9, this.persona.wander > 1.3 ? 1 : 0);
    this.timer = rng() * 0.3;

    this.speed =
      lerp(CONFIG.bots.speedFrom, CONFIG.bots.speedTo, skill) *
      rng.range(0.94, 1.06) *
      this.persona.speed;

    this.windReaction = lerp(CONFIG.bots.windReactionMin, CONFIG.bots.windReactionMax, skill);

    this.margin = lerp(6, 40, skill) * this.persona.margin;
    this.noise = lerp(CONFIG.bots.noiseMax, 8, skill);
    this.lookahead = lerp(0.8, 1.9, skill);

    this.wanderPhase = rng() * TAU;
    this.wanderDir = rng() < 0.5 ? -1 : 1;
    this.wanderSpeed = rng.range(0.15, 0.4) * this.persona.wander;

    this.target = { x: player.pos.x, y: player.pos.y };
    this.panic = 0;
    this.dashCooldown = 0;
    this.onDash = null; // callback branché par le Game
  }

  update(dt, ctx) {
    const p = this.p;
    if (!p.alive) return;

    // Le bot « ramène sa souris » pour compenser une partie du vent.
    p.compensateWind(this.windReaction, dt);
    this.panic = Math.max(0, this.panic - dt * 1.5);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);

    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = this.thinkInterval * this.rng.range(0.8, 1.25);
      this.#decide(ctx);
    }

    const urgency = 1 + clamp(this.panic, 0, 1) * 0.35;
    p.steerTo(this.target.x, this.target.y, this.speed * urgency, dt);

    // --- dash d'urgence (escapade in extremis) ---
    if (this.panic > 0.62 && p.dashReady && this.dashCooldown <= 0) {
      this.dashCooldown = lerp(0.7, 0.2, this.skill);
      const chance = 0.45 * this.persona.dash * (0.4 + this.skill);
      if (this.rng() < chance) {
        const dx = this.target.x - p.pos.x;
        const dy = this.target.y - p.pos.y;
        const ox = p.pos.x;
        const oy = p.pos.y;
        if (p.dash(dx, dy) && this.onDash) this.onDash(p, ox, oy);
      }
    }
  }

  /* ------------------------------------------------------------ */
  /* Décision                                                     */
  /* ------------------------------------------------------------ */

  #decide(ctx) {
    const p = this.p;
    const { zone, tnts, players, pickups = [] } = ctx;

    // Rayon cible : on vise l'intérieur du rayon FUTUR. En fin de
    // partie mobile, la cible anticipée = prochaine zone sûre
    // (centre cible + rayon cible) : les bots la rejoignent au
    // lieu de rester collés au centre qui s'en va.
    const zState = zone.state || 'classic';
    const moving = zState === 'mobile-warn' || zState === 'mobile-move';
    const lookX = moving ? zone.targetX : zone.x || 0;
    const lookY = moving ? zone.targetY : zone.y || 0;
    const futureR =
      zState === 'final' || zState === 'closed'
        ? zone.radius
        : moving
          ? zone.targetRadius
          : zone.radiusAt(zone.time + this.lookahead);
    const desiredR = Math.max(36, futureR - 28 - this.margin * 0.5);

    // Errance : un cap qui tourne lentement.
    this.wanderPhase += this.wanderDir * this.wanderSpeed * this.thinkInterval;
    const wanderX = Math.cos(this.wanderPhase);
    const wanderY = Math.sin(this.wanderPhase);

    const hardLimit = Math.max(20, zone.radius - 8);
    const softLimit = Math.min(desiredR, hardLimit - 26);
    const probe = clamp(desiredR * 0.55, 90, 240);
    const rNow = Math.hypot(p.pos.x - lookX, p.pos.y - lookY); // distance à la cible anticipée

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
      // rp = distance au centre COURANT (mortel), rl = distance à
      // la cible anticipée (centre mobile visé en fin de partie).
      const rp = Math.hypot(px - (zone.x || 0), py - (zone.y || 0));
      const rl = Math.hypot(px - lookX, py - lookY);
      if (rp > hardLimit) {
        score -= 100000 + (rp - hardLimit) * 50;
      } else if (rl > softLimit) {
        score -= (rl - softLimit) * 26;
      } else {
        score += (1 - rl / Math.max(1, softLimit)) * 80;
      }
      if (rNow > softLimit) {
        const inwardX = (lookX - p.pos.x) / (rNow || 1);
        const inwardY = (lookY - p.pos.y) / (rNow || 1);
        score += (dx * inwardX + dy * inwardY) * 900;
      }

      /* ---- 2. Danger des TNT ---- */
      for (const t of tnts) {
        const boomR = t.radius + this.margin;
        const d = Math.hypot(px - t.x, py - t.y);
        if (d < boomR) {
          const remain = Math.max(0, t.duration - t.fuse);
          const urgency = clamp(2.6 - remain * 0.55, 0.5, 2.6);
          score -= (1 - d / boomR) * 640 * urgency * (t.mega ? 1.5 : 1);
        }
        const dNow = Math.hypot(p.pos.x - t.x, p.pos.y - t.y);
        if (dNow < boomR * 1.35) {
          const ax = (p.pos.x - t.x) / (dNow || 1);
          const ay = (p.pos.y - t.y) / (dNow || 1);
          score += (dx * ax + dy * ay) * 120;
        }
      }

      /* ---- 3. Bonus (risque / récompense) ---- */
      for (const pk of pickups) {
        const d = Math.hypot(px - pk.x, py - pk.y);
        if (d < 260) {
          const ax = (pk.x - p.pos.x) / (Math.hypot(pk.x - p.pos.x, pk.y - p.pos.y) || 1);
          const ay = (pk.y - p.pos.y) / (Math.hypot(pk.x - p.pos.x, pk.y - p.pos.y) || 1);
          const value = pk.type === 'shield' ? 58 : 34;
          score += (dx * ax + dy * ay) * value * (1 + this.persona.margin * 0.3);
        }
      }

      /* ---- 4. Séparation (évite les amas de curseurs) ---- */
      for (const o of players) {
        if (o === p || !o.alive) continue;
        const ox = px - o.pos.x;
        const oy = py - o.pos.y;
        const d2 = ox * ox + oy * oy;
        if (d2 < 70 * 70 && d2 > 1) score -= (1 - Math.sqrt(d2) / 70) * 130;
      }

      /* ---- 5. Élan / personnalité + bruit ---- */
      score += (dx * wanderX + dy * wanderY) * 70;
      score += this.rng.signed() * this.noise * 3;

      if (score > bestScore) {
        bestScore = score;
        bestDir = { dx, dy };
      }
    }

    // Danger résiduel → urgence de course et envie de dash.
    let maxDanger = 0;
    for (const t of tnts) {
      const boomR = t.radius + this.margin;
      const d = Math.hypot(p.pos.x - t.x, p.pos.y - t.y);
      if (d < boomR) {
        const remain = Math.max(0, t.duration - t.fuse);
        maxDanger = Math.max(
          maxDanger,
          clamp(1 - d / boomR, 0, 1) * clamp(1.4 - remain * 0.35, 0.2, 1.4),
        );
      }
    }
    const outOfZone = clamp((rNow - desiredR) / 80, 0, 1.6);
    this.panic = clamp(Math.max(this.panic, maxDanger, outOfZone), 0, 1);

    if (bestDir) {
      const step = lerp(220, 380, this.skill);
      this.target.x = p.pos.x + bestDir.dx * step + this.rng.signed() * this.noise * 0.35;
      this.target.y = p.pos.y + bestDir.dy * step + this.rng.signed() * this.noise * 0.35;
    }
  }
}

/**
 * Crée les 10 bots du mode SOLO avec des noms et personnalités uniques.
 */
export function createBots(rng, count = CONFIG.bots.count) {
  const names = [...CONFIG.bots.names];
  const bots = [];
  const skins = CONFIG.skins;
  const personas = CONFIG.bots.personas;
  const trails = ['fade', 'dots', 'spark', 'comet', 'zigzag'];
  const forms = ['arrow', 'needle', 'chunky'];

  for (let i = 0; i < count; i++) {
    const nameIdx = Math.floor(rng() * names.length);
    const name = names.splice(nameIdx, 1)[0] || `Bot${i}`;
    const skin = skins[Math.floor(rng() * skins.length)];
    const skill = lerp(CONFIG.bots.skillMin, CONFIG.bots.skillMax, rng());
    const boosted = i < 2 ? 0.12 : 0;
    const finalSkill = clamp(skill + boosted, 0.2, 0.99);
    const persona = personas[Math.floor(rng() * personas.length)];

    const angle = (i / count) * TAU + rng() * 0.3;
    const radius = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor * rng.range(0.75, 1);
    const player = new Player({
      name,
      isBot: true,
      skin: skin.id,
      color: skin.color,
      trail: trails[Math.floor(rng() * trails.length)],
      form: forms[Math.floor(rng() * forms.length)],
      blast: 'classic',
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });

    const brain = new BotBrain(player, rng, { skill: finalSkill, persona });
    player.ai = brain;
    player.persona = persona.id;
    bots.push(player);
  }

  return bots;
}
