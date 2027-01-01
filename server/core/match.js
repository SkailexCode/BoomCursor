/**
 * BoomCursor — server/core/match.js
 * -------------------------------------------------------------
 * Classe autoritaire `Match` (simulation d'une partie) : extraite
 * de l'ancien game-core.js pour alléger ce dernier. Elle reçoit en
 * contexte (`ctx`) les dépendances de transport (sessions, sendTo,
 * sendToMatch) et un allocateur d'identifiant de match — tout le
 * reste (CONFIG, classes moteur, constantes, clampName/hex) est
 * importé au niveau module. Le corps de la classe est inchangé.
 */

import { CONFIG } from '../../src/config.js';
import { Zone } from '../../src/engine/zone.js';
import { TntField, WindSystem } from '../../src/engine/hazards.js';
import { EventDirector } from '../../src/engine/events.js';
import { PickupField } from '../../src/engine/pickups.js';
import { LaserSystem, laserHit } from '../../src/engine/laser.js';
import {
  MineField,
  chargePower,
  vortexAccel,
  clampThrowVelocity,
  nearestGrabbableTnt,
} from '../../src/engine/mechanics.js';
import { createBots, BotBrain } from '../../src/bots/bots.js';
import { Player } from '../../src/engine/player.js';
import { makeRng, TAU } from '../../src/utils/math.js';
import {
  SNAPSHOT_MS,
  POS_TOLERANCE_PX,
  JUMP_ALLOWANCE_PX,
  JUMP_WINDOW_MS,
  DASH_ORIGIN_TOLERANCE,
} from './constants.js';
import { clampName, hex } from './helpers.js';

/**
 * @param {object} ctx
 * @param {Map} ctx.sessions
 * @param {(id,event,payload)=>void} ctx.sendTo
 * @param {(matchId,event,payload)=>void} ctx.sendToMatch
 * @param {() => string} ctx.allocMatchId
 * @param {(match) => void} ctx.endMatch callback de nettoyage du registre
 */
