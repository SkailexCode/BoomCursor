/**
 * BoomCursor — ui/challenges.js
 * -------------------------------------------------------------
 * Modale « Défis du jour » : trois objectifs renouvelés chaque
 * minuit, leur progression, la récompense, et un récap de carrière
 * (victoires, meilleur temps, KO, frôlements, série).
 */

import { iconMarkup } from './icons.js';
import { formatTime } from '../utils/math.js';

const STAT_ROWS = [
  { key: 'wins', label: 'Victoires' },
  { key: 'kills', label: 'KO au dash' },
  { key: 'nearMisses', label: 'Frôlements' },
  { key: 'games', label: 'Parties' },
  { key: 'streakBest', label: 'Série record', fmt: 'days' },
];

export class Challenges {
  constructor({ profile, audio, onClaim } = {}) {
    this.profile = profile;
    this.audio = audio;
    this.onClaim = onClaim;
    this.modal = document.querySelector('[data-modal-id="daily"]');
    this.listEl = document.getElementById('daily-list');
    this.statsEl = document.getElementById('daily-stats');
    this.subEl = document.getElementById('daily-sub');
    this.streakEl = document.getElementById('daily-streak');
  }

  mount() {
    this.render();
    this.profile.markSeen('daily');
  }

  render() {
    if (!this.listEl) return;
    const profile = this.profile;
    profile.rollDay();
    const list = profile.challengesToday();

    this.listEl.innerHTML = '';
    for (const c of list) {
      const pct = Math.min(100, Math.round((c.progress / c.target) * 100));
      const item = document.createElement('div');
      item.className = 'daily-item';
      if (c.done) item.classList.add('is-done');

      const top = document.createElement('div');
      top.className = 'daily-top';

      const label = document.createElement('span');
      label.className = 'daily-label';
      label.textContent = c.label;

      let reward;
      if (c.done && !c.claimed) {
        // récompense en attente : un vrai bouton de récupération
        reward = document.createElement('button');
        reward.type = 'button';
        reward.className = 'daily-claim';
        reward.textContent = `RÉCUPÉRER +${c.coins} $`;
        reward.addEventListener('click', () => {
          const res = this.profile.claimChallenge(c.id);
          if (!res.ok) return;
          this.audio?.coin?.() ?? this.audio?.click?.();
          this.render();
          this.onClaim?.(res);
        });
      } else {
        reward = document.createElement('span');
        reward.className = 'daily-reward';
        reward.innerHTML = c.claimed
          ? `${iconMarkup('check')} récupéré`
          : `<span class="sc-ico">${iconMarkup('coin')}</span>${c.coins} · ${c.xp} xp`;
        if (c.claimed) reward.style.color = '#2f9e44';
      }

      top.append(label, reward);

      const bar = document.createElement('div');
      bar.className = 'daily-bar';
      const fill = document.createElement('i');
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      const meta = document.createElement('div');
      meta.className = 'daily-meta';
      const prog = document.createElement('span');
      prog.textContent =
        c.stat === 'survived'
          ? `${Math.floor(c.progress)} s / ${c.target} s`
          : `${Math.min(c.progress, c.target)} / ${c.target}`;
      const scope = document.createElement('span');
      scope.textContent = c.scope === 'run' ? 'en une partie' : "aujourd'hui";
      meta.append(prog, scope);

      item.append(top, bar, meta);
      this.listEl.appendChild(item);
    }

    if (this.statsEl) {
      const stats = profile.stats;
      this.statsEl.innerHTML = '';
      for (const row of STAT_ROWS) {
        const box = document.createElement('div');
        box.className = 'daily-stat';
        const label = document.createElement('span');
        label.textContent = row.label;
        const value = document.createElement('b');
        const v = stats[row.key] ?? 0;
        value.textContent =
          row.fmt === 'time' ? formatTime(v) : row.fmt === 'days' ? `${v} j` : String(v);
        box.append(label, value);
        this.statsEl.appendChild(box);
      }
    }

    if (this.subEl) {
      const done = list.filter((c) => c.done).length;
      const pending = list.filter((c) => c.done && !c.claimed).length;
      this.subEl.textContent = pending
        ? `${pending} récompense${pending > 1 ? 's' : ''} à récupérer ci-dessous.`
        : done === list.length
          ? 'Les trois défis sont validés. Reviens demain.'
          : `${done}/${list.length} validés · renouvelés à minuit.`;
    }
    if (this.streakEl) this.streakEl.textContent = String(profile.data.streak || 1);
  }
}
