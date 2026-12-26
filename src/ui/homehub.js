/**
 * BoomCursor — ui/homehub.js
 * -------------------------------------------------------------
 * Remplit les valeurs dynamiques de l'accueil « hub » :
 *   - barre d'identité (niveau + barre d'XP, pièces)
 *   - carte « Défi du jour » (objectif en cours, progression, gain)
 *   - carte « Ton meilleur » (temps record, victoires, série)
 *   - ligne de pied (parties jouées, victoires, série)
 *
 * Purement présentationnel : tout vient du Profile.
 */

import { formatTime } from '../utils/math.js';

export class HomeHub {
  constructor(profile) {
    this.profile = profile;
    this.el = {
      levelValue: document.getElementById('hub-level-value'),
      xpFill: document.getElementById('hub-xp-fill'),
      coinsValue: document.getElementById('hub-coins-value'),

      dailyLabel: document.getElementById('hub-daily-label'),
      dailyFill: document.getElementById('hub-daily-fill'),
      dailyProgress: document.getElementById('hub-daily-progress'),
      dailyReward: document.getElementById('hub-daily-reward'),
      dailyCard: document.getElementById('card-daily'),
      dailyList: document.getElementById('hub-daily-list'),

      bestTime: document.getElementById('hub-best-time'),
      recordExtra: document.getElementById('hub-record-extra'),
      recordMini: document.getElementById('hub-record-mini'),

      meta: document.getElementById('home-meta'),
    };
    this._last = {};
  }

  render() {
    const p = this.profile;
    if (!p) return;
    p.rollDay();
    const el = this.el;
    const stats = p.stats;
    const xp = p.xpProgress;

    /* ---- identité ---- */
    this.#set(el.levelValue, 'level', `Niv. ${xp.level}`);
    if (el.xpFill) {
      const ratio = xp.ratio.toFixed(3);
      if (this._last.xp !== ratio) {
        el.xpFill.style.transform = `scaleX(${ratio})`;
        this._last.xp = ratio;
      }
    }
    this.#set(el.coinsValue, 'coins', String(stats.coins));

    /* ---- défi du jour ---- */
    const list = p.challengesToday();
    const current = list.find((c) => !c.done) || list[0] || null;
    if (current) {
      this.#set(el.dailyLabel, 'dailyLabel', current.label);
      const pct = current.target > 0 ? Math.min(1, current.progress / current.target) : 0;
      if (el.dailyFill) el.dailyFill.style.transform = `scaleX(${pct.toFixed(3)})`;
      const done = current.done;
      this.#set(
        el.dailyProgress,
        'dailyProgress',
        done ? 'validé' : current.stat === 'survived'
          ? `${Math.floor(current.progress)} / ${current.target} s`
          : `${Math.min(current.progress, current.target)} / ${current.target}`,
      );
      this.#set(el.dailyReward, 'dailyReward', done ? `${list.filter((c) => c.done).length}/3 aujourd'hui` : `+${current.xp} xp`);
      el.dailyCard?.classList.toggle('is-done', done);
    }
    this.#renderDailyList(list);

    /* ---- meilleur ---- */
    this.#set(el.bestTime, 'bestTime', stats.bestTime > 0 ? formatTime(stats.bestTime) : '—');
    if (el.recordExtra) {
      const bits = [];
      if (stats.games === 0) bits.push('Joue ta première partie');
      else {
        bits.push(`${stats.games} partie${stats.games > 1 ? 's' : ''}`);
        if (stats.wins > 0) bits.push(`${stats.wins} victoire${stats.wins > 1 ? 's' : ''}`);
        if (stats.streak > 1) bits.push(`série ${stats.streak} j`);
      }
      this.#set(el.recordExtra, 'recordExtra', bits.join(' · '));
    }

    /* ---- mini-stats du record ---- */
    if (el.recordMini) {
      const key = `${stats.wins}/${stats.kills}/${stats.nearMisses}/${stats.bestRank}/${stats.bestScore}/${stats.games}`;
      if (this._last.recordMini !== key) {
        const rank = stats.bestRank > 0 ? `#${stats.bestRank}` : '—';
        el.recordMini.innerHTML = [
          `<span><b>${stats.wins}</b><i>victoires</i></span>`,
          `<span><b>${stats.kills}</b><i>KO</i></span>`,
          `<span><b>${stats.nearMisses}</b><i>frôlés</i></span>`,
          `<span><b>${rank}</b><i>rang</i></span>`,
          `<span><b>${Math.round(stats.bestScore)}</b><i>score</i></span>`,
          `<span><b>${stats.games}</b><i>parties</i></span>`,
        ].join('');
        this._last.recordMini = key;
      }
    }

    /* ---- pied ---- */
    if (el.meta) {
      if (stats.games === 0) {
        el.meta.hidden = true;
      } else {
        el.meta.innerHTML = `<b>${stats.games}</b> parties <span class="dot">·</span> <b>${stats.kills}</b> KO <span class="dot">·</span> <b>${stats.nearMisses}</b> frôlements`;
        el.meta.hidden = false;
      }
    }
  }

  /** Les trois objectifs du jour, en version compacte dans la carte. */
  #renderDailyList(list) {
    const node = this.el.dailyList;
    if (!node || !list.length) return;
    const key = list.map((c) => `${c.id}:${Math.round(c.progress)}:${c.done}`).join('|');
    if (this._last.dailyList === key) return;
    node.innerHTML = list
      .map((c) => {
        const value = c.done ? 'ok' : Math.min(c.progress, c.target).toFixed(c.stat === 'survived' ? 0 : 0);
        return `<span class="side-row${c.done ? ' is-done' : ''}"><i>✓</i><b>${c.label}</b><em>${value}/${c.target}</em></span>`;
      })
      .join('');
    this._last.dailyList = key;
  }

  /** Écrit seulement si la valeur change (évite les reflows inutiles). */
  #set(node, key, value) {
    if (!node || this._last[key] === value) return;
    node.textContent = value;
    this._last[key] = value;
  }
}
