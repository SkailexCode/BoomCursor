/**
 * BoomCursor — server/index.js
 * -------------------------------------------------------------
 * Serveur Node.js + Socket.io :
 *   - sert le jeu en statique (dev, ou build `dist` en prod),
 *   - file d'attente publique de 15 joueurs,
 *   - salons privés (code + lien `?room=XXXX`),
 *   - simulation autoritative de la partie : la zone qui rétrécit,
 *     les TNT, le vent et les éliminations viennent du serveur ; les
 *     clients envoient seulement la position de leur curseur.
 *
 * Démarrage :  npm install && npm run server
 * Variables :  PORT (8080) · STATIC_DIR (racine du dépôt ou `dist`)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';

import { CONFIG } from '../src/config.js';
import { Zone } from '../src/engine/zone.js';
import { TntField, WindSystem } from '../src/engine/hazards.js';
import { createBots } from '../src/bots/bots.js';
import { makeRng, TAU } from '../src/utils/math.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_STATIC_DIR = fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? 'dist' : '.';
const STATIC_DIR = path.resolve(ROOT, process.env.STATIC_DIR || DEFAULT_STATIC_DIR);
const PORT = Number(process.env.PORT || 3000);

/** Places dans une partie. */
const MAX_PLAYERS = 15;
/** Attente maximale en file avant que le serveur ne complète avec des bots. */
const QUEUE_MAX_WAIT = Number(process.env.QUEUE_MAX_WAIT || 18000);
/** Fréquence de simulation et de diffusion. */
const TICK_MS = 50;
const SNAPSHOT_MS = 100;

/* ------------------------------------------------------------------ */
/* Fichiers statiques                                                 */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

const indexHtml = () => fs.readFileSync(path.join(STATIC_DIR, 'index.html'));

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'cache-control': 'no-store',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', ...corsHeaders });
    res.end(
      JSON.stringify({
        ok: true,
        queue: queue.length,
        max: MAX_PLAYERS,
        rooms: rooms.size,
        matches: matches.size,
      }),
    );
    return;
  }

  const staticCors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'access-control-allow-headers': 'content-type',
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...staticCors, 'cache-control': 'no-store' }).end();
    return;
  }

  let filePath = decodeURIComponent(url.pathname);
  if (filePath === '/' || filePath === '') filePath = '/index.html';

  const abs = path.join(STATIC_DIR, path.normalize(filePath));
  if (!abs.startsWith(STATIC_DIR)) {
    res.writeHead(403, staticCors).end('Forbidden');
    return;
  }

  fs.readFile(abs, (err, data) => {
    const ext = path.extname(abs).toLowerCase();
    if (err) {
      const isAsset =
        filePath.startsWith('/assets/') ||
        filePath.startsWith('/styles/') ||
        filePath.startsWith('/src/') ||
        (ext && ext !== '.html');
      if (isAsset) {
        res.writeHead(404, {
          ...staticCors,
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end('Not found');
        return;
      }
      // Redirige les sous-chemins inconnus vers / (conserve ?room= et ?server=)
      // pour que les chemins relatifs ./assets/... se résolvent toujours.
      if (filePath !== '/index.html') {
        res.writeHead(302, {
          ...staticCors,
          location: `/${url.search || ''}`,
          'cache-control': 'no-store',
        });
        res.end();
        return;
      }
      try {
        res.writeHead(200, {
          ...staticCors,
          'content-type': MIME['.html'],
          'cache-control': 'no-cache, no-store, must-revalidate',
        });
        res.end(indexHtml());
      } catch {
        res.writeHead(404, staticCors).end('Not found');
      }
      return;
    }
    res.writeHead(200, {
      ...staticCors,
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=60',
    });
    res.end(data);
  });
});

const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  serveClient: true,
  pingInterval: 12000,
  pingTimeout: 20000,
});

/* ------------------------------------------------------------------ */
/* Utilitaires                                                        */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/* État global                                                        */
/* ------------------------------------------------------------------ */

