/**
 * BoomCursor — engine/game.js
 * -------------------------------------------------------------
 * Cœur de la simulation. Aucun accès au DOM ici : le Game ne
 * connaît que des entités et produit des *événements* que le
 * renderer, l'audio et l'UI consomment.
 *
 * États : menu → playing ⇄ paused → gameover → (spectate) → gameover
 */

import { CONFIG, SKIN_BY_ID } from '../config.js';
import { clamp, makeRng, normalize } from '../utils/math.js';
import { Player, createHumanPlayer } from './player.js';
import { Zone } from './zone.js';
import { TntField, WindSystem } from './hazards.js';
import { EventDirector } from './events.js';
import { PickupField } from './pickups.js';
import { LaserSystem, laserHit } from './laser.js';
import {
  MineField,
  chargePower,
  chargeRatio,
  vortexAccel,
  inGrazeBand,
  slowmoStep,
  clampThrowVelocity,
  nearestGrabbableTnt,
} from './mechanics.js';
import { ReplayRecorder } from '../replay/recorder.js';
import { createBots } from '../bots/bots.js';

export const STATE = {
  MENU: 'menu',
  PLAYING: 'playing',
  PAUSED: 'paused',
  SPECTATE: 'spectate',
  GAMEOVER: 'gameover',
};

export class Game {
  constructor({ settings } = {}) {
    this.settings = settings;
    this.state = STATE.MENU;

    this.zone = new Zone(CONFIG);
    this.rng = makeRng(1);
    this.tnt = new TntField(this.rng, CONFIG);
    this.wind = new WindSystem(this.rng, CONFIG);
    this.director = new EventDirector(this.rng, CONFIG);
    this.pickups = new PickupField(this.rng, CONFIG);
    this.laser = new LaserSystem(this.rng, CONFIG);
    this.mines = new MineField();
    this._netMines = new Map();
    this._grazeCd = new Map();
    this._mineBeepT = 0;
    this.laserNet = null;
    this._laserPrevPhase = 'idle';

    this.players = [];
    this.human = null;
    this.time = 0;
    this.events = [];
    this.result = null;
    this.mode = 'solo';
    this.session = null;
    this.camera = null;
    this.seed = 1;
    this.phaseSeen = 0;
    this.lastAliveCount = 0;
    this.shake = 0;
    this.hitStop = 0;
    this.inputGrace = 0;

    /* score & combos de la partie en cours */
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.bestCombo = 0;
    this.kills = 0;
    this.nearMisses = 0;
    this.pickupCount = 0;
    this.lastZoneNearMiss = -99;
    this.spectating = false;

    /* réseau : quand `online` est vrai, la zone, les TNT, le vent et
       les éliminations viennent du serveur (voir network/net.js). */
    this.online = false;
    this.myId = null;
    this.matchId = null;
    this.serverRank = null;
    this.netRanking = null;
    this._netTnt = new Map();
    this._explodedIds = new Set();

    /* --- Slow Motion, saisie de dynamite, replay, spectateur --- */
    this.timeScale = 1; // facteur de temps courant (fondu inclus)
    this._soloSlowmoLeft = 0; // secondes réelles restantes (solo)
    this.netSlowmo = null; // { left, byName, byId } piloté serveur
    this.holdTntId = null; // dynamite tenue par l'humain (saisie/drag)
    this.cursorVel = { x: 0, y: 0 }; // vélocité récente du curseur (lancer)
    this._recAcc = 0; // accumulateur de cadence snapshot replay
    this._specTarget = null; // joueur suivi en spectateur
    this.recorder = new ReplayRecorder();
  }

  /* ------------------------------------------------------------ */
  /* Cycle de vie                                                 */
  /* ------------------------------------------------------------ */

  start({
    name = 'Curseur',
    skin = 'orange',
    trail = 'fade',
    form = 'arrow',
    blast = 'classic',
    seed = Date.now(),
    mode = 'solo',
  } = {}) {
    this.#resetRun();
    this.seed = seed >>> 0;
    this.rng = makeRng(this.seed);
    this.mode = mode;
    this.online = false;
    this.myId = null;
    this.matchId = null;

    // La zone est réinitialisée avant les spawns, y compris pour
    // DEBUG_START_PHASE, afin que personne n'apparaisse dans la tempête.
    this.zone.rng = this.rng;
    this.zone.reset();

    const skinDef = SKIN_BY_ID[skin] || SKIN_BY_ID.orange;
    this.players = [];

    // --- joueur humain ---
    const human = createHumanPlayer({
      name: name.slice(0, 12) || 'Curseur',
      skin: skinDef.id,
      color: skinDef.color,
      trail: trail || skinDef.trail,
      form,
      blast,
    });
    const spawn = this.zone.spawnPoint();
    human.reset(spawn.x, spawn.y);
    this.human = human;
    this.players.push(human);

    // --- bots ---
    // 'survie' = arène vide : on apprend les réflexes sans se faire pousser.
    const botCount =
      this.mode === 'survie'
        ? 0
        : this.mode === 'private'
          ? CONFIG.bots.count - 2
          : CONFIG.bots.count;
    const bots = botCount > 0 ? createBots(this.rng, Math.max(1, botCount)) : [];
    for (const b of bots) {
      if (b.name.toLowerCase() === human.name.toLowerCase()) b.name = `${b.name}²`;
      // Les bots ont aussi une onde de choc (plus faible) : ils peuvent
      // pousser les autres dans une TNT.
      if (b.ai) {
        b.ai.onDash = (pl, ox, oy) => {
          this.#keepInZone(pl);
          this.#shockwave(pl, ox, oy);
        };
      }
      const at = this.zone.spawnPoint();
      b.reset(at.x, at.y);
      this.players.push(b);
    }

    // --- systèmes ---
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

    this.lastAliveCount = this.players.length;
    this.state = STATE.PLAYING;

    this.emit({ type: 'start', players: this.players.length });
    this.emit({ type: 'announce', text: 'Survis', kind: 'start' });
    return this.human;
  }

  /**
   * Démarre une partie en ligne : la liste des curseurs vient du
   * serveur, on ne simule que notre propre curseur (et les bonus).
   */
  startOnline({ roster = [], myId, seed = 1, matchId = null, mode = 'public', profile = {} } = {}) {
    this.#resetRun();
    this.online = true;
    this.myId = myId;
    this.matchId = matchId;
    this.mode = mode === 'private' ? 'private' : 'online';
    this.seed = seed >>> 0;
    this.rng = makeRng(this.seed);
    this.zone.rng = this.rng;
    this.zone.reset();

    const me = roster.find((r) => r.id === myId) || null;
    const skinDef = SKIN_BY_ID[profile.skin] || SKIN_BY_ID.orange;
    const human = createHumanPlayer({
      name: (me?.name || profile.name || 'Curseur').slice(0, 12),
      skin: skinDef.id,
      color: skinDef.color,
      trail: me?.trail || profile.trail || skinDef.trail,
      form: profile.form || 'arrow',
      blast: profile.blast || 'classic',
    });
    human.id = myId || 'you';
    human.reset(me?.x || 0, me?.y || 0);
    this.human = human;
    this.players = [human];

    for (const r of roster) {
      if (r.id === human.id) continue;
      const p = new Player({
        name: r.name,
        isBot: !!r.bot,
        color: r.color,
        trail: r.trail,
        form: r.form,
        blast: r.blast,
        x: r.x,
        y: r.y,
      });
      p.id = r.id;
      p.isRemote = true;
      p.netTarget = { x: r.x, y: r.y };
      this.players.push(p);
    }

    // Les bonus sont autoritaires côté serveur : la liste locale est
    // remplacée par les snapshots (`netApply`), aucun ramassage local.
    this.pickups.reset();
    this.tnt.list.length = 0;
    this._netTnt.clear();
    this._explodedIds.clear();
    this.netRanking = null;

    this.lastAliveCount = this.players.length;
    this.state = STATE.PLAYING;
    this.emit({ type: 'start', players: this.players.length });
    this.emit({ type: 'announce', text: 'Survis', kind: 'start' });
    return this.human;
  }

