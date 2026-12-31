/**
 * BoomCursor — network/net.js
 * -------------------------------------------------------------
 * Client WebSocket natif : file d'attente publique (15 joueurs) et
 * salons privés. Transport WebSocket natif (JSON {event, payload}) :
 * le même protocole est servi par le Node local et le Durable Object.
 * Le serveur est autoritatif sur la zone, les TNT,
 * le vent, les événements d'arène, les bonus et les éliminations ;
 * on lui envoie seulement la position et les dashs de notre curseur
 * (positions et cooldowns sont validés côté serveur).
 *
 * Résolution de l'URL du serveur (dans l'ordre) :
 *   1. paramètre d'URL `?server=https://…` (http/https uniquement)
 *   2. variable de build `VITE_GAME_SERVER_URL`
 *   3. `CONFIG.network.url`
 *   4. origine courante (`window.location.origin`)
 */

import { CONFIG } from '../config.js';

const HEALTH_TIMEOUT_MS = 5000;
const ACTION_TIMEOUT_MS = 8000;

export function sanitizeServerUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return { url: '', invalid: false };
  try {
    const parsed = new URL(value);
    // http/https/ws/wss acceptés ; la représentation interne est en
    // http(s) (le passage en ws/wss se fait au moment de la connexion).
    const schemeMap = { 'http:': 'http:', 'https:': 'https:', 'ws:': 'http:', 'wss:': 'https:' };
    const httpScheme = schemeMap[parsed.protocol];
    if (!httpScheme) return { url: '', invalid: true };
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return { url: `${httpScheme}//${parsed.host}${cleanPath}`, invalid: false };
  } catch {
    return { url: '', invalid: true };
  }
}

function resolveServerConfig() {
  if (typeof window !== 'undefined') {
    try {
      const param = new URL(window.location.href).searchParams.get('server');
      if (param && param.trim()) {
        const res = sanitizeServerUrl(param);
        return {
          url: res.url,
          invalid: res.invalid,
          explicit: true,
          source: 'param',
        };
      }
    } catch {
      /* noop */
    }
  }

  let envUrl = '';
  try {
    envUrl =
      (typeof import.meta !== 'undefined' &&
        import.meta.env &&
        import.meta.env.VITE_GAME_SERVER_URL) ||
      '';
  } catch {
    envUrl = '';
  }
  if (envUrl) {
    const res = sanitizeServerUrl(envUrl);
    if (res.url) return { url: res.url, invalid: false, explicit: false, source: 'env' };
    if (res.invalid) return { url: '', invalid: true, explicit: false, source: 'env' };
  }

  if (CONFIG.network.url) {
    const res = sanitizeServerUrl(CONFIG.network.url);
    return { url: res.url, invalid: res.invalid, explicit: false, source: 'config' };
  }

  if (typeof window !== 'undefined' && /^https?:/.test(window.location.protocol)) {
    try {
      const derivedOrigin = new URL(window.location.href).origin;
      if (derivedOrigin && derivedOrigin !== 'null') {
        return { url: derivedOrigin, invalid: false, explicit: false, source: 'origin' };
      }
    } catch {
      if (window.location.origin && window.location.origin !== 'null') {
        return { url: window.location.origin, invalid: false, explicit: false, source: 'origin' };
      }
    }
  }

  return { url: '', invalid: false, explicit: false, source: 'none' };
}

function isCrossOriginUrl(targetUrl) {
  if (!targetUrl || typeof window === 'undefined') return false;
  try {
    if (!window.origin || window.origin === 'null') return true;
    return new URL(targetUrl).origin !== window.origin;
  } catch {
    return true;
  }
}

/**
 * Transport WebSocket natif, API minimale compatible avec l'ancien
 * client WebSocket natif utilisé par `Net` : `on/off/emit/close`, `id`,
 * `connected`, événements `connect` / `disconnect` / `connect_error`.
 * Reconnexion automatique avec backoff, heartbeat applicatif
 * (`__ping`/`__pong`, ignorés par la couche Net), envoi mis en file
 * tant que le socket n'est pas ouvert.
 */
