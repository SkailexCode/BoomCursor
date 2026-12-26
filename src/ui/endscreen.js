/**
 * BoomCursor — ui/endscreen.js
 * Écran de fin : victoire / élimination, stats et classement complet.
 */

import { formatTime } from '../utils/math.js';
import { hexAlpha } from '../renderer/cursors.js';

export class EndScreen {
  constructor(root = document, { onReplay, onMenu } = {}) {
    this.overlay = root.getElementById('overlay-end');
    this.el = {
      badge: root.getElementById('end-badge'),
      title: root.getElementById('end-title'),
      sub: root.getElementById('end-sub'),
      time: root.getElementById('end-time'),
      rank: root.getElementById('end-rank'),
      cause: root.getElementById('end-cause'),
      ranks: root.getElementById('end-ranks'),
      replay: root.getElementById('btn-replay'),
      menu: root.getElementById('btn-menu'),
    };

    this.el.replay.addEventListener('click', (e) => {
      e.stopPropagation();
      onReplay && onReplay();
    });
    this.el.menu.addEventListener('click', (e) => {
      e.stopPropagation();
      onMenu && onMenu();
    });
  }

  show(result) {
    const win = result.kind === 'win';
    this.el.title.textContent = win ? 'Victoire !' : 'Éliminé !';
    this.el.title.classList.toggle('is-win', win);
    this.el.badge.textContent = win ? 'Dernier curseur' : 'Partie terminée';
    this.el.badge.classList.toggle('is-win', win);

    const causeTxt =
      result.cause === 'tnt' ? 'TNT' : result.cause === 'zone' ? 'Hors zone' : win ? '—' : '—';
    this.el.sub.textContent = win
      ? 'Tu as tenu jusqu’au bout. La zone est à toi.'
      : result.cause === 'tnt'
        ? `Une caisse de TNT t’a eu (vague ${result.wave}).`
        : result.cause === 'zone'
          ? 'Tu es sorti de la zone. Sans pardon.'
          : 'Fin de partie.';

    this.el.time.textContent = formatTime(result.survived);
    this.el.rank.innerHTML = `#${result.rank}<span class="stat-of">/${result.total}</span>`;
    this.el.cause.textContent = causeTxt;

    /* classement */
    this.el.ranks.innerHTML = '';
    const rows = result.ranking.slice(0, 12);
    for (const r of rows) {
      const li = document.createElement('li');
      li.className = 'rank-row';
      if (r.isHuman) li.classList.add('is-me');
      if (!r.alive) li.classList.add('is-dead');

      const pos = document.createElement('span');
      pos.className = 'rank-pos';
      pos.textContent = String(r.rank);

      const dot = document.createElement('span');
      dot.className = 'rank-dot';
      dot.style.background = r.color || '#e8590c';

      const name = document.createElement('span');
      name.className = 'rank-name';
      name.textContent = r.name + (r.isHuman ? ' (toi)' : '');

      const tag = document.createElement('span');
      tag.className = 'rank-tag';
      if (r.alive) {
        tag.textContent = 'En vie';
        tag.style.background = hexAlpha('#2f9e44', 0.14);
      } else if (r.cause === 'tnt') {
        tag.textContent = 'TNT';
        tag.classList.add('is-tnt');
      } else {
        tag.textContent = 'Zone';
        tag.classList.add('is-zone');
      }

      li.append(pos, dot, name, tag);
      this.el.ranks.appendChild(li);
    }

    this.overlay.hidden = false;
  }

  hide() {
    this.overlay.hidden = true;
  }

  get visible() {
    return !this.overlay.hidden;
  }
}