  /** Réinitialise l'état d'une manche (commun solo / en ligne). */
  #resetRun() {
    this.time = 0;
    this.events.length = 0;
    this.result = null;
    this.shake = 0;
    this.hitStop = 0;
    this.phaseSeen = 0;
    this.inputGrace = 0.22;
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.bestCombo = 0;
    this.kills = 0;
    this.nearMisses = 0;
    this.pickupCount = 0;
    this.lastZoneNearMiss = -99;
    this.spectating = false;
    this.serverRank = null;
    this.laserNet = null;
    this._laserPrevPhase = 'idle';
    this.mines.reset();
    this._netMines.clear();
    this._grazeCd.clear();
    this._mineBeepT = 0;
    this.timeScale = 1;
    this._soloSlowmoLeft = 0;
    this.netSlowmo = null;
    this.holdTntId = null;
    this.cursorVel = { x: 0, y: 0 };
    this._recAcc = 0;
    this._specTarget = null;
    this.focusPlayerId = null;
    // Nouvelle partie : l'ancien replay est archivé puis remplacé.
    this.recorder.begin(this.mode || 'solo');
  }

  pause() {
    if (this.state === STATE.PLAYING || this.state === STATE.SPECTATE) this.state = STATE.PAUSED;
  }

  resume() {
    if (this.state === STATE.PAUSED) this.state = STATE.PLAYING;
  }

  toMenu() {
    this.state = STATE.MENU;
    this.events.length = 0;
  }

  /** Depuis l'écran de fin : on continue la partie en spectateur. */
  spectate() {
    if (this.state !== STATE.GAMEOVER) return false;
    this.spectating = true;
    this.state = STATE.SPECTATE;
    this._specTarget = null;
    this.cycleSpectate(1);
    this.emit({ type: 'announce', text: 'Mode spectateur', kind: 'info' });
    this.emit({ type: 'spectator-start' });
    return true;
  }

  /** Joueur suivi par la caméra/du spect (null → l'humain). */
  spectateTarget() {
    return this._specTarget || null;
  }

  /** Change de joueur suivi (cycle parmi les survivants). */
  cycleSpectate(dir = 1) {
    const alive = this.players.filter((p) => p.alive && p !== this.human);
    if (!alive.length) {
      this._specTarget = null;
      return null;
    }
    let i = alive.indexOf(this._specTarget);
    i = (((i + dir) % alive.length) + alive.length) % alive.length;
    this._specTarget = alive[i];
    this.emit({ type: 'spectator-target', id: alive[i].id, name: alive[i].name });
    return alive[i];
  }

  /** Bascule spectateur après élimination (la partie continue). */
  #enterSpectate() {
    if (this.spectating) return;
    this.spectating = true;
    this.state = STATE.SPECTATE;
    this.holdTntId = null;
    this._specTarget = null;
    this.cycleSpectate(1);
    this.emit({ type: 'spectator-start' });
  }

  /** Slow Motion actif ? Solo local ou timeScale serveur. */
  #slowmoActive() {
    if (this.online) return !!(this.netSlowmo && this.netSlowmo.left > 0);
    return this._soloSlowmoLeft > 0;
  }

  /** Temps restant du slow motion (s réelles, ≥ 0). */
  slowmoLeftSec() {
    if (this.online) return Math.max(0, this.netSlowmo?.left || 0);
    return Math.max(0, this._soloSlowmoLeft || 0);
  }

  /** Bouton HUD / tactile : active le bonus Slow Motion en réserve. */
  activateSlowmo() {
    return this.#trySlowmo();
  }

  /** Touche G / bouton HUD : active le bonus en réserve. */
  #trySlowmo() {
    const h = this.human;
    if (!h?.alive || !h.slowmoStock) return false;
    if (this.online) {
      // Arbitrage serveur : il réserve le stock et diffuse le timeScale.
      this.emit({ type: 'net-slowmo' });
      return true;
    }
    h.slowmoStock = false;
    this._soloSlowmoLeft = CONFIG.slowmo.durationMs / 1000;
    this.emit({ type: 'slowmo-start', byName: h.name, byId: h.id, isHuman: true });
    return true;
  }

  /** Saisie de dynamite (presse gauche / appui tactile prolongé). */
  #tryGrab() {
    const h = this.human;
    if (!h?.alive || this.holdTntId || h.charging || h.vortexing) return false;
    const t = nearestGrabbableTnt(this.tnt.list, h.pos.x, h.pos.y, CONFIG.tntGrab, h.id);
    if (!t) return false;
    this.holdTntId = t.id;
    t.heldBy = h.id;
    t.vx = 0;
    t.vy = 0;
    this.cursorVel = { x: 0, y: 0 };
    this.emit({ type: 'tnt-grab', id: t.id, isHuman: true });
    if (this.online) this.emit({ type: 'net-grab-start', id: t.id });
    return true;
  }

  /** Relâchement : la dynamite devient projectile (vélocité curseur). */
  #releaseGrab() {
    if (!this.holdTntId) return false;
    const id = this.holdTntId;
    this.holdTntId = null;
    const t = this.tnt.list.find((o) => o.id === id);
    const v = clampThrowVelocity(this.cursorVel?.x || 0, this.cursorVel?.y || 0);
    if (t && (!this.online || t.heldBy === this.human.id)) {
      t.heldBy = null;
      t.vx = v.vx;
      t.vy = v.vy;
    }
    this.emit({ type: 'tnt-throw', id, vx: Math.round(v.vx), vy: Math.round(v.vy), isHuman: true });
    if (this.online) this.emit({ type: 'net-grab-throw', id, vx: v.vx, vy: v.vy });
    return true;
  }

  /** Vélocité récente du curseur (lissage exponentiel, pour les lancers). */
  #trackCursorVel(vx, vy, dt) {
    const k = Math.min(1, Math.max(0.05, dt * 18));
    this.cursorVel.x += (vx - this.cursorVel.x) * k;
    this.cursorVel.y += (vy - this.cursorVel.y) * k;
  }

  /** Snapshot replay (copie légère, sérialisable). */
  #recordSnapshot() {
    const players = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      alive: p.alive,
      x: Math.round(p.pos.x * 10) / 10,
      y: Math.round(p.pos.y * 10) / 10,
      r: p.bodyRadius || CONFIG.cursor.bodyRadius,
      shield: p.shield > 0,
      overcharge: p.overcharge > 0,
      stock: !!p.slowmoStock,
      charge: Math.round((p.chargeRatio || 0) * 100) / 100,
      vortex: !!p.vortexing,
      rank: p.rank || null,
      isHuman: p === this.human,
      form: p.form,
      skin: p.skin,
    }));
    const laser = this.online
      ? this.laserNet
        ? {
            phase: this.laserNet.phase,
            angle: this.laserNet.angle,
            dir: this.laserNet.angVel >= 0 ? 1 : -1,
            speed: Math.abs(this.laserNet.angVel),
            left: this.laserNet.left,
          }
        : null
      : this.laser.active
        ? this.laser.snapshot()
        : null;
    this.recorder.recordFrame({
      t: Math.round(this.time * 100) / 100,
      timeScale: Math.round(this.timeScale * 100) / 100,
      slowmo: this.#slowmoActive()
        ? {
            left: Math.round(this.slowmoLeftSec() * 100) / 100,
            byName: this.netSlowmo?.byName || this.human?.name || null,
          }
        : null,
      zone: {
        x: Math.round(this.zone.x * 10) / 10,
        y: Math.round(this.zone.y * 10) / 10,
        r: Math.round(this.zone.radius * 10) / 10,
        tx: Math.round((this.zone.targetX ?? this.zone.x) * 10) / 10,
        ty: Math.round((this.zone.targetY ?? this.zone.y) * 10) / 10,
        tr: Math.round((this.zone.targetRadius ?? this.zone.radius) * 10) / 10,
        prevX: Math.round((this.zone.previous?.x ?? this.zone.x) * 10) / 10,
        prevY: Math.round((this.zone.previous?.y ?? this.zone.y) * 10) / 10,
        prevR: Math.round((this.zone.previous?.r ?? this.zone.radius) * 10) / 10,
        phase: this.zone.phase || 0,
        state: this.zone.state,
        clock: this.zone.clock,
        phaseLeft: Math.round((this.zone.phaseLeft || 0) * 100) / 100,
        moves: this.zone.movesDone,
      },
      wind: {
        vx: Math.round((this.wind.vx || 0) * 10) / 10,
        vy: Math.round((this.wind.vy || 0) * 10) / 10,
      },
      laser,
      tnts: this.tnt.list.map((t) => ({
        id: t.id,
        x: Math.round(t.x * 10) / 10,
        y: Math.round(t.y * 10) / 10,
        r: t.radius,
        fuse: Math.round((t.fuse || 0) * 100) / 100,
        d: t.duration,
        w: t.wave,
        mega: !!t.mega,
        heldBy: t.heldBy || null,
        vx: Math.round(t.vx || 0),
        vy: Math.round(t.vy || 0),
      })),
      pickups: this.pickups.list.map((pk) => ({
        id: pk.id,
        type: pk.type,
        x: Math.round(pk.x),
        y: Math.round(pk.y),
        life: Math.round(pk.life * 10) / 10,
        max: pk.max,
      })),
      players,
      score: this.score,
      kills: this.kills,
    });
  }

  /* ------------------------------------------------------------ */
  /* Boucle                                                       */
  /* ------------------------------------------------------------ */

  update(dt, input) {
    if (this.state !== STATE.PLAYING && this.state !== STATE.SPECTATE) return;

    const dtReal = dt;

    // Micro hit-stop sur les gros événements : ça « pèse ».
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      dt *= 0.35;
    }

    /* --- Slow Motion : durée en temps RÉEL, simulation au facteur --- */
    {
      const wasSolo = this._soloSlowmoLeft > 0;
      this.timeScale = slowmoStep(this.timeScale ?? 1, this.#slowmoActive(), dtReal);
      if (this._soloSlowmoLeft > 0) this._soloSlowmoLeft -= dtReal;
      if (this.netSlowmo && this.netSlowmo.left > 0) this.netSlowmo.left -= dtReal;
      if (wasSolo && this._soloSlowmoLeft <= 0) {
        this._soloSlowmoLeft = 0;
        this.emit({ type: 'slowmo-end', isHuman: true });
      }
      if (this.timeScale < 0.999) dt *= this.timeScale;
    }

    this.time += dt;

    /* ---------- 1. Contrôle du joueur ---------- */
    if (this.state === STATE.PLAYING) this.#readInput(dt, input);

    /* ---------- 2. Systèmes ---------- */
    const ctx = {
      time: this.time,
      zone: this.zone,
      players: this.players,
      human: this.human,
      tnt: this.tnt,
      wind: this.wind,
      events: this.events,
    };

    if (!this.online) this.zone.update(dt);
    else this.#smoothZone(dt);
    if (this.zone.phase !== this.phaseSeen) {
      this.phaseSeen = this.zone.phase;
      if (this.zone.phase > 1) {
        this.emit({ type: 'announce', text: 'La zone se referme', kind: 'zone' });
      }
    }

    // En ligne : TNT, vent et événements viennent du serveur (netApply).
    const booms = this.online ? [] : this.tnt.update(dt, ctx);
    if (!this.online) {
      this.wind.update(dt, ctx);
      this.director.update(dt, ctx);
      this.laser.update(dt, ctx);
    }

    /* ---------- 3. Physique des curseurs ---------- */
    if (this.online) this.#interpolateRemotes(dt);
    const sharpness = this.#sharpness();
    const wvx = this.wind.vx;
    const wvy = this.wind.vy;
    const windy = Math.abs(wvx) + Math.abs(wvy) > 1;

    for (const p of this.players) {
      if (!p.alive || p.isRemote) continue;
      if (windy) p.addWind(wvx, wvy, dt);
      if (p.isBot && p.ai) {
        p.ai.update(dt, {
          time: this.time,
          zone: this.zone,
          tnts: this.tnt.list,
          players: this.players,
          pickups: this.pickups.list,
          laser: this.laser,
        });
      } else if (!p.isBot) {
        p.decayOffset(CONFIG.cursor.windRecenter, dt);
      }
      p.step(dt, {
        sharpness: p.isBot ? 26 : sharpness,
        bounds: CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding,
      });
    }

    // Bousculades entre curseurs
    this.#resolveBumps();

    // Dynamite tenue : elle suit la pointe du porteur (la mèche continue).
    if (this.holdTntId && this.human?.alive) {
      const ht = this.tnt.list.find((t) => t.id === this.holdTntId);
      if (ht) {
        ht.x = this.human.pos.x;
        ht.y = this.human.pos.y;
        ht.vx = 0;
        ht.vy = 0;
      }
    }

    /* ---------- 4. Bonus ---------- */
    // En ligne, les bonus viennent du serveur (snapshots) : pas de
    // simulation locale, sinon chaque client divergerait.
    if (!this.online) this.pickups.update(dt, ctx);

    /* ---------- 5. Explosions → morts → frôlements ---------- */
    for (const b of booms) this.#explode(b);

    /* ---------- 5a. Mines (solo : autorité locale ; en ligne :
       miroir visuel des mines serveur pour rendu et bips) ---------- */
    if (!this.online) {
      const targets = [];
      for (const pl of this.players) {
        if (pl.alive) targets.push({ id: pl.id, x: pl.pos.x, y: pl.pos.y, alive: true });
      }
      for (const m of this.mines.update(dt, { time: this.time, players: targets })) {
        if (m.expired)
          this.emit({ type: 'mine-gone', x: m.x, y: m.y, isHuman: m.ownerId === this.human?.id });
        else this.#explodeMine(m);
      }
    }
    this.#mineBeepsUpdate(dt);

    /* ---------- 5b. Vortex (forces locales en solo ; en ligne
       elles sont autoritaires côté serveur) ---------- */
    if (!this.online) this.#applyVortex(dt);
    const hum = this.human;
    if (hum?.vortexing) {
      hum._vortexT = (hum._vortexT || 0) + dt;
      if (hum._vortexT >= CONFIG.mousePlay.vortex.maxChannelMs / 1000) this.#stopVortex(hum);
    }

    /* ---------- 5b. Laser rotatif (solo, autorité locale) ---------- */
    if (!this.online && this.time > 0.6 && this.laser.active) {
      const len = this.zone.radius;
      const hw = (CONFIG.laser.halfWidth || 5) + 3;
      for (const p of this.players) {
        if (!p.alive || p.isRemote) continue;
        if (laserHit(p.pos.x, p.pos.y, this.laser.angle, len, hw, this.zone.x, this.zone.y))
          this.#kill(p, 'laser');
      }
    }

    /* ---------- 6. Sortie de zone ---------- */
    if (
      !this.online &&
      (this.time > 0.5 || this.zone.state === 'closed' || this.zone.radius <= 0)
    ) {
      for (const p of this.players) {
        if (!p.alive || p.isRemote) continue;
        const forceZone = this.zone.state === 'closed' || this.zone.radius <= 0;
        if (forceZone || this.zone.isOutside(p.pos.x, p.pos.y, CONFIG.arena.killTolerance)) {
          // À rayon 0, aucun bouclier ni délai d'invulnérabilité ne doit
          // laisser un survivant, même exactement sur le centre.
          const res = this.#kill(p, 'zone', forceZone);
          if (res === 'shielded') {
            // Repoussé vers l'intérieur pour laisser une chance de revenir.
            const dx = p.pos.x - this.zone.x;
            const dy = p.pos.y - this.zone.y;
            const d = Math.hypot(dx, dy) || 1;
            const rr = Math.max(0, this.zone.radius - 60);
            p.base.x = this.zone.x + (dx / d) * rr;
            p.base.y = this.zone.y + (dy / d) * rr;
            p.offset.x = 0;
            p.offset.y = 0;
          }
        }
      }
      this.#checkZoneNearMiss();
    }

    /* ---------- 7. Combos ---------- */
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.emit({ type: 'combo-end' });
      }
    }

    /* ---------- 8. Fin de partie ---------- */
    const alive = this.players.filter((p) => p.alive);
    this.lastAliveCount = alive.length;

    if (this.online) {
      // la mort / la fin arrivent du serveur (netKillHuman / netMatchEnd)
    } else if (this.state === STATE.PLAYING && !this.human.alive) {
      // Éliminé mais il reste des survivants : on bascule spectateur
      // au lieu de couper la partie (optionnel en survie : même règle).
      if (alive.length > 1) this.#enterSpectate();
      else this.#end('dead');
    } else if (this.state === STATE.SPECTATE) {
      if (alive.length <= 1 || this.time >= CONFIG.arena.maxDuration) this.#end('over');
    } else if (alive.length <= 1 && this.players.length > 1) {
      this.#end(this.human.alive ? 'win' : 'over');
    } else if (this.time >= CONFIG.arena.maxDuration) {
      this.#end(this.human.alive ? 'win' : 'over');
    }

    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * CONFIG.feel.shakeDecay);

    /* --- Replay : snapshot périodique (cadence config) --- */
    if (
      (this.state === STATE.PLAYING || this.state === STATE.SPECTATE) &&
      this.recorder.recording
    ) {
      this._recAcc += dt;
      if (this._recAcc >= 1 / (CONFIG.replay?.snapshotHz || 25)) {
        this._recAcc = 0;
        this.#recordSnapshot();
      }
    }
  }

  /* ------------------------------------------------------------ */
  /* Entrées                                                      */
  /* ------------------------------------------------------------ */

  #readInput(dt, input) {
    const h = this.human;
    if (!h || !h.alive || h.isRemote || !input) return;

    // Grâce au démarrage : évite qu'un delta parasite du pointer lock
    // n'expédie le joueur hors de l'arène à la première frame.
    if (this.inputGrace > 0) {
      this.inputGrace -= dt;
      if (input.locked) input.takeDelta();
      input.takeClicks();
      input.takeLeftDown();
      input.takeLeftUp();
      input.takeRightDown();
      input.takeRightUp();
      if (typeof input.takeSlowmoKey === 'function') input.takeSlowmoKey();
      return;
    }

    const zoom = this.camera?.scale || 1;
    const baseSens = (CONFIG.cursor.baseSensitivity * (this.settings?.sensitivity ?? 1)) / zoom;
    const maxSpeed = this.settings?.maxSpeed ?? CONFIG.cursor.maxSpeed;

    // Flèches du clavier = équivalent souris : delta ajouté au delta souris
    // en pointer lock, pointeur virtuel déplacé en mode repli (amorcé sur le
    // curseur pour éviter tout saut).
    let keyboard = { dx: 0, dy: 0 };
    if (typeof input.tickKeyboard === 'function') {
      let prime = null;
      if (!input.locked && this.camera && typeof this.camera.worldToScreen === 'function') {
        const [sx, sy] = this.camera.worldToScreen(h.base.x, h.base.y);
        prime = { x: sx, y: sy };
      }
      keyboard = input.tickKeyboard(dt, prime);
    }

    if (input.locked) {
      const d = input.takeDelta();
      d.dx += keyboard.dx;
      d.dy += keyboard.dy;
      let mx = d.dx * baseSens;
      let my = d.dy * baseSens;
      const budget = maxSpeed * Math.max(dt, 1 / 240);
      const len = Math.hypot(mx, my);
      if (len > budget) {
        mx = (mx / len) * budget;
        my = (my / len) * budget;
      }
      // Charge/vortex : le lanceur se déplace au ralenti (exposition).
      // Porter une dynamite saisie ralentit aussi légèrement.
      let slow = h.charging
        ? CONFIG.mousePlay.charge.slowFactor
        : h.vortexing
          ? CONFIG.mousePlay.vortex.casterSlow
          : 1;
      if (this.holdTntId) slow *= CONFIG.tntGrab.carrySlow;
      if (slow !== 1) {
        mx *= slow;
        my *= slow;
      }
      h.addMouseDelta(mx, my, 1);
      this.#trackCursorVel(mx / Math.max(dt, 1 / 240), my / Math.max(dt, 1 / 240), dt);
      if (len > 8) {
        // direction instantanée pour le dash
        const l = Math.hypot(d.dx, d.dy) || 1;
        h.lastDir.x = d.dx / l;
        h.lastDir.y = d.dy / l;
      }
    } else if (input.touchRelative) {
      // Tactile : déplacement RELATIF au doigt (jamais sous la pointe).
      const d = input.takeDelta();
      d.dx += keyboard.dx;
      d.dy += keyboard.dy;
      let mx = d.dx * baseSens;
      let my = d.dy * baseSens;
      const budget = maxSpeed * Math.max(dt, 1 / 240);
      const len = Math.hypot(mx, my);
      if (len > budget) {
        mx = (mx / len) * budget;
        my = (my / len) * budget;
      }
      if (this.holdTntId) {
        mx *= CONFIG.tntGrab.carrySlow;
        my *= CONFIG.tntGrab.carrySlow;
      }
      h.addMouseDelta(mx, my, 1);
      this.#trackCursorVel(mx / Math.max(dt, 1 / 240), my / Math.max(dt, 1 / 240), dt);
      const l2 = Math.hypot(d.dx, d.dy);
      if (l2 > 8) {
        h.lastDir.x = d.dx / l2;
        h.lastDir.y = d.dy / l2;
      }
    } else if (input.pointerSeen && this.camera) {
      const w = this.camera.screenToWorld(input.pointerX, input.pointerY);
      if (this._prevAim) {
        const dx = w.x - this._prevAim.x;
        const dy = w.y - this._prevAim.y;
        const l = Math.hypot(dx, dy);
        if (l > 10) {
          h.lastDir.x = dx / l;
          h.lastDir.y = dy / l;
        }
      }
      this._prevAim = w;
      h.setBasePosition(w.x, w.y);
    }

    /* --- Verbes souris : impulsion chargée (maintien clic
       gauche), mine (tap clic droit), vortex (maintien clic droit) --- */
    /* --- Slow Motion : touche G (front descendant) --- */
    if (typeof input.takeSlowmoKey === 'function' && input.takeSlowmoKey()) {
      this.#trySlowmo();
    }

    const MP = CONFIG.mousePlay;
    // Saisie de dynamite prioritaire : si une dynamite est à portée,
    // la presse gauche la saisit au lieu de lancer une charge.
    const leftDownEdge = input.takeLeftDown();
    if (leftDownEdge && !this.holdTntId && !h.charging && !h.vortexing) {
      this.#tryGrab();
    }
    if (leftDownEdge && !this.holdTntId && !h.charging && h.dashReady && !h.vortexing) {
      h.charging = true;
      h.chargeMs = 0;
      h.chargeRatio = 0;
      this.emit({ type: 'charge-start', isHuman: true });
      if (this.online) this.emit({ type: 'net-charge-start' });
    }
    if (h.charging) {
      h.chargeMs = Math.min(MP.charge.maxMs, h.chargeMs + dt * 1000);
      h.chargeRatio = chargeRatio(h.chargeMs);
      if (h.chargeMs >= MP.charge.maxMs) this.#releaseCharge(h);
    }
    if (input.takeLeftUp()) {
      if (this.holdTntId) this.#releaseGrab();
      else if (h.charging) this.#releaseCharge(h);
      else this.#tryDash(h); // tap en cooldown → feedback « denied » historique
    }
    input.takeClicks(); // ancien compteur, vidé (les fronts prennent le relais)
    // Clic droit : tap court = mine ; maintien ≥ holdMs = vortex.
    input.takeRightDown();
    if (
      input.rightHeld &&
      !h.vortexing &&
      !h.charging &&
      h.alive &&
      h.vortexCd <= 0 &&
      input.rightHoldMs() >= MP.vortex.holdMs
    ) {
      this.#startVortex(h);
    }
    if (input.takeRightUp()) {
      if (h.vortexing) this.#stopVortex(h);
      else if (input.lastRightHoldMs < MP.vortex.holdMs) this.#placeMine(h);
    }
  }

  #tryDash(p, charge = null) {
    if (!p.alive || p.dashCd > 0) {
      if (p.dashCd > 0) this.emit({ type: 'dash-cooldown', ratio: p.dashRatio });
      return;
    }
    if (p.vortexing) this.#stopVortex(p);
    // L'onde de choc part de la position AVANT le dash : c'est le point
    // que le joueur voyait sous son curseur au moment du clic.
    const ox = p.pos.x;
    const oy = p.pos.y;
    if (!p.dash(p.lastDir.x, p.lastDir.y, charge ? charge.impulseMult : 1)) return;
    this.#keepInZone(p);
    this.#shockwave(p, ox, oy, charge);
    this.emit({
      type: 'dash',
      x: p.pos.x,
      y: p.pos.y,
      color: p.color,
      power: charge ? charge.ratio : 0,
    });
    if (this.online && p === this.human) {
      this.emit({
        type: 'net-dash',
        x: ox,
        y: oy,
        dx: p.dashVector.x,
        dy: p.dashVector.y,
        chargeMs: charge ? charge.ms : 0,
      });
    }
  }

  /** Relâche l'impulsion chargée : la puissance suit la durée du maintien. */
  #releaseCharge(p) {
    if (!p.charging) return;
    const pw = chargePower(p.chargeMs);
    p.charging = false;
    p.chargeMs = 0;
    p.chargeRatio = 0;
    this.emit({ type: 'charge-release', ratio: pw.ratio, isHuman: p === this.human });
    this.#tryDash(p, pw);
  }

  /** Pose une mine magnétique (solo : locale ; en ligne : demande serveur). */
  #placeMine(p) {
    if (!p.alive || p.isRemote) return;
    const cdMax = CONFIG.mousePlay.mine.cooldown / 1000;
    if (p.mineCd > 0) {
      if (p === this.human) {
        this.emit({ type: 'dash-cooldown', ratio: clamp(1 - p.mineCd / cdMax, 0, 1) });
      }
      return;
    }
    if (this.online) {
      // Autorité serveur : on demande, le serveur place et diffuse.
      p.mineCd = cdMax;
      this.emit({ type: 'net-mine' });
      return;
    }
    const m = this.mines.place(p.id, p.pos.x, p.pos.y, p.color, this.time);
    if (!m) {
      if (p === this.human) this.emit({ type: 'dash-cooldown', ratio: 0 });
      return;
    }
    p.mineCd = cdMax;
    this.emit({ type: 'mine-place', x: m.x, y: m.y, color: m.color, isHuman: p === this.human });
  }

  /** Démarre la canalisation du vortex (annule toute charge en cours). */
  #startVortex(p) {
    if (!p.alive || p.vortexing || p.charging) return;
    p.vortexing = true;
    p._vortexT = 0;
    this.emit({ type: 'vortex-start', x: p.pos.x, y: p.pos.y, isHuman: p === this.human });
    if (this.online && p === this.human) this.emit({ type: 'net-vortex', on: true });
  }

  /** Arrête le vortex ; recharge seulement si le canal a duré (≥ 0,8 s). */
  #stopVortex(p) {
    if (!p.vortexing) return;
    p.vortexing = false;
    if ((p._vortexT || 0) >= 0.8) p.vortexCd = CONFIG.mousePlay.vortex.cooldownMs / 1000;
    p._vortexT = 0;
    this.emit({ type: 'vortex-stop', isHuman: p === this.human });
    if (this.online && p === this.human) this.emit({ type: 'net-vortex', on: false });
  }

  /** Explosion d'une mine (solo) : mort au centre, poussée en anneau. */
  #explodeMine(m) {
    const cfg = CONFIG.mousePlay.mine;
    const owner = this.players.find((pl) => pl.id === m.ownerId) || null;
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + 9);
    this.hitStop = Math.max(this.hitStop, CONFIG.feel.hitStopBoom * 0.8);
    this.emit({ type: 'boom', x: m.x, y: m.y, radius: cfg.killRadius, power: 0.95, mine: true });
    this.emit({
      type: 'shockwave',
      x: m.x,
      y: m.y,
      radius: cfg.pushRadius,
      color: m.color || '#c92a2a',
      isHuman: owner === this.human,
    });
    for (const pl of this.players) {
      if (!pl.alive || pl.isRemote) continue;
      const d = Math.hypot(pl.pos.x - m.x, pl.pos.y - m.y);
      if (d <= cfg.killRadius) {
        if (owner && owner !== pl) pl.pushedBy = { id: owner.id, name: owner.name, t0: this.time };
        this.#kill(pl, 'mine');
        continue;
      }
      const gap = d - cfg.killRadius;
      if (gap <= CONFIG.nearMiss.gap) {
        pl.nearMisses++;
        if (pl === this.human) this.#nearMiss(gap, pl.pos.x, pl.pos.y, 'mine');
      }
      if (d < cfg.pushRadius) {
        const [nx, ny] = normalize(pl.pos.x - m.x, pl.pos.y - m.y);
        const strength = cfg.push * (1 - gap / (cfg.pushRadius - cfg.killRadius));
        pl.push(nx, ny, Math.max(0, strength));
        pl.hurtFlash = 0.6;
        if (owner && owner !== pl) pl.pushedBy = { id: owner.id, name: owner.name, t0: this.time };
      }
    }
  }

  /** Forces du vortex en solo : attraction des autres curseurs vers le lanceur. */
  #applyVortex(dt) {
    const cfg = CONFIG.mousePlay.vortex;
    for (const c of this.players) {
      if (!c.alive || !c.vortexing || c.isRemote) continue;
      for (const o of this.players) {
        if (o === c || !o.alive || o.isRemote) continue;
        const dx = c.pos.x - o.pos.x;
        const dy = c.pos.y - o.pos.y;
        const d = Math.hypot(dx, dy);
        if (d >= cfg.radius || d < 1) continue;
        const a = vortexAccel(d, cfg) * dt;
        const ux = dx / d;
        const uy = dy / d;
        o.base.x += ux * a * 0.6;
        o.base.y += uy * a * 0.6;
        o.offset.x += ux * a * 0.45;
        o.offset.y += uy * a * 0.45;
      }
    }
  }

  /** Bips d'approche d'une mine armée (rythme croissant avec la proximité). */
  #mineBeepsUpdate(dt) {
    const h = this.human;
    if (!h || !h.alive || !this.mines.list.length) return;
    const cfg = CONFIG.mousePlay.mine;
    let best = Infinity;
    let bx = 0;
    let by = 0;
    for (const m of this.mines.list) {
      const armed = m.armed === true || (this.time - (m.placedAt ?? 0)) * 1000 >= cfg.armMs;
      if (!armed) continue;
      const d = Math.hypot(h.pos.x - m.x, h.pos.y - m.y);
      if (d < best) {
        best = d;
        bx = m.x;
        by = m.y;
      }
    }
    if (!(best < cfg.beepRadius)) return;
    this._mineBeepT -= dt;
    if (this._mineBeepT > 0) return;
    const t = clamp(1 - best / cfg.beepRadius, 0, 1);
    this._mineBeepT = 0.45 - t * 0.3;
    this.emit({ type: 'mine-beep', x: bx, y: by, step: t > 0.66 ? 2 : t > 0.33 ? 1 : 0 });
  }

  /** Frôlement franc récompensé : remboursement de dash + combo (humain). */
  #grazeReward(dasher, x, y) {
    dasher.dashCd = Math.max(
      0,
      dasher.dashCd - dasher.cooldownMax * CONFIG.mousePlay.graze.dashRefund,
    );
    dasher.grazes++;
    if (dasher !== this.human) return;
    this.combo = Math.min(CONFIG.nearMiss.comboMax, this.combo + 1);
    this.comboTimer = CONFIG.nearMiss.comboWindow;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const gained = CONFIG.mousePlay.graze.scorePer * this.combo;
    this.score += gained;
    this.emit({
      type: 'graze',
      x,
      y,
      combo: this.combo,
      score: gained,
      total: this.score,
      isHuman: true,
    });
  }

  /** Frôlement franc : un dasheur passe à ras d'un adversaire (couronne). */
  #checkGraze(a, b) {
    const cfg = CONFIG.mousePlay.graze;
    for (const [dasher, other] of [
      [a, b],
      [b, a],
    ]) {
      const spd = Math.hypot(dasher.vel.x, dasher.vel.y);
      if (!(dasher.dashFlash > 0 && spd > cfg.minSpeed * 0.45)) continue;
      const key = `${dasher.id}|${other.id}`;
      const last = this._grazeCd.get(key) ?? -9;
      if (this.time - last < cfg.pairCooldown) continue;
      this._grazeCd.set(key, this.time);
      this.#grazeReward(dasher, (a.pos.x + b.pos.x) / 2, (a.pos.y + b.pos.y) / 2);
      break;
    }
    if (this._grazeCd.size > 400) this._grazeCd.clear();
  }

  /**
   * Le dash ne peut pas te jeter dehors tout seul : on s'écrase contre
   * le mur (petit rebond). Les poussées des autres, elles, restent
   * mortelles — c'est là que se joue la tension.
   */
  #keepInZone(p) {
    const dx = p.base.x - this.zone.x;
    const dy = p.base.y - this.zone.y;
    const d = Math.hypot(dx, dy);
    const limit = Math.max(0, this.zone.radius - 14);
    if (d > limit && d > 0) {
      const r = limit / d;
      p.base.x = this.zone.x + dx * r;
      p.base.y = this.zone.y + dy * r;
      p.offset.x *= 0.25;
      p.offset.y *= 0.25;
      this.emit({ type: 'dash-wall', x: p.pos.x, y: p.pos.y, isHuman: p === this.human });
    }
  }

  /** Onde de choc : pousse les curseurs alentour (KO crédités). */
  #shockwave(p, ox = p.pos.x, oy = p.pos.y, charge = null) {
    const R = CONFIG.dash.radius * (charge ? charge.radiusMult : 1);
    const P = CONFIG.dash.push * (charge ? charge.pushMult : 1) * (p.isBot ? 0.6 : 1);
    this.emit({
      type: 'shockwave',
      x: ox,
      y: oy,
      radius: R,
      color: p.color,
      isHuman: p === this.human,
    });
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + (p === this.human ? 2.6 : 1.4));

    for (const o of this.players) {
      if (o === p || !o.alive || o.isRemote) continue;
      const dx = o.pos.x - ox;
      const dy = o.pos.y - oy;
      const d = Math.hypot(dx, dy);
      if (d > R || d < 0.001) continue;
      const falloff = 1 - d / R;
      const strength = P * (0.35 + falloff * 0.65);
      o.push(dx, dy, strength);
      o.hurtFlash = 0.55;
      o.pushedBy = { id: p.id, name: p.name, t0: this.time };
      this.emit({ type: 'push', x: o.pos.x, y: o.pos.y, byId: p.id, isBot: o.isBot });
    }
  }

  #sharpness() {
    const s = clamp(this.settings?.smoothing ?? 0.45, 0, 1);
    return 8 + s * s * 120;
  }

  /* ------------------------------------------------------------ */
  /* Bousculades                                                  */
  /* ------------------------------------------------------------ */

  #resolveBumps() {
    const list = this.players.filter((p) => p.alive && !p.isRemote);
    const R = CONFIG.cursor.bodyRadius;
    const REST = CONFIG.collision?.restitution ?? 0.45;
    this._bumpCd ??= new Map();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.0001) continue;
        if (d >= R) {
          // Frôlement franc : un dasheur passe à ras sans toucher.
          if (inGrazeBand(d)) this.#checkGraze(a, b);
          continue;
        }
        const nx = dx / d;
        const ny = dy / d;
        // Séparation anti-superposition + rebond souple selon la
        // vitesse relative (les deux curseurs sont repoussés).
        let sep = (R - d) * 0.5;
        const vrel = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny;
        if (vrel < 0) sep += Math.min(12, -vrel * 0.03 * (1 + REST));
        a.base.x -= nx * sep;
        a.base.y -= ny * sep;
        b.base.x += nx * sep;
        b.base.y += ny * sep;
        a.offset.x -= nx * sep * 0.35;
        a.offset.y -= ny * sep * 0.35;
        b.offset.x += nx * sep * 0.35;
        b.offset.y += ny * sep * 0.35;
        // Feedback discret au contact (throttlé par paire)
        if (vrel < -40) {
          const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          const last = this._bumpCd.get(key) ?? -9;
          if (this.time - last > 0.45) {
            this._bumpCd.set(key, this.time);
            this.emit({
              type: 'bump',
              x: (a.pos.x + b.pos.x) / 2,
              y: (a.pos.y + b.pos.y) / 2,
              isHuman: a === this.human || b === this.human,
            });
          }
        }
      }
    }
  }

  /* ------------------------------------------------------------ */
  /* Dangers                                                      */
  /* ------------------------------------------------------------ */

  #explode(b) {
    const power = clamp(b.power ?? 1, 0.4, 1.6);
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + (b.mega ? 16 : 7 * power + 3));
    this.hitStop = CONFIG.feel.hitStopBoom * (b.mega ? 2 : 1);

    for (const p of this.players) {
      if (!p.alive || p.isRemote) continue;
      const d = Math.hypot(p.pos.x - b.x, p.pos.y - b.y);

      if (d <= b.radius) {
        this.#kill(p, 'tnt');
        continue;
      }

      const gap = d - b.radius;
      // --- Frôlement : on est passé à quelques pixels ---
      if (gap <= CONFIG.nearMiss.gap) {
        p.nearMisses++;
        if (p === this.human) {
          this.#nearMiss(gap, p.pos.x, p.pos.y, 'tnt');
        } else {
          this.emit({ type: 'near-miss-bot', x: p.pos.x, y: p.pos.y });
        }
      }

      // --- Souffle : repousse sans tuer ---
      if (d < b.radius * 1.9) {
        const [nx, ny] = normalize(p.pos.x - b.x, p.pos.y - b.y);
        const push = (1 - (d - b.radius) / (b.radius * 0.9)) * (b.mega ? 90 : 46);
        p.push(nx, ny, Math.max(0, push));
        p.hurtFlash = 0.6;
      }
    }
  }

  /** Frôlement validé pour le joueur humain. */
  #nearMiss(gap, x, y, kind) {
    this.combo = Math.min(CONFIG.nearMiss.comboMax, this.combo + 1);
    this.comboTimer = CONFIG.nearMiss.comboWindow;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.nearMisses++;
    const gained = CONFIG.nearMiss.scorePer * this.combo;
    this.score += gained;
    this.human.lastNearMiss = this.time;
    this.emit({
      type: 'near-miss',
      x,
      y,
      gap,
      kind,
      combo: this.combo,
      score: gained,
      total: this.score,
    });
  }

  #checkZoneNearMiss() {
    const h = this.human;
    if (!h.alive) return;
    const edge = this.zone.edgeDistance(h.pos.x, h.pos.y);
    if (edge > 0 && edge < CONFIG.nearMiss.zoneGap) {
      if (this.time - this.lastZoneNearMiss > CONFIG.nearMiss.zoneCooldown) {
        this.lastZoneNearMiss = this.time;
        this.#nearMiss(edge, h.pos.x, h.pos.y, 'zone');
      }
    }
  }

  /** Applique une élimination (ou un bouclier) + événements. */
  #kill(p, cause, force = false) {
    if (!p.alive) return 'dead';
    if (p.charging) {
      p.charging = false;
      p.chargeMs = 0;
      p.chargeRatio = 0;
    }
    if (p.vortexing) p.vortexing = false;
    // Une dynamite tenue est lâchée à la mort du porteur (solo).
    if (!this.online) {
      for (const t of this.tnt.list) {
        if (t.heldBy === p.id) {
          t.heldBy = null;
          t.vx = 0;
          t.vy = 0;
        }
      }
    }
    if (p === this.human) this.holdTntId = null;

    const shielded = p.kill(cause, this.time, force);
    if (shielded === 'shielded') {
      this.emit({ type: 'shield-break', x: p.pos.x, y: p.pos.y, isHuman: p === this.human });
      return 'shielded';
    }

    // p vient de mourir : il se classe juste derrière ceux qui restent.
    const aliveCount = this.players.filter((x) => x.alive).length;
    p.rank = aliveCount + 1;

    // Crédit du KO si la victime vient d'être poussée par un dash
    let killer = null;
    if (p.pushedBy && this.time - p.pushedBy.t0 <= CONFIG.dash.creditWindow) {
      // Le donneur d'ordre peut avoir été éliminé dans la même frame
      // (double KO) : on crédite quand même le KO.
      killer = this.players.find((x) => x.id === p.pushedBy.id && x !== p) || null;
      if (killer) {
        killer.kills++;
        if (killer === this.human) {
          this.kills++;
          this.score += 150;
          this.hitStop = Math.max(this.hitStop, CONFIG.feel.hitStopKill);
        }
      }
    }

    this.emit({
      type: 'death',
      id: p.id,
      name: p.name,
      cause,
      x: p.pos.x,
      y: p.pos.y,
      color: p.color,
      blast: p.blast,
      isHuman: p === this.human,
      killed: !!killer,
      killerName: killer ? killer.name : null,
      killerIsHuman: killer === this.human,
      alive: aliveCount,
    });

    if (p === this.human) {
      this.emit({
        type: 'announce',
        text:
          cause === 'tnt'
            ? 'Éliminé par la TNT'
            : cause === 'laser'
              ? 'Éliminé par le laser'
              : cause === 'mine'
                ? 'Éliminé par une mine'
                : 'Sorti de la zone',
        kind: 'dead',
      });
    } else if (killer === this.human) {
      this.emit({ type: 'announce', text: `KO sur ${p.name} !`, kind: 'kill' });
    }
    return 'dead';
  }

  /* ------------------------------------------------------------ */
  /* Fin de partie                                                */
  /* ------------------------------------------------------------ */

  #end(kind) {
    if (this.state === STATE.GAMEOVER) return;
    this.state = STATE.GAMEOVER;

    const human = this.human;
    const survived = human.alive ? this.time : human.deathTime;
    const localRanking = this.buildRanking();
    const ranking =
      this.online && Array.isArray(this.netRanking) && this.netRanking.length
        ? this.netRanking.map((r) => ({
            ...r,
            isHuman: r.id === human.id,
          }))
        : localRanking;
    const survie = this.mode === 'survie';
    const rank = survie
      ? null
      : this.serverRank ||
        ranking.find((r) => r.isHuman)?.rank ||
        (human.alive ? 1 : human.rank || this.players.length);

    this.result = {
      kind, // 'win' | 'dead' | 'over'
      mode: this.mode,
      survived,
      cause: human.deathCause,
      rank,
      total: this.players.length,
      online: this.online,
      ranking,
      wave: this.tnt.wave,
      time: this.time,
      // stats de la partie
      nearMisses: this.nearMisses,
      kills: this.kills,
      pickups: this.human?.pickupsTaken || 0,
      bestCombo: this.bestCombo,
      score: Math.round(this.score + survived * 2 + this.kills * 150),
      events: this.director.count,
    };

    // Replay : conserver la frame closed (rayon 0) avant de clôturer,
    // sinon le dernier export s'arrêtait juste avant la fermeture.
    if (this.recorder?.recording) {
      const lastFrame = this.recorder.frames[this.recorder.frames.length - 1];
      if (this.zone.state === 'closed' && lastFrame?.zone?.state !== 'closed') {
        this.#recordSnapshot();
      }
      this.recorder.finalize();
    }
    this.emit({ type: 'end', result: this.result });
  }

  buildRanking() {
    const aliveList = this.players.filter((p) => p.alive);
    const deadList = this.players.filter((p) => !p.alive).sort((a, b) => b.deathTime - a.deathTime);
    const rows = [];
    aliveList.forEach((p, i) => {
      rows.push({
        id: p.id,
        name: p.name,
        color: p.color,
        rank: i + 1,
        alive: true,
        cause: null,
        isHuman: p === this.human,
        survived: this.time,
        kills: p.kills,
      });
    });
    deadList.forEach((p, i) => {
      rows.push({
        id: p.id,
        name: p.name,
        color: p.color,
        rank: aliveList.length + i + 1,
        alive: false,
        cause: p.deathCause,
        isHuman: p === this.human,
        survived: p.deathTime,
        kills: p.kills,
      });
    });
    return rows;
  }

  /* ------------------------------------------------------------ */
  /* Réseau : état autoritatif envoyé par le serveur               */
  /* ------------------------------------------------------------ */

  /** Lisse la position des curseurs distants entre deux snapshots. */
  #interpolateRemotes(dt) {
    const k = 1 - Math.exp(-16 * dt);
    for (const p of this.players) {
      if (p === this.human || !p.netTarget) continue;
      p.base.x += (p.netTarget.x - p.base.x) * k;
      p.base.y += (p.netTarget.y - p.base.y) * k;
      p.pos.x = p.base.x;
      p.pos.y = p.base.y;
      p.aim.x = p.base.x;
      p.aim.y = p.base.y;
    }
  }

  /**
   * Intercale doucement le centre/rayon de la zone vers le dernier
   * snapshot (mode online) : sans ça, la zone mobile avancerait
   * par sauts de 100 ms entre les snapshots du serveur.
   */
  #smoothZone(dt) {
    const z = this.zone;
    if (!Number.isFinite(z._sx)) return;
    z.prevRadius = z.radius;
    z.prevX = z.x;
    z.prevY = z.y;
    const k = 1 - Math.exp(-12 * Math.max(0, dt));
    z.x += (z._sx - z.x) * k;
    z.y += (z._sy - z.y) * k;
    z.radius += (z._sr - z.radius) * k;
    if (Number.isFinite(z._phaseLeft)) z.phaseLeft += (z._phaseLeft - z.phaseLeft) * k;
    z.shrinkSpeed = dt > 0 ? (z.prevRadius - z.radius) / dt : 0;
    z.shrinking = z.clock === 'moving' || z.shrinkSpeed > 6;
    z.nextShrinkIn = z.clock === 'wait' ? Math.max(0, z.phaseLeft) : 0;
  }

  /**
   * Applique un snapshot serveur : zone, TNT, vent et positions.
   * C'est le seul point d'entrée réseau de la simulation locale.
   */
  netApply(snap) {
    if (!snap || !this.online) return;

    /* --- horloge : on recale sans à-coup --- */
    const t = Number(snap.t) || 0;
    if (Math.abs(t - this.time) > 0.25) this.time = t;

    /* --- zone : les snapshots fixent des cibles, pas de sauts --- */
    if (snap.zone) {
      const z = this.zone;
      const raw = snap.zone;
      const first = !z._netInitialized;
      const oldState = z.state;
      const oldClock = z.clock;
      const hasCenter = Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.r);
      if (hasCenter) {
        if (first || raw.state === 'closed' || raw.r <= 0) {
          z.x = raw.x;
          z.y = raw.y;
          z.radius = Math.max(0, raw.r);
        }
        z._sx = raw.x;
        z._sy = raw.y;
        z._sr = Math.max(0, raw.r);
        z._netInitialized = true;
      }
      if (Number.isFinite(raw.tx)) {
        z.targetX = raw.tx;
        z.targetY = raw.ty;
        z.targetRadius = Math.max(0, raw.tr || 0);
      }
      if (Number.isFinite(raw.prevX)) {
        z.previous = { x: raw.prevX, y: raw.prevY, r: Math.max(0, raw.prevR || 0) };
      }
      z.time = typeof raw.t === 'number' ? raw.t : t;
      z.phase = raw.phase || 0;
      if (raw.state) z.state = raw.state;
      if (raw.clock) z.clock = raw.clock;
      else if (!raw.state) z.clock = z.moving ? 'moving' : 'wait';
      const phaseLeft = typeof raw.phaseLeft === 'number' ? raw.phaseLeft : raw.nextShrinkIn;
      if (Number.isFinite(phaseLeft)) {
        if (
          first ||
          oldState !== z.state ||
          oldClock !== z.clock ||
          !Number.isFinite(z._phaseLeft)
        ) {
          z.phaseLeft = phaseLeft;
        }
        z._phaseLeft = phaseLeft;
      }
      if (typeof raw.nextShrinkIn === 'number') z.nextShrinkIn = raw.nextShrinkIn;
      if (typeof raw.moves === 'number') z.movesDone = raw.moves;
      z.shrinkSpeed = typeof raw.shrinkSpeed === 'number' ? raw.shrinkSpeed : 0;
      z.shrinking = typeof raw.shrinking === 'boolean' ? raw.shrinking : z.clock === 'moving';
      if (z.state === 'closed') {
        z.radius = 0;
        z._sr = 0;
        z.clock = 'closed';
        z.phaseLeft = 0;
        z.nextShrinkIn = 0;
      }
    }

    /* --- vent --- */
    if (snap.wind) {
      const w = this.wind;
      w.vx = snap.wind.vx || 0;
      w.vy = snap.wind.vy || 0;
      const mag = Math.hypot(w.vx, w.vy);
      if (typeof snap.wind.dirX === 'number') w.dirX = snap.wind.dirX;
      else if (mag > 1) w.dirX = w.vx / mag;
      if (typeof snap.wind.dirY === 'number') w.dirY = snap.wind.dirY;
      else if (mag > 1) w.dirY = w.vy / mag;
      w.strength = mag;
      w.envelope = mag > 1 ? 1 : 0;
      w.active = typeof snap.wind.active === 'boolean' ? snap.wind.active : mag > 1;
    }

    /* --- TNT : on réutilise les entrées connues pour les bips --- */
    if (Array.isArray(snap.tnt)) {
      const seen = new Set();
      for (const raw of snap.tnt) {
        if (this._explodedIds.has(raw.id)) continue;
        seen.add(raw.id);
        let tnt = this._netTnt.get(raw.id);
        if (!tnt) {
          tnt = {
            id: raw.id,
            x: raw.x,
            y: raw.y,
            radius: raw.r,
            fuse: raw.fuse,
            duration: raw.d,
            wave: raw.w,
            mega: !!raw.mega,
            heldBy: raw.hb || null,
            vx: raw.vx || 0,
            vy: raw.vy || 0,
            lastBeep: 99,
            crackle: 0,
          };
          this._netTnt.set(raw.id, tnt);
        } else {
          tnt.x = raw.x;
          tnt.y = raw.y;
          tnt.radius = raw.r;
          tnt.fuse = raw.fuse;
          tnt.duration = raw.d;
          tnt.heldBy = raw.hb || null;
          tnt.vx = raw.vx || 0;
          tnt.vy = raw.vy || 0;
        }
        // Confirmation serveur de notre saisie prédite (ou déni).
        if (tnt.heldBy === this.myId) this.holdTntId = tnt.id;
        // bips 3 · 2 · 1 comme en solo
        const step = Math.ceil(tnt.duration - tnt.fuse);
        if (step <= 3 && step >= 1 && step !== tnt.lastBeep) {
          tnt.lastBeep = step;
          this.emit({ type: 'beep', x: tnt.x, y: tnt.y, step, mega: tnt.mega });
        }
      }
      // disparues = explosées (repli si match:booms n'est pas arrivé avant)
      for (const [id, tnt] of this._netTnt) {
        if (seen.has(id)) continue;
        this._netTnt.delete(id);
        if (!this._explodedIds.has(id)) {
          this._explodedIds.add(id);
          this.#playNetBoom({
            x: tnt.x,
            y: tnt.y,
            radius: tnt.radius,
            wave: tnt.wave,
            power: tnt.mega ? 1.5 : tnt.radius / CONFIG.tnt.radiusTo,
            mega: tnt.mega,
          });
        }
      }
      this.tnt.list = [...this._netTnt.values()];
      this.tnt.wave = snap.tnt.reduce((m, x) => Math.max(m, x.w || 0), this.tnt.wave);
      // Garde le set borné
      if (this._explodedIds.size > 160) {
        const keep = [...this._explodedIds].slice(-80);
        this._explodedIds = new Set(keep);
      }
    }

    /* --- laser rotatif (miroir serveur, angle extrapolé au rendu) --- */
    if (snap.laser) {
      const L = snap.laser;
      const prev = this._laserPrevPhase || 'idle';
      this.laserNet = {
        phase: L.phase || 'idle',
        angle: L.angle || 0,
        angVel: (L.dir || 1) * (L.speed || 0),
        left: L.left || 0,
        width: L.w || CONFIG.laser.halfWidth || 5,
        at: performance.now(),
      };
      if (L.phase === 'warning' && prev !== 'warning') this.emit({ type: 'laser-warning' });
      this._laserPrevPhase = L.phase || 'idle';
    }

    /* --- bonus (autorité serveur) --- */
    if (Array.isArray(snap.pickups)) {
      this.pickups.list = snap.pickups.map((pk) => ({
        id: pk.id,
        type: pk.type,
        x: pk.x,
        y: pk.y,
        life: typeof pk.life === 'number' ? pk.life : 0,
        max: typeof pk.max === 'number' ? pk.max : CONFIG.pickups.life,
      }));
    }

    /* --- directeur d'événements (miroir pour le HUD) --- */
    if (snap.event && this.director) {
      const dir = this.director;
      dir.active = snap.event.active || null;
      if (snap.event.upcoming) dir.upcoming = snap.event.upcoming;
      if (typeof snap.event.nextIn === 'number') dir.timer = snap.event.nextIn;
      if (typeof snap.event.interval === 'number') dir.interval = snap.event.interval;
    }

    /* --- positions --- */
    if (Array.isArray(snap.p)) {
      for (const row of snap.p) {
        const [id, x, y, alive] = row;
        const p = this.players.find((o) => o.id === id);
        if (!p) continue;
        // Drapeaux bonus serveur [4]=bouclier, [5]=surcharge (anciens
        // serveurs sans ces champs : on laisse l'état local intact).
        if (row.length > 4) p.shield = row[4] ? 1 : 0;
        if (row.length > 5) {
          if (p === this.human) {
            if (row[5] && p.overcharge <= 0) p.overcharge = CONFIG.pickups.overchargeDuration;
            if (!row[5]) p.overcharge = 0;
          } else {
            p.overcharge = row[5] ? 1 : 0;
          }
        }
        // [6] charge d'impulsion 0..100, [7] vortex actif (serveur)
        if (row.length > 6) p.chargeRatio = clamp((row[6] || 0) / 100, 0, 1);
        if (row.length > 7) p.vortexing = !!row[7];
        // [8] bonus Slow Motion en réserve (humain uniquement)
        if (row.length > 8 && p === this.human) p.slowmoStock = !!row[8];
        if (p !== this.human) {
          p.netTarget.x = x;
          p.netTarget.y = y;
        }
        if (alive === 0 && p.alive && p !== this.human) {
          // l'événement détaillé arrive par `netRemoteDead`
          p.alive = false;
        } else if (alive === 1 && !p.alive) {
          p.alive = true;
          p.pos.x = x;
          p.pos.y = y;
          if (p.netTarget) {
            p.netTarget.x = x;
            p.netTarget.y = y;
          }
        }
      }
    }
  }

  /** Effets locaux d'une explosion serveur (particules, shake, frôlements). */
  #playNetBoom(b) {
    const power = clamp(b.power ?? 1, 0.4, 1.6);
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + (b.mega ? 16 : 7 * power + 3));
    this.hitStop = CONFIG.feel.hitStopBoom * (b.mega ? 2 : 1);
    this.emit({
      type: 'boom',
      x: b.x,
      y: b.y,
      radius: b.radius,
      wave: b.wave,
      power,
      mega: !!b.mega,
    });
    const h = this.human;
    if (h && h.alive) {
      const d = Math.hypot(h.pos.x - b.x, h.pos.y - b.y);
      const gap = d - b.radius;
      if (gap > 0 && gap <= CONFIG.nearMiss.gap) {
        h.nearMisses++;
        this.#nearMiss(gap, h.pos.x, h.pos.y, 'tnt');
      }
    }
  }

  /** Reçoit immédiatement les explosions serveur (avant le snapshot suivant). */
  netApplyBooms(booms) {
    if (!this.online || !Array.isArray(booms)) return;
    for (const b of booms) {
      if (b.id) {
        if (this._explodedIds.has(b.id)) continue;
        this._explodedIds.add(b.id);
        this._netTnt.delete(b.id);
      }
      this.#playNetBoom({
        x: b.x,
        y: b.y,
        radius: b.r ?? b.radius,
        wave: b.wave,
        power: b.power,
        mega: !!b.mega,
      });
    }
    this.tnt.list = [...this._netTnt.values()];
  }

  /** Reçoit une rafale de vent du serveur (son + direction synchronisés). */
  netApplyWind(payload) {
    if (!this.online || !payload) return;
    this.wind.dirX = payload.dirX ?? this.wind.dirX;
    this.wind.dirY = payload.dirY ?? this.wind.dirY;
    this.wind.strength = payload.strength ?? this.wind.strength;
    this.wind.duration = payload.duration ?? 1.2;
    this.wind.active = true;
    this.emit({
      type: 'wind',
      dirX: this.wind.dirX,
      dirY: this.wind.dirY,
      strength: this.wind.strength,
      duration: this.wind.duration,
      squall: !!payload.squall,
    });
  }

  /**
   * Ramassage décidé par le serveur : on applique l'effet localement
   * (le serveur reste la référence pour les morts et les cooldowns).
   */
  netApplyPickup(payload = {}) {
    if (!this.online) return;
    const p = this.players.find((o) => o.id === payload.playerId) || null;
    if (payload.kind === 'shield' && p) p.shield = 1;
    if (payload.kind === 'overcharge' && p) {
      p.overcharge = p === this.human ? CONFIG.pickups.overchargeDuration : 1;
    }
    if (payload.id) this.pickups.list = this.pickups.list.filter((pk) => pk.id !== payload.id);
    this.emit({
      type: 'pickup',
      kind: payload.kind,
      x: payload.x || 0,
      y: payload.y || 0,
      playerId: payload.playerId,
      name: payload.name || p?.name,
      color: payload.color || p?.color,
      isHuman: !!p && p === this.human,
    });
  }

  /**
   * Bouclier serveur qui encaisse un coup. Pour la zone, le serveur a
   * déjà replacé le joueur à l'intérieur : on suit sa position.
   */
  netApplyShieldBreak(payload = {}) {
    if (!this.online) return;
    const p = this.players.find((o) => o.id === payload.id) || null;
    if (p) {
      p.shield = 0;
      p.invuln = CONFIG.pickups.shieldInvuln;
      p.hurtFlash = 1;
    }
    const isHuman = !!p && p === this.human;
    if (
      isHuman &&
      payload.cause === 'zone' &&
      Number.isFinite(payload.x) &&
      Number.isFinite(payload.y)
    ) {
      const h = this.human;
      h.base.x = payload.x;
      h.base.y = payload.y;
      h.offset.x = 0;
      h.offset.y = 0;
      h.pos.x = payload.x;
      h.pos.y = payload.y;
      h.aim.x = payload.x;
      h.aim.y = payload.y;
    }
    this.emit({
      type: 'shield-break',
      x: payload.x || 0,
      y: payload.y || 0,
      cause: payload.cause,
      isHuman,
    });
  }

  /** Événement d'arène annoncé par le serveur (pluie, bourrasque…). */
  netApplyArenaEvent(payload = {}) {
    if (!this.online || !payload) return;
    if (payload.type === 'arena-event-end') {
      if (this.director) this.director.active = null;
      this.emit({ type: 'arena-event-end', id: payload.id });
      return;
    }
    if (this.director) {
      this.director.active = {
        id: payload.id,
        label: payload.label,
        icon: payload.icon,
        remaining: payload.duration || 2.4,
        duration: payload.duration || 2.4,
      };
    }
    this.emit({
      type: 'arena-event',
      id: payload.id,
      label: payload.label,
      icon: payload.icon,
      duration: payload.duration,
    });
  }

  /** Apparition d'un bonus côté serveur (effet visuel de spawn). */
  netApplyPickupSpawn(payload = {}) {
    if (!this.online) return;
    this.emit({ type: 'pickup-spawn', kind: payload.kind, x: payload.x || 0, y: payload.y || 0 });
  }

  /** Reçoit le dash d'un autre joueur (onde de choc visuelle). */
  netRemoteDash({ id, x, y, color, radius }) {
    if (!this.online || id === this.human?.id) return;
    this.emit({
      type: 'shockwave',
      x,
      y,
      radius: radius || CONFIG.dash.radius,
      color: color || '#e8590c',
      isHuman: false,
    });
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + 1.2);
  }

  /** Reçoit une poussée d'onde de choc infligée par un adversaire. */
  netApplyPush({ dx, dy, strength, byId, byName }) {
    if (!this.online || !this.human || !this.human.alive) return;
    this.human.push(dx, dy, strength || 180);
    this.human.hurtFlash = 0.65;
    this.human.pushedBy = { id: byId, name: byName || 'Adversaire', t0: this.time };
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + 4);
    this.emit({ type: 'push', x: this.human.pos.x, y: this.human.pos.y, byId, isBot: false });
  }

  /** Impulsion de collision reçue du serveur (rebond souple online). */
  netApplyBump({ dx, dy, strength } = {}) {
    if (!this.online || !this.human || !this.human.alive) return;
    this.human.push(dx || 1, dy || 0, strength || CONFIG.collision?.bumpImpulse || 130);
    this.emit({ type: 'bump', x: this.human.pos.x, y: this.human.pos.y, isHuman: true });
  }

  /** Mine posée par un joueur (miroir serveur pour le rendu). */
  netApplyMine({ id, x, y, color, ownerId } = {}) {
    if (!this.online || !id) return;
    this._netMines.set(id, {
      id,
      x: x || 0,
      y: y || 0,
      color: color || '#c92a2a',
      ownerId,
      placedAt: this.time,
      armed: false,
    });
    this.mines.list = [...this._netMines.values()];
  }

  /** Détonation ou désamorçage d'une mine côté serveur. */
  netApplyMineBoom({ id, x, y, color, expired } = {}) {
    if (!this.online) return;
    if (id) this._netMines.delete(id);
    this.mines.list = [...this._netMines.values()];
    if (expired) return;
    const cfg = CONFIG.mousePlay.mine;
    this.emit({
      type: 'boom',
      x: x || 0,
      y: y || 0,
      radius: cfg.killRadius,
      power: 0.95,
      mine: true,
    });
    this.emit({
      type: 'shockwave',
      x: x || 0,
      y: y || 0,
      radius: cfg.pushRadius,
      color: color || '#c92a2a',
      isHuman: false,
    });
  }

  /** Frôlement franc validé serveur : remboursement + combo local. */
  netApplyGraze({ id, x, y } = {}) {
    if (!this.online || !this.human || id !== this.human.id) return;
    this.#grazeReward(this.human, x || this.human.pos.x, y || this.human.pos.y);
  }

  /**
   * État du laser pour le rendu : système local en solo, snapshot
   * serveur extrapolé en ligne (angle + vitesse angulaire).
   */
  getLaserState() {
    if (this.online) {
      const L = this.laserNet;
      if (!L || L.phase === 'idle') return null;
      let angle = L.angle;
      if (L.phase === 'active') angle += L.angVel * Math.max(0, (performance.now() - L.at) / 1000);
      return { phase: L.phase, angle, width: L.width, left: L.left };
    }
    const L = this.laser;
    if (!L || L.phase === 'idle') return null;
    return {
      phase: L.phase,
      angle: L.angle,
      width: CONFIG.laser.halfWidth || 5,
      left: L.phaseLeft,
    };
  }

  /** Mort d'un autre curseur, annoncée par le serveur. */
  netRemoteDead({ id, name, cause }) {
    const p = this.players.find((o) => o.id === id);
    if (!p || !p.alive) return;
    const aliveCount = this.players.filter((x) => x.alive).length;
    p.alive = false;
    p.deathCause = cause || 'zone';
    p.deathTime = this.time;
    p.rank = Math.max(1, aliveCount);
    this.emit({
      type: 'death',
      id,
      name: name || p.name,
      cause: p.deathCause,
      x: p.pos.x,
      y: p.pos.y,
      color: p.color,
      blast: p.blast,
      isHuman: false,
      killed: false,
      killerName: null,
      killerIsHuman: false,
      alive: aliveCount - 1,
    });
  }

  /** Le serveur nous élimine : on clôt la manche avec son rang. */
  netKillHuman({ cause = 'zone', rank = null } = {}) {
    const h = this.human;
    if (!h || !h.alive) return;
    h.alive = false;
    h.deathCause = cause;
    h.deathTime = this.time;
    h.rank = rank || h.rank;
    this.serverRank = rank || null;
    this.emit({
      type: 'death',
      id: h.id,
      name: h.name,
      cause,
      x: h.pos.x,
      y: h.pos.y,
      color: h.color,
      blast: h.blast,
      isHuman: true,
      killed: false,
      killerName: null,
      killerIsHuman: false,
      alive: this.players.filter((p) => p.alive).length,
    });
    this.emit({
      type: 'announce',
      text:
        cause === 'tnt'
          ? 'Éliminé par la TNT'
          : cause === 'laser'
            ? 'Éliminé par le laser'
            : cause === 'left'
              ? 'Déconnecté'
              : 'Sorti de la zone',
      kind: 'dead',
    });
    if (this.state === STATE.PLAYING) {
      // Il reste des survivants : bascule spectateur plutôt que couper.
      const othersAlive = this.players.some((p) => p.alive && p !== h);
      if (othersAlive) this.#enterSpectate();
      else this.#end('dead');
    } else if (this.state === STATE.PAUSED) {
      this.#end('dead');
    }
  }

  /** Fin de match décidée par le serveur (classement final). */
  netMatchEnd(ranking) {
    if (!Array.isArray(ranking)) return;
    this.netRanking = ranking;
    for (const row of ranking) {
      const p = this.players.find((o) => o.id === row.id);
      if (!p) continue;
      if (!row.alive && p.alive && p !== this.human) p.alive = false;
      p.rank = row.rank || p.rank;
    }
    if (
      this.state === STATE.PLAYING ||
      this.state === STATE.PAUSED ||
      this.state === STATE.SPECTATE
    ) {
      this.#end(this.human.alive ? 'win' : 'over');
    }
  }

  /** timeScale Slow Motion piloté par le serveur (visible par tous). */
  netSlowmoState(d = {}) {
    const was = this.netSlowmo && this.netSlowmo.left > 0;
    this.netSlowmo = {
      left: Math.max(0, Number(d.leftSec) || 0),
      byName: d.byName || null,
      byId: d.byId || null,
    };
    if (this.netSlowmo.left > 0 && !was) {
      this.emit({
        type: 'slowmo-start',
        byName: this.netSlowmo.byName,
        byId: this.netSlowmo.byId,
        isHuman: this.netSlowmo.byId === this.myId,
      });
    }
  }

  /** Accusés de saisie/lancer arbitrés par le serveur. */
  netGrabState(d = {}) {
    const t = this._netTnt.get(d.id) || this.tnt.list.find((o) => o.id === d.id);
    if (!t) return;
    if (d.op === 'throw') {
      t.heldBy = null;
      t.vx = d.vx || 0;
      t.vy = d.vy || 0;
      if (d.byId === this.myId) this.holdTntId = null;
      this.emit({
        type: 'tnt-throw',
        id: d.id,
        vx: Math.round(t.vx),
        vy: Math.round(t.vy),
        isHuman: d.byId === this.myId,
      });
    } else if (d.heldBy) {
      t.heldBy = d.heldBy;
      if (d.heldBy === this.myId) this.holdTntId = d.id;
      this.emit({ type: 'tnt-grab', id: d.id, isHuman: d.heldBy === this.myId });
    }
  }

  /** Réaction flottante (spectateur) : émise localement puis relayée. */
  react(emoji) {
    const h = this.human;
    if (!h) return false;
    this.emit({ type: 'reaction', emoji, byId: h.id, byName: h.name, isHuman: true });
    if (this.online) this.emit({ type: 'net-reaction', emoji });
    return true;
  }

  /** Réaction reçue d'un autre joueur. */
  netReaction(d = {}) {
    this.emit({ type: 'reaction', emoji: d.emoji, byId: d.byId, byName: d.byName, isHuman: false });
  }

  /* ------------------------------------------------------------ */
  /* Helpers                                                      */
  /* ------------------------------------------------------------ */

  emit(ev) {
    ev.t = this.time;
    this.events.push(ev);
    if (this.events.length > 260) this.events.shift();
    // Replay : copie scalaire de l'événement (les objets complexes —
    // résultat de fin, entités — sont exclus pour garder un JSON léger).
    if (this.recorder?.recording && ev.type !== 'end') {
      const rec = { type: ev.type, t: ev.t };
      for (const k of Object.keys(ev)) {
        if (k === 'type' || k === 't') continue;
        const v = ev[k];
        if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
          rec[k] = v;
      }
      this.recorder.recordEvent(rec);
    }
  }

  drainEvents() {
    if (!this.events.length) return [];
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }

  get aliveCount() {
    return this.players.filter((p) => p.alive).length;
  }

  get elapsed() {
    return this.time;
  }

  get humanEdge() {
    if (!this.human) return Infinity;
    return this.zone.edgeDistance(this.human.pos.x, this.human.pos.y);
  }

  get windIntensity() {
    return this.wind.intensity;
  }
}
