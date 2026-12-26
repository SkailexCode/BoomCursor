/**
 * BoomCursor — ui/homehub.js
 * -------------------------------------------------------------
 * Remplit tout ce qui vit sur l'accueil et dans les tiroirs :
 *   - capsule profil (niveau, XP, pièces, série, aperçu du skin)
 *   - pastille « TOP » de l'arène
 *   - toast du défi du jour (bas droite)
 *   - tiroir Défis : carte de série + prochaine récompense
 *   - tiroir Stats : meilleur temps
 *
 * Purement présentationnel : tout vient du Profile.
 */

import { CONFIG } from '../config.js';
import { formatTime } from '../utils/math.js';

const DAY_LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

export class HomeHub {
  constructor(profile) {
    this.profile = profile;
    this.el = {
      level: document.getElementById('hub-level-value'),
      xpFill: document.getElementById('hub-xp-fill'),
      xpText: document.getElementById('hub-xp-text'),
      coins: document.getElementById('hub-coins-value'),
      streakWrap: document.getElementById('caps-streak'),
      streak: document.getElementById('hub-streak-value'),
      cursors: Array.from(document.querySelectorAll('.caps-cursor, .name-cursor')),
      topTime: document.getElementById('home-top-time'),

      toast: document.getElementById('daily-toast'),
      toastXp: document.getElementById('toast-xp'),
      toastTitle: document.getElementById('toast-title'),
      toastFill: document.getElementById('toast-fill'),
      toastCount: document.getElementById('toast-count'),

      streakKicker: document.getElementById('streak-kicker'),
      streakBonus: document.getElementById('streak-bonus'),
      streakDays: document.getElementById('streak-days'),
      nextReward: document.getElementById('next-reward'),

      bestTime: document.getElementById('stats-best-time'),
      bestSub: document.getElementById('stats-best-sub'),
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

    /* ---------------- capsule ---------------- */
    this.#text(el.level, 'level', `NIV. ${xp.level}`);
    this.#text(el.xpText, 'xpText', `${xp.into} / ${xp.need}`);
    if (el.xpFill) {
      const ratio = xp.ratio.toFixed(3);
      if (this._last.xp !== ratio) {
        el.xpFill.style.transform = `scaleX(${ratio})`;
        this._last.xp = ratio;
      }
    }
    this.#text(el.coins, 'coins', String(stats.coins));

    if (el.streakWrap && el.streak) {
      const on = stats.streak > 1;
      el.streakWrap.hidden = !on;
      this.#text(el.streak, 'streak', `${stats.streak}J`);
    }

    // aperçu du curseur équipé
    const skin = CONFIG.skins.find((s) => s.id === p.skin) || CONFIG.skins[0];
    if (this._last.skin !== skin.color) {
      el.cursors.forEach((node) => node.setAttribute('fill', skin.color));
      this._last.skin = skin.color;
    }

    this.#text(el.topTime, 'topTime', stats.bestTime > 0 ? formatTime(stats.bestTime) : '—');

    /* ---------------- toast du défi du jour ---------------- */
    const list = p.challengesToday();
    // priorité à une récompense déjà gagnée mais pas encore récupérée
    const claimable = list.find((c) => c.done && !c.claimed) || null;
    const current = claimable || list.find((c) => !c.done) || list[list.length - 1] || null;
    if (current && el.toast) {
      const pct = claimable
        ? 1
        : current.target > 0
          ? Math.min(1, current.progress / current.target)
          : 0;
      this.#text(
        el.toastTitle,
        'toastTitle',
        claimable ? `${current.label} · à récupérer` : current.label,
      );
      this.#text(el.toastXp, 'toastXp', `+${current.xp} XP`);
      this.#text(
        el.toastCount,
        'toastCount',
        current.stat === 'survived'
          ? `${Math.floor(current.progress)}/${current.target}`
          : `${Math.min(current.progress, current.target)}/${current.target}`,
      );
      if (el.toastFill) el.toastFill.style.transform = `scaleX(${pct.toFixed(3)})`;
      el.toast.classList.toggle('is-done', current.done);
      el.toast.classList.toggle('is-claimable', !!claimable);
    }