export function createMatch(ctx) {
  const { sessions, sendTo, sendToMatch, endMatch } = ctx;
  const onSecurityEvent =
    typeof ctx.onSecurityEvent === 'function' ? ctx.onSecurityEvent : () => {};

  return class Match {
    /**
     * @param {'public'|'private'} mode
     * @param {string|null} code code du salon privé
     */
    constructor(mode, code = null, options = {}) {
      this.id = ctx.allocMatchId();
      this.mode = mode;
      this.code = code;
      this.options = options;
      this.seed = (Math.random() * 0xffffffff) >>> 0;
      this.rng = makeRng(this.seed);
      this.zone = new Zone(CONFIG);
      this.tnt = new TntField(this.rng, CONFIG);
      this.wind = new WindSystem(this.rng, CONFIG);
      // Options custom : ajustements sur copies (CONFIG reste intact).
      const speed = options.zoneSpeed ?? 1;
      if (speed !== 1) {
        this.zone.keyframes = this.zone.keyframes.map((kf) => ({
          ...kf,
          duration: kf.duration * speed,
        }));
      }
      const tnt = options.tnt ?? 1;
      if (tnt !== 1) {
        this.tnt.cfg = {
          ...CONFIG.tnt,
          intervalFrom: CONFIG.tnt.intervalFrom * tnt,
          intervalTo: CONFIG.tnt.intervalTo * tnt,
          countFrom: Math.round(CONFIG.tnt.countFrom * tnt),
          countTo: Math.round(CONFIG.tnt.countTo * tnt),
        };
      }
      const wind = options.wind ?? 1;
      if (wind !== 1) {
        this.wind.cfg = {
          ...CONFIG.wind,
          strengthFrom: CONFIG.wind.strengthFrom * wind,
          strengthTo: CONFIG.wind.strengthTo * wind,
        };
      }
      this.director = new EventDirector(this.rng, CONFIG);
      this.pickups = new PickupField(this.rng, CONFIG);
      this.laser = new LaserSystem(this.rng, CONFIG);
      this.mines = new MineField();
      this._grazeCd = new Map();
      this.events = [];
      this.time = 0;
      this.over = false;
      this.lastSnapshot = 0;
      // Slow Motion global autoritaire (un seul à la fois, anti-cumul).
      this.slowmo = { untilWall: 0, byId: null, byName: null };
      // Mode équipes : deux équipes, score par équipe (éliminations).
      if (mode === 'teams') {
        this.teams = [
          { score: 0, color: '#e8590c' },
          { score: 0, color: '#1971c2' },
        ];
      }

      /** @type {Map<string, object>} id → entité serveur */
      this.players = new Map();
      /** Entités physiques (bots) pour l'IA et les collisions. */
      this.bodies = [];
    }

    /** Ajoute un joueur réel (id = socket.id). */
    addClient(id, profile) {
      const spawn = this.#spawnPoint();
      const p = {
        id,
        name: clampName(profile.name),
        color: hex(profile.color, '#e8590c'),
        skin: profile.skin || 'orange',
        trail: profile.trail || 'fade',
        form: profile.form || 'arrow',
        blast: profile.blast || 'classic',
        team: this.mode === 'teams' ? this.players.size % 2 : null,
        bot: false,
        isBot: false,
        isRemote: false,
        x: spawn.x,
        y: spawn.y,
        alive: true,
        cause: null,
        deathTime: 0,
        rank: 0,
        dashCdUntil: 0,
        shield: 0,
        overcharge: 0,
        invuln: 0,
        kills: 0,
        _pushedById: null,
        _pushedByAt: -Infinity,
        _lastPosWall: 0,
        _jumpUntil: 0,
        _jumpAllowance: 0,
        _graceAt: 0,
        _chargeStartWall: 0,
        _dashUntilWall: 0,
        _vortexUntilWall: 0,
        _vortexStartedWall: 0,
        _vortexCdUntilWall: 0,
        _vortexPull: null,
        mineCdUntilWall: 0,
        grazes: 0,
        slowmoStock: false,
        _heldTntId: null,
        _reactionAt: 0,
        body: null,
      };
      this.players.set(id, p);
      return p;
    }

    /** Complète la liste avec des bots (file d'attente incomplète). */
    fillWithBots(count) {
      if (count <= 0) return;
      const bots = createBots(this.rng, count);
      for (const bot of bots) {
        const entry = {
          id: bot.id,
          name: bot.name,
          color: bot.color,
          skin: bot.skin,
          trail: bot.trailStyle,
          form: bot.form,
          blast: bot.blast,
          team: this.mode === 'teams' ? this.players.size % 2 : null,
          bot: true,
          isBot: true,
          isRemote: false,
          shield: 0,
          overcharge: 0,
          invuln: 0,
          kills: 0,
          _pushedById: null,
          _pushedByAt: -Infinity,
          _lastPosWall: 0,
          _jumpUntil: 0,
          _jumpAllowance: 0,
          _chargeStartWall: 0,
          _dashUntilWall: 0,
          _vortexUntilWall: 0,
          _vortexStartedWall: 0,
          _vortexCdUntilWall: 0,
          _vortexPull: null,
          mineCdUntilWall: 0,
          grazes: 0,
          slowmoStock: false,
          _heldTntId: null,
          _reactionAt: 0,
          x: bot.pos.x,
          y: bot.pos.y,
          alive: true,
          cause: null,
          deathTime: 0,
          rank: 0,
          body: bot,
          ai: bot.ai,
        };
        // un bot qui dash ne pousse personne côté serveur : on neutralise
        if (entry.ai) entry.ai.onDash = null;
        bot.alive = true;
        this.players.set(entry.id, entry);
        this.bodies.push(bot);
      }
    }

    #spawnPoint() {
      const a = this.rng() * TAU;
      const r = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor;
      return { x: Math.cos(a) * r, y: Math.sin(a) * r };
    }

    /** Tout le monde apparaît dans le disque de spawn (évite de superposer). */
    placeOnCircle(n, i) {
      const a = (i / Math.max(1, n)) * TAU + this.rng() * 0.3;
      const r = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor * this.rng.range(0.75, 1);
      return { x: Math.cos(a) * r, y: Math.sin(a) * r };
    }

    /** Démarre : place les joueurs réels puis lance la boucle. */
    start() {
      let i = 0;
      for (const p of this.players.values()) {
        if (p.bot) continue;
        const at = this.placeOnCircle(this.players.size, i++);
        p.x = at.x;
        p.y = at.y;
      }
      for (const p of this.players.values()) {
        if (p.body) {
          p.body.reset(p.x, p.y);
          p.body.alive = true;
        }
      }
      this.zone.rng = this.rng;
      this.zone.reset();
      this.tnt.rng = this.rng;
      this.tnt.reset();
      this.wind.rng = this.rng;
      this.wind.reset();
      this.director.rng = this.rng;
      this.director.reset();
      this.pickups.rng = this.rng;
      this.pickups.reset();
      this.laser.rng = this.rng;
      this.laser.reset();
      this.events.length = 0;
      for (const p of this.players.values()) {
        p.shield = p.body?.shield || 0;
        p.overcharge = 0;
        p.invuln = 0;
        p.dashCdUntil = 0;
        // Référence de validation = position de spawn déjà placée :
        // le premier `pos` d'un client n'est pas un téléportage libre.
        p._lastPosWall = Date.now();
        p._jumpUntil = 0;
      }
    }

    aliveCount() {
      let n = 0;
      for (const p of this.players.values()) if (p.alive) n++;
      return n;
    }

    /** Nombre de joueurs humains encore connectés dans ce match. */
    connectedHumans() {
      let n = 0;
      for (const p of this.players.values()) {
        if (p.bot) continue;
        const sess = sessions.get(p.id);
        if (sess && sess.data.matchId === this.id) n++;
      }
      return n;
    }

    /**
     * Position reçue d'un client : bornée au monde ET au déplacement
     * plausible depuis le dernier point accepté — vitesse max du jeu
     * (CONFIG.cursor.maxSpeed) × temps écoulé + tolérance gigue +
     * saut légitime (dash/poussée récents). Un téléportage est ramené
     * le long de sa direction à la distance autorisée, pas accepté.
     */
    setPosition(id, x, y) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot) return;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const limit = CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding;
      let tx = Math.max(-limit, Math.min(limit, x));
      let ty = Math.max(-limit, Math.min(limit, y));

      const nowWall = Date.now();
      if (!p._lastPosWall) {
        p.x = tx;
        p.y = ty;
        p._lastPosWall = nowWall;
        return;
      }
      const dt = Math.min(2, Math.max(0, (nowWall - p._lastPosWall) / 1000));
      p._lastPosWall = nowWall;
      const jump = nowWall < (p._jumpUntil || 0) ? p._jumpAllowance || JUMP_ALLOWANCE_PX : 0;
      const allowed = CONFIG.cursor.maxSpeed * dt + POS_TOLERANCE_PX + jump;
      const dx = tx - p.x;
      const dy = ty - p.y;
      const d = Math.hypot(dx, dy);
      if (d > allowed && d > 0) {
        onSecurityEvent('pos-clamped');
        tx = p.x + (dx / d) * allowed;
        ty = p.y + (dy / d) * allowed;
      }
      p.x = tx;
      p.y = ty;
    }

    /**
     * Dash / onde de choc d'un joueur : cooldown aligné sur le client
     * (3,4 s, ou la moitié seulement si la surcharge serveur est active),
     * origine ramenée près de la position connue du serveur, direction
     * normalisée — rien ne fait confiance au payload au-delà.
     */
    handleDash(id, payload = {}) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      const now = this.time;
      const cooldown =
        CONFIG.dash.cooldown * ((p.overcharge || 0) > 0 ? CONFIG.dash.overchargeFactor : 1);
      if (now < (p.dashCdUntil || 0)) return;
      // Impulsion chargée : durée mesurée côté serveur depuis le
      // 'charge-start' (repli : chargeMs du payload, toujours clampé
      // à la charge maximale du config — aucun avantage au-delà).
      const chargeCfg = CONFIG.mousePlay.charge;
      let chargeMs = Number(payload.chargeMs) || 0;
      if (p._chargeStartWall) chargeMs = Date.now() - p._chargeStartWall;
      p._chargeStartWall = 0;
      const pw = chargePower(Math.min(Math.max(0, chargeMs), chargeCfg.maxMs));
      p.dashCdUntil = now + cooldown;
      p._jumpUntil = Date.now() + JUMP_WINDOW_MS;
      p._jumpAllowance = JUMP_ALLOWANCE_PX * pw.impulseMult;
      p._dashUntilWall = Date.now() + 240 + 360 * pw.ratio;
      if (p._vortexUntilWall) this.stopVortex(p);

      let ox = Number.isFinite(Number(payload.x)) ? Number(payload.x) : p.x;
      let oy = Number.isFinite(Number(payload.y)) ? Number(payload.y) : p.y;
      const od = Math.hypot(ox - p.x, oy - p.y);
      if (od > DASH_ORIGIN_TOLERANCE && od > 0) {
        onSecurityEvent('dash-origin-clamped');
        ox = p.x + ((ox - p.x) / od) * DASH_ORIGIN_TOLERANCE;
        oy = p.y + ((oy - p.y) / od) * DASH_ORIGIN_TOLERANCE;
      }
      if (p._heldTntId) return;
      const rawDx = Number.isFinite(Number(payload.dx)) ? Number(payload.dx) : 1;
      const rawDy = Number.isFinite(Number(payload.dy)) ? Number(payload.dy) : 0;
      const dl = Math.hypot(rawDx, rawDy);
      const dx = dl > 0.001 ? rawDx / dl : 1;
      const dy = dl > 0.001 ? rawDy / dl : 0;
      const limit = CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding;
      const cx = Math.max(-limit, Math.min(limit, ox));
      const cy = Math.max(-limit, Math.min(limit, oy));

      sendToMatch(this.id, 'match:dash', {
        id: p.id,
        x: Math.round(cx),
        y: Math.round(cy),
        dx,
        dy,
        color: p.color,
        radius: Math.round(CONFIG.dash.radius * pw.radiusMult),
        charge: Math.round(pw.ratio * 100) / 100,
      });

      const R = CONFIG.dash.radius * pw.radiusMult;
      const P = CONFIG.dash.push * pw.pushMult;
      for (const o of this.players.values()) {
        if (o.id === p.id || !o.alive) continue;
        const vx = o.x - cx;
        const vy = o.y - cy;
        const d = Math.hypot(vx, vy);
        if (d > R || d < 0.001) continue;
        const falloff = 1 - d / R;
        const strength = P * (0.35 + falloff * 0.65);
        this.applyPush(o, vx, vy, strength, p);
      }
    }

    /** Pousse un joueur : bot déplacé localement, humain via match:pushed. */
    applyPush(o, dx, dy, strength, by) {
      const d = Math.hypot(dx, dy) || 1;
      if (by) {
        o._pushedById = by.id;
        o._pushedByAt = this.time;
      }
      if (o.bot && o.body) {
        o.body.push(dx, dy, strength);
        o.x = o.body.pos.x;
        o.y = o.body.pos.y;
      } else if (!o.bot) {
        o._jumpUntil = Date.now() + JUMP_WINDOW_MS;
        sendTo(o.id, 'match:pushed', {
          dx: dx / d,
          dy: dy / d,
          strength: Math.round(strength),
          byId: by ? by.id : null,
          byName: by ? by.name : null,
        });
      }
    }

    /** Début de charge d'impulsion (la durée est mesurée ici). */
    handleChargeStart(id) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      if (p._heldTntId) return; // on tient une dynamite : pas de charge
      if (this.time < (p.dashCdUntil || 0)) return;
      if (p._vortexUntilWall) this.stopVortex(p);
      p._chargeStartWall = Date.now();
    }

    /** Pose de mine : position et cooldown validés côté serveur. */
    handleMine(id) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      const nowW = Date.now();
      if (nowW < (p.mineCdUntilWall || 0)) return;
      const m = this.mines.place(p.id, p.x, p.y, p.color, this.time);
      if (!m) return;
      p.mineCdUntilWall = nowW + CONFIG.mousePlay.mine.cooldown;
      sendToMatch(this.id, 'match:mine', {
        id: m.id,
        ownerId: p.id,
        x: Math.round(m.x),
        y: Math.round(m.y),
        color: p.color,
      });
    }

    /** Canalisation du vortex : bornée en durée et en recharge. */
    handleVortex(id, payload = {}) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      if (!payload?.on) {
        this.stopVortex(p);
        return;
      }
      const nowW = Date.now();
      if (p._chargeStartWall || p._heldTntId) return;
      if (nowW < (p._vortexCdUntilWall || 0)) return;
      if (p._vortexUntilWall) return;
      p._vortexUntilWall = nowW + CONFIG.mousePlay.vortex.maxChannelMs;
      p._vortexStartedWall = nowW;
    }

    stopVortex(p) {
      if (!p || !p._vortexUntilWall) return;
      const channeled = Date.now() - (p._vortexStartedWall || Date.now());
      p._vortexUntilWall = 0;
      if (channeled >= 800) {
        p._vortexCdUntilWall = Date.now() + CONFIG.mousePlay.vortex.cooldownMs;
      }
    }

    /** Slow Motion : un seul timeScale global, jamais cumulable. */
    handleSlowmo(id) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      if (!p.slowmoStock) return;
      const nowW = Date.now();
      if (nowW < this.slowmo.untilWall) return; // anti-cumul simultané
      p.slowmoStock = false;
      this.slowmo = {
        untilWall: nowW + CONFIG.slowmo.durationMs,
        byId: p.id,
        byName: p.name,
      };
      sendToMatch(this.id, 'match:slowmo', {
        leftSec: CONFIG.slowmo.durationMs / 1000,
        byId: p.id,
        byName: p.name,
      });
    }

    /** Saisie de dynamite arbitrée : portée et exclusivité vérifiées ici. */
    handleGrabStart(id) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      if (p._heldTntId) return;
      const t = nearestGrabbableTnt(this.tnt.list, p.x, p.y, CONFIG.tntGrab, p.id);
      if (!t) return;
      t.heldBy = p.id;
      t.vx = 0;
      t.vy = 0;
      p._heldTntId = t.id;
      p._chargeStartWall = 0;
      if (p._vortexUntilWall) this.stopVortex(p);
      sendToMatch(this.id, 'match:tnt-grab', { op: 'grab', id: t.id, heldBy: p.id });
    }

    /** Lancer : vélocité clampée au plafond config, vol simulé serveur. */
    handleGrabThrow(id, payload = {}) {
      const p = this.players.get(id);
      if (!p || !p.alive || p.bot || this.over) return;
      const t = this.tnt.list.find((o) => o.id === payload?.id);
      if (!t || t.heldBy !== p.id) return;
      const v = clampThrowVelocity(payload.vx, payload.vy);
      t.heldBy = null;
      t.vx = v.vx;
      t.vy = v.vy;
      p._heldTntId = null;
      sendToMatch(this.id, 'match:tnt-grab', {
        op: 'throw',
        id: t.id,
        vx: Math.round(v.vx),
        vy: Math.round(v.vy),
        byId: p.id,
      });
    }

    /** Lâche toute dynamite tenue par un joueur (mort/déconnexion). */
    #releaseHeld(p) {
      if (!p?._heldTntId) return;
      const t = this.tnt.list.find((o) => o.id === p._heldTntId);
      if (t && t.heldBy === p.id) {
        t.heldBy = null;
        t.vx = 0;
        t.vy = 0;
      }
      p._heldTntId = null;
    }

    /** Réaction spectateur : whitelist + cooldown léger anti-spam. */
    handleReaction(id, payload = {}) {
      const p = this.players.get(id);
      if (!p || p.bot) return;
      const emoji = String(payload?.emoji || '');
      if (!CONFIG.spectator.reactions.includes(emoji)) return;
      const nowW = Date.now();
      if (nowW - (p._reactionAt || 0) < CONFIG.spectator.reactionCooldownMs) return;
      p._reactionAt = nowW;
      sendToMatch(this.id, 'match:reaction', { emoji, byId: p.id, byName: p.name });
    }

    /**
     * Élimine un joueur — sauf si son bouclier serveur encaisse le coup
     * (mêmes règles que le solo : invulnérabilité brève ensuite, et
     * pour la zone, le joueur est replacé juste à l'intérieur).
     * @returns {'dead'|'shielded'|undefined}
     */
    kill(p, cause) {
      if (!p.alive) return undefined;
      if ((p.invuln || 0) > 0) return 'shielded';
      if ((p.shield || 0) > 0) {
        p.shield -= 1;
        p.invuln = CONFIG.pickups.shieldInvuln;
        if (p.body) {
          p.body.shield = p.shield;
          p.body.invuln = p.invuln;
        }
        let bx = p.x;
        let by = p.y;
        if (cause === 'zone') {
          const dx = p.x - this.zone.x;
          const dy = p.y - this.zone.y;
          const d = Math.hypot(dx, dy) || 1;
          const r = Math.max(20, this.zone.radius - 60);
          bx = this.zone.x + (dx / d) * r;
          by = this.zone.y + (dy / d) * r;
          p.x = bx;
          p.y = by;
          p._jumpUntil = Date.now() + JUMP_WINDOW_MS;
          p._lastPosWall = 0; // le client suit la position reçue : on repart de là
          if (p.body) {
            p.body.base.x = bx;
            p.body.base.y = by;
            p.body.offset.x = 0;
            p.body.offset.y = 0;
            p.body.pos.x = bx;
            p.body.pos.y = by;
          }
        }
        sendToMatch(this.id, 'match:shield-break', {
          id: p.id,
          name: p.name,
          cause: cause || 'zone',
          x: Math.round(bx),
          y: Math.round(by),
        });
        return 'shielded';
      }
      if (
        p._pushedById &&
        p._pushedById !== p.id &&
        this.time - (p._pushedByAt ?? -Infinity) <= CONFIG.dash.creditWindow
      ) {
        const killer = this.players.get(p._pushedById);
        if (killer) {
          killer.kills = (killer.kills || 0) + 1;
          if (this.teams && killer.team != null) {
            this.teams[killer.team].score = (this.teams[killer.team].score || 0) + 1;
          }
        }
      }
      p._chargeStartWall = 0;
      p._vortexUntilWall = 0;
      this.#releaseHeld(p);
      p.alive = false;
      p.cause = cause || 'zone';
      p.deathTime = this.time;
      p.rank = this.aliveCount() + 1;
      if (p.body) p.body.alive = false;
      sendToMatch(this.id, 'match:dead', {
        id: p.id,
        name: p.name,
        cause: p.cause,
        rank: p.rank,
        time: Math.round(this.time * 10) / 10,
      });
      if (!p.bot) sendTo(p.id, 'match:you-dead', { cause: p.cause, rank: p.rank });
      return 'dead';
    }

    /** Frôlement franc serveur : remboursement de dash du dasheur. */
    #checkGraze(a, b) {
      const cfg = CONFIG.mousePlay.graze;
      const nowW = Date.now();
      for (const [dasher, other] of [
        [a, b],
        [b, a],
      ]) {
        const spd = Math.hypot(dasher._vx || 0, dasher._vy || 0);
        const dashing =
          spd > cfg.minSpeed * 0.45 && (dasher.bot || (dasher._dashUntilWall || 0) > nowW);
        if (!dashing) continue;
        const key = `${dasher.id}|${other.id}`;
        const last = this._grazeCd.get(key) ?? -9;
        if (this.time - last < cfg.pairCooldown) continue;
        this._grazeCd.set(key, this.time);
        dasher.grazes = (dasher.grazes || 0) + 1;
        const cd =
          CONFIG.dash.cooldown * ((dasher.overcharge || 0) > 0 ? CONFIG.dash.overchargeFactor : 1);
        const until = dasher.dashCdUntil || this.time;
        dasher.dashCdUntil = Math.min(until, Math.max(this.time, until - cd * cfg.dashRefund));
        sendToMatch(this.id, 'match:graze', {
          id: dasher.id,
          otherId: other.id,
          x: Math.round((a.x + b.x) / 2),
          y: Math.round((a.y + b.y) / 2),
        });
        break;
      }
      if (this._grazeCd.size > 400) this._grazeCd.clear();
    }

    /** Vortex autoritaire : expiration des canaux + attraction des cibles. */
    #applyVortexes(dt) {
      const cfg = CONFIG.mousePlay.vortex;
      const nowW = Date.now();
      for (const c of this.players.values()) {
        if (!c._vortexUntilWall) continue;
        if (nowW > c._vortexUntilWall || !c.alive) {
          this.stopVortex(c);
          continue;
        }
        if (c.bot) continue;
        for (const o of this.players.values()) {
          if (o === c || !o.alive) continue;
          const dx = c.x - o.x;
          const dy = c.y - o.y;
          const d = Math.hypot(dx, dy);
          if (d >= cfg.radius || d < 1) continue;
          const a = vortexAccel(d, cfg);
          const mv = a * dt;
          const ux = dx / d;
          const uy = dy / d;
          if (o.bot && o.body) {
            o.body.base.x += ux * mv * 0.6;
            o.body.base.y += uy * mv * 0.6;
            o.body.offset.x += ux * mv * 0.45;
            o.body.offset.y += uy * mv * 0.45;
            o.x = o.body.pos.x;
            o.y = o.body.pos.y;
          } else if (!o.bot) {
            o.x += ux * mv * 0.6;
            o.y += uy * mv * 0.6;
            o._jumpUntil = Date.now() + JUMP_WINDOW_MS;
            o._vortexPull = { dx: ux, dy: uy, a, byId: c.id, byName: c.name };
          }
        }
      }
    }

    /**
     * Collision douce entre deux curseurs (serveur fait foi) :
     * séparation positionnelle anti-superposition + rebond amorti
     * selon la vitesse relative. Les bots sont déplacés directement ;
     * les humains reçoivent une impulsion `match:bump` appliquée par
     * leur client (position serveur corrigée + marge de saut).
     */
    #resolveBumps(dt) {
      const R = CONFIG.cursor.bodyRadius;
      const REST = CONFIG.collision?.restitution ?? 0.45;
      const list = [];
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (dt > 0 && Number.isFinite(p._sx)) {
          p._vx = (p.x - p._sx) / dt;
          p._vy = (p.y - p._sy) / dt;
        }
        p._sx = p.x;
        p._sy = p.y;
        list.push(p);
      }
      const applyDelta = (p, dx, dy) => {
        p.x += dx;
        p.y += dy;
        if (p.body) {
          p.body.base.x += dx;
          p.body.base.y += dy;
          p.body.pos.x = p.x;
          p.body.pos.y = p.y;
        }
      };
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          if (d < 0.001) continue;
          if (d >= R) {
            // Frôlement franc : un dasheur passe à ras sans toucher.
            if (d <= R + CONFIG.mousePlay.graze.band) this.#checkGraze(a, b);
            continue;
          }
          const nx = dx / d;
          const ny = dy / d;
          let sep = (R - d) * 0.5;
          const vrel = ((b._vx || 0) - (a._vx || 0)) * nx + ((b._vy || 0) - (a._vy || 0)) * ny;
          if (vrel < 0) sep += Math.min(12, -vrel * 0.03 * (1 + REST));
          applyDelta(a, -nx * sep, -ny * sep);
          applyDelta(b, nx * sep, ny * sep);
          if (vrel >= -30) continue; // contact calme : séparation seule
          const strength = Math.round(Math.min(240, 70 + -vrel * 0.22));
          for (const [p, sgn] of [
            [a, -1],
            [b, 1],
          ]) {
            if (p.bot) continue;
            if (this.time - (p._bumpAt ?? -9) < 0.35) continue;
            p._bumpAt = this.time;
            p._jumpUntil = Date.now() + JUMP_WINDOW_MS;
            sendTo(p.id, 'match:bump', { dx: nx * sgn, dy: ny * sgn, strength });
          }
        }
      }
    }

    tick(dt) {
      if (this.over) return;
      // Slow Motion autoritaire : la simulation avance au facteur,
      // la durée du bonus est mesurée en temps réel (mur).
      const slowmoOn = Date.now() < this.slowmo.untilWall;
      if (slowmoOn) dt *= CONFIG.slowmo.factor;
      this.time += dt;

      /* --- temporisateurs de bonus (côté serveur, fait foi) --- */
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if ((p.invuln || 0) > 0) p.invuln = Math.max(0, p.invuln - dt);
        if ((p.overcharge || 0) > 0) p.overcharge = Math.max(0, p.overcharge - dt);
        if (p.body) {
          p.body.shield = p.shield || 0;
          p.body.invuln = p.invuln || 0;
          p.body.overcharge = p.overcharge || 0;
        }
      }

      /* --- systèmes autoritatifs --- */
      this.zone.update(dt);

      // Tous les joueurs vivants (humains + bots) pour le ciblage TNT / vent.
      const allTargets = [];
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        allTargets.push({ alive: true, pos: { x: p.x, y: p.y } });
      }

      const simCtx = {
        time: this.time,
        zone: this.zone,
        players: allTargets,
        human: null,
        tnt: this.tnt,
        wind: this.wind,
        events: this.events,
      };

      // Dynamites tenues : suivent le porteur ; purge si porteur parti
      // (mort/déconnexion) — une dynamite ne reste jamais orpheline tenue.
      for (const t of this.tnt.list) {
        if (!t.heldBy) continue;
        const holder = this.players.get(t.heldBy);
        if (!holder || !holder.alive) {
          t.heldBy = null;
          t.vx = 0;
          t.vy = 0;
          for (const p of this.players.values()) {
            if (p._heldTntId === t.id) p._heldTntId = null;
          }
          continue;
        }
        t.x = holder.x;
        t.y = holder.y;
        t.vx = 0;
        t.vy = 0;
      }

      const booms = this.tnt.update(dt, simCtx);
      this.wind.update(dt, simCtx);
      this.laser.update(dt, simCtx);
      // Directeur d'événements : pluie de TNT, bourrasque, zone
      // accélérée, méga-bombe — mêmes règles qu'en solo, côté serveur.
      this.director.update(dt, simCtx);

      /* --- bots (avec les bonus visibles, comme en solo) --- */
      for (const p of this.players.values()) {
        if (!p.bot || !p.alive || !p.ai) continue;
        if (Math.abs(this.wind.vx) + Math.abs(this.wind.vy) > 1) {
          p.body.addWind(this.wind.vx, this.wind.vy, dt);
        }
        p.ai.update(dt, {
          time: this.time,
          zone: this.zone,
          tnts: this.tnt.list,
          players: this.bodies,
          pickups: this.pickups.list,
        });
        p.body.step(dt, {
          sharpness: 26,
          bounds: CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding,
        });
        p.x = p.body.pos.x;
        p.y = p.body.pos.y;
      }

      /* --- vortex : expiration des canaux puis forces --- */
      this.#applyVortexes(dt);

      /* --- collisions douces entre curseurs (serveur) --- */
      this.#resolveBumps(dt);

      /* --- bonus autoritaires : ramassage décidé ici, effets sur les
           entrées serveur (bouclier/surcharge), pas sur les clients --- */
      this.pickups.update(dt, {
        time: this.time,
        zone: this.zone,
        players: [...this.players.values()],
        events: this.events,
        human: null,
      });
      for (const p of this.players.values()) {
        if (p.body) {
          p.body.shield = p.shield || 0;
          p.body.overcharge = p.overcharge || 0;
          p.body.invuln = p.invuln || 0;
        }
      }

      /* --- consomme les événements serveur (évite toute fuite mémoire) --- */
      if (this.events.length) {
        for (const ev of this.events) {
          if (ev.type === 'wind') {
            sendToMatch(this.id, 'match:wind', {
              dirX: Math.round(ev.dirX * 1000) / 1000,
              dirY: Math.round(ev.dirY * 1000) / 1000,
              strength: Math.round(ev.strength),
              duration: Math.round(ev.duration * 100) / 100,
              squall: !!ev.squall,
            });
          } else if (ev.type === 'arena-event') {
            sendToMatch(this.id, 'match:event', {
              type: 'arena-event',
              id: ev.id,
              label: ev.label,
              icon: ev.icon,
              duration: Math.round((ev.duration || 2.4) * 100) / 100,
            });
          } else if (ev.type === 'arena-event-end') {
            sendToMatch(this.id, 'match:event', { type: 'arena-event-end', id: ev.id });
          } else if (ev.type === 'pickup') {
            sendToMatch(this.id, 'match:pickup', {
              id: ev.id || null,
              kind: ev.kind,
              x: Math.round(ev.x),
              y: Math.round(ev.y),
              playerId: ev.playerId,
              name: ev.name,
              color: ev.color,
            });
          } else if (ev.type === 'pickup-spawn') {
            sendToMatch(this.id, 'match:pickup-spawn', {
              kind: ev.kind,
              x: Math.round(ev.x),
              y: Math.round(ev.y),
            });
          }
        }
        this.events.length = 0;
      }

      /* --- diffuse immédiatement les explosions pour un timing précis --- */
      if (booms.length) {
        sendToMatch(
          this.id,
          'match:booms',
          booms.map((b) => ({
            id: b.id || null,
            x: Math.round(b.x),
            y: Math.round(b.y),
            r: Math.round(b.radius),
            wave: b.wave,
            power: Math.round((b.power || 1) * 100) / 100,
            mega: !!b.mega,
          })),
        );
      }

      /* --- mines magnétiques autoritaires --- */
      {
        const cfg = CONFIG.mousePlay.mine;
        const targets = [];
        for (const p of this.players.values()) {
          if (p.alive) targets.push({ id: p.id, x: p.x, y: p.y, alive: true });
        }
        const hits = this.mines.update(dt, { time: this.time, players: targets });
        for (const m of hits) {
          const owner = this.players.get(m.ownerId) || null;
          sendToMatch(this.id, 'match:mine-boom', {
            id: m.id,
            x: Math.round(m.x),
            y: Math.round(m.y),
            ownerId: m.ownerId,
            color: m.color,
            expired: !!m.expired,
          });
          if (m.expired) continue;
          for (const p of this.players.values()) {
            if (!p.alive) continue;
            const dx = p.x - m.x;
            const dy = p.y - m.y;
            const d = Math.hypot(dx, dy);
            if (d <= cfg.killRadius) {
              if (owner && owner !== p) {
                p._pushedById = owner.id;
                p._pushedByAt = this.time;
              }
              this.kill(p, 'mine');
            } else if (d < cfg.pushRadius) {
              const strength =
                cfg.push * (1 - (d - cfg.killRadius) / (cfg.pushRadius - cfg.killRadius));
              this.applyPush(p, dx, dy, strength, owner);
            }
          }
        }
      }

      /* --- éliminations (après un court délai de spawn) : TNT puis zone --- */
      if (this.time > 0.6) {
        for (const b of booms) {
          for (const p of this.players.values()) {
            if (!p.alive) continue;
            if (Math.hypot(p.x - b.x, p.y - b.y) <= b.radius) this.kill(p, 'tnt');
          }
        }
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          if (this.zone.isOutside(p.x, p.y, CONFIG.arena.killTolerance)) this.kill(p, 'zone');
        }
        if (this.laser.active) {
          const len = this.zone.radius;
          const hw = (CONFIG.laser.halfWidth || 5) + 3;
          for (const p of this.players.values()) {
            if (!p.alive) continue;
            if (laserHit(p.x, p.y, this.laser.angle, len, hw, this.zone.x, this.zone.y))
              this.kill(p, 'laser');
          }
        }
      }

      /* --- fin de partie --- */
      const alive = this.aliveCount();
      if (alive <= 1 && this.players.size > 1) this.finish();
      else if (this.time >= CONFIG.arena.maxDuration) this.finish();

      /* --- diffusion --- */
      if (this.time * 1000 - this.lastSnapshot >= SNAPSHOT_MS) {
        this.lastSnapshot = this.time * 1000;
        // Poussées de vortex accumulées : un message par joueur concerné
        // (le client les applique via le même canal que les ondes de choc).
        for (const p of this.players.values()) {
          if (!p._vortexPull) continue;
          const vp = p._vortexPull;
          p._vortexPull = null;
          if (!p.bot && p.alive) {
            sendTo(p.id, 'match:pushed', {
              dx: vp.dx,
              dy: vp.dy,
              strength: Math.round(vp.a * 0.12),
              byId: vp.byId,
              byName: vp.byName,
            });
          }
        }
        this.broadcastSnapshot();
      }
    }

    snapshot() {
      return {
        t: Math.round(this.time * 100) / 100,
        zone: {
          r: Math.round(this.zone.radius * 10) / 10,
          t: Math.round(this.zone.time * 100) / 100,
          phase: this.zone.phase,
          progress: Math.round(this.zone.progress * 1000) / 1000,
          shrinkSpeed: Math.round(this.zone.shrinkSpeed * 10) / 10,
          shrinking: !!this.zone.shrinking,
          nextShrinkIn: Math.round((this.zone.nextShrinkIn || 0) * 10) / 10,
          // Fin de partie mobile : centre courant + prochaine zone sûre
          // (le client interpole et dessine les pointillés à destination).
          x: Math.round(this.zone.x),
          y: Math.round(this.zone.y),
          tx: Math.round(this.zone.targetX),
          ty: Math.round(this.zone.targetY),
          tr: Math.round(this.zone.targetRadius * 10) / 10,
          state: this.zone.state,
          moves: this.zone.movesDone,
        },
        wind: {
          vx: Math.round(this.wind.vx),
          vy: Math.round(this.wind.vy),
          dirX: Math.round(this.wind.dirX * 1000) / 1000,
          dirY: Math.round(this.wind.dirY * 1000) / 1000,
          active: !!this.wind.active,
          intensity: Math.round(this.wind.intensity * 1000) / 1000,
        },
        tnt: this.tnt.list.map((t) => ({
          id: t.id,
          x: Math.round(t.x),
          y: Math.round(t.y),
          r: Math.round(t.radius),
          fuse: Math.round(t.fuse * 100) / 100,
          d: Math.round(t.duration * 100) / 100,
          w: t.wave,
          mega: !!t.mega,
          meteor: !!t.meteor,
          fall: Math.round((t.fall || 0) * 100) / 100,
          sx: Math.round(t.sx || t.x),
          sy: Math.round(t.sy || t.y),
          tx: Math.round(t.tx || t.x),
          ty: Math.round(t.ty || t.y),
          fallTotal: Math.round((t.fallTotal || 1) * 100) / 100,
          hb: t.heldBy || '',
          vx: Math.round(t.vx || 0),
          vy: Math.round(t.vy || 0),
        })),
        slowmo:
          Date.now() < this.slowmo.untilWall
            ? {
                leftSec: Math.round(((this.slowmo.untilWall - Date.now()) / 1000) * 100) / 100,
                byId: this.slowmo.byId,
                byName: this.slowmo.byName,
              }
            : null,
        pickups: this.pickups.list.map((pk) => ({
          id: pk.id,
          type: pk.type,
          x: Math.round(pk.x),
          y: Math.round(pk.y),
          life: Math.round(pk.life * 100) / 100,
          max: pk.max,
        })),
        event: {
          active: this.director.active
            ? {
                id: this.director.active.id,
                label: this.director.active.label,
                icon: this.director.active.icon,
                remaining: Math.round(this.director.active.remaining * 100) / 100,
                duration: Math.round(this.director.active.duration * 100) / 100,
              }
            : null,
          upcoming: this.director.upcoming
            ? {
                id: this.director.upcoming.id,
                label: this.director.upcoming.label,
                icon: this.director.upcoming.icon,
              }
            : null,
          nextIn: Math.round(this.director.nextIn * 100) / 100,
          interval: Math.round((this.director.interval || 1) * 100) / 100,
        },
        laser: { ...this.laser.snapshot(), w: CONFIG.laser.halfWidth || 5 },
        // Score en direct pour le spectateur : { id, name, kills, alive }.
        scores: [...this.players.values()].map((p) => ({
          id: p.id,
          name: p.name,
          kills: p.kills || 0,
          alive: p.alive ? 1 : 0,
          team: p.team ?? null,
          color: p.color,
        })),
        // [id, x, y, vivant, bouclier, surcharge, charge%, vortex]
        p: [...this.players.values()].map((p) => {
          const nowW = Date.now();
          const chargePct = p._chargeStartWall
            ? Math.round(
                Math.min(
                  1,
                  Math.max(0, (nowW - p._chargeStartWall) / CONFIG.mousePlay.charge.maxMs),
                ) * 100,
              )
            : 0;
          return [
            p.id,
            Math.round(p.x),
            Math.round(p.y),
            p.alive ? 1 : 0,
            (p.shield || 0) > 0 ? 1 : 0,
            (p.overcharge || 0) > 0 ? 1 : 0,
            chargePct,
            p._vortexUntilWall > nowW ? 1 : 0,
            p.slowmoStock ? 1 : 0,
          ];
        }),
      };
    }

    broadcastSnapshot() {
      sendToMatch(this.id, 'match:snap', this.snapshot());
    }

    /**
     * Sauvegarde complète et déterministe de l'état serveur de la partie
     * (P3 item 11 — persistance des parties en cours). L'objet retourné est
     * JSON-sérialisable : il capture le RNG (état interne), la zone, tous
     * les champs de danger, les joueurs (humains + bots) et le score.
     * `restore()` peut reconstituer un Match identique à partir de cet
     * objet, ce qui permet de reprendre une partie interrompue.
     */
    persist() {
      const zone = this.zone;
      const wind = this.wind;
      const dir = this.director;
      return {
        v: 1,
        id: this.id,
        mode: this.mode,
        code: this.code,
        options: this.options,
        seed: this.seed,
        rngState: this.rng.state(),
        time: this.time,
        over: this.over,
        lastSnapshot: this.lastSnapshot,
        slowmo: { ...this.slowmo },
        teams: this.teams ? this.teams.map((t) => t.score) : null,
        zone: {
          time: zone.time,
          rate: zone.rate,
          rateTimer: zone.rateTimer,
          x: zone.x,
          y: zone.y,
          radius: zone.radius,
          targetX: zone.targetX,
          targetY: zone.targetY,
          targetRadius: zone.targetRadius,
          prevRadius: zone.prevRadius,
          prevX: zone.prevX,
          prevY: zone.prevY,
          shrinking: zone.shrinking,
          shrinkSpeed: zone.shrinkSpeed,
          nextShrinkIn: zone.nextShrinkIn,
          phase: zone.phase,
          state: zone.state,
          stateTime: zone.stateTime,
          phaseLeft: zone.phaseLeft,
          movesDone: zone.movesDone,
          from: { ...zone._from },
        },
        tnt: {
          timer: this.tnt.timer,
          wave: this.tnt.wave,
          list: this.tnt.list.map((t) => ({ ...t })),
        },
        wind: {
          active: wind.active,
          dirX: wind.dirX,
          dirY: wind.dirY,
          strength: wind.strength,
          envelope: wind.envelope,
          elapsed: wind.elapsed,
          duration: wind.duration,
          timer: wind.timer,
          vx: wind.vx,
          vy: wind.vy,
          squall: wind.squall,
        },
        director: {
          timer: dir.timer,
          interval: dir.interval,
          active: dir.active ? { ...dir.active } : null,
          lastId: dir.lastId,
          upcoming: dir.upcoming ? { ...dir.upcoming } : null,
          rainLeft: dir.rainLeft,
          rainTimer: dir.rainTimer,
          count: dir.count,
        },
        pickups: {
          timer: this.pickups.timer,
          seq: this.pickups.seq,
          list: this.pickups.list.map((p) => ({ ...p })),
        },
        laser: {
          phase: this.laser.phase,
          angle: this.laser.angle,
          dir: this.laser.dir,
          speed: this.laser.speed,
          phaseLeft: this.laser.phaseLeft,
          nextIn: this.laser.nextIn,
        },
        mines: {
          list: this.mines.list.map((m) => ({ ...m })),
          nextOkAt: [...this.mines._nextOkAt.entries()],
        },
        grazeCd: [...this._grazeCd.entries()],
        players: [...this.players.values()].map((p) => this.persistPlayer(p)),
      };
    }

    /** Sérialise un joueur (humain ou bot) avec son état runtime. */
    persistPlayer(p) {
      const out = {
        id: p.id,
        name: p.name,
        color: p.color,
        skin: p.skin,
        trail: p.trail,
        form: p.form,
        blast: p.blast,
        team: p.team ?? null,
        bot: p.bot,
        isBot: p.isBot,
        isRemote: p.isRemote,
        x: p.x,
        y: p.y,
        alive: p.alive,
        cause: p.cause,
        deathTime: p.deathTime,
        rank: p.rank,
        dashCdUntil: p.dashCdUntil,
        shield: p.shield,
        overcharge: p.overcharge,
        invuln: p.invuln,
        kills: p.kills,
        mineCdUntilWall: p.mineCdUntilWall,
        grazes: p.grazes,
        slowmoStock: p.slowmoStock,
        _heldTntId: p._heldTntId,
        _pushedById: p._pushedById,
        _pushedByAt: p._pushedByAt,
        _lastPosWall: p._lastPosWall,
        _jumpUntil: p._jumpUntil,
        _jumpAllowance: p._jumpAllowance,
        _graceAt: p._graceAt,
        _chargeStartWall: p._chargeStartWall,
        _dashUntilWall: p._dashUntilWall,
        _vortexUntilWall: p._vortexUntilWall,
        _vortexStartedWall: p._vortexStartedWall,
        _vortexCdUntilWall: p._vortexCdUntilWall,
        _vortexPull: p._vortexPull,
        _reactionAt: p._reactionAt,
      };
      if (p.bot) {
        const body = p.body;
        out.body = {
          base: { ...body.base },
          offset: { ...body.offset },
          pos: { ...body.pos },
          aim: { ...body.aim },
          vel: { ...body.vel },
          spawn: { ...body.spawn },
          lastDir: { ...body.lastDir },
          alive: body.alive,
          deathCause: body.deathCause,
          deathTime: body.deathTime,
          rank: body.rank,
          killer: body.killer,
          trailTimer: body.trailTimer,
          hurtFlash: body.hurtFlash,
          dashCd: body.dashCd,
          dashFlash: body.dashFlash,
          dashVector: { ...body.dashVector },
          overcharge: body.overcharge,
          shield: body.shield,
          pushCd: body.pushCd,
          invuln: body.invuln,
          pushedBy: body.pushedBy,
          lastNearMiss: body.lastNearMiss,
          nearMisses: body.nearMisses,
          charging: body.charging,
          chargeMs: body.chargeMs,
          chargeRatio: body.chargeRatio,
          vortexing: body.vortexing,
          mineCd: body.mineCd,
          vortexCd: body.vortexCd,
          _vortexT: body._vortexT,
          grazes: body.grazes,
          slowmoStock: body.slowmoStock,
          kills: body.kills,
          dodges: body.dodges,
        };
        const ai = p.ai;
        out.ai = {
          skill: ai.skill,
          personaId: ai.persona ? ai.persona.id : null,
          thinkInterval: ai.thinkInterval,
          timer: ai.timer,
          speed: ai.speed,
          windReaction: ai.windReaction,
          margin: ai.margin,
          noise: ai.noise,
          lookahead: ai.lookahead,
          wanderPhase: ai.wanderPhase,
          wanderDir: ai.wanderDir,
          wanderSpeed: ai.wanderSpeed,
          target: { ...ai.target },
          panic: ai.panic,
          dashCooldown: ai.dashCooldown,
        };
      }
      return out;
    }

    /**
     * Restaure un Match à partir d'un objet produit par `persist()`.
     * Reconstruit le RNG (état interne), tous les systèmes de danger et
     * les joueurs (humains + bots). Doit être appelé sur un Match fraîchement
     * construit avec le même mode/code/options (le RNG est ensuite écrasé).
     */
    restore(state) {
      if (!state || state.v !== 1) throw new Error('snapshot de match invalide');
      this.id = state.id;
      this.mode = state.mode;
      this.code = state.code;
      this.options = state.options;
      this.seed = state.seed;
      this.rng.setState(state.rngState);
      // Pose des références RNG sur tous les systèmes (comme start(), mais
      // SANS reset : l'état restauré doit être préservé).
      this.zone.rng = this.rng;
      this.tnt.rng = this.rng;
      this.wind.rng = this.rng;
      this.director.rng = this.rng;
      this.pickups.rng = this.rng;
      this.laser.rng = this.rng;
      this.time = state.time;
      this.over = state.over;
      this.lastSnapshot = state.lastSnapshot;
      if (state.slowmo) this.slowmo = { ...state.slowmo };
      if (state.teams) {
        this.teams = state.teams.map((s, i) => ({
          score: s,
          color: i === 0 ? '#e8590c' : '#1971c2',
        }));
      }

      const z = state.zone;
      this.zone.time = z.time;
      this.zone.rate = z.rate;
      this.zone.rateTimer = z.rateTimer;
      this.zone.x = z.x;
      this.zone.y = z.y;
      this.zone.radius = z.radius;
      this.zone.targetX = z.targetX;
      this.zone.targetY = z.targetY;
      this.zone.targetRadius = z.targetRadius;
      this.zone.prevRadius = z.prevRadius;
      this.zone.prevX = z.prevX;
      this.zone.prevY = z.prevY;
      this.zone.shrinking = z.shrinking;
      this.zone.shrinkSpeed = z.shrinkSpeed;
      this.zone.nextShrinkIn = z.nextShrinkIn;
      this.zone.phase = z.phase;
      this.zone.state = z.state;
      this.zone.stateTime = z.stateTime;
      this.zone.phaseLeft = z.phaseLeft;
      this.zone.movesDone = z.movesDone;
      this.zone._from = { ...z.from };

      this.tnt.timer = state.tnt.timer;
      this.tnt.wave = state.tnt.wave;
      this.tnt.list = state.tnt.list.map((t) => ({ ...t }));

      const w = state.wind;
      this.wind.active = w.active;
      this.wind.dirX = w.dirX;
      this.wind.dirY = w.dirY;
      this.wind.strength = w.strength;
      this.wind.envelope = w.envelope;
      this.wind.elapsed = w.elapsed;
      this.wind.duration = w.duration;
      this.wind.timer = w.timer;
      this.wind.vx = w.vx;
      this.wind.vy = w.vy;
      this.wind.squall = w.squall;

      const d = state.director;
      this.director.timer = d.timer;
      this.director.interval = d.interval;
      this.director.active = d.active ? { ...d.active } : null;
      this.director.lastId = d.lastId;
      this.director.upcoming = d.upcoming ? { ...d.upcoming } : null;
      this.director.rainLeft = d.rainLeft;
      this.director.rainTimer = d.rainTimer;
      this.director.count = d.count;

      this.pickups.timer = state.pickups.timer;
      this.pickups.seq = state.pickups.seq;
      this.pickups.list = state.pickups.list.map((p) => ({ ...p }));

      const l = state.laser;
      this.laser.phase = l.phase;
      this.laser.angle = l.angle;
      this.laser.dir = l.dir;
      this.laser.speed = l.speed;
      this.laser.phaseLeft = l.phaseLeft;
      this.laser.nextIn = l.nextIn;

      this.mines.list = state.mines.list.map((m) => ({ ...m }));
      this.mines._nextOkAt = new Map(state.mines.nextOkAt);
      this._grazeCd = new Map(state.grazeCd);

      // Reconstruction des joueurs. La création des BotBrain consomme du
      // RNG : on capture l'état avant et on le restaure après pour que le
      // générateur soit exactement dans l'état du snapshot après restore().
      const rngBeforeRestore = this.rng.state();
      this.players.clear();
      this.bodies.length = 0;
      for (const pd of state.players) {
        this.players.set(pd.id, this.restorePlayer(pd));
      }
      this.rng.setState(rngBeforeRestore);
    }

    /** Reconstruit un joueur (humain ou bot) à partir de sa sauvegarde. */
    restorePlayer(pd) {
      const p = {
        id: pd.id,
        name: pd.name,
        color: pd.color,
        skin: pd.skin,
        trail: pd.trail,
        form: pd.form,
        blast: pd.blast,
        team: pd.team,
        bot: pd.bot,
        isBot: pd.isBot,
        isRemote: pd.isRemote,
        x: pd.x,
        y: pd.y,
        alive: pd.alive,
        cause: pd.cause,
        deathTime: pd.deathTime,
        rank: pd.rank,
        dashCdUntil: pd.dashCdUntil,
        shield: pd.shield,
        overcharge: pd.overcharge,
        invuln: pd.invuln,
        kills: pd.kills,
        _pushedById: pd._pushedById,
        _pushedByAt: pd._pushedByAt,
        _lastPosWall: pd._lastPosWall,
        _jumpUntil: pd._jumpUntil,
        _jumpAllowance: pd._jumpAllowance,
        _graceAt: pd._graceAt,
        _chargeStartWall: pd._chargeStartWall,
        _dashUntilWall: pd._dashUntilWall,
        _vortexUntilWall: pd._vortexUntilWall,
        _vortexStartedWall: pd._vortexStartedWall,
        _vortexCdUntilWall: pd._vortexCdUntilWall,
        _vortexPull: pd._vortexPull,
        mineCdUntilWall: pd.mineCdUntilWall,
        grazes: pd.grazes,
        slowmoStock: pd.slowmoStock,
        _heldTntId: pd._heldTntId,
        _reactionAt: pd._reactionAt,
        body: null,
      };
      if (pd.bot && pd.body) {
        const body = new Player({
          name: pd.name,
          isBot: true,
          skin: pd.skin,
          color: pd.color,
          trail: pd.trail,
          form: pd.form,
          blast: pd.blast,
          x: pd.x,
          y: pd.y,
        });
        const b = pd.body;
        body.base = { ...b.base };
        body.offset = { ...b.offset };
        body.pos = { ...b.pos };
        body.aim = { ...b.aim };
        body.vel = { ...b.vel };
        body.spawn = { ...b.spawn };
        body.lastDir = { ...b.lastDir };
        body.alive = b.alive;
        body.deathCause = b.deathCause;
        body.deathTime = b.deathTime;
        body.rank = b.rank;
        body.killer = b.killer;
        body.trailTimer = b.trailTimer;
        body.hurtFlash = b.hurtFlash;
        body.dashCd = b.dashCd;
        body.dashFlash = b.dashFlash;
        body.dashVector = { ...b.dashVector };
        body.overcharge = b.overcharge;
        body.shield = b.shield;
        body.pushCd = b.pushCd;
        body.invuln = b.invuln;
        body.pushedBy = b.pushedBy;
        body.lastNearMiss = b.lastNearMiss;
        body.nearMisses = b.nearMisses;
        body.charging = b.charging;
        body.chargeMs = b.chargeMs;
        body.chargeRatio = b.chargeRatio;
        body.vortexing = b.vortexing;
        body.mineCd = b.mineCd;
        body.vortexCd = b.vortexCd;
        body._vortexT = b._vortexT;
        body.grazes = b.grazes;
        body.slowmoStock = b.slowmoStock;
        body.kills = b.kills;
        body.dodges = b.dodges;
        p.body = body;
        this.bodies.push(body);

        if (pd.ai) {
          const persona =
            CONFIG.bots.personas.find((x) => x.id === pd.ai.personaId) || CONFIG.bots.personas[0];
          const ai = new BotBrain(body, this.rng, {
            skill: pd.ai.skill,
            persona,
          });
          ai.thinkInterval = pd.ai.thinkInterval;
          ai.timer = pd.ai.timer;
          ai.speed = pd.ai.speed;
          ai.windReaction = pd.ai.windReaction;
          ai.margin = pd.ai.margin;
          ai.noise = pd.ai.noise;
          ai.lookahead = pd.ai.lookahead;
          ai.wanderPhase = pd.ai.wanderPhase;
          ai.wanderDir = pd.ai.wanderDir;
          ai.wanderSpeed = pd.ai.wanderSpeed;
          ai.target = { ...pd.ai.target };
          ai.panic = pd.ai.panic;
          ai.dashCooldown = pd.ai.dashCooldown;
          ai.onDash = null; // branché par start()
          p.ai = ai;
        }
      }
      return p;
    }

    ranking() {
      const rows = [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        team: p.team ?? null,
        alive: p.alive,
        cause: p.cause,
        rank: p.alive ? 0 : p.rank,
        kills: p.kills || 0,
        grazes: p.grazes || 0,
        survived: Math.round((p.alive ? this.time : p.deathTime) * 10) / 10,
      }));
      // À la limite de temps, les vivants sont départagés par leurs KO
      // (puis par le nom pour garder un ordre stable et reproductible).
      const alive = rows
        .filter((r) => r.alive)
        .sort((a, b) => b.kills - a.kills || a.name.localeCompare(b.name));
      const dead = rows.filter((r) => !r.alive).sort((a, b) => a.rank - b.rank);
      alive.forEach((r, i) => {
        r.rank = i + 1;
      });
      return [...alive, ...dead];
    }

    finish() {
      if (this.over) return;
      this.over = true;
      const ranking = this.ranking();
      for (const row of ranking) {
        const p = this.players.get(row.id);
        if (p) p.rank = row.rank;
      }
      sendToMatch(this.id, 'match:end', {
        ranking,
        duration: Math.round(this.time * 10) / 10,
        mode: this.mode,
        code: this.code,
        teams: this.teams ? this.teams.map((t) => t.score) : null,
      });
      // Libère les sockets pour permettre de relancer immédiatement
      for (const p of this.players.values()) {
        if (p.bot) continue;
        const sess = sessions.get(p.id);
        if (sess && sess.data.matchId === this.id) sess.data.matchId = null;
      }
      endMatch(this);
    }
  };
}
