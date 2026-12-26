/**
 * BoomCursor — engine/game.js
 * -------------------------------------------------------------
 * Cœur de la simulation. Aucun accès au DOM ici : le Game ne
 * connaît que des entités et produit des *événements* que le
 * renderer, l'audio et l'UI consomment.
 *
 * États : menu → playing ⇄ paused → gameover → (rejouer) playing
 */

import { CONFIG, SKIN_BY_ID } from '../config.js';
import { TAU, clamp, lerp, makeRng, normalize } from '../utils/math.js';
import { Player, createHumanPlayer } from './player.js';
import { Zone } from './zone.js';
import { TntField, WindSystem } from './hazards.js';
import { createBots } from '../bots/bots.js';

export const STATE = {
  MENU: 'menu',
  PLAYING: 'playing',
  PAUSED: 'paused',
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

    this.players = [];
    this.human = null;
    this.time = 0;
    this.events = [];
    this.result = null;
    this.mode = 'solo';
    this.session = null;
    this.camera = null; // { screenToWorld(x, y) } fourni par le renderer
    this.seed = 1;
    this.phaseSeen = 0;
    this.lastAliveCount = 0;
    this.shake = 0;
    this.hitStop = 0;
    this.inputGrace = 0;
  }

  /* ------------------------------------------------------------ */
  /* Cycle de vie                                                 */
  /* ------------------------------------------------------------ */

  /**
   * Démarre une partie.
   * @param {object} opts { name, skin, trail, seed, mode }
   */
  start({ name = 'Curseur', skin = 'orange', trail = 'fade', seed = Date.now(), mode = 'solo' } = {}) {
    this.seed = seed >>> 0;
    this.rng = makeRng(this.seed);
    this.mode = mode;
    this.time = 0;
    this.events.length = 0;
    this.result = null;
    this.savedSettings = this.settings;
    this.shake = 0;
    this.hitStop = 0;
    this.phaseSeen = 0;
    this.inputGrace = 0.22;

    const skinDef = SKIN_BY_ID[skin] || SKIN_BY_ID.orange;
    this.players = [];

    // --- joueur humain ---
    const human = createHumanPlayer({
      name: name.slice(0, 12) || 'Curseur',
      skin: skinDef.id,
      color: skinDef.color,
      trail: trail || skinDef.trail,
    });
    const spawnA = this.rng() * TAU;
    const spawnR = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor;
    human.reset(Math.cos(spawnA) * spawnR, Math.sin(spawnA) * spawnR);
    this.human = human;
    this.players.push(human);

    // --- bots (10 en solo) ---
    const botCount = this.mode === 'private' ? CONFIG.bots.count - 2 : CONFIG.bots.count;
    const bots = createBots(this.rng, Math.max(1, botCount));
    // Un bot ne doit jamais porter le même pseudo que le joueur.
    for (const b of bots) {
      if (b.name.toLowerCase() === human.name.toLowerCase()) {
        b.name = `${b.name}²`;
      }
    }
    for (const b of bots) {
      const a = this.rng() * TAU;
      const r = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor * this.rng.range(0.7, 1);
      b.reset(Math.cos(a) * r, Math.sin(a) * r);
      this.players.push(b);
    }

    // --- systèmes ---
    this.tnt.rng = this.rng;
    this.tnt.reset();
    this.wind.rng = this.rng;
    this.wind.reset();
    this.zone.reset();

    this.lastAliveCount = this.players.length;
    this.state = STATE.PLAYING;

    this.emit({ type: 'start', players: this.players.length });
    this.emit({ type: 'announce', text: 'Survis', kind: 'start' });
    return this.human;
  }

  pause() {
    if (this.state === STATE.PLAYING) this.state = STATE.PAUSED;
  }

  resume() {
    if (this.state === STATE.PAUSED) this.state = STATE.PLAYING;
  }

  toMenu() {
    this.state = STATE.MENU;
    this.events.length = 0;
  }

  /* ------------------------------------------------------------ */
  /* Boucle                                                       */
  /* ------------------------------------------------------------ */

  /**
   * @param {number} dt secondes (déjà clampé par la boucle principale)
   * @param {Input} input
   */
  update(dt, input) {
    if (this.state !== STATE.PLAYING) return;

    // Micro hit-stop sur les grosses explosions : ça "pèse".
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      dt *= 0.35;
    }

    this.time += dt;

    /* ---------- 1. Contrôle du joueur ---------- */
    this.#readInput(dt, input);

    /* ---------- 2. Systèmes ---------- */
    const ctx = {
      time: this.time,
      zone: this.zone,
      players: this.players,
      human: this.human,
      events: this.events,
    };

    this.zone.update(dt, this.time);
    if (this.zone.phase !== this.phaseSeen) {
      this.phaseSeen = this.zone.phase;
      if (this.zone.phase > 1) {
        this.emit({ type: 'announce', text: 'La zone se referme', kind: 'zone' });
      }
    }

    const booms = this.tnt.update(dt, ctx);
    this.wind.update(dt, ctx);

    /* ---------- 3. Physique des curseurs ---------- */
    const sharpness = this.#sharpness();
    const wvx = this.wind.vx;
    const wvy = this.wind.vy;
    const windy = Math.abs(wvx) + Math.abs(wvy) > 1;

    for (const p of this.players) {
      if (!p.alive || p.isRemote) continue;
      if (windy) p.addWind(wvx, wvy, dt);
      if (p.isBot && p.ai) {
        p.ai.update(dt, { time: this.time, zone: this.zone, tnts: this.tnt.list, players: this.players });
      } else if (!p.isBot) {
        // recentrage léger : le vent pousse, mais ne catapulte pas
        p.decayOffset(CONFIG.cursor.windRecenter, dt);
      }
      p.step(dt, {
        sharpness: p.isBot ? 26 : sharpness,
        bounds: CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding,
      });
    }

    /* ---------- 4. Explosions → morts ---------- */
    for (const b of booms) {
      this.#explode(b);
    }

    /* ---------- 5. Sortie de zone ---------- */
    // Micro-grâce au lancement (le temps que le pointeur se capture).
    if (this.time > 0.5) {
      for (const p of this.players) {
        if (!p.alive || p.isRemote) continue;
        if (this.zone.isOutside(p.pos.x, p.pos.y, CONFIG.arena.killTolerance)) {
          this.#kill(p, 'zone');
        }
      }
    }

    /* ---------- 6. Fin de partie ---------- */
    const alive = this.players.filter((p) => p.alive);
    if (alive.length !== this.lastAliveCount) {
      this.lastAliveCount = alive.length;
    }

    if (!this.human.alive) {
      this.#end('dead');
    } else if (alive.length === 1 && this.players.length > 1) {
      this.#end('win');
    } else if (this.time >= CONFIG.arena.maxDuration) {
      this.#end(this.human.alive ? 'win' : 'dead');
    }

    // Screen shake décroissant
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * CONFIG.feel.shakeDecay);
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
      return;
    }

    // 1 px de souris ≈ 1 px à l'écran : la sensibilité est normalisée
    // par le zoom courant pour un ressenti identique sur tout écran.
    const zoom = this.camera?.scale || 1;
    const baseSens = (CONFIG.cursor.baseSensitivity * (this.settings?.sensitivity ?? 1)) / zoom;
    const maxSpeed = this.settings?.maxSpeed ?? CONFIG.cursor.maxSpeed;

    if (input.locked) {
      // --- Pointer Lock : deltas relatifs, plafonnés à `maxSpeed` (unités/s)
      const d = input.takeDelta();
      let mx = d.dx * baseSens;
      let my = d.dy * baseSens;
      const budget = maxSpeed * Math.max(dt, 1 / 240);
      const len = Math.hypot(mx, my);
      if (len > budget) {
        mx = (mx / len) * budget;
        my = (my / len) * budget;
      }
      h.addMouseDelta(mx, my, 1);
    } else if (input.pointerSeen && this.camera) {
      // --- Repli pointeur : mapping direct écran → monde
      const w = this.camera.screenToWorld(input.pointerX, input.pointerY);
      h.setBasePosition(w.x, w.y);
    }
  }

  #sharpness() {
    const s = clamp(this.settings?.smoothing ?? 0.45, 0, 1);
    return 8 + s * s * 120;
  }

  /* ------------------------------------------------------------ */
  /* Dangers                                                      */
  /* ------------------------------------------------------------ */

  #explode(b) {
    const power = clamp(b.power ?? 1, 0.4, 1.4);
    this.shake = Math.min(CONFIG.feel.shakeMax, this.shake + 7 * power + 3);
    this.hitStop = 0.055;

    for (const p of this.players) {
      if (!p.alive || p.isRemote) continue;
      const d = Math.hypot(p.pos.x - b.x, p.pos.y - b.y);
      if (d <= b.radius) {
        // Petit recul visuel pour les survivants proches
        this.#kill(p, 'tnt');
      } else if (d < b.radius * 1.9) {
        const [nx, ny] = normalize(p.pos.x - b.x, p.pos.y - b.y);
        const push = (1 - (d - b.radius) / (b.radius * 0.9)) * 42;
        p.offset.x += nx * push;
        p.offset.y += ny * push;
        p.hurtFlash = 0.6;
      }
    }
  }

  /** Applique une élimination + événements associés. */
  #kill(p, cause) {
    if (!p.alive) return;
    const aliveCount = this.players.filter((x) => x.alive).length;
    p.rank = Math.max(1, aliveCount);
    p.kill(cause, this.time);

    this.emit({
      type: 'death',
      id: p.id,
      name: p.name,
      cause,
      x: p.pos.x,
      y: p.pos.y,
      isHuman: p === this.human,
      alive: aliveCount - 1,
    });

    if (!p.isBot && !p.isRemote) {
      this.emit({ type: 'announce', text: cause === 'tnt' ? 'Éliminé par la TNT' : 'Sorti de la zone', kind: 'dead' });
    } else if (p.isBot) {
      this.emit({ type: 'announce', text: `${p.name} éliminé`, kind: 'kill' });
    }
  }

  /* ------------------------------------------------------------ */
  /* Fin de partie                                                */
  /* ------------------------------------------------------------ */

  #end(kind) {
    if (this.state !== STATE.PLAYING) return;
    this.state = STATE.GAMEOVER;

    const human = this.human;
    const survived = human.alive ? this.time : human.deathTime;
    const ranking = this.buildRanking();
    const rank = human.alive ? 1 : human.rank;

    this.result = {
      kind, // 'win' | 'dead'
      survived,
      cause: human.deathCause,
      rank,
      total: this.players.length,
      ranking,
      wave: this.tnt.wave,
      time: this.time,
    };

    this.emit({ type: 'end', result: this.result });
  }

  /** Classement final : survivants puis éliminés (du plus tardif au plus tôt). */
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
      });
    });
    return rows;
  }

  /* ------------------------------------------------------------ */
  /* Réseau (prêt à brancher)                                     */
  /* ------------------------------------------------------------ */

  /**
   * Met à jour un joueur distant (partie privée).
   * La simulation locale reste autoritaire sur les dangers (zone,
   * TNT, vent) et sur son propre curseur.
   */
  applyRemoteState(msg) {
    if (!msg || !msg.id || msg.id === 'you') return;
    let p = this.players.find((x) => x.id === msg.id);
    if (!p) {
      p = new Player({
        name: msg.name || 'Joueur',
        isBot: false,
        color: msg.color || '#1971c2',
        trail: msg.trail || 'fade',
      });
      p.id = msg.id;
      p.isRemote = true;
      this.players.push(p);
    }
    p.name = msg.name || p.name;
    p.color = msg.color || p.color;
    p.base.x = msg.x;
    p.base.y = msg.y;
    p.pos.x = msg.x;
    p.pos.y = msg.y;
    p.aim.x = msg.x;
    p.aim.y = msg.y;
    if (msg.alive === false && p.alive) {
      p.kill(msg.cause || 'tnt', this.time);
    }
  }

  removeRemote(id) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i >= 0) this.players.splice(i, 1);
  }

  /* ------------------------------------------------------------ */
  /* Helpers                                                      */
  /* ------------------------------------------------------------ */

  emit(ev) {
    ev.t = this.time;
    this.events.push(ev);
    if (this.events.length > 200) this.events.shift();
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

  /** Distance du joueur au bord (négatif = dehors). */
  get humanEdge() {
    if (!this.human) return Infinity;
    return this.zone.edgeDistance(this.human.pos.x, this.human.pos.y);
  }

  /** Intensité du vent pour le HUD (0..1). */
  get windIntensity() {
    return this.wind.intensity;
  }
}
