/**
 * BoomCursor — server/game-core.js
 * -------------------------------------------------------------
 * Cœur autoritaire du jeu, indépendant du transport :
 * file publique (15), salons privés, matchs (zone/TNT/vent/
 * événements/bonus/morts validés serveur).
 *
 * Utilisé par deux adaptateurs :
 *   - server/index.js : Node + WebSocket (ws) pour le jeu en
 *     local/LAN/tunnel ;
 *   - cloudflare/worker.js : Worker + Durable Object pour un
 *     hébergement 100 % Cloudflare (aucune machine allumée requise).
 *
 * La classe Match (simulation d'une partie) vit dans ./core/match.js ;
 * les constantes et helpers partagés dans ./core/{constants,helpers}.js.
 * Ce fichier orchestre file, salons, connexions et boucle de tick.
 */

import { CONFIG } from '../src/config.js';
import {
  MAX_PLAYERS, TICK_MS, SNAPSHOT_MS, POS_TOLERANCE_PX, JUMP_ALLOWANCE_PX,
  JUMP_WINDOW_MS, DASH_ORIGIN_TOLERANCE, GRACE_MS,
} from './core/constants.js';
import {
  makeCode, clampName, hex, sanitizeToken, publicPlayer, rateLimited,
} from './core/helpers.js';
import { createMatch } from './core/match.js';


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


// Classe Match extraite dans ./core/match.js (comportement identique).
const Match = createMatch({
  sessions, sendTo, sendToMatch,
  allocMatchId: () => `m${nextMatchId++}`,
  endMatch,
});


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
        const code = makeCode(rooms);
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
        if (match) {
          const p = match.players.get(socket.id);
          if (p && p.alive) match.kill(p, 'left');
          // match:end doit partir avant de détacher la dernière session du
          // match, sinon sendToMatch ne trouve plus aucun destinataire. La
          // session courante est encore comptée par connectedHumans() : <= 1
          // signifie donc qu'elle était le dernier humain à partir.
          if (match.aliveCount() <= 1 || match.connectedHumans() <= 1) match.finish();
        }
        socket.data.matchId = null;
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

