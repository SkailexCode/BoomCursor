/**
 * BoomCursor — server/index.js
 * -------------------------------------------------------------
 * Serveur Node.js (adaptateur local/LAN du cœur autoritaire) :
 *   - sert le jeu en statique (dev, ou build `dist` en prod),
 *   - WebSocket JSON sur `/ws` vers `server/game-core.js` (même cœur
 *     que le Durable Object Cloudflare de `cloudflare/worker.js`).
 *
 * Démarrage :  npm install && npm run build && npm start
 * Variables :  PORT (3000) · STATIC_DIR (`dist` en prod, racine en dev)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createGameCore } from './game-core.js';
import {
  WS_MAX_PAYLOAD_BYTES,
  parseAllowedOrigins,
  isAllowedOrigin,
  securityHeaders,
  ipFromNodeRequest,
} from './core/security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_STATIC_DIR = fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? 'dist' : '.';
const STATIC_DIR = path.resolve(ROOT, process.env.STATIC_DIR || DEFAULT_STATIC_DIR);
const PORT = Number(process.env.PORT || 3000);
/* Durcissement : origines WS autorisées (ALLOWED_ORIGINS, virgules),
   en-têtes de sécurité, IP réelle seulement derrière un proxy de confiance. */
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
const SECURITY_HEADERS = securityHeaders(ALLOWED_ORIGINS);
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';
const logger = {
  info(...args) {
    if (process.env.LOG_FORMAT === 'json') {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'info',
          msg: args.map(String).join(' '),
        }),
      );
    } else {
      console.log(`[${new Date().toISOString()}]`, ...args);
    }
  },
};

/** Places dans une partie. */
const MAX_PLAYERS = 15;
/** Attente maximale en file avant que le serveur ne complète avec des bots. */
const QUEUE_MAX_WAIT = Number(process.env.QUEUE_MAX_WAIT || 18000);
/* (La validation positions/dashs vit dans server/game-core.js.) */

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

/* Cache mémoire des statiques (données + gzip), invalidé par mtime :
   en production les fichiers ne changent qu'au déploiement, le gzip
   n'est donc calculé qu'une fois par version de fichier. */
const staticCache = new Map();

/** Cache HTTP : bundle hashé immutable, assets 1 jour, HTML revalidé. */
function cacheControlFor(filePath, ext) {
  if (ext === '.html') return 'no-cache, no-store, must-revalidate';
  const base = filePath.split('/').pop();
  if (/^index-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(base))
    return 'public, max-age=31536000, immutable';
  if (filePath.startsWith('/assets/')) return 'public, max-age=86400';
  return 'public, max-age=60';
}

