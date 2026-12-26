/**
 * BoomCursor — server/index.js
 * -------------------------------------------------------------
 * Serveur Node minimaliste (aucun framework web) :
 *   - sert les fichiers statiques du jeu (donc le client peut être
 *     hébergé sur Render / un VPS avec ce même process),
 *   - gère les salons privés en WebSocket (paquet `ws`).
 *
 * Le serveur est un relais autoritatif sur *les salons* :
 * il diffuse les positions des curseurs et l'ordre de démarrage.
 * La simulation des dangers (zone, TNT, vent) est déterministe et
 * locale : tous les clients partagent la même graine ⇒ même arène,
 * avec une bande passante réduite au strict nécessaire.
 *
 * Démarrage : `npm install && npm run server`
 * Variables : PORT (défaut 8080)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = process.env.PORT || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }

  let filePath = decodeURIComponent(url.pathname);
  if (filePath === '/' || filePath === '') filePath = '/index.html';

  const abs = path.join(ROOT, path.normalize(filePath));
  // Anti path-traversal
  if (!abs.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  fs.readFile(abs, (err, data) => {
    if (err) {
      // SPA fallback
      fs.readFile(path.join(ROOT, 'index.html'), (e2, html) => {
        if (e2) {
          res.writeHead(404).end('Not found');
          return;
        }
        res.writeHead(200, { 'content-type': MIME['.html'] });
        res.end(html);
      });
      return;
    }
    const ext = path.extname(abs).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  });
});

/* ------------------------------------------------------------------ */
/* Salons                                                             */
/* ------------------------------------------------------------------ */

/**
 * rooms: Map<code, {
 *   code, hostId, started, seed,
 *   players: Map<id, {id, name, color, trail, x, y, alive, cause, ws}>
 * }>
 */
const rooms = new Map();
const MAX_PLAYERS = 12;
let nextPlayerId = 1;

const roomCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
};

const send = (ws, payload) => {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
};

const broadcast = (room, payload, exceptId = null) => {
  for (const p of room.players.values()) {
    if (p.id === exceptId) continue;
    send(p.ws, payload);
  }
};

const publicPlayers = (room) =>
  [...room.players.values()].map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    trail: p.trail,
    alive: p.alive,
  }));

const leaveRoom = (ws) => {
  const room = rooms.get(ws.roomCode);
  if (!room) return;
  room.players.delete(ws.playerId);
  broadcast(room, { t: 'players', players: publicPlayers(room) });

  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  // Transfert d'hôte
  if (room.hostId === ws.playerId) {
    room.hostId = [...room.players.keys()][0];
    broadcast(room, { t: 'host', id: room.hostId });
  }
};

/* ------------------------------------------------------------------ */
/* WebSocket                                                          */
/* ------------------------------------------------------------------ */

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.t) {
      /* -------- entrée dans un salon (créé au besoin) -------- */
      case 'join': {
        const code = String(msg.room || '').toUpperCase().slice(0, 5) || roomCode();
        let room = rooms.get(code);
        if (!room) {
          room = { code, hostId: null, started: false, seed: null, players: new Map() };
          rooms.set(code, room);
        }
        if (room.players.size >= MAX_PLAYERS) {
          send(ws, { t: 'error', message: 'Salon complet' });
          return;
        }

        const id = `p${nextPlayerId++}`;
        ws.playerId = id;
        ws.roomCode = code;

        room.players.set(id, {
          id,
          name: String(msg.name || 'Curseur').slice(0, 12),
          color: msg.color || '#e8590c',
          trail: msg.trail || 'fade',
          x: 0,
          y: 0,
          alive: true,
          cause: null,
          ws,
        });
        if (!room.hostId) room.hostId = id;

        send(ws, {
          t: 'welcome',
          id,
          room: code,
          hostId: room.hostId,
          seed: room.seed,
          players: publicPlayers(room),
        });
        broadcast(room, { t: 'players', players: publicPlayers(room) }, id);
        console.log(`[room ${code}] ${id} a rejoint (${room.players.size} joueurs)`);
        break;
      }

      /* -------- position du curseur (relais) -------- */
      case 'state': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        const p = room.players.get(ws.playerId);
        if (!p) return;
        p.x = Number(msg.x) || 0;
        p.y = Number(msg.y) || 0;
        p.alive = msg.alive !== false;
        p.cause = msg.cause || null;
        broadcast(room, { t: 'state', id: p.id, x: p.x, y: p.y, alive: p.alive, cause: p.cause }, p.id);
        break;
      }

      /* -------- démarrage (hôte) : même graine pour tous -------- */
      case 'start': {
        const room = rooms.get(ws.roomCode);
        if (!room || room.hostId !== ws.playerId) return;
        room.started = true;
        room.seed = Number(msg.seed) >>> 0;
        broadcast(room, { t: 'start', seed: room.seed });
        break;
      }

      case 'ping':
        send(ws, { t: 'pong' });
        break;

      default:
        break;
    }
  });

  ws.on('close', () => leaveRoom(ws));
  ws.on('error', () => leaveRoom(ws));
});

/* Nettoyage des connexions mortes */
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      leaveRoom(ws);
      return ws.terminate();
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* noop */
    }
  });
}, 30000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`BoomCursor server prêt sur http://0.0.0.0:${PORT} (ws: /ws)`);
});
