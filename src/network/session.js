/**
 * BoomCursor — network/session.js
 * -------------------------------------------------------------
 * Couche réseau abstraite, prête à brancher un serveur WebSocket
 * (voir `server/index.js`, basé sur `ws`).
 *
 * Protocole (JSON) :
 *   → { t:'join',   room, name, color, trail }
 *   ← { t:'welcome', id, room, players:[…], seed }
 *   ← { t:'players', players:[{id,name,color,trail,alive}] }
 *   → { t:'state',  x, y, alive, cause }        (≈20 Hz)
 *   ← { t:'state',  id, x, y, alive, cause }    (relayé aux autres)
 *   → { t:'start',  seed }                       (hôte)
 *   ← { t:'start',  seed }
 *   → { t:'ping' } / ← { t:'pong' }
 *   ← { t:'error',  message }
 *
 * Le serveur est un simple relais autoritatif sur l'appartenance aux
 * salons : la simulation des dangers reste locale et déterministe
 * (même graine = même arène), ce qui limite la bande passante à la
 * position des curseurs.
 */

import { CONFIG } from '../config.js';

export class NetSession {
  constructor({ url = CONFIG.network.url, room, profile = {}, handlers = {} }) {
    this.url = url;
    this.room = (room || '').toUpperCase();
    this.profile = profile;
    this.handlers = handlers;
    this.ws = null;
    this.id = null;
    this.connected = false;
    this.players = [];
    this.retry = 0;
    this.closedByUser = false;
    this._sendAcc = 0;
    this._pingAcc = 0;
  }

  get available() {
    return !!this.url;
  }

  connect() {
    if (!this.available || typeof WebSocket === 'undefined') {
      this.handlers.onOffline?.();
      return;
    }
    try {
      this.ws = new WebSocket(this.url);
    } catch {
      this.handlers.onOffline?.();
      return;
    }

    this.ws.onopen = () => {
      this.connected = true;
      this.retry = 0;
      this.#send({
        t: 'join',
        room: this.room,
        name: this.profile.pseudo || 'Curseur',
        color: this.profile.color || '#e8590c',
        trail: this.profile.trail || 'fade',
      });
      this.handlers.onOpen?.();
    };

    this.ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (msg.t) {
        case 'welcome':
          this.id = msg.id;
          this.players = msg.players || [];
          this.handlers.onWelcome?.(msg);
          break;
        case 'players':
          this.players = msg.players || [];
          this.handlers.onPlayers?.(this.players);
          break;
        case 'state':
          this.handlers.onState?.(msg);
          break;
        case 'start':
          this.handlers.onStart?.(msg);
          break;
        case 'error':
          this.handlers.onError?.(msg.message);
          break;
        default:
          break;
      }
    };

    this.ws.onclose = () => {
      this.connected = false;
      this.handlers.onClose?.();
      if (!this.closedByUser && this.retry < 4) {
        this.retry++;
        setTimeout(() => this.connect(), 800 * this.retry);
      }
    };

    this.ws.onerror = () => {
      this.handlers.onOffline?.();
    };
  }

  #send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  /**
   * Appelé à chaque frame : throttle l'envoi de notre curseur
   * et le heartbeat.
   */
  tick(dt, player) {
    if (!this.connected) return;
    this._sendAcc += dt;
    this._pingAcc += dt;

    const interval = 1 / (CONFIG.network.sendRate || 20);
    if (this._sendAcc >= interval && player) {
      this._sendAcc = 0;
      this.#send({
        t: 'state',
        x: Math.round(player.pos.x * 10) / 10,
        y: Math.round(player.pos.y * 10) / 10,
        alive: player.alive,
        cause: player.deathCause,
      });
    }

    if (this._pingAcc >= (CONFIG.network.pingRate || 1)) {
      this._pingAcc = 0;
      this.#send({ t: 'ping' });
    }
  }

  startGame(seed) {
    this.#send({ t: 'start', seed });
  }

  close() {
    this.closedByUser = true;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* noop */
      }
    }
    this.connected = false;
  }
}

/**
 * Session locale : utilisée quand aucun serveur n'est configuré.
 * Le salon existe côté client (code + lien), la partie se joue
 * contre des bots. Interface identique à NetSession → le jour où
 * tu déploies `server/`, il suffit de renseigner CONFIG.network.url.
 */
export class LocalSession {
  constructor({ room }) {
    this.room = room;
    this.available = false;
    this.connected = false;
    this.players = [];
    this.id = 'you';
  }

  connect() {
    this.connected = false;
  }

  tick() {}

  startGame() {}

  close() {}
}

export function createSession(opts) {
  return CONFIG.network.url ? new NetSession(opts) : new LocalSession(opts);
}
