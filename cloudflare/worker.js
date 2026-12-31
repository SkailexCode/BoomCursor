/**
 * BoomCursor — cloudflare/worker.js
 * -------------------------------------------------------------
 * Hébergement 100 % Cloudflare (plan gratuit) :
 *   - le Worker sert le front statique (`dist/`, via l'assets binding)
 *     et route `/ws` + `/health` vers un Durable Object singleton ;
 *   - le Durable Object `GameServer` héberge le cœur autoritaire du
 *     jeu (`server/game-core.js`, le même que le serveur Node local) :
 *     file publique, salons privés, matchs, événements et bonus.
 *
 * Aucune machine allumée requise, aucun domaine requis : l'URL
 * publique est du type `https://boomcursor.<compte>.workers.dev`.
 * Le code reste sur GitHub (repo + CI) ; Cloudflare ne fait
 * qu'exécuter le Worker. Déploiement : `npx wrangler login` puis
 * `npm run cf:deploy` (voir README, section Cloudflare).
 *
 * Note d'exploitation : les WebSocket sont acceptés classiquement
 * (pas d'hibernation) car la simulation avance en continu pendant
 * les parties ; entre les parties, aucun timer ne tourne et le
 * Durable Object ne coûte rien. Un redéploiement coupe les parties
 * en cours (état en mémoire, comme pour le serveur Node).
 */

import { createGameCore } from '../server/game-core.js';
import { handleAccountsRequest, verifySession, SESSION_COOKIE, parseCookies } from './accounts.js';
import { recordMatchStats } from './stats.js';
import {
  parseAllowedOrigins,
  isAllowedOrigin,
  securityHeaders,
  applySecurityHeaders,
  ipFromHeaders,
} from '../server/core/security.js';

// Le front peut être hébergé sur une autre origine (ex. GitHub Pages) :
// son appel cross-origin à `/health` exige ces en-têtes CORS pour que le
// navigateur accepte la réponse. Le WebSocket, lui, n'est pas soumis à
// CORS : aucun en-tête requis pour `/ws`, l'upgrade est accepté tel quel.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

export class GameServer {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.core = createGameCore({
      queueMaxWait: Number(env?.QUEUE_MAX_WAIT || 18000),
      recordStats: recordMatchStats,
    });
    this._timer = null;
  }

  _ensureTimer() {
    if (this._timer || this.core.sessions.size === 0) return;
    this._timer = setInterval(() => {
      this.core.tick();
      if (this.core.sessions.size === 0) this._stopTimer();
    }, 50);
  }

  _stopTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname.endsWith('/health')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      return Response.json(this.core.health(), {
        headers: {
          ...CORS_HEADERS,
          ...securityHeaders(parseAllowedOrigins(this.env?.ALLOWED_ORIGINS)),
        },
      });
    }
    if (!url.pathname.endsWith('/ws')) {
      return new Response('Not found', {
        status: 404,
        headers: {
          ...CORS_HEADERS,
          ...securityHeaders(parseAllowedOrigins(this.env?.ALLOWED_ORIGINS)),
        },
      });
    }
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('Upgrade required', { status: 426, headers: CORS_HEADERS });
    }

    if (
      !isAllowedOrigin(
        request.headers.get('Origin'),
        parseAllowedOrigins(this.env?.ALLOWED_ORIGINS),
      )
    ) {
      return new Response('Forbidden origin', { status: 403, headers: CORS_HEADERS });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const session = {
      id: crypto.randomUUID(),
      data: { matchId: null, room: null, _rl: {}, ip: ipFromHeaders(request.headers) },
      _closed: false,
      send(event, payload) {
        try {
          if (server.readyState === WebSocket.OPEN) {
            server.send(JSON.stringify({ event, payload: payload ?? null }));
          }
        } catch {
          /* socket fermée entre-temps */
        }
      },
    };
    // Lien compte Discord : cookie de session signé → accountId, pour
    // enregistrer les stats de partie à la fin du match (le cœur reste
    // transport-agnostique : il ne connaît pas D1, juste l'accountId).
    const cookieToken = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
    if (cookieToken) {
      const account = await verifySession(cookieToken, this.env?.SESSION_SECRET);
      if (account) session.data.accountId = account.sub;
    }
    this.core.connect(session);
    this._ensureTimer();

    server.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg && typeof msg.event === 'string') {
          this.core.message(session, msg.event, msg.payload);
        }
      } catch {
        /* message illisible : ignoré */
      }
    });

    const onClose = () => {
      if (session._closed) return;
      session._closed = true;
      this.core.disconnect(session);
      if (this.core.sessions.size === 0) this._stopTimer();
    };
    server.addEventListener('close', onClose);
    server.addEventListener('error', onClose);

    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Les comptes sont same-origin avec les assets du Worker. Sans binding
    // D1 + secrets Discord, cette route répond simplement « non configuré ».
    const accountResponse = await handleAccountsRequest(request, env);
    const allowedOrigins = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
    if (accountResponse) return applySecurityHeaders(accountResponse, allowedOrigins);
    if (url.pathname.endsWith('/ws') || url.pathname.endsWith('/health')) {
      const stub = env.GAME.get(env.GAME.idFromName('global'));
      return stub.fetch(request);
    }
    if (env.ASSETS) return applySecurityHeaders(await env.ASSETS.fetch(request), allowedOrigins);
    return applySecurityHeaders(new Response('Not found', { status: 404 }), allowedOrigins);
  },
};