export function toWsUrl(httpUrl) {
  const u = new URL(httpUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  const cleanPath = u.pathname.replace(/\/+$/, '');
  // Ne pas doubler `/ws` si l'URL configurée le contient déjà
  // (ex. variable bakée en `wss://…/ws`).
  u.pathname = cleanPath.endsWith('/ws') ? cleanPath : `${cleanPath}/ws`;
  u.search = '';
  u.hash = '';
  return u.toString();
}

class NativeSocket {
  constructor(url) {
    this.id = null;
    this.connected = false;
    this._handlers = new Map();
    this._outbox = [];
    this._intentional = false;
    this._retry = null;
    this._heartbeat = null;
    this._backoff = 600;
    this._ws = null;
    this._connect(toWsUrl(url), url);
  }

  on(event, cb) {
    const arr = this._handlers.get(event) || [];
    arr.push(cb);
    this._handlers.set(event, arr);
    return this;
  }

  off(event, cb) {
    if (!cb) this._handlers.delete(event);
    else
      this._handlers.set(
        event,
        (this._handlers.get(event) || []).filter((f) => f !== cb),
      );
    return this;
  }

  _fire(event, ...args) {
    for (const cb of [...(this._handlers.get(event) || [])]) cb(...args);
  }

  emit(event, payload) {
    const frame = JSON.stringify({ event, payload: payload ?? null });
    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
      this._ws.send(frame);
    } else if (!this._intentional) {
      this._outbox.push(frame);
      if (this._outbox.length > 100) this._outbox.shift();
    }
  }

  close() {
    this._intentional = true;
    this.connected = false;
    this._stopHeartbeat();
    if (this._retry) {
      clearTimeout(this._retry);
      this._retry = null;
    }
    try {
      this._ws?.close();
    } catch {
      /* déjà fermé */
    }
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this._sendPing();
    this._heartbeat = setInterval(() => this._sendPing(), 5000);
  }

  _sendPing() {
    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
      this._pingAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this._ws.send(JSON.stringify({ event: '__ping', payload: null }));
    }
  }

  _stopHeartbeat() {
    if (this._heartbeat) {
      clearInterval(this._heartbeat);
      this._heartbeat = null;
    }
  }

  _scheduleReconnect(httpUrl) {
    if (this._intentional || this._retry) return;
    const delay = this._backoff;
    this._backoff = Math.min(3500, Math.round(this._backoff * 1.6));
    this._retry = setTimeout(() => {
      this._retry = null;
      if (!this._intentional) this._connect(toWsUrl(httpUrl), httpUrl);
    }, delay);
  }

  _connect(wsUrl, httpUrl) {
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      this._fire('connect_error', err);
      this._scheduleReconnect(httpUrl);
      return;
    }
    this._ws = ws;
    let failed = false;

    ws.addEventListener('open', () => {
      if (this._ws !== ws || this._intentional) return;
      this.connected = true;
      this._backoff = 600;
      const queued = this._outbox.splice(0, this._outbox.length);
      for (const frame of queued) ws.send(frame);
      this._startHeartbeat();
      this._fire('connect');
    });

    ws.addEventListener('message', (ev) => {
      if (this._ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!msg || typeof msg.event !== 'string') return;
      if (msg.event === '__id') {
        this.id = msg.payload?.id || null;
        return;
      }
      if (msg.event === '__pong') {
        if (this._pingAt) {
          const dt =
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - this._pingAt;
          this._pingAt = 0;
          if (dt > 0 && dt < 30000) this._fire('ping', Math.max(1, Math.round(dt)));
        }
        return;
      }
      this._fire(msg.event, msg.payload);
    });

    const onFail = (err) => {
      if (failed || this._ws !== ws || this._intentional) return;
      failed = true;
      const wasConnected = this.connected;
      this.connected = false;
      this._stopHeartbeat();
      if (wasConnected) {
        this._fire('disconnect', 'transport close');
      } else {
        this._fire('connect_error', err instanceof Error ? err : new Error('WebSocket error'));
        if (!this._intentional) this._fire('disconnect', 'io server disconnect');
      }
      this._scheduleReconnect(httpUrl);
    };

    ws.addEventListener('error', () => onFail(new Error('WebSocket error')));
    ws.addEventListener('close', () => {
      if (this.connected || !failed) onFail(new Error('WebSocket closed'));
    });
  }
}

