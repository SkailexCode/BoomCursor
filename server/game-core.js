/**
 * BoomCursor — server/game-core.js
 * -------------------------------------------------------------
 * Cœur autoritaire du jeu, indépendant du transport :
 * file publique (15), salons privés, matchs (zone/TNT/vent/
 * événements/bonus/morts validés serveur).
 *
 * Utilisé par deux adaptateurs :
 *   - `server/index.js` : Node + WebSocket (`ws`) pour le jeu en
 *     local/LAN/tunnel ;
 *   - `cloudflare/worker.js` : Worker + Durable Object pour un
 *     hébergement 100 % Cloudflare (aucune machine allumée requise).
 *
 * Contrat d'une session de transport :
 *   { id: string, data: { matchId, room, _rl }, send(event, payload) }
 * Le transport (ws Node ou WebSocketPair du Durable Object) appelle
 * `connect(session)`, `message(session, event, payload)`,
 * `disconnect(session)` et `tick(nowMs)` en boucle.
 *
 * Protocole filaire (JSON) : { "event": "<nom>", "payload": <objet> }
 * dans les deux sens, plus un message de bienvenue `__id` émis par
 * `connect()` pour que le client connaisse son identifiant de session.
 */

import { CONFIG } from '../src/config.js';
import { Zone } from '../src/engine/zone.js';
import { TntField, WindSystem } from '../src/engine/hazards.js';
import { EventDirector } from '../src/engine/events.js';
import { PickupField } from '../src/engine/pickups.js';
import { LaserSystem, laserHit } from '../src/engine/laser.js';
import {
  MineField,
  chargePower,
  vortexAccel,
  clampThrowVelocity,
  nearestGrabbableTnt,
} from '../src/engine/mechanics.js';
import { createBots } from '../src/bots/bots.js';
import { makeRng, TAU } from '../src/utils/math.js';

/** Places dans une partie. */
const MAX_PLAYERS = 15;
/** Fréquence de simulation conseillée aux adaptateurs. */
const TICK_MS = 50;
/** Fréquence de diffusion des snapshots. */
const SNAPSHOT_MS = 100;

/* Validation des positions/dashs clients (anti-triche basique) :
   le client reste libre de son ressenti, mais le serveur borne le
   déplacement par message à la vitesse_max du jeu + marges pour le
   dash, les poussées et la gigue réseau. */
const POS_TOLERANCE_PX = 80;
const JUMP_ALLOWANCE_PX = CONFIG.dash.impulse + 220;
const JUMP_WINDOW_MS = 900;
const DASH_ORIGIN_TOLERANCE = 340;
/** Délai de grâce de reconnexion en salon privé (ms). */
const GRACE_MS = CONFIG.network.graceMs || 15000;

