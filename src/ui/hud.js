/**
 * BoomCursor — ui/hud.js
 * -------------------------------------------------------------
 * HUD de partie. Règle d'or : lisible en un dixième de seconde.
 *   gauche  → joueurs restants, zone, frôlements
 *   centre  → chrono + bandeau « prochain événement » avec barre de tension
 *   droite  → vent, son, pause
 *   droite bas → killfeed compact
 *
 * Aucune écriture DOM inutile : on compare avant d'écrire (le HUD est
 * appelé à chaque frame).
 */

import { CONFIG } from '../config.js';
import { clamp, formatTime } from '../utils/math.js';
import { iconMarkup } from './icons.js';

const ICON_BY_EVENT = {
  rain: 'bomb',
  gust: 'wind',
  rush: 'zone',
  mega: 'bomb',
};

export class HUD {
  constructor(root = document) {
    this.root = root;
    this.el = {
      players: root.getElementById('hud-players'),
      timer: root.getElementById('hud-timer'),
      zone: root.getElementById('hud-zone'),
      near: root.getElementById('hud-near'),
      nearValue: root.getElementById('hud-near-value'),
      wind: root.getElementById('hud-wind'),
      windArrow: root.querySelector('#hud-wind .wind-arrow'),
      mute: root.getElementById('btn-mute'),
      pause: root.getElementById('btn-pause'),
      vignette: root.getElementById('danger-vignette'),
      eventLabel: root.getElementById('hud-event-label'),
      eventFill: root.getElementById('hud-event-fill'),
      eventIco: root.getElementById('hud-event-ico'),
      eventStrip: root.getElementById('hud-event'),
      killfeed: root.getElementById('killfeed'),
      spectator: root.getElementById('spectator-bar'),
      ping: root.getElementById('hud-ping'),
      pingValue: root.getElementById('hud-ping-value'),
      slowmo: root.getElementById('hud-slowmo'),
      slowmoFill: root.getElementById('hud-slowmo-fill'),
      specFollowed: root.getElementById('spec-followed'),
    };
    this.onSlowmo = null; // bout HUD Slow Motion → activé par main.js
    this.el.slowmo?.addEventListener('click', () => this.onSlowmo?.());
    this._last = {
      players: '',
      timer: '',
      zone: '',
      windy: null,
      danger: -1,
      near: '',
      combo: -1,
      event: '',
      tension: -1,
    };
    this.windAngle = 0;
    this.feeds = [];
  }