export class Net {
  constructor({ handlers = {} } = {}) {
    this.handlers = handlers;
    const resolved = resolveServerConfig();
    this.url = resolved.url;
    this.urlInvalid = resolved.invalid;
    this.explicitServer = resolved.explicit;
    this.urlSource = resolved.source;
    this.isCrossOrigin = isCrossOriginUrl(this.url);

    this.socket = null;
    this.connected = false;
    this.loading = false;
    this.queue = { count: 0, need: CONFIG.network.maxPlayers || 15, you: false, since: 0 };
    this.room = null;
    this.roomOptions = null;
    this.roomState = null;
    this.profile = null;
    this.pendingAction = null; // null | 'create' | 'join' | 'start'
    this._pendingTimer = null;
    this._posAcc = 0;
    this._lastSent = { x: 0, y: 0 };
    this._pending = [];
    this.pingMs = null; // dernier RTT mesuré (ms) via __ping/__pong
    this.inMatch = false; // vrai entre match:start et match:end (reconnexion)

    this.status = {
      status: this.urlInvalid ? 'offline' : this.url ? 'idle' : 'offline',
      reason: this.urlInvalid ? 'invalid-url' : this.url ? null : 'no-server',
      detail: this.urlInvalid
        ? "L'adresse du serveur (?server=) est invalide : utilise http:// ou https://."
        : this.url
          ? ''
          : 'Aucun serveur de jeu détecté pour cette page.',
      url: this.url,
      latencyMs: null,
      isCrossOrigin: this.isCrossOrigin,
      source: this.urlSource,
    };
  }

  get available() {
    return !!this.url && !this.urlInvalid;
  }

