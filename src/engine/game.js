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
import { TAU, clamp, lerp, makeRng, normalize } from '../utils/math.js';
import { Player, createHumanPlayer } from './player.js';
import { Zone } from './zone.js';
import { TntField, WindSystem } from './hazards.js';
import { EventDirector } from './events.js';
import { PickupField } from './pickups.js';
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
  }

  /* ------------------------------------------------------------ */
  /* Cycle de vie                                                 */
  /* ------------------------------------------------------------ */

  start({ name = 'Curseur', skin = 'orange', trail = 'fade', form = 'arrow', blast = 'classic', seed = Date.now(), mode = 'solo' } = {}) {
    this.seed = seed >>> 0;
    this.rng = makeRng(this.seed);
    this.mode = mode;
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
    const spawnA = this.rng() * TAU;
    const spawnR = CONFIG.arena.startRadius * CONFIG.arena.spawnRadiusFactor;
    human.reset(Math.cos(spawnA) * spawnR, Math.sin(spawnA) * spawnR);
    this.human = human;
    this.players.push(human);

    // --- bots ---
    // 'survie' = arène vide : on apprend les réflexes sans se faire pousser.
    const botCount =
      this.mode === 'survie' ? 0 : this.mode === 'private' ? CONFIG.bots.count - 2 : CONFIG.bots.count;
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
    this.director.rng = this.rng;
    this.director.reset();
    this.pickups.rng = this.rng;
    this.pickups.reset();
    this.zone.reset();

    this.lastAliveCount = this.players.length;
    this.state = STATE.PLAYING;

    this.emit({ type: 'start', players: this.players.length });
    this.emit({ type: 'announce', text: 'Survis', kind: 'start' });
    return this.human;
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
    this.emit({ type: 'announce', text: 'Mode spectateur', kind: 'info' });
    return true;
  }

  /* ------------------------------------------------------------ */
  /* Boucle                                                       */
  /* ------------------------------------------------------------ */

  update(dt, input) {
    if (this.state !== STATE.PLAYING && this.state !== STATE.SPECTATE) return;

    // Micro hit-stop sur les gros événements : ça « pèse ».
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      dt *= 0.35;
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

    this.zone.update(dt);
    if (this.zone.phase !== this.phaseSeen) {
      this.phaseSeen = this.zone.phase;
      if (this.zone.phase > 1) {
        this.emit({ type: 'announce', text: 'La zone se referme', kind: 'zone' });
      }
    }

    const booms = this.tnt.update(dt, ctx);
    this.wind.update(dt, ctx);
    this.director.update(dt, ctx);

    /* ---------- 3. Physique des curseurs ---------- */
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

    /* ---------- 4. Bonus ---------- */
    this.pickups.update(dt, ctx);

    /* ---------- 5. Explosions → morts → frôlements ---------- */
    for (const b of booms) this.#explode(b);

    /* ---------- 6. Sortie de zone ---------- */
    if (this.time > 0.5) {
      for (const p of this.players) {
        if (!p.alive || p.isRemote) continue;
        if (this.zone.isOutside(p.pos.x, p.pos.y, CONFIG.arena.killTolerance)) {
          const res = this.#kill(p, 'zone');
          if (res === 'shielded') {
            // Repoussé vers l'intérieur pour laisser une chance de revenir
            const d = Math.hypot(p.pos.x, p.pos.y) || 1;
            p.base.x = (p.pos.x / d) * (this.zone.radius - 60);
            p.base.y = (p.pos.y / d) * (this.zone.radius - 60);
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

    if (this.state === STATE.PLAYING && !this.human.alive) {
      this.#end('dead');
    } else if (alive.length <= 1 && this.players.length > 1) {
      this.#end(this.human.alive ? 'win' : 'over');
    } else if (this.time >= CONFIG.arena.maxDuration) {
      this.#end(this.human.alive ? 'win' : 'over');
    }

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
      input.takeClicks();
      return;
    }

    const zoom = this.camera?.scale || 1;
    const baseSens = (CONFIG.cursor.baseSensitivity * (this.settings?.sensitivity ?? 1)) / zoom;
    const maxSpeed = this.settings?.maxSpeed ?? CONFIG.cursor.maxSpeed;

    if (input.locked) {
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
      if (len > 8) {
        // direction instantanée pour le dash
        const l = Math.hypot(d.dx, d.dy) || 1;
        h.lastDir.x = d.dx / l;
        h.lastDir.y = d.dy / l;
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

    // Dash (clic gauche / tap)
    const clicks = input.takeClicks();
    if (clicks > 0) this.#tryDash(h);
  }

  #tryDash(p) {
    if (!p.alive || p.dashCd > 0) {
      if (p.dashCd > 0) this.emit({ type: 'dash-cooldown', ratio: p.dashRatio });
      return;
    }
    // L'onde de choc part de la position AVANT le dash : c'est le point
    // que le joueur voyait sous son curseur au moment du clic.
    const ox = p.pos.x;
    const oy = p.pos.y;
    if (!p.dash(p.lastDir.x, p.lastDir.y)) return;
    this.#keepInZone(p);
    this.#shockwave(p, ox, oy);
    this.emit({ type: 'dash', x: p.pos.x, y: p.pos.y, color: p.color });
  }

  /**
   * Le dash ne peut pas te jeter dehors tout seul : on s'écrase contre
   * le mur (petit rebond). Les poussées des autres, elles, restent
   * mortelles — c'est là que se joue la tension.
   */
  #keepInZone(p) {
    const d = Math.hypot(p.base.x, p.base.y);
    const limit = Math.max(20, this.zone.radius - 14);
    if (d > limit) {
      const r = limit / d;
      p.base.x *= r;
      p.base.y *= r;
      p.offset.x *= 0.25;
      p.offset.y *= 0.25;
      this.emit({ type: 'dash-wall', x: p.pos.x, y: p.pos.y, isHuman: p === this.human });
    }
  }

  /** Onde de choc : pousse les curseurs alentour (KO crédités). */
  #shockwave(p, ox = p.pos.x, oy = p.pos.y) {
    const R = CONFIG.dash.radius;
    const P = CONFIG.dash.push * (p.isBot ? 0.6 : 1);
    this.emit({ type: 'shockwave', x: ox, y: oy, radius: R, color: p.color, isHuman: p === this.human });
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
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        const d = Math.hypot(dx, dy);
        if (d >= R || d < 0.0001) continue;
        const nx = dx / d;
        const ny = dy / d;
        const overlap = (R - d) * 0.5;
        a.base.x -= nx * overlap;
        a.base.y -= ny * overlap;
        b.base.x += nx * overlap;
        b.base.y += ny * overlap;
        a.offset.x -= nx * overlap * 0.35;
        a.offset.y -= ny * overlap * 0.35;
        b.offset.x += nx * overlap * 0.35;
        b.offset.y += ny * overlap * 0.35;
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
  #kill(p, cause) {
    if (!p.alive) return 'dead';

    const shielded = p.kill(cause, this.time);
    if (shielded === 'shielded') {
      this.emit({ type: 'shield-break', x: p.pos.x, y: p.pos.y, isHuman: p === this.human });
      return 'shielded';
    }

    const aliveCount = this.players.filter((x) => x.alive).length;
    p.rank = Math.max(1, aliveCount);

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
      alive: aliveCount - 1,
    });

    if (p === this.human) {
      this.emit({
        type: 'announce',
        text: cause === 'tnt' ? 'Éliminé par la TNT' : 'Sorti de la zone',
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
    const ranking = this.buildRanking();
    const survie = this.mode === 'survie';
    const rank = survie ? null : human.alive ? 1 : human.rank || ranking.find((r) => r.isHuman)?.rank || 11;

    this.result = {
      kind, // 'win' | 'dead' | 'over'
      mode: this.mode,
      survived,
      cause: human.deathCause,
      rank,
      total: this.players.length,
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
  /* Réseau (prêt à brancher)                                     */
  /* ------------------------------------------------------------ */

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
    if (msg.alive === false && p.alive) p.kill(msg.cause || 'tnt', this.time);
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
    if (this.events.length > 260) this.events.shift();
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