/** File d'attente publique : [{ socketId, profile, joinedAt }] */
const queue = [];
/** Salons privés : Map<code, { code, hostId, members: Map<socketId, profile>, match }> */
const rooms = new Map();
/** Parties en cours : Map<matchId, Match> */
const matches = new Map();

let nextMatchId = 1;

/* ------------------------------------------------------------------ */
/* Partie                                                            */
/* ------------------------------------------------------------------ */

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
    this.events = [];
    this.time = 0;
    this.over = false;
    this.lastSnapshot = 0;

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
      x: spawn.x,
      y: spawn.y,
      alive: true,
      cause: null,
      deathTime: 0,
      rank: 0,
      dashCdUntil: 0,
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
    this.zone.reset();
    this.tnt.rng = this.rng;
    this.tnt.reset();
    this.wind.rng = this.rng;
    this.wind.reset();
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
      const sock = io.sockets.sockets.get(p.id);
      if (sock && sock.data.matchId === this.id) n++;
    }
    return n;
  }

  /** Position reçue d'un client (validée et bornée). */
  setPosition(id, x, y) {
    const p = this.players.get(id);
    if (!p || !p.alive || p.bot) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const limit = CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding;
    p.x = Math.max(-limit, Math.min(limit, x));
    p.y = Math.max(-limit, Math.min(limit, y));
  }

  /** Dash / onde de choc d'un joueur : diffuse et pousse les curseurs proches. */
  handleDash(id, payload = {}) {
    const p = this.players.get(id);
    if (!p || !p.alive || p.bot || this.over) return;
    const now = this.time;
    const minCd = CONFIG.dash.cooldown * CONFIG.dash.overchargeFactor * 0.85;
    if (now < (p.dashCdUntil || 0)) return;
    p.dashCdUntil = now + minCd;

    const ox = Number.isFinite(Number(payload.x)) ? Number(payload.x) : p.x;
    const oy = Number.isFinite(Number(payload.y)) ? Number(payload.y) : p.y;
    const dx = Number.isFinite(Number(payload.dx)) ? Number(payload.dx) : 1;
    const dy = Number.isFinite(Number(payload.dy)) ? Number(payload.dy) : 0;
    const limit = CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding;
    const cx = Math.max(-limit, Math.min(limit, ox));
    const cy = Math.max(-limit, Math.min(limit, oy));

    io.to(`match:${this.id}`).emit('match:dash', {
      id: p.id,
      x: Math.round(cx),
      y: Math.round(cy),
      dx,
      dy,
      color: p.color,
      radius: CONFIG.dash.radius,
    });

    const R = CONFIG.dash.radius;
    const P = CONFIG.dash.push;
    for (const o of this.players.values()) {
      if (o.id === p.id || !o.alive) continue;
      const vx = o.x - cx;
      const vy = o.y - cy;
      const d = Math.hypot(vx, vy);
      if (d > R || d < 0.001) continue;
      const falloff = 1 - d / R;
      const strength = P * (0.35 + falloff * 0.65);
      if (o.bot && o.body) {
        o.body.push(vx, vy, strength);
        o.x = o.body.pos.x;
        o.y = o.body.pos.y;
      } else if (!o.bot) {
        io.to(o.id).emit('match:pushed', {
          dx: vx / d,
          dy: vy / d,
          strength: Math.round(strength),
          byId: p.id,
          byName: p.name,
        });
      }
    }
  }

  kill(p, cause) {
    if (!p.alive) return;
    p.alive = false;
    p.cause = cause || 'zone';
    p.deathTime = this.time;
    p.rank = this.aliveCount() + 1;
    if (p.body) p.body.alive = false;
    io.to(`match:${this.id}`).emit('match:dead', {
      id: p.id,
      name: p.name,
      cause: p.cause,
      rank: p.rank,
      time: Math.round(this.time * 10) / 10,
    });
    if (!p.bot) io.to(p.id).emit('match:you-dead', { cause: p.cause, rank: p.rank });
  }

  tick(dt) {
    if (this.over) return;
    this.time += dt;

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

    const booms = this.tnt.update(dt, ctx);
    this.wind.update(dt, ctx);

    /* --- consomme les événements serveur (évite toute fuite mémoire) --- */
    if (this.events.length) {
      for (const ev of this.events) {
        if (ev.type === 'wind') {
          io.to(`match:${this.id}`).emit('match:wind', {
            dirX: Math.round(ev.dirX * 1000) / 1000,
            dirY: Math.round(ev.dirY * 1000) / 1000,
            strength: Math.round(ev.strength),
            duration: Math.round(ev.duration * 100) / 100,
            squall: !!ev.squall,
          });
        }
      }
      this.events.length = 0;
    }

    /* --- diffuse immédiatement les explosions pour un timing précis --- */
    if (booms.length) {
      io.to(`match:${this.id}`).emit(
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

    /* --- bots --- */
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
        pickups: [],
      });
      p.body.step(dt, {
        sharpness: 26,
        bounds: CONFIG.arena.worldRadius + CONFIG.cursor.boundsPadding,
      });
      p.x = p.body.pos.x;
      p.y = p.body.pos.y;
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
    }

    /* --- fin de partie --- */
    const alive = this.aliveCount();
    if (alive <= 1 && this.players.size > 1) this.finish();
    else if (this.time >= CONFIG.arena.maxDuration) this.finish();

    /* --- diffusion --- */
    if (this.time * 1000 - this.lastSnapshot >= SNAPSHOT_MS) {
      this.lastSnapshot = this.time * 1000;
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
      })),
      p: [...this.players.values()].map((p) => [
        p.id,
        Math.round(p.x),
        Math.round(p.y),
        p.alive ? 1 : 0,
      ]),
    };
  }

  broadcastSnapshot() {
    io.to(`match:${this.id}`).volatile.emit('match:snap', this.snapshot());
  }

  ranking() {
    const rows = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      alive: p.alive,
      cause: p.cause,
      rank: p.alive ? 0 : p.rank,
      survived: Math.round((p.alive ? this.time : p.deathTime) * 10) / 10,
    }));
    const alive = rows.filter((r) => r.alive).sort((a, b) => a.name.localeCompare(b.name));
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
    const roomName = `match:${this.id}`;
    io.to(roomName).emit('match:end', {
      ranking,
      duration: Math.round(this.time * 10) / 10,
      mode: this.mode,
      code: this.code,
    });
    // Libère les sockets pour permettre de relancer immédiatement
    for (const p of this.players.values()) {
      if (p.bot) continue;
      const sock = io.sockets.sockets.get(p.id);
      if (sock) {
        sock.leave(roomName);
        if (sock.data.matchId === this.id) sock.data.matchId = null;
      }
    }
    endMatch(this);
  }
}