  #setStatus(patch) {
    this.status = {
      ...this.status,
      ...patch,
      url: this.url,
      isCrossOrigin: this.isCrossOrigin,
      source: this.urlSource,
    };
    this.handlers.onStatus?.(this.status);
  }

  #setPending(action) {
    if (this._pendingTimer) {
      clearTimeout(this._pendingTimer);
      this._pendingTimer = null;
    }
    this.pendingAction = action;
    this.handlers.onRoomPending?.(action);
    if (action) {
      this._pendingTimer = setTimeout(() => {
        if (this.pendingAction !== action) return;
        this.pendingAction = null;
        this._pendingTimer = null;
        this._pending.length = 0;
        this.handlers.onRoomPending?.(null);
        this.handlers.onRoomError?.('Le serveur ne répond pas. Vérifie la connexion et réessaie.');
      }, ACTION_TIMEOUT_MS);
    }
  }

  /* ---------------- session de reconnexion (salon privé) ---------------- */

  #getSession() {
    try {
      return JSON.parse(localStorage.getItem('boomcursor.session.v1') || '{}') || {};
    } catch {
      return {};
    }
  }

  #saveSession(patch) {
    try {
      const next = { ...this.#getSession(), ...patch };
      localStorage.setItem('boomcursor.session.v1', JSON.stringify(next));
      return next;
    } catch {
      return {};
    }
  }

  /** Token de session stable par navigateur (anti-doublon + reconnexion). */
  sessionToken() {
    let { token } = this.#getSession();
    if (!token) {
      token =
        (typeof crypto !== 'undefined' && crypto.randomUUID && crypto.randomUUID()) ||
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      this.#saveSession({ token });
    }
    return token;
  }

  #profileWithToken(profile) {
    return { ...(profile || this.profile || {}), token: this.sessionToken() };
  }

  /** Vérifie qu'un vrai serveur BoomCursor répond sur `/health`. */
  async probeHealth() {
    if (!this.available) {
      this.#setStatus({
        status: 'offline',
        reason: this.urlInvalid ? 'invalid-url' : 'no-server',
        detail: this.urlInvalid
          ? "L'adresse du serveur (?server=) est invalide : utilise http:// ou https://."
          : 'Aucun serveur de jeu configuré.',
        latencyMs: null,
      });
      return false;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS) : null;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      const res = await fetch(`${this.url}/health`, {
        cache: 'no-store',
        credentials: this.isCrossOrigin ? 'omit' : 'same-origin',
        signal: controller?.signal,
      });
      if (timer) clearTimeout(timer);

      const latencyMs = Math.max(
        1,
        Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt,
        ),
      );
      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      if (!res.ok) {
        if (res.status === 404 && !this.isCrossOrigin) {
          this.#setStatus({
            status: 'offline',
            reason: 'static-host',
            detail:
              "Hébergeur statique détecté (ex. GitHub Pages) : le serveur WebSocket natif n'est pas actif à cette adresse.",
            latencyMs: null,
          });
        } else {
          this.#setStatus({
            status: 'offline',
            reason: 'http-error',
            detail: `Le serveur a répondu HTTP ${res.status} sur /health.`,
            latencyMs: null,
          });
        }
        return false;
      }

      const rawText = await res.text();
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }

      if (!data || data.ok !== true) {
        const looksHtml =
          contentType.includes('text/html') || /^\s*<!doctype|^\s*<html/i.test(rawText);
        this.#setStatus({
          status: 'offline',
          reason: looksHtml ? 'static-host' : 'http-error',
          detail: looksHtml
            ? "Hébergeur statique détecté (ex. GitHub Pages) : cette page renvoie du HTML au lieu d'un serveur WebSocket natif."
            : 'Réponse /health inattendue : ce serveur ne semble pas être BoomCursor.',
          latencyMs: null,
        });
        return false;
      }

      this.status.latencyMs = latencyMs;
      return true;
    } catch (err) {
      if (timer) clearTimeout(timer);
      const aborted = err && err.name === 'AbortError';
      this.#setStatus({
        status: 'offline',
        reason: aborted ? 'timeout' : 'unreachable',
        detail: aborted
          ? 'Délai dépassé : le serveur met trop de temps à répondre.'
          : 'Impossible de joindre le serveur de jeu (hors ligne, bloqué ou CORS refusé).',
        latencyMs: null,
      });
      return false;
    }
  }

  /** Vérifie qu'un serveur répond, puis ouvre la connexion WebSocket natif. */
  async connect(profile, { force = false } = {}) {
    if (profile) this.profile = profile;
    if (!this.available) {
      this.#setStatus({
        status: 'offline',
        reason: this.urlInvalid ? 'invalid-url' : 'no-server',
        detail: this.urlInvalid
          ? "L'adresse du serveur (?server=) est invalide : utilise http:// ou https://."
          : 'Aucun serveur de jeu configuré.',
        latencyMs: null,
      });
      this.handlers.onOffline?.(this.status);
      return false;
    }
    if (!force && (this.loading || this.connected)) return this.connected;

    if (force && this.socket) {
      this.socket.close();
      this.socket = null;
      this.connected = false;
    }

    this.loading = true;
    this.#setStatus({
      status: 'connecting',
      reason: null,
      detail: 'Vérification du serveur de jeu…',
    });

    const alive = await this.probeHealth();
    this.loading = false;
    if (!alive) {
      this.handlers.onOffline?.(this.status);
      return false;
    }

    this.#open();
    return true;
  }

  /** Relance manuellement le test serveur et la connexion. */
  retry(profile) {
    return this.connect(profile || this.profile, { force: true });
  }

  #open() {
    if (this.socket) this.socket.close();
    this.#setStatus({
      status: 'connecting',
      reason: null,
      detail: 'Ouverture de la liaison temps réel…',
    });

    const socket = new NativeSocket(this.url);
    this.socket = socket;

    let failures = 0;
    socket.on('connect', () => {
      if (this.socket !== socket) return;
      failures = 0;
      this.connected = true;
      this.#setStatus({
        status: 'online',
        reason: null,
        detail: 'Serveur de jeu prêt.',
      });
      this.handlers.onOpen?.();

      const queued = this._pending.splice(0, this._pending.length);
      for (const fn of queued) fn();
      if (this.queue.you) socket.emit('queue:join', this.profile);
      else if (this.room) {
        const sess = this.#getSession();
        if (sess.token && sess.room === this.room) {
          // Reconnexion rapide : retrouver sa place (lobby ou partie)
          socket.emit('room:rejoin', { code: this.room, token: sess.token, profile: this.profile });
        } else if (!queued.length) {
          socket.emit('room:join', {
            code: this.room,
            profile: this.#profileWithToken(this.profile),
          });
        }
      }
    });

    socket.on('disconnect', (reason) => {
      if (this.socket !== socket) return;
      this.connected = false;
      this.queue.you = false;
      if (this.pendingAction) this.#setPending(null);
      if (this.room || this.inMatch) {
        this.handlers.onReconnecting?.({
          graceMs: CONFIG.network.graceMs || 15000,
          room: this.room,
          inMatch: this.inMatch,
        });
      }

      if (reason === 'io client disconnect') {
        this.#setStatus({
          status: 'offline',
          reason: 'unreachable',
          detail: 'Connexion fermée.',
        });
      } else {
        this.#setStatus({
          status: 'connecting',
          reason: 'socket-error',
          detail: 'Connexion interrompue, reconnexion…',
        });
      }
      this.handlers.onClose?.(reason);
    });

    socket.on('connect_error', (err) => {
      if (this.socket !== socket) return;
      failures += 1;
      const msg = err?.message ? ` (${err.message})` : '';
      this.#setStatus({
        status: 'offline',
        reason: 'socket-error',
        detail: `Connexion temps réel refusée${msg}.`,
        latencyMs: null,
      });
      this.handlers.onOffline?.(this.status);
      if (!this.connected && failures >= 3 && this.socket === socket) {
        this._pending.length = 0;
        if (this.pendingAction) this.#setPending(null);
        socket.close();
        this.socket = null;
        this.handlers.onRoomError?.(`Impossible d'établir la connexion au serveur${msg}.`);
      }
    });

    socket.on('queue:count', (payload) => {
      const count = Number(payload?.count) || 0;
      if (!this.queue.you) this.queue.count = count;
      this.handlers.onQueue?.({
        ...this.queue,
        count: this.queue.count,
        need: payload?.need || 15,
        wait: Number(payload?.wait) || 18000,
      });
    });

    socket.on('queue:state', (payload) => {
      this.queue = {
        count: Number(payload?.count) || 0,
        need: Number(payload?.need) || 15,
        wait: Number(payload?.wait) || 18000,
        you: !!payload?.you,
        since: Number(payload?.since) || 0,
      };
      this.handlers.onQueue?.(this.queue);
    });

    socket.on('room:state', (payload) => {
      this.room = payload?.code || this.room;
      if (payload?.code) this.#saveSession({ room: payload.code });
      this.roomState = payload || null;
      if (this.pendingAction) this.#setPending(null);
      this.handlers.onRoom?.(payload);
    });

    socket.on('room:error', (payload) => {
      if (this.pendingAction === 'join') this.room = null;
      if (!this.roomState) this.room = null;
      if (this.pendingAction) this.#setPending(null);
      this.handlers.onRoomError?.(payload?.message || 'Erreur salon');
    });

    socket.on('match:start', (payload) => {
      if (this.pendingAction) this.#setPending(null);
      this.inMatch = true;
      this.queue = { ...this.queue, you: false };
      this._lastSent = { x: NaN, y: NaN };
      this.handlers.onMatchStart?.(payload);
    });

    socket.on('ping', (ms) => {
      this.pingMs = ms;
      this.handlers.onPing?.(ms);
    });

    socket.on('room:rejoined', (payload) => {
      this.handlers.onReconnected?.(payload);
    });

    socket.on('match:bump', (payload) => this.handlers.onBump?.(payload));

    socket.on('match:snap', (payload) => this.handlers.onSnapshot?.(payload));
    socket.on('match:booms', (payload) => this.handlers.onBooms?.(payload));
    socket.on('match:wind', (payload) => this.handlers.onWind?.(payload));
    socket.on('match:dash', (payload) => this.handlers.onDash?.(payload));
    socket.on('match:pushed', (payload) => this.handlers.onPushed?.(payload));
    socket.on('match:pickup', (payload) => this.handlers.onPickup?.(payload));
    socket.on('match:pickup-spawn', (payload) => this.handlers.onPickupSpawn?.(payload));
    socket.on('match:shield-break', (payload) => this.handlers.onShieldBreak?.(payload));
    socket.on('match:mine', (payload) => this.handlers.onMine?.(payload));
    socket.on('match:mine-boom', (payload) => this.handlers.onMineBoom?.(payload));
    socket.on('match:graze', (payload) => this.handlers.onGraze?.(payload));
    socket.on('match:event', (payload) => this.handlers.onArenaEvent?.(payload));
    socket.on('match:slowmo', (payload) => this.handlers.onSlowmo?.(payload));
    socket.on('match:tnt-grab', (payload) => this.handlers.onTntGrab?.(payload));
    socket.on('match:reaction', (payload) => this.handlers.onReaction?.(payload));
    socket.on('match:dead', (payload) => this.handlers.onDead?.(payload));
    socket.on('match:you-dead', (payload) => this.handlers.onYouDead?.(payload));
    socket.on('match:end', (payload) => {
      this.inMatch = false;
      this.handlers.onMatchEnd?.(payload);
    });
  }

  /* ---------------- lien d'invitation ---------------- */

  buildInviteUrl(code) {
    const clean = String(code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, CONFIG.network.roomCodeLength);
    // Le lien doit rester jouable quand la page (ex. GitHub Pages) et le
    // serveur de jeu (ex. VPS/Render) sont sur des origines différentes :
    // dès que l'URL du serveur est distante (paramètre, env de build ou
    // config), on la propage aux amis via `?server=`. Même origine que la
    // page (un seul process Node) : rien à ajouter.
    const needsServerParam = !!this.url && (this.isCrossOrigin || this.explicitServer);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', clean);
      if (needsServerParam) {
        url.searchParams.set('server', this.url);
      }
      return url.toString();
    } catch {
      return needsServerParam
        ? `room=${clean}&server=${encodeURIComponent(this.url)}`
        : `room=${clean}`;
    }
  }

  /* ---------------- file publique ---------------- */

  joinQueue(profile) {
    this.profile = profile || this.profile;
    this.queue.you = true;
    this.handlers.onQueue?.(this.queue);
    if (!this.connected) {
      this.connect(this.profile).then((ok) => {
        if (!ok) {
          this.queue.you = false;
          this.handlers.onOffline?.(this.status);
          this.handlers.onQueue?.(this.queue);
        }
      });
      return;
    }
    this.socket.emit('queue:join', this.profile);
  }

  leaveQueue() {
    this.queue.you = false;
    this.handlers.onQueue?.(this.queue);
    this.socket?.emit('queue:leave');
  }

  toggleQueue(profile) {
    if (this.queue.you) this.leaveQueue();
    else this.joinQueue(profile);
  }

  /* ---------------- salons privés ---------------- */

  createRoom(profile, options) {
    if (this.pendingAction) return;
    this.profile = profile || this.profile;
    this.roomOptions = options || null;
    this.#setPending('create');
    this.ensure(() =>
      this.socket.emit('room:create', {
        ...this.#profileWithToken(this.profile),
        options: this.roomOptions,
      }),
    );
  }

  joinRoom(code, profile) {
    if (this.pendingAction) return;
    this.profile = profile || this.profile;
    const clean = String(code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, CONFIG.network.roomCodeLength);
    if (clean.length < CONFIG.network.roomCodeLength) {
      this.handlers.onRoomError?.(`Code à ${CONFIG.network.roomCodeLength} caractères`);
      return;
    }
    this.room = clean;
    this.#setPending('join');
    this.ensure(() =>
      this.socket.emit('room:join', { code: clean, profile: this.#profileWithToken(this.profile) }),
    );
  }

  leaveRoom() {
    if (this.pendingAction) this.#setPending(null);
    this.socket?.emit('room:leave');
    this.#saveSession({ room: null });
    this.room = null;
    this.roomState = null;
    this.handlers.onRoom?.(null);
  }

  startRoom() {
    if (!this.connected || !this.socket?.connected) {
      this.handlers.onRoomError?.('Connexion au serveur perdue. Clique sur Réessayer.');
      return;
    }
    if (this.pendingAction) return;
    this.#setPending('start');
    this.socket.emit('room:start');
  }

  /* ---------------- partie ---------------- */

  tick(dt, player) {
    if (!this.connected || !player) return;
    this._posAcc += dt;
    if (this._posAcc < 1 / (CONFIG.network.sendRate || 20)) return;
    this._posAcc = 0;
    const x = Math.round(player.pos.x);
    const y = Math.round(player.pos.y);
    if (x === this._lastSent.x && y === this._lastSent.y) return;
    this._lastSent = { x, y };
    this.socket.emit('pos', { x, y });
  }

  sendDash(x, y, dx, dy, chargeMs = 0) {
    if (!this.connected) return;
    this.socket.emit('dash', {
      x: Math.round(x),
      y: Math.round(y),
      dx,
      dy,
      chargeMs: Math.round(chargeMs) || 0,
    });
  }

  /** Début de charge d'impulsion : le serveur mesure la durée. */
  sendChargeStart() {
    if (!this.connected) return;
    this.socket.emit('charge-start');
  }

  /** Demande de pose de mine (position + cooldown validés serveur). */
  sendMine() {
    if (!this.connected) return;
    this.socket.emit('mine');
  }

  /** Canalisation du vortex (on/off), bornée côté serveur. */
  sendVortex(on) {
    if (!this.connected) return;
    this.socket.emit('vortex', { on: !!on });
  }

  /** Activation du bonus Slow Motion (stock arbitré serveur). */
  sendSlowmo() {
    if (!this.connected) return;
    this.socket.emit('slowmo');
  }

  /** Saisie de dynamite : le serveur vérifie portée et exclusivité. */
  sendGrabStart(id) {
    if (!this.connected) return;
    this.socket.emit('grab-start', { id });
  }

  /** Lancer de dynamite : vélocité clampée côté serveur. */
  sendGrabThrow(id, vx, vy) {
    if (!this.connected) return;
    this.socket.emit('grab-throw', { id, vx: Math.round(vx) || 0, vy: Math.round(vy) || 0 });
  }

  /** Réaction spectateur (whitelist + cooldown serveur). */
  sendReaction(emoji) {
    if (!this.connected) return;
    this.socket.emit('reaction', { emoji });
  }

  leaveMatch() {
    this.inMatch = false;
    this.socket?.emit('leave-match');
  }

  ensure(fn) {
    if (this.connected && this.socket?.connected) {
      fn();
      return;
    }
    this._pending.push(fn);
    if (this.socket && !this.connected) {
      return;
    }
    this.connect(this.profile).then((ok) => {
      if (!ok) {
        this._pending.length = 0;
        this.room = null;
        this.roomState = null;
        if (this.pendingAction) this.#setPending(null);
        this.handlers.onRoomError?.(
          this.status.detail ||
            'Serveur de jeu injoignable : les salons privés ne sont pas disponibles.',
        );
      }
    });
  }

  get id() {
    return this.socket?.id || null;
  }

  disconnect() {
    if (this.pendingAction) this.#setPending(null);
    this.leaveMatch();
    this.socket?.close();
    this.socket = null;
    this.connected = false;
  }
}