  update(game, settings) {
    if (!game || !game.human) return;

    /* --- bonus Slow Motion : badge stock + jauge durée restante --- */
    if (this.el.slowmo) {
      const stock = !!game.human.slowmoStock;
      const left = typeof game.slowmoLeftSec === 'function' ? game.slowmoLeftSec() : 0;
      const active = left > 0;
      const show = stock || active;
      if (this.el.slowmo.hidden === show) this.el.slowmo.hidden = !show;
      this.el.slowmo.classList.toggle('is-active', active);
      this.el.slowmo.classList.toggle('has-stock', stock && !active);
      if (this.el.slowmoFill && active) {
        const pct = clamp(
          (left / Math.max(0.1, (CONFIG.slowmo?.durationMs || 4000) / 1000)) * 100,
          0,
          100,
        );
        this.el.slowmoFill.style.width = `${pct.toFixed(1)}%`;
      }
    }

    /* joueurs restants */
    const total = game.players.length;
    const alive = game.aliveCount;
    const pTxt = `${alive}/${total}`;
    if (pTxt !== this._last.players) {
      this.el.players.textContent = pTxt;
      this._last.players = pTxt;
    }

    /* chrono */
    const tTxt = formatTime(game.elapsed);
    if (tTxt !== this._last.timer) {
      this.el.timer.textContent = tTxt;
      this._last.timer = tTxt;
    }

    /* progression de la zone */
    const zTxt = `${Math.round(clamp(game.zone.progress, 0, 1) * 100)}%`;
    if (zTxt !== this._last.zone) {
      this.el.zone.textContent = zTxt;
      this._last.zone = zTxt;
    }

    /* frôlements + combo */
    if (this.el.nearValue) {
      const txt = String(game.nearMisses);
      if (txt !== this._last.near) {
        this.el.nearValue.textContent = txt;
        this._last.near = txt;
        this.el.near?.classList.toggle('is-hot', game.nearMisses > 0);
      }
      const combo = game.combo > 1 ? game.combo : 0;
      if (combo !== this._last.combo) {
        this._last.combo = combo;
        this.el.near?.classList.toggle('is-combo', combo > 0);
        this.el.nearValue.dataset.combo = combo > 1 ? `×${combo}` : '';
      }
    }

    /* vent */
    const windy = game.wind.active && game.wind.intensity > 0.05;
    if (windy !== this._last.windy) {
      this.el.wind?.classList.toggle('is-windy', windy);
      this._last.windy = windy;
    }
    if (windy && this.el.windArrow) {
      const angle = Math.atan2(game.wind.dirY, game.wind.dirX) * (180 / Math.PI);
      this.windAngle += (((angle - this.windAngle + 540) % 360) - 180) * 0.25;
      this.el.windArrow.style.transform = `rotate(${this.windAngle}deg)`;
      const bars = this.el.wind.querySelectorAll('i');
      const intensity = game.wind.intensity;
      bars.forEach((b, i) => {
        b.style.opacity = intensity > (i + 0.35) / 3 ? '1' : '0.25';
      });
    }

    /* bandeau d'événement : actif, sinon prochain annoncé */
    this.#updateEventStrip(game);

    /* vignette de danger périphérique */
    if (this.el.vignette) {
      const edge = game.zone.edgeDistance(game.human.pos.x, game.human.pos.y);
      const danger = game.human.alive ? clamp(1 - edge / 130, 0, 1) : 0;
      if (Math.abs(danger - this._last.danger) > 0.02) {
        this.el.vignette.style.opacity = String(danger * 0.9);
        this._last.danger = danger;
      }
    }

    /* bouton muet */
    if (this.el.mute) {
      const muted = !!settings?.muted;
      this.el.mute.classList.toggle('is-off', muted);
      this.el.mute.setAttribute('aria-label', muted ? 'Activer le son' : 'Couper le son');
    }
  }

  #updateEventStrip(game) {
    const dir = game.director;
    if (!this.el.eventLabel || !this.el.eventFill || !dir) return;

    const active = dir.active;
    const upcoming = dir.upcoming;
    const label = active ? active.label : upcoming?.label || 'Événement';
    const iconName = ICON_BY_EVENT[active ? active.id : upcoming?.id] || 'info';

    if (label !== this._last.event) {
      this.el.eventLabel.textContent = label;
      if (this.el.eventIco) this.el.eventIco.innerHTML = iconMarkup(iconName);
      this.el.eventStrip?.classList.toggle('is-active', !!active);
      this._last.event = label;
    }

    // Barre : progression de l'événement actif, sinon charge avant le suivant.
    const ratio = active
      ? clamp(1 - active.remaining / Math.max(0.001, active.duration), 0, 1)
      : clamp(1 - dir.nextIn / Math.max(0.001, dir.interval), 0, 1);