const core = createGameCore({
  queueMaxWait: Number(process.env.QUEUE_MAX_WAIT || 18000),
  logger,
});
setInterval(() => core.tick(), 50);

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...SECURITY_HEADERS,
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', ...corsHeaders });
    res.end(JSON.stringify(core.health()));
    return;
  }

  if (url.pathname === '/metrics') {
    // Format texte Prometheus (scraping / observabilité).
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...SECURITY_HEADERS,
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders).end();
      return;
    }
    const text = core.metricsText?.() || '';
    res.writeHead(200, {
      'content-type': 'text/plain; version=0.0.4; charset=utf-8',
      ...corsHeaders,
    });
    res.end(text);
    return;
  }

  const staticCors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'x-content-type-options': 'nosniff',
    ...SECURITY_HEADERS,
    'referrer-policy': 'no-referrer',
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...staticCors, 'cache-control': 'no-store' }).end();
    return;
  }

  let filePath = decodeURIComponent(url.pathname);
  if (filePath === '/' || filePath === '') filePath = '/index.html';

  // Fichiers cachés (.git, .env, …) : jamais servis, même en mode dev
  // (STATIC_DIR = racine du dépôt). Réponse 404 = aucune information.
  if (filePath.split('/').some((seg) => seg.startsWith('.') && seg !== '.' && seg !== '..')) {
    res.writeHead(404, { ...staticCors, 'cache-control': 'no-store' }).end('Not found');
    return;
  }

  const abs = path.resolve(STATIC_DIR, `.${path.normalize(filePath)}`);
  // Le séparateur évite le contournement par préfixe voisin (/app vs /app2).
  if (!(abs === STATIC_DIR || abs.startsWith(STATIC_DIR + path.sep))) {
    res.writeHead(403, staticCors).end('Forbidden');
    return;
  }

  const ext = path.extname(abs).toLowerCase();
  const respondNotFound = () => {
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
  };

  const serveEntry = (entry) => {
    const headers = {
      ...staticCors,
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': cacheControlFor(filePath, ext),
    };
    if (req.method === 'HEAD') {
      res.writeHead(200, headers).end();
      return;
    }
    const compressible = ['.html', '.js', '.mjs', '.css', '.json', '.svg'].includes(ext);
    if (compressible && /(?:^|,)\s*gzip\b/.test(req.headers['accept-encoding'] || '')) {
      if (entry.gz) {
        res
          .writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'Accept-Encoding' })
          .end(entry.gz);
        return;
      }
      zlib.gzip(entry.data, (gzErr, gz) => {
        if (gzErr) {
          res.writeHead(200, headers).end(entry.data);
          return;
        }
        entry.gz = gz;
        res
          .writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'Accept-Encoding' })
          .end(gz);
      });
      return;
    }
    res.writeHead(200, headers).end(entry.data);
  };

  fs.stat(abs, (statErr, st) => {
    if (statErr) {
      respondNotFound();
      return;
    }
    const cached = staticCache.get(abs);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      serveEntry(cached);
      return;
    }
    fs.readFile(abs, (err, data) => {
      if (err) {
        respondNotFound();
        return;
      }
      if (staticCache.size > 64) staticCache.clear();
      const entry = { mtimeMs: st.mtimeMs, size: st.size, data, gz: null };
      staticCache.set(abs, entry);
      serveEntry(entry);
    });
  });
});

/* ------------------------------------------------------------------ */
/* Cœur de jeu + transport WebSocket natif (`/ws`, JSON)              */
/* ------------------------------------------------------------------ */

const wss = new WebSocketServer({
  noServer: true,
  // Les messages du jeu sont minuscules : 64 Kio borne largement les abus.
  maxPayload: WS_MAX_PAYLOAD_BYTES,
  verifyClient: (info, cb) => {
    if (isAllowedOrigin(info.origin, ALLOWED_ORIGINS)) cb(true);
    else cb(false, 403, 'Origin not allowed');
  },
});
server.on('upgrade', (req, socket, head) => {
  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
  } catch {
    /* pathname par défaut */
  }
  if (pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  const session = {
    id: crypto.randomUUID(),
    data: { matchId: null, room: null, _rl: {}, ip: ipFromNodeRequest(req, TRUST_PROXY) },
    send(event, payload) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ event, payload: payload ?? null }));
    },
    // Payload déjà sérialisé (broadcasts du cœur : une seule stringification)
    sendRaw(raw) {
      if (ws.readyState === 1) ws.send(raw);
    },
  };
  core.connect(session);
  let closed = false;
  const onClose = () => {
    if (closed) return;
    closed = true;
    core.disconnect(session);
  };
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(String(data));
      if (msg && typeof msg.event === 'string') core.message(session, msg.event, msg.payload);
    } catch {
      /* message illisible : ignoré */
    }
  });
  ws.on('close', onClose);
  ws.on('error', onClose);
});

/* ------------------------------------------------------------------ */
/* Démarrage                                                          */
/* ------------------------------------------------------------------ */

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[shutdown] signal ${signal} reçu, fermeture propre…`);
  const force = setTimeout(() => process.exit(0), 5000);
  force.unref?.();
  for (const client of wss.clients) {
    try {
      client.close(1001, 'server shutdown');
    } catch {
      /* socket déjà fermée */
    }
  }
  wss.close(() => {
    server.closeIdleConnections?.();
    server.close(() => {
      clearTimeout(force);
      process.exit(0);
    });
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, '0.0.0.0', () => {
  logger.info(`BoomCursor — serveur prêt sur http://0.0.0.0:${PORT}`);
  logger.info(`  statique : ${STATIC_DIR}`);
  logger.info(`  file publique : ${MAX_PLAYERS} joueurs · attente max ${QUEUE_MAX_WAIT} ms`);
});