export function createGameCore(options = {}) {
  const QUEUE_MAX_WAIT = Number(options.queueMaxWait ?? 18000) || 18000;

  /** Sessions de transport : Map<id, session>. */
  const sessions = new Map();
  /** File d'attente publique : [{ socketId, profile, joinedAt }] */
  const queue = [];
  /** Salons privés : Map<code, { code, hostId, members: Map<id, profile>, match }> */
  const rooms = new Map();
  /** Parties en cours : Map<matchId, Match> */
  const matches = new Map();
  const runningMatches = new Set();
  let nextMatchId = 1;
  let lastTickMs = null;
  let clockMs = Date.now();
  const nowDate = () => clockMs;

  function sendTo(id, event, payload) {
    sessions.get(id)?.send(event, payload);
  }
  /* Sérialisation unique par diffusion : le même payload part vers
     tous les clients sans re-stringifier à chaque envoi (snapshot
     10 Hz × 15 joueurs). sendRaw si le transport le supporte (Node),
     repli send(event, payload) sinon (Durable Object). */
  function sendToMatch(matchId, event, payload) {
    let raw = null;
    for (const s of sessions.values()) {
      if (s.data.matchId !== matchId) continue;
      if (typeof s.sendRaw === 'function') {
        if (raw === null) raw = JSON.stringify({ event, payload: payload ?? null });
        s.sendRaw(raw);
      } else {
        s.send(event, payload);
      }
    }
  }
  function broadcastAll(event, payload) {
    let raw = null;
    for (const s of sessions.values()) {
      if (typeof s.sendRaw === 'function') {
        if (raw === null) raw = JSON.stringify({ event, payload: payload ?? null });
        s.sendRaw(raw);
      } else {
        s.send(event, payload);
      }
    }
  }

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode(existing = rooms) {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `R${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

const clampName = (v) => String(v || 'Curseur').trim().slice(0, 12) || 'Curseur';
const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : fallback);
const sanitizeToken = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);

/** Portrait réseau d'un joueur (ce que les autres voient). */
const publicPlayer = (p) => ({
  id: p.id,
  name: p.name,
  color: p.color,
  skin: p.skin,
  trail: p.trail,
  form: p.form,
  blast: p.blast,
  bot: !!p.bot,
  alive: p.alive,
  x: Math.round(p.x),
  y: Math.round(p.y),
});

/**
 * Rate-limit glissant par socket : retourne true si la limite est
 * dépassée (l'événement doit être ignoré). Protège les salons et la
 * file contre le spam sans gêner un client honnête.
 */
function rateLimited(socket, key, max, windowMs) {
  const now = Date.now();
  const store = (socket.data._rl ??= {});
  const recent = (store[key] || []).filter((t) => now - t < windowMs);
  recent.push(now);
  store[key] = recent;
  return recent.length > max;
}

  /* ---------------------------------------------------------------- */
  /* Partie (simulation autoritaire, transport agnostique)            */
  /* ---------------------------------------------------------------- */

class Match {
  /**
   * @param {'public'|'private'} mode
   * @param {string|null} code code du salon privé
   */
  constructor(mode, code = null) {
    this.id = `m${nextMatchId++}`;
    this.mode = mode;
    this.code = code;
    this.seed = (Math.random() * 0xffffffff) >>> 0;
    this.rng = makeRng(this.seed);
    this.zone = new Zone(CONFIG);
    this.tnt = new TntField(this.rng, CONFIG);
    this.wind = new WindSystem(this.rng, CONFIG);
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
    if (p._pushedById && p._pushedById !== p.id && this.time - (p._pushedByAt ?? -Infinity) <= CONFIG.dash.creditWindow) {
      const killer = this.players.get(p._pushedById);
      if (killer) killer.kills = (killer.kills || 0) + 1;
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
    for (const [dasher, other] of [[a, b], [b, a]]) {
      const spd = Math.hypot(dasher._vx || 0, dasher._vy || 0);
      const dashing = spd > cfg.minSpeed * 0.45 && (dasher.bot || (dasher._dashUntilWall || 0) > nowW);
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
        for (const [p, sgn] of [[a, -1], [b, 1]]) {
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

    const ctx = {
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

    const booms = this.tnt.update(dt, ctx);
    this.wind.update(dt, ctx);
    this.laser.update(dt, ctx);
    // Directeur d'événements : pluie de TNT, bourrasque, zone
    // accélérée, méga-bombe — mêmes règles qu'en solo, côté serveur.
    this.director.update(dt, ctx);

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
      sendToMatch(this.id, 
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
            const strength = cfg.push * (1 - (d - cfg.killRadius) / (cfg.pushRadius - cfg.killRadius));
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
          if (laserHit(p.x, p.y, this.laser.angle, len, hw, this.zone.x, this.zone.y)) this.kill(p, 'laser');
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
      // [id, x, y, vivant, bouclier, surcharge, charge%, vortex]
      p: [...this.players.values()].map((p) => {
        const nowW = Date.now();
        const chargePct = p._chargeStartWall
          ? Math.round(
              Math.min(1, Math.max(0, (nowW - p._chargeStartWall) / CONFIG.mousePlay.charge.maxMs)) * 100,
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

  ranking() {
    const rows = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      alive: p.alive,
      cause: p.cause,
      rank: p.alive ? 0 : p.rank,
      kills: p.kills || 0,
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
    });
    // Libère les sockets pour permettre de relancer immédiatement
    for (const p of this.players.values()) {
      if (p.bot) continue;
      const sess = sessions.get(p.id);
      if (sess && sess.data.matchId === this.id) sess.data.matchId = null;
    }
    endMatch(this);
  }
}

  function endMatch(match) {
    matches.delete(match.id);
    runningMatches.delete(match);
    if (match.code) {
      const room = rooms.get(match.code);
      if (room) {
        room.match = null;
        if (room.members.size === 0) {
          rooms.delete(match.code);
          return;
        }
        const members = [...room.members.entries()].map(([id, m]) => ({
          id,
          name: m.name,
          color: m.color,
          host: id === room.hostId,
          away: !!m._graceAt,
        }));
        for (const [id] of room.members) {
          sendTo(id, 'room:state', {
            code: room.code,
            hostId: room.hostId,
            you: id,
            started: false,
            players: members,
          });
        }
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* File publique                                                    */
  /* ---------------------------------------------------------------- */

  const queueProfile = (socketId) => queue.find((q) => q.socketId === socketId) || null;

  function broadcastQueue() {
    const payload = {
      count: queue.length,
      need: MAX_PLAYERS,
      wait: QUEUE_MAX_WAIT,
    };
    for (const q of queue) {
      sendTo(q.socketId, 'queue:state', { ...payload, you: true, since: q.joinedAt });
    }
    // ceux qui regardent sans être dans la file (accueil) reçoivent le compteur
    broadcastAll('queue:count', payload);
  }

  function leaveQueue(socketId) {
    const i = queue.findIndex((q) => q.socketId === socketId);
    if (i < 0) return false;
    queue.splice(i, 1);
    broadcastQueue();
    return true;
  }

  function matchStartPayload(match) {
    return {
      matchId: match.id,
      seed: match.seed,
      mode: match.mode,
      code: match.code,
      total: match.players.size,
      players: [...match.players.values()].map(publicPlayer),
      maxDuration: CONFIG.arena.maxDuration,
    };
  }

  function launchMatch(match, socketIds) {
    match.start();
    runningMatches.add(match);
    matches.set(match.id, match);

    for (const id of socketIds) {
      const sess = sessions.get(id);
      if (!sess) continue;
      sess.data.matchId = match.id;
    }
    sendToMatch(match.id, 'match:start', matchStartPayload(match));
    console.log(
      `[match ${match.id}] ${match.mode} · ${socketIds.length} joueur(s) réel(s) · ${match.players.size} curseurs`,
    );
  }

  /** Démarre une partie publique avec les joueurs présents (+ bots si incomplet). */
  function startPublicMatch() {
    if (queue.length === 0) return;
    const entries = queue.splice(0, MAX_PLAYERS);
    const match = new Match('public');
    for (const entry of entries) {
      match.addClient(entry.socketId, entry.profile);
    }
    match.fillWithBots(Math.max(0, MAX_PLAYERS - entries.length));
    launchMatch(match, entries.map((e) => e.socketId));
    broadcastQueue();
  }

  function sendRoom(room) {
    const members = [...room.members.entries()].map(([id, m]) => ({
      id,
      name: m.name,
      color: m.color,
      host: id === room.hostId,
      away: !!m._graceAt,
    }));
    for (const [id] of room.members) {
      sendTo(id, 'room:state', {
        code: room.code,
        hostId: room.hostId,
        you: id,
        started: !!room.match,
        players: members,
      });
    }
  }

/** Anti-doublon : un même token de session ne garde qu'une place. */
function evictToken(room, token, exceptId) {
  if (!token) return;
  for (const [id, m] of [...room.members]) {
    if (id === exceptId || m.token !== token) continue;
    const old = sessions.get(id);
    if (old) {
      old.data.room = null;
      old.data.matchId = null;
      sessions.delete(id);
    }
    room.members.delete(id);
    if (room.hostId === id) room.hostId = exceptId;
  }
}

function leaveRoom(socket, silent = false) {
  const code = socket.data.room;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.room = null;
  if (!room) return;
  room.members.delete(socket.id);
  if (room.members.size === 0 && !room.match) {
    rooms.delete(code);
    return;
  }
  if (room.hostId === socket.id) {
    room.hostId = [...room.members.keys()][0] || null;
  }
  if (!silent || room.members.size) {
    const members = [...room.members.entries()].map(([id, m]) => ({
      id,
      name: m.name,
      color: m.color,
      host: id === room.hostId,
      away: !!m._graceAt,
    }));
    for (const [id] of room.members) {
      sendTo(id, 'room:state', {
        code: room.code,
        hostId: room.hostId,
        you: id,
        started: !!room.match,
        players: members,
      });
    }
  }
}

  /* ---------------------------------------------------------------- */
  /* Connexion / messages / déconnexion (appelés par le transport)    */
  /* ---------------------------------------------------------------- */

  function connect(session) {
    session.data ??= {};
    session.data.matchId ??= null;
    session.data.room ??= null;
    sessions.set(session.id, session);
    session.send('__id', { id: session.id });
    session.send('queue:count', {
      count: queue.length,
      need: MAX_PLAYERS,
      wait: QUEUE_MAX_WAIT,
    });
    return session;
  }

  function disconnect(session) {
    if (!sessions.has(session.id)) return;
    leaveQueue(session.id);
    const room = session.data.room ? rooms.get(session.data.room) : null;
    const match = matches.get(session.data.matchId);
    const inPrivate = !!room || (match && match.mode === 'private');
    if (inPrivate) {
      // Délai de grâce (salons privés) : la place est conservée
      // GRACE_MS le temps de retrouver sa session par token.
      // L'expiration est traitée dans tick() (expireGrace).
      const at = nowDate();
      if (room) {
        const m = room.members.get(session.id);
        if (m) m._graceAt = at;
      }
      if (match) {
        const p = match.players.get(session.id);
        if (p) p._graceAt = at;
      }
      session.data.matchId = null;
      sessions.delete(session.id);
      if (room) sendRoom(room);
      return;
    }
    leaveRoom(session, true);
    session.data.matchId = null;
    if (match) {
      const p = match.players.get(session.id);
      if (p && p.alive) match.kill(p, 'left');
      if (match.aliveCount() <= 1 || match.connectedHumans() === 0) match.finish();
    }
    sessions.delete(session.id);
  }

  /** Expiration des délais de grâce des salons privés. */
  function expireGrace(nowMs) {
    for (const room of [...rooms.values()]) {
      let changed = false;
      for (const [id, m] of [...room.members]) {
        if (!m._graceAt || nowMs - m._graceAt <= GRACE_MS) continue;
        room.members.delete(id);
        changed = true;
        if (room.hostId === id) room.hostId = [...room.members.keys()][0] || null;
        const match = room.match;
        if (match) {
          const p = match.players.get(id);
          if (p && p.alive) match.kill(p, 'left');
          if (match.aliveCount() <= 1) match.finish();
        }
      }
      if (!changed) continue;
      if (room.members.size === 0 && !room.match) rooms.delete(room.code);
      else sendRoom(room);
    }
  }

  function message(session, event, payload) {
    const socket = session;
    switch (event) {
      case '__ping':
        session.send('__pong', {});
        return;

      /* ---------------- file publique ---------------- */

      case 'queue:join': {
        const profile = payload || {};
        if (rateLimited(socket, 'queue', 6, 60000)) return;
        if (socket.data.matchId) return;
        if (queueProfile(socket.id)) return;
        if (socket.data.room) leaveRoom(socket, true);
        queue.push({
          socketId: socket.id,
          joinedAt: nowDate(),
          profile: {
            name: clampName(profile.name),
            skin: profile.skin,
            trail: profile.trail,
            form: profile.form,
            blast: profile.blast,
            color: profile.color,
          },
        });
        broadcastQueue();
        if (queue.length >= MAX_PLAYERS) startPublicMatch();
        return;
      }

      case 'queue:leave':
        if (leaveQueue(socket.id)) socket.send('queue:state', { count: queue.length, you: false });
        return;

      /* ---------------- salons privés ---------------- */

      case 'room:create': {
        const profile = payload || {};
        if (rateLimited(socket, 'room:create', 8, 60000)) return;
        if (socket.data.matchId) {
          socket.send('room:error', { message: 'Quitte ta partie en cours avant de créer un salon.' });
          return;
        }
        leaveQueue(socket.id);
        if (socket.data.room) leaveRoom(socket, true);
        const code = makeCode();
        const room = { code, hostId: socket.id, members: new Map(), match: null };
        rooms.set(code, room);
        socket.data.room = code;
        room.members.set(socket.id, {
          name: clampName(profile.name),
          color: hex(profile.color, '#e8590c'),
          skin: profile.skin,
          trail: profile.trail,
          form: profile.form,
          blast: profile.blast,
          token: sanitizeToken(profile.token),
        });
        sendRoom(room);
        console.log(`[room ${code}] créé par ${socket.id}`);
        return;
      }

      case 'room:join': {
        const { code, profile } = payload || {};
        if (rateLimited(socket, 'room:join', 20, 60000)) return;
        if (socket.data.matchId) {
          socket.send('room:error', { message: 'Quitte ta partie en cours avant de rejoindre un salon.' });
          return;
        }
        const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
        if (clean.length < 4) {
          socket.send('room:error', { message: 'Code à 4 caractères requis.' });
          return;
        }
        const room = rooms.get(clean);
        if (!room) {
          socket.send('room:error', { message: `Salon ${clean} introuvable.` });
          return;
        }
        if (room.match) {
          socket.send('room:error', { message: 'Une partie est déjà en cours dans ce salon.' });
          return;
        }
        if (room.members.size >= MAX_PLAYERS) {
          socket.send('room:error', { message: 'Salon complet.' });
          return;
        }
        leaveQueue(socket.id);
        if (socket.data.room && socket.data.room !== clean) leaveRoom(socket, true);
        socket.data.room = clean;
        evictToken(room, sanitizeToken(profile?.token), socket.id);
        room.members.set(socket.id, {
          name: clampName(profile?.name),
          color: hex(profile?.color, '#1971c2'),
          skin: profile?.skin,
          trail: profile?.trail,
          form: profile?.form,
          blast: profile?.blast,
          token: sanitizeToken(profile?.token),
        });
        sendRoom(room);
        console.log(`[room ${clean}] ${socket.id} a rejoint (${room.members.size})`);
        return;
      }

      case 'room:rejoin': {
        const { code, token, profile } = payload || {};
        if (rateLimited(socket, 'rejoin', 10, 60000)) return;
        if (socket.data.matchId) return;
        const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
        const tok = sanitizeToken(token);
        const room = rooms.get(clean);
        if (!room) {
          socket.send('room:error', { message: `Salon ${clean} introuvable ou expiré.` });
          return;
        }
        let oldId = null;
        let member = null;
        for (const [id, m] of room.members) {
          if (tok && m.token === tok) {
            oldId = id;
            member = m;
            break;
          }
        }
        if (!member) {
          socket.send('room:error', { message: 'Session expirée : impossible de retrouver ta place.' });
          return;
        }
        if (oldId !== socket.id) {
          const old = sessions.get(oldId);
          if (old && old !== socket) {
            old.data.room = null;
            old.data.matchId = null;
            sessions.delete(oldId);
          }
          room.members.delete(oldId);
          if (room.hostId === oldId) room.hostId = socket.id;
          if (room.match) {
            const p = room.match.players.get(oldId);
            if (p) {
              room.match.players.delete(oldId);
              p.id = socket.id;
              room.match.players.set(socket.id, p);
            }
          }
        }
        member._graceAt = 0;
        if (profile?.name) member.name = clampName(profile.name);
        room.members.set(socket.id, member);
        socket.data.room = clean;
        leaveQueue(socket.id);
        if (room.match) {
          const p = room.match.players.get(socket.id);
          if (p) {
            p._graceAt = 0;
            socket.data.matchId = room.match.id;
            socket.send('match:start', matchStartPayload(room.match));
          }
        }
        socket.send('room:rejoined', { code: clean, inMatch: !!socket.data.matchId });
        sendRoom(room);
        console.log(`[room ${clean}] session retrouvée ${socket.id}`);
        return;
      }

      case 'room:leave':
        leaveRoom(socket);
        return;

      case 'room:start': {
        if (rateLimited(socket, 'room:start', 6, 60000)) return;
        const room = rooms.get(socket.data.room);
        if (!room) {
          socket.send('room:error', { message: 'Salon introuvable.' });
          return;
        }
        if (room.match) {
          socket.send('room:error', { message: 'La partie est déjà en cours.' });
          return;
        }
        if (room.hostId !== socket.id) {
          socket.send('room:error', { message: "Seul l'hôte peut lancer la partie." });
          return;
        }
        const ids = [...room.members.keys()];
        const match = new Match('private', room.code);
        for (const id of ids) match.addClient(id, room.members.get(id));
        match.fillWithBots(Math.max(0, Math.min(MAX_PLAYERS, 8) - ids.length));
        room.match = match;
        launchMatch(match, ids);
        sendRoom(room);
        return;
      }

      /* ---------------- partie ---------------- */

      case 'pos': {
        if (rateLimited(socket, 'pos', 90, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.setPosition(socket.id, Number(payload?.x), Number(payload?.y));
        return;
      }

      case 'dash': {
        if (rateLimited(socket, 'dash', 8, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleDash(socket.id, payload || {});
        return;
      }

      case 'charge-start': {
        if (rateLimited(socket, 'charge-start', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleChargeStart(socket.id);
        return;
      }

      case 'mine': {
        if (rateLimited(socket, 'mine', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleMine(socket.id);
        return;
      }

      case 'vortex': {
        if (rateLimited(socket, 'vortex', 6, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleVortex(socket.id, payload || {});
        return;
      }

      case 'slowmo': {
        if (rateLimited(socket, 'slowmo', 2, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleSlowmo(socket.id);
        return;
      }

      case 'grab-start': {
        if (rateLimited(socket, 'grab-start', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleGrabStart(socket.id);
        return;
      }

      case 'grab-throw': {
        if (rateLimited(socket, 'grab-throw', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleGrabThrow(socket.id, payload || {});
        return;
      }

      case 'reaction': {
        if (rateLimited(socket, 'reaction', 3, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleReaction(socket.id, payload || {});
        return;
      }

      case 'leave-match': {
        const match = matches.get(socket.data.matchId);
        socket.data.matchId = null;
        if (match) {
          const p = match.players.get(socket.id);
          if (p && p.alive) match.kill(p, 'left');
          if (match.aliveCount() <= 1 || match.connectedHumans() === 0) match.finish();
        }
        socket.send('queue:state', { count: queue.length, need: MAX_PLAYERS, wait: QUEUE_MAX_WAIT, you: false });
        return;
      }

      default:
        return;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Boucle unique : tous les matchs avancent ensemble                */
  /* ---------------------------------------------------------------- */

  function tick(nowMs = Date.now()) {
    clockMs = nowMs;
    if (lastTickMs === null) {
      lastTickMs = nowMs;
      expireGrace(nowMs);
      return;
    }
    const dt = Math.min(0.2, Math.max(0, (nowMs - lastTickMs) / 1000));
    lastTickMs = nowMs;
    for (const match of [...runningMatches]) match.tick(dt);
    expireGrace(nowMs);

    // File publique : pleine, ou attente dépassée → compléter par des bots.
    if (queue.length) {
      const oldest = queue[0];
      const full = queue.length >= MAX_PLAYERS;
      const waited = nowMs - oldest.joinedAt >= QUEUE_MAX_WAIT;
      if (full || waited) startPublicMatch();
    }
  }

  function health() {
    return {
      ok: true,
      queue: queue.length,
      max: MAX_PLAYERS,
      rooms: rooms.size,
      matches: matches.size,
      transport: 'native-ws',
    };
  }

  return { connect, message, disconnect, tick, health, sessions, TICK_MS };
}