    if (Math.abs(ratio - this._last.tension) > 0.01) {
      this.el.eventFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      this._last.tension = ratio;
      this.el.eventStrip?.classList.toggle('is-hot', !active && ratio > 0.72);
    }
  }

  /* ------------------------------------------------------------ */
  /* Killfeed                                                     */
  /* ------------------------------------------------------------ */

  /**
   * Ajoute une ligne au killfeed.
   * @param {{victim:string, cause:string, killerName?:string|null, killerIsHuman?:boolean, isHuman?:boolean}} d
   */
  pushKill(d) {
    if (!this.el.killfeed) return;

    const row = document.createElement('div');
    row.className = 'kf-row';

    const name = document.createElement('span');
    name.className = 'kf-name';
    name.textContent = d.isHuman ? 'Toi' : d.name || d.victim || '???';
    if (d.isHuman) name.classList.add('is-self');

    row.appendChild(name);

    if (d.killed && d.killerName) {
      const by = document.createElement('span');
      by.className = 'kf-by';
      by.textContent = `poussé par ${d.killerIsHuman ? 'Toi' : d.killerName}`;
      if (d.killerIsHuman) by.classList.add('is-self');
      row.appendChild(by);
      row.classList.add('is-push');
    } else if (d.cause === 'zone') {
      const arrow = document.createElement('span');
      arrow.className = 'kf-arrow';
      arrow.textContent = '→';
      const tail = document.createElement('span');
      tail.className = 'kf-tail';
      tail.textContent = 'hors zone';
      row.appendChild(arrow);
      row.appendChild(tail);
    } else if (d.cause === 'laser') {
      const arrow = document.createElement('span');
      arrow.className = 'kf-arrow';
      arrow.textContent = '→';
      const tail = document.createElement('span');
      tail.className = 'kf-tail';
      tail.textContent = 'laser';
      row.appendChild(arrow);
      row.appendChild(tail);
      row.classList.add('is-laser');
    } else if (d.cause === 'mine') {
      const arrow = document.createElement('span');
      arrow.className = 'kf-arrow';
      arrow.textContent = '→';
      const tail = document.createElement('span');
      tail.className = 'kf-tail';
      tail.textContent = d.killerName
        ? `mine de ${d.killerIsHuman ? 'Toi' : d.killerName}`
        : 'mine';
      row.appendChild(arrow);
      row.appendChild(tail);
      row.classList.add('is-mine');
    } else {
      const arrow = document.createElement('span');
      arrow.className = 'kf-arrow';
      arrow.textContent = '→';
      const ico = document.createElement('span');
      ico.className = 'kf-ico';
      ico.innerHTML = iconMarkup('bomb');
      row.appendChild(arrow);
      row.appendChild(ico);
    }

    this.el.killfeed.appendChild(row);
    // On garde 5 lignes maximum à l'écran.
    while (this.el.killfeed.children.length > 5) {
      this.el.killfeed.removeChild(this.el.killfeed.firstChild);
    }

    const timer = setTimeout(() => {
      row.classList.add('is-out');
      setTimeout(() => row.remove(), 320);
    }, 4200);
    this.feeds.push(timer);
  }

  /* ------------------------------------------------------------ */
  /* Spectateur                                                   */
  /* ------------------------------------------------------------ */

  setSpectator(on) {
    if (!this.el.spectator) return;
    this.el.spectator.hidden = !on;
    this.root.body?.classList.toggle('is-spectating', !!on);
  }

  /** Nom du joueur suivi en spectateur (+ compteur de survivants). */
  setSpectatorInfo(name, aliveText) {
    if (this.el.specFollowed) {
      const txt = name ? `Tu suis : ${name}` : 'Spectateur';
      if (this.el.specFollowed.textContent !== txt) this.el.specFollowed.textContent = txt;
    }
    if (aliveText && this.el.players && this._last.players !== aliveText) {
      this.el.players.textContent = aliveText;
      this._last.players = aliveText;
    }
  }

  reset() {
    this._last = {
      players: '',
      timer: '',
      zone: '',
      windy: null,
      danger: -1,
      near: '',
      combo: -1,
      event: '',
      tension: -1,
    };
    if (this.el.killfeed) this.el.killfeed.textContent = '';
    if (this.el.nearValue) {
      this.el.nearValue.textContent = '0';
      this.el.nearValue.dataset.combo = '';
    }
    this.el.near?.classList.remove('is-hot', 'is-combo');
    this.el.eventStrip?.classList.remove('is-active', 'is-hot');
    this.setSpectator(false);
    this.setPing(null);
  }

  /** Ping réseau (ms) : chip visible uniquement en multijoueur. */
  setPing(ms) {
    if (!this.el.ping) return;
    const show = typeof ms === 'number' && Number.isFinite(ms);
    this.el.ping.hidden = !show;
    if (!show) return;
    const txt = `${Math.round(ms)} ms`;
    if (this.el.pingValue && this.el.pingValue.textContent !== txt)
      this.el.pingValue.textContent = txt;
    const q = ms < 80 ? 'good' : ms < 180 ? 'mid' : 'bad';
    this.el.ping.dataset.quality = q;
    this.el.ping.title = `Ping : ${Math.round(ms)} ms (${q === 'good' ? 'bon' : q === 'mid' ? 'moyen' : 'élevé'})`;
  }
}
