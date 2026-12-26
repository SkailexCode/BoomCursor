/**
 * BoomCursor — ui/hud.js
 * HUD minimaliste : joueurs restants, chrono, indicateur de vent, mute.
 */

import { clamp, formatTime } from '../utils/math.js';

export class HUD {
  constructor(root = document) {
    this.el = {
      players: root.getElementById('hud-players'),
      timer: root.getElementById('hud-timer'),
      zone: root.getElementById('hud-zone'),
      wind: root.getElementById('hud-wind'),
      windArrow: root.querySelector('#hud-wind .wind-arrow'),
      mute: root.getElementById('btn-mute'),
      pause: root.getElementById('btn-pause'),
      vignette: root.getElementById('danger-vignette'),
    };
    this._last = { players: '', timer: '', zone: '', windy: null, danger: -1 };
    this.windAngle = 0;
  }

  update(game, settings) {
    if (!game || !game.human) return;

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

    /* vent */
    const windy = game.wind.active && game.wind.intensity > 0.05;
    if (windy !== this._last.windy) {
      this.el.wind.classList.toggle('is-windy', windy);
      this._last.windy = windy;
    }
    if (windy) {
      const angle = Math.atan2(game.wind.dirY, game.wind.dirX) * (180 / Math.PI);
      // l'icône pointe vers la droite à 0° : on tourne
      this.windAngle += ((angle - this.windAngle + 540) % 360 - 180) * 0.25;
      this.el.windArrow.style.transform = `rotate(${this.windAngle}deg)`;
      const bars = this.el.wind.querySelectorAll('i');
      const intensity = game.wind.intensity;
      bars.forEach((b, i) => {
        const on = intensity > (i + 0.35) / 3;
        b.style.opacity = on ? '1' : '0.25';
      });
    }

    /* vignette de danger */
    if (this.el.vignette) {
      const edge = game.zone.edgeDistance(game.human.pos.x, game.human.pos.y);
      const danger = clamp(1 - edge / 130, 0, 1);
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

  reset() {
    this._last = { players: '', timer: '', zone: '', windy: null, danger: -1 };
  }
}
