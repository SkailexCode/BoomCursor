/**
 * BoomCursor — network/net.js
 * -------------------------------------------------------------
 * Client Socket.io : file d'attente publique (15 joueurs) et
 * salons privés. Le serveur est autoritatif sur la zone, les TNT,
 * le vent et les éliminations ; on lui envoie seulement la position
 * de notre curseur.
 *
 * Événements serveur → client :
 *   queue:count  { count, need }
 *   queue:state  { count, need, you, since }
 *   room:state   { code, hostId, you, started, players:[…] }
 *   room:error   { message }
 *   match:start  { matchId, seed, mode, code, total, players:[…] }
 *   match:snap   { t, zone, wind, tnt, p }
 *   match:dead   { id, name, cause, rank, time }
 *   match:you-dead { cause, rank }
 *   match:end    { ranking, duration }
 *
 * Événements client → serveur :
 *   queue:join / queue:leave
 *   room:create / room:join / room:leave / room:start
 *   pos {x,y} · leave-match
 */

import { io } from 'socket.io-client';
import { CONFIG } from '../config.js';

const baseUrl = () => {
  if (CONFIG.network.url) return CONFIG.network.url.replace(/\/$/, '');
  if (typeof window !== 'undefined' && /^https?:/.test(window.location.protocol)) {
    return window.location.origin;
  }
  return '';
};

export class Net {
  constructor({ handlers = {} } = {}) {
    this.handlers = handlers;
    this.url = baseUrl();
    this.socket = null;
    this.connected = false;
    this.loading = false;
    this.queue = { count: 0, need: 15, you: false, since: 0 };
    this.room = null;
    this.roomState = null;
    this.profile = null;
    this._posAcc = 0;
    this._lastSent = { x: 0, y: 0 };
    this._pending = [];
  }

  get available() {
    return !!this.url;
  }

  /** Vérifie qu'un serveur répond, puis ouvre la connexion. */
  async connect(profile) {
    this.profile = profile;
    if (!this.available || this.loading || this.connected) return this.connected;
    this.loading = true;
    let alive = false;
    try {
      const res = await fetch(`${this.url}/health`, { cache: 'no-store' });
      // Un hébergeur statique peut répondre 200 avec index.html (repli SPA) :
      // seul un vrai serveur de jeu renvoie { ok: true }.
      const data = res.ok ? await res.json() : null;
      alive = !!data && data.ok === true;
    } catch {
      alive = false;
    }
    this.loading = false;
    if (!alive) {
      this.handlers.onOffline?.();
      return false;
    }
    this.#open();
    return true;
  }

  #open() {
    if (this.socket) this.socket.close();
    const socket = io(this.url, {
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionDelayMax: 3500,
      timeout: 7000,
    });
    this.socket = socket;

    let failures = 0;
    socket.on('connect', () => {
      failures = 0;
      this.connected = true;
      this.handlers.onOpen?.();
      // Vide les actions en attente (création / jonction de salon, etc.)
      const queued = this._pending.splice(0, this._pending.length);
      for (const fn of queued) fn();
      if (this.queue.you) socket.emit('queue:join', this.profile);
      else if (this.room && !queued.length) {
        socket.emit('room:join', { code: this.room, profile: this.profile });
      }
    });

    socket.on('disconnect', () => {
      this.connected = false;
      this.queue.you = false;
      this.handlers.onClose?.();
    });

    socket.on('connect_error', () => {
      this.handlers.onOffline?.();
      failures += 1;
      if (!this.connected && failures >= 4 && this.socket === socket) {
        this._pending.length = 0;
        socket.close();
        this.socket = null;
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
      this.roomState = payload || null;
      this.handlers.onRoom?.(payload);
    });

    socket.on('room:error', (payload) => {
      this.room = null;
      this.roomState = null;
      this.handlers.onRoomError?.(payload?.message || 'Erreur salon');
    });

    socket.on('match:start', (payload) => {
      this.queue = { ...this.queue, you: false };
      this._lastSent = { x: NaN, y: NaN };
      this.handlers.onMatchStart?.(payload);
    });

    socket.on('match:snap', (payload) => this.handlers.onSnapshot?.(payload));

    socket.on('match:booms', (payload) => this.handlers.onBooms?.(payload));

    socket.on('match:wind', (payload) => this.handlers.onWind?.(payload));

    socket.on('match:dash', (payload) => this.handlers.onDash?.(payload));

    socket.on('match:pushed', (payload) => this.handlers.onPushed?.(payload));

    socket.on('match:dead', (payload) => this.handlers.onDead?.(payload));

    socket.on('match:you-dead', (payload) => this.handlers.onYouDead?.(payload));

    socket.on('match:end', (payload) => this.handlers.onMatchEnd?.(payload));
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
          this.handlers.onOffline?.();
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

  createRoom(profile) {
    this.profile = profile || this.profile;
    this.ensure(() => this.socket.emit('room:create', this.profile));
  }

  joinRoom(code, profile) {
    this.profile = profile || this.profile;
    const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (clean.length < 4) {
      this.handlers.onRoomError?.('Code à 4 caractères');
      return;
    }
    this.room = clean;
    this.ensure(() => this.socket.emit('room:join', { code: clean, profile: this.profile }));
  }

  leaveRoom() {
    this.socket?.emit('room:leave');
    this.room = null;
    this.roomState = null;
    this.handlers.onRoom?.(null);
  }

  startRoom() {
    this.socket?.emit('room:start');
  }

  /* ---------------- partie ---------------- */

  /** Envoi throttlé de la position (20 Hz). */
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

  /** Signale un dash / onde de choc au serveur. */
  sendDash(x, y, dx, dy) {
    if (!this.connected) return;
    this.socket.emit('dash', { x: Math.round(x), y: Math.round(y), dx, dy });
  }

  leaveMatch() {
    this.socket?.emit('leave-match');
  }

  ensure(fn) {
    if (this.connected && this.socket?.connected) {
      fn();
      return;
    }
    this._pending.push(fn);
    if (this.socket && !this.connected) {
      // Déjà en train de se connecter : le handler 'connect' exécutera _pending.
      return;
    }
    this.connect(this.profile).then((ok) => {
      if (!ok) {
        this._pending.length = 0;
        this.room = null;
        this.roomState = null;
        this.handlers.onRoomError?.('Serveur de jeu injoignable : les salons ne sont pas disponibles');
      }
    });
  }

  get id() {
    return this.socket?.id || null;
  }

  disconnect() {
    this.leaveMatch();
    this.socket?.close();
    this.socket = null;
    this.connected = false;
  }
}