    /* ---------------- tiroir Défis : série + récompense ---------------- */
    this.#renderStreak(stats.streak);
    this.#renderNextReward();

    /* ---------------- tiroir Stats ---------------- */
    this.#text(el.bestTime, 'bestTime', stats.bestTime > 0 ? formatTime(stats.bestTime) : '—');
    this.#text(
      el.bestSub,
      'bestSub',
      stats.games === 0 ? 'joue ta première partie' : `rang #${stats.bestRank || '—'} · score ${Math.round(stats.bestScore)}`,
    );
  }

  /* ------------------------------------------------------------------ */

  #renderStreak(streak) {
    const el = this.el;
    if (el.streakKicker) {
      const n = Math.max(1, streak);
      el.streakKicker.textContent = `SÉRIE ACTIVE · ${n} JOUR${n > 1 ? 'S' : ''}`;
    }
    if (el.streakBonus) {
      // même formule que le cadeau de fidélité réel (Profile.#checkStreak)
      const txt = `+${10 + Math.min(40, Math.max(0, streak) * 5)} $`;
      if (this._last.bonus !== txt) {
        el.streakBonus.textContent = txt;
        this._last.bonus = txt;
      }
    }
    if (el.streakDays && this._last.days !== streak) {
      el.streakDays.innerHTML = '';
      const today = new Date();
      for (let i = DAY_LETTERS.length - 1; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const cell = document.createElement('i');
        cell.textContent = DAY_LETTERS[(d.getDay() + 6) % 7];
        const reached = i < streak;
        cell.classList.toggle('is-on', reached);
        cell.classList.toggle('is-today', i === 0 && reached);
        el.streakDays.appendChild(cell);
      }
      this._last.days = streak;
    }
  }

  #renderNextReward() {
    const host = this.el.nextReward;
    const p = this.profile;
    if (!host || !p) return;

    // le premier déblocage « exploit » qui n'est pas encore atteint
    const pools = [
      ['skin', CONFIG.skins],
      ['trail', CONFIG.trails],
      ['form', CONFIG.forms],
      ['blast', CONFIG.blasts],
    ];
    let best = null;
    for (const [type, list] of pools) {
      for (const item of list) {
        const state = p.itemState(type, item);
        if (state.owned || state.unlock?.kind !== 'stat') continue;
        const { value, target } = state.progress || { value: 0, target: 1 };
        const left = target - value;
        if (!best || left < best.left) best = { type, item, value, target, left };
      }
    }

    if (!best) {
      host.innerHTML = '<span class="nr-note">Tout est débloqué. Bravo.</span>';
      return;
    }

    const key = `${best.item.id}:${best.value}`;
    if (this._last.reward === key) return;
    this._last.reward = key;

    const pct = Math.max(0, Math.min(1, best.value / best.target));
    const color = best.type === 'skin' ? best.item.color : '#e8590c';
    host.innerHTML = `
      <span class="nr-ico" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M4.6 2.4 20 12.1l-7.5 1.4L9.6 21z" fill="${color}" stroke="#1b1712" stroke-width="2.1" stroke-linejoin="round"/></svg>
      </span>
      <span class="nr-body">
        <span class="nr-name">${best.item.name}</span>
        <span class="nr-sub">${best.item.unlock.label}</span>
        <span class="nr-bar"><i style="transform:scaleX(${pct.toFixed(3)})"></i></span>
        <span class="nr-note">${best.left > 0 ? `encore ${best.left} avant le déblocage` : 'débloqué !'}</span>
      </span>`;
  }

  /** Écrit seulement si la valeur change (évite les reflows inutiles). */
  #text(node, key, value) {
    if (!node || this._last[key] === value) return;
    node.textContent = value;
    this._last[key] = value;
  }
}
