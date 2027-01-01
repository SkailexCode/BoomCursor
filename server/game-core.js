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
import { MAX_PLAYERS, TICK_MS, GRACE_MS } from './core/constants.js';
import {
  makeCode,
  clampName,
  hex,
  sanitizeToken,
  publicPlayer,
  rateLimited,
  normalizeRoomCode,
  ROOM_CODE_LENGTH,
  sanitizeRoomOptions,
} from './core/helpers.js';
import { createMatch } from './core/match.js';

export function createGameCore(options = {}) {
  const QUEUE_MAX_WAIT = Number(options.queueMaxWait ?? 18000) || 18000;
  const logger = options.logger ?? console;
  // Callback optionnel d'enregistrement des stats de partie (adaptateur
  // Cloudflare/D1). Aucune base côté Node : le jeu reste jouable sans.
  const recordStats = typeof options.recordStats === 'function' ? options.recordStats : null;
  const log = (...args) => {
    if (typeof logger.info === 'function') logger.info(...args);
    else if (typeof logger.log === 'function') logger.log(...args);
  };
  const startedAt = Date.now();

  /** Sessions de transport : Map<id, session>. */
  const sessions = new Map();
  /** File d'attente publique : [{ socketId, profile, joinedAt }] */
  const queue = [];
  /** Salons privés : Map<code, { code, hostId, members: Map<id, profile>, match }> */
  const rooms = new Map();
  /** Parties en cours : Map<matchId, Match> */
  const matches = new Map();
  const runningMatches = new Set();
  /**
   * Store de persistance des parties (P3 item 11). Map<matchId, state>
   * où `state` est l'objet produit par `Match.persist()`. En mémoire :
   * permet de reprendre une partie interrompue (redémarrage du serveur
   * ou perte de la connexion). La sauvegarde est périodique (tick).
   */
  const snapshots = new Map();
  let nextMatchId = 1;
  let lastTickMs = null;
  let persistAccumMs = 0;
  let clockMs = Date.now();
  const nowDate = () => clockMs;

  /* Observabilité : compteurs exposés par health() (file/salons/matchs
     + ces compteurs suffisent à repérer spam et tentatives de triche). */
  const metrics = {
    connections: 0,
    disconnects: 0,
    messages: 0,
    rateLimited: 0,
    ipRateLimited: 0,
    roomsCreated: 0,
    matchesStarted: 0,
    matchesPersisted: 0,
    securityEvents: {},
  };
  function securityEvent(kind) {
    metrics.securityEvents[kind] = (metrics.securityEvents[kind] || 0) + 1;
  }

  /** Même limite que helpers.rateLimited, mais comptée dans les métriques. */
  function countedRateLimited(socket, key, max, windowMs) {
    if (rateLimited(socket, key, max, windowMs)) {
      metrics.rateLimited++;
      return true;
    }
    return false;
  }

  /* Rate-limit par IP, en complément du par-socket : tourner les sockets
     ne réinitialise plus le quota pour les actions sensibles (file,
     création/jonction de salon). Sans IP fournie par le transport
     (tests), repli sur l'id de session = comportement par-socket actuel. */
  const ipHits = new Map();
  function ipRateLimited(socket, key, max, windowMs) {
    const ip = socket.data?.ip || socket.id;
    const now = Date.now();
    let byKey = ipHits.get(ip);
    if (!byKey) {
      byKey = new Map();
      ipHits.set(ip, byKey);
    }
    const recent = (byKey.get(key) || []).filter((ts) => now - ts < windowMs);
    recent.push(now);
    byKey.set(key, recent);
    if (recent.length > max) {
      metrics.ipRateLimited++;
      return true;
    }
    return false;
  }
  function pruneIpHits(nowMs) {
    for (const [ip, byKey] of [...ipHits]) {
      for (const [key, stamps] of [...byKey]) {
        const recent = stamps.filter((ts) => nowMs - ts < 60000);
        if (recent.length) byKey.set(key, recent);
        else byKey.delete(key);
      }
      if (!byKey.size) ipHits.delete(ip);
    }
  }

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

  /* ---------------------------------------------------------------- */
  /* Partie (simulation autoritaire, transport agnostique)            */
  /* ---------------------------------------------------------------- */

  // Classe Match extraite dans ./core/match.js (comportement identique).
  const Match = createMatch({
    sessions,
    sendTo,
    sendToMatch,
    allocMatchId: () => `m${nextMatchId++}`,
    onSecurityEvent: securityEvent,
    endMatch,
  });

  function endMatch(match) {
    // Stats de partie (si un enregistreur est fourni) : fire-and-forget,
    // une erreur de base ne doit jamais casser le nettoyage du match.
    if (recordStats) {
      try {
        const ranking = typeof match.ranking === 'function' ? match.ranking() : [];
        const result = recordStats({
          mode: match.mode,
          code: match.code,
          duration: match.time,
          ranking,
          sessions,
        });
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        /* enregistrement ignoré */
      }
    }
    matches.delete(match.id);
    runningMatches.delete(match);
    snapshots.delete(match.id);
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
    metrics.matchesStarted++;
    matches.set(match.id, match);

    for (const id of socketIds) {
      const sess = sessions.get(id);
      if (!sess) continue;
      sess.data.matchId = match.id;
    }
    sendToMatch(match.id, 'match:start', matchStartPayload(match));
    log(
      `[match ${match.id}] ${match.mode} · ${socketIds.length} joueur(s) réel(s) · ${match.players.size} curseurs`,
    );
  }

  /**
   * Sauvegarde la state d'un match en cours dans le store (P3 item 11).
   * Appelé périodiquement par tick() ; le snapshot est réécrasé à chaque
   * sauvegarde pour refléter l'état le plus récent.
   */
  function saveMatch(match) {
    try {
      snapshots.set(match.id, match.persist());
      metrics.matchesPersisted++;
    } catch (err) {
      log(`[persist] échec sauvegarde match ${match.id} : ${err?.message || err}`);
    }
  }

  /**
   * Reprend un match interrompu à partir de son dernier snapshot.
   * Recrée un Match, restaure son état et le relance dans runningMatches.
   * Les sessions humaines ne sont pas reconstituées (le joueur doit se
   * reconnecter) : seuls les bots et l'état de simulation sont restaurés.
   * @returns {object|null} le Match restauré, ou null si introuvable.
   */
  function restoreMatch(matchId) {
    const state = snapshots.get(matchId);
    if (!state) return null;
    const match = new Match(state.mode, state.code, state.options);
    match.restore(state);
    // Pas de start() : l'état restauré est complet (start() ferait un
    // reset et écraserait la simulation en cours). Les bots sont déjà
    // reconstitués avec leurs bodies et leurs brains par restore().
    runningMatches.add(match);
    matches.set(match.id, match);
    log(
      `[match ${match.id}] reprise depuis snapshot · ${match.players.size} curseur(s) · t=${match.time.toFixed(1)}s`,
    );
    return match;
  }

  /** Snapshots disponibles (id + métadonnées), pour inspection/admin. */
  function listSnapshots() {
    return [...snapshots.entries()].map(([id, s]) => ({
      id,
      mode: s.mode,
      code: s.code,
      time: Math.round(s.time * 10) / 10,
      players: s.players.length,
    }));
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
    launchMatch(
      match,
      entries.map((e) => e.socketId),
    );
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
          options: room.options,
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
    metrics.connections++;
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
    metrics.disconnects++;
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
    metrics.messages++;
    const socket = session;
    switch (event) {
      case '__ping':
        session.send('__pong', {});
        return;

      /* ---------------- file publique ---------------- */

      case 'queue:join': {
        const profile = payload || {};
        if (countedRateLimited(socket, 'queue', 6, 60000)) return;
        if (ipRateLimited(socket, 'queue', 30, 60000)) return;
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
        if (countedRateLimited(socket, 'room:create', 8, 60000)) return;
        if (ipRateLimited(socket, 'room:create', 20, 60000)) return;
        if (socket.data.matchId) {
          socket.send('room:error', {
            message: 'Quitte ta partie en cours avant de créer un salon.',
          });
          return;
        }
        leaveQueue(socket.id);
        if (socket.data.room) leaveRoom(socket, true);
        const code = makeCode(rooms);
        const room = {
          code,
          hostId: socket.id,
          members: new Map(),
          match: null,
          options: sanitizeRoomOptions(payload?.options),
        };
        rooms.set(code, room);
        metrics.roomsCreated++;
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
        log(`[room ${code}] créé par ${socket.id}`);
        return;
      }

      case 'room:join': {
        const { code, profile } = payload || {};
        if (countedRateLimited(socket, 'room:join', 20, 60000)) return;
        // L'espace des codes (31^6) + cette limite IP rendent l'énumération impraticable.
        if (ipRateLimited(socket, 'room:join', 120, 60000)) return;
        if (socket.data.matchId) {
          socket.send('room:error', {
            message: 'Quitte ta partie en cours avant de rejoindre un salon.',
          });
          return;
        }
        const clean = normalizeRoomCode(code);
        if (clean.length < ROOM_CODE_LENGTH) {
          socket.send('room:error', { message: `Code à ${ROOM_CODE_LENGTH} caractères requis.` });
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
        if (room.members.size >= (room.options?.maxPlayers ?? MAX_PLAYERS)) {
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
        log(`[room ${clean}] ${socket.id} a rejoint (${room.members.size})`);
        return;
      }

      case 'room:rejoin': {
        const { code, token, profile } = payload || {};
        if (countedRateLimited(socket, 'rejoin', 10, 60000)) return;
        if (ipRateLimited(socket, 'rejoin', 30, 60000)) return;
        if (socket.data.matchId) return;
        const clean = normalizeRoomCode(code);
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
          socket.send('room:error', {
            message: 'Session expirée : impossible de retrouver ta place.',
          });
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
        log(`[room ${clean}] session retrouvée ${socket.id}`);
        return;
      }

      case 'room:leave':
        leaveRoom(socket);
        return;

      case 'room:start': {
        if (countedRateLimited(socket, 'room:start', 6, 60000)) return;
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
        const isTeams = room.options?.mode === 'teams';
        const match = new Match(isTeams ? 'teams' : 'private', room.code, room.options);
        for (const id of ids) match.addClient(id, room.members.get(id));
        match.fillWithBots(Math.max(0, Math.min(room.options?.maxPlayers ?? 8, 8) - ids.length));
        room.match = match;
        launchMatch(match, ids);
        sendRoom(room);
        return;
      }

      /* ---------------- partie ---------------- */

      case 'pos': {
        if (countedRateLimited(socket, 'pos', 90, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.setPosition(socket.id, Number(payload?.x), Number(payload?.y));
        return;
      }

      case 'dash': {
        if (countedRateLimited(socket, 'dash', 8, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleDash(socket.id, payload || {});
        return;
      }

      case 'charge-start': {
        if (countedRateLimited(socket, 'charge-start', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleChargeStart(socket.id);
        return;
      }

      case 'mine': {
        if (countedRateLimited(socket, 'mine', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleMine(socket.id);
        return;
      }

      case 'vortex': {
        if (countedRateLimited(socket, 'vortex', 6, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleVortex(socket.id, payload || {});
        return;
      }

      case 'slowmo': {
        if (countedRateLimited(socket, 'slowmo', 2, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleSlowmo(socket.id);
        return;
      }

      case 'grab-start': {
        if (countedRateLimited(socket, 'grab-start', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleGrabStart(socket.id);
        return;
      }

      case 'grab-throw': {
        if (countedRateLimited(socket, 'grab-throw', 4, 1000)) return;
        const match = matches.get(socket.data.matchId);
        if (!match) return;
        match.handleGrabThrow(socket.id, payload || {});
        return;
      }

      case 'reaction': {
        if (countedRateLimited(socket, 'reaction', 3, 1000)) return;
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
        socket.send('queue:state', {
          count: queue.length,
          need: MAX_PLAYERS,
          wait: QUEUE_MAX_WAIT,
          you: false,
        });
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
    pruneIpHits(nowMs);

    // Sauvegarde périodique des matches en cours (P3 item 11 — persistance).
    if (runningMatches.size) {
      persistAccumMs += dt;
      if (persistAccumMs >= 2) {
        persistAccumMs = 0;
        for (const match of runningMatches) saveMatch(match);
      }
    }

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
      uptimeMs: Date.now() - startedAt,
      metrics: { ...metrics, securityEvents: { ...metrics.securityEvents } },
    };
  }

  /**
   * Métriques en format texte Prometheus (pour scraping / observabilité).
   * Toutes les valeurs sont des compteurs ou des gauges simples.
   */
  function metricsText() {
    const uptimeSec = Math.floor((Date.now() - startedAt) / 1000);
    const lines = [];
    const gauge = (name, value, help) => {
      if (help) lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} gauge`);
      lines.push(`${name} ${value}`);
    };
    const counter = (name, value, help) => {
      if (help) lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} counter`);
      lines.push(`${name} ${value}`);
    };

    gauge('boomcursor_uptime_seconds', uptimeSec, 'Serveur uptime en secondes');
    gauge('boomcursor_queue_players', queue.length, "Joueurs en file d'attente");
    gauge('boomcursor_rooms_active', rooms.size, 'Salons actifs');
    gauge('boomcursor_matches_active', matches.size, 'Matchs en cours');
    gauge('boomcursor_matches_persisted', snapshots.size, 'Matchs persistés (en cours)');
    gauge('boomcursor_sessions_connected', sessions.size, 'Sessions WebSocket connectées');

    counter('boomcursor_connections_total', metrics.connections, 'Connexions WebSocket totales');
    counter('boomcursor_disconnects_total', metrics.disconnects, 'Déconnexions WebSocket totales');
    counter('boomcursor_messages_total', metrics.messages, 'Messages WebSocket reçus');
    counter(
      'boomcursor_rate_limited_total',
      metrics.rateLimited,
      'Messages refusés (rate-limit par socket)',
    );
    counter(
      'boomcursor_ip_rate_limited_total',
      metrics.ipRateLimited,
      'Actions refusées (rate-limit par IP)',
    );
    counter('boomcursor_rooms_created_total', metrics.roomsCreated, 'Salons créés');
    counter('boomcursor_matches_started_total', metrics.matchesStarted, 'Matchs démarrés');

    for (const [kind, count] of Object.entries(metrics.securityEvents)) {
      counter(
        `boomcursor_security_${sanitizeMetricKey(kind)}_total`,
        count,
        `Événements sécurité : ${kind}`,
      );
    }
    return lines.join('\n') + '\n';
  }

  /** Normalise une clé métrique (sécurité) en identifiant Prometheus valide. */
  function sanitizeMetricKey(key) {
    return String(key || 'unknown').replace(/[^a-zA-Z0-9_]/g, '_');
  }

  return {
    connect,
    message,
    disconnect,
    tick,
    health,
    metricsText,
    sessions,
    TICK_MS,
    saveMatch,
    restoreMatch,
    listSnapshots,
  };
}