const runningMatches = new Set();
let lastTick = Date.now();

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
      }));
      for (const [id] of room.members) {
        io.to(id).emit('room:state', {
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

/* Boucle de simulation unique : tous les matches avancent ensemble. */
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.2, (now - lastTick) / 1000);
  lastTick = now;
  for (const match of runningMatches) match.tick(dt);
}, TICK_MS);

/* ------------------------------------------------------------------ */
/* File d'attente publique                                            */
/* ------------------------------------------------------------------ */

const queueProfile = (socketId) => queue.find((q) => q.socketId === socketId) || null;

function broadcastQueue() {
  const payload = {
    count: queue.length,
    need: MAX_PLAYERS,
    wait: QUEUE_MAX_WAIT,
  };
  for (const q of queue) {
    io.to(q.socketId).emit('queue:state', { ...payload, you: true, since: q.joinedAt });
  }
  // ceux qui regardent sans être dans la file (accueil) reçoivent le compteur
  io.emit('queue:count', payload);
}

function leaveQueue(socketId) {
  const i = queue.findIndex((q) => q.socketId === socketId);
  if (i < 0) return false;
  queue.splice(i, 1);
  broadcastQueue();
  return true;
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

function launchMatch(match, socketIds) {
  match.start();
  runningMatches.add(match);
  matches.set(match.id, match);

  const roster = [...match.players.values()].map(publicPlayer);
  for (const id of socketIds) {
    const sock = io.sockets.sockets.get(id);
    if (!sock) continue;
    sock.join(`match:${match.id}`);
    sock.data.matchId = match.id;
  }
  io.to(`match:${match.id}`).emit('match:start', {
    matchId: match.id,
    seed: match.seed,
    mode: match.mode,
    code: match.code,
    total: match.players.size,
    players: roster,
    maxDuration: CONFIG.arena.maxDuration,
  });
  console.log(
    `[match ${match.id}] ${match.mode} · ${socketIds.length} joueur(s) réel(s) · ${match.players.size} curseurs`,
  );
}

/* Vérifie si la file peut démarrer (pleine, ou attente dépassée). */
setInterval(() => {
  if (!queue.length) return;
  const oldest = queue[0];
  const full = queue.length >= MAX_PLAYERS;
  const waited = Date.now() - oldest.joinedAt >= QUEUE_MAX_WAIT;
  if (full || waited) startPublicMatch();
}, 500);

/* ------------------------------------------------------------------ */
/* Socket.io                                                          */
/* ------------------------------------------------------------------ */

io.on('connection', (socket) => {
  socket.data.matchId = null;
  socket.data.room = null;

  // Compteur de file immédiat dès la connexion
  socket.emit('queue:count', {
    count: queue.length,
    need: MAX_PLAYERS,
    wait: QUEUE_MAX_WAIT,
  });

  /* ---------------- file publique ---------------- */

  socket.on('queue:join', (profile = {}) => {
    if (socket.data.matchId) return;
    if (queueProfile(socket.id)) return;
    if (socket.data.room) leaveRoom(socket, true);
    queue.push({
      socketId: socket.id,
      joinedAt: Date.now(),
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
  });

  socket.on('queue:leave', () => {
    if (leaveQueue(socket.id)) socket.emit('queue:state', { count: queue.length, you: false });
  });

  /* ---------------- salons privés ---------------- */

  const sendRoom = (room) => {
    const members = [...room.members.entries()].map(([id, m]) => ({
      id,
      name: m.name,
      color: m.color,
      host: id === room.hostId,
    }));
    for (const [id] of room.members) {
      io.to(id).emit('room:state', {
        code: room.code,
        hostId: room.hostId,
        you: id,
        started: !!room.match,
        players: members,
      });
    }
  };

  socket.on('room:create', (profile = {}) => {
    if (socket.data.matchId) {
      socket.emit('room:error', { message: 'Quitte ta partie en cours avant de créer un salon.' });
      return;
    }
    leaveQueue(socket.id);
    if (socket.data.room) leaveRoom(socket, true);
    const code = makeCode();
    const room = { code, hostId: socket.id, members: new Map(), match: null };
    rooms.set(code, room);
    socket.data.room = code;
    socket.join(`room:${code}`);
    room.members.set(socket.id, {
      name: clampName(profile.name),
      color: hex(profile.color, '#e8590c'),
      skin: profile.skin,
      trail: profile.trail,
      form: profile.form,
      blast: profile.blast,
    });
    sendRoom(room);
    console.log(`[room ${code}] créé par ${socket.id}`);
  });

  socket.on('room:join', ({ code, profile } = {}) => {
    if (socket.data.matchId) {
      socket.emit('room:error', { message: 'Quitte ta partie en cours avant de rejoindre un salon.' });
      return;
    }
    const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (clean.length < 4) {
      socket.emit('room:error', { message: 'Code à 4 caractères requis.' });
      return;
    }
    const room = rooms.get(clean);
    if (!room) {
      socket.emit('room:error', { message: `Salon ${clean} introuvable.` });
      return;
    }
    if (room.match) {
      socket.emit('room:error', { message: 'Une partie est déjà en cours dans ce salon.' });
      return;
    }
    if (room.members.size >= MAX_PLAYERS) {
      socket.emit('room:error', { message: 'Salon complet.' });
      return;
    }
    leaveQueue(socket.id);
    if (socket.data.room && socket.data.room !== clean) leaveRoom(socket, true);
    socket.data.room = clean;
    socket.join(`room:${clean}`);
    room.members.set(socket.id, {
      name: clampName(profile?.name),
      color: hex(profile?.color, '#1971c2'),
      skin: profile?.skin,
      trail: profile?.trail,
      form: profile?.form,
      blast: profile?.blast,
    });
    sendRoom(room);
    console.log(`[room ${clean}] ${socket.id} a rejoint (${room.members.size})`);
  });

  socket.on('room:leave', () => leaveRoom(socket));

  socket.on('room:start', () => {
    const room = rooms.get(socket.data.room);
    if (!room) {
      socket.emit('room:error', { message: 'Salon introuvable.' });
      return;
    }
    if (room.match) {
      socket.emit('room:error', { message: 'La partie est déjà en cours.' });
      return;
    }
    if (room.hostId !== socket.id) {
      socket.emit('room:error', { message: "Seul l'hôte peut lancer la partie." });
      return;
    }
    const ids = [...room.members.keys()];
    const match = new Match('private', room.code);
    for (const id of ids) match.addClient(id, room.members.get(id));
    match.fillWithBots(Math.max(0, Math.min(MAX_PLAYERS, 8) - ids.length));
    room.match = match;
    launchMatch(match, ids);
    sendRoom(room);
  });

  /* ---------------- partie ---------------- */

  socket.on('pos', (payload = {}) => {
    const match = matches.get(socket.data.matchId);
    if (!match) return;
    match.setPosition(socket.id, Number(payload.x), Number(payload.y));
  });

  socket.on('dash', (payload = {}) => {
    const match = matches.get(socket.data.matchId);
    if (!match) return;
    match.handleDash(socket.id, payload);
  });

  socket.on('leave-match', () => {
    const match = matches.get(socket.data.matchId);
    socket.leave(`match:${socket.data.matchId}`);
    socket.data.matchId = null;
    if (match) {
      const p = match.players.get(socket.id);
      if (p && p.alive) match.kill(p, 'left');
      if (match.aliveCount() <= 1 || match.connectedHumans() === 0) match.finish();
    }
    socket.emit('queue:state', { count: queue.length, need: MAX_PLAYERS, wait: QUEUE_MAX_WAIT, you: false });
  });

  socket.on('disconnect', () => {
    leaveQueue(socket.id);
    leaveRoom(socket, true);
    const match = matches.get(socket.data.matchId);
    socket.data.matchId = null;
    if (match) {
      const p = match.players.get(socket.id);
      if (p && p.alive) match.kill(p, 'left');
      if (match.aliveCount() <= 1 || match.connectedHumans() === 0) match.finish();
    }
  });
});

function leaveRoom(socket, silent = false) {
  const code = socket.data.room;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.room = null;
  socket.leave(`room:${code}`);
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
    }));
    for (const [id] of room.members) {
      io.to(id).emit('room:state', {
        code: room.code,
        hostId: room.hostId,
        you: id,
        started: !!room.match,
        players: members,
      });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Démarrage                                                          */
/* ------------------------------------------------------------------ */

server.listen(PORT, '0.0.0.0', () => {
  console.log(`BoomCursor — serveur prêt sur http://0.0.0.0:${PORT}`);
  console.log(`  statique : ${STATIC_DIR}`);
  console.log(`  file publique : ${MAX_PLAYERS} joueurs · attente max ${QUEUE_MAX_WAIT} ms`);
});
