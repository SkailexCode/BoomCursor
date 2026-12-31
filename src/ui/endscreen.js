/**
 * BoomCursor — ui/endscreen.js
 * -------------------------------------------------------------
 * Écran de fin orienté rejeu :
 *   badge TOP 1 / TOP 3 / ÉLIMINÉ · stats de la manche (temps,
 *   frôlements, KO) · classement · bouton REJOUER massif ·
 *   « Copier mon score » · spectateur.
 *
 * Aucune progression n'est stockée : l'écran n'affiche que la manche
 * qui vient de se terminer.
 */

import { formatTime } from '../utils/math.js';
import { hexAlpha } from '../renderer/cursors.js';

export class EndScreen {
  constructor(
    root = document,
    { onReplay, onMenu, onSpectate, onSkins, onCopy, onWatchReplay, onExportVideo } = {},
  ) {
    this.overlay = root.getElementById('overlay-end');
    this.el = {
      badge: root.getElementById('end-badge'),
      newTag: root.getElementById('end-new'),
      title: root.getElementById('end-title'),
      sub: root.getElementById('end-sub'),
      time: root.getElementById('end-time'),
      near: root.getElementById('end-near'),
      kills: root.getElementById('end-kills'),
      ranks: root.getElementById('end-ranks'),
      teams: root.getElementById('end-teams'),
      me: root.getElementById('end-me'),
      replay: root.getElementById('btn-replay'),
      copy: root.getElementById('btn-copy'),
      spectate: root.getElementById('btn-spectate'),
      skins: root.getElementById('btn-skins-end'),
      watchReplay: root.getElementById('btn-watch-replay'),
      exportVideo: root.getElementById('btn-export-video'),
      exportClip: root.getElementById('btn-export-clip'),
      menu: root.getElementById('btn-menu'),
      note: root.getElementById('end-note'),
    };

    this.lastResult = null;

    const stop = (fn) => (e) => {
      e.stopPropagation();
      fn && fn();
    };
    this.el.replay?.addEventListener('click', stop(onReplay));
    this.el.menu?.addEventListener('click', stop(onMenu));
    this.el.spectate?.addEventListener('click', stop(onSpectate));
    this.el.skins?.addEventListener('click', stop(onSkins));
    this.el.copy?.addEventListener('click', stop(onCopy));
    this.el.watchReplay?.addEventListener('click', stop(onWatchReplay));
    this.el.exportVideo?.addEventListener(
      'click',
      stop(() => onExportVideo?.(false)),
    );
    this.el.exportClip?.addEventListener(
      'click',
      stop(() => onExportVideo?.(true)),
    );
  }

  /** @param {object} result résultat du Game */
  /**
   * Boutons replay/export selon le support navigateur.
   * supported=false → message clair, aucun bouton vidéo trompeur.
   */
  setVideoState({ supported = true, hasReplay = false } = {}) {
    if (this.el.watchReplay) this.el.watchReplay.hidden = !hasReplay;
    if (this.el.exportVideo) this.el.exportVideo.hidden = !supported;
    if (this.el.exportClip) this.el.exportClip.hidden = !supported;
    if (this.el.note && !supported) {
      this.el.note.textContent =
        'Export vidéo non supporté par ce navigateur — le replay reste regardable.';
    }
  }

  show(result) {
    this.lastResult = result;
    const survie = result.mode === 'survie';
    const win = result.kind === 'win' && !survie;
    const top3 = !win && !survie && (result.rank || 99) <= 3;
    const el = this.el;

    /* --- en-tête --- */
    el.badge.textContent = survie ? 'SURVIE' : win ? 'TOP 1' : top3 ? 'TOP 3' : 'ÉLIMINÉ';
    el.badge.classList.toggle('is-top1', win);
    el.badge.classList.toggle('is-top3', top3);
    el.badge.classList.toggle('is-win', win);

    el.title.textContent = survie
      ? 'Survie terminée'
      : win
        ? 'Victoire !'
        : top3
          ? 'Sur le podium'
          : 'Éliminé !';
    el.title.classList.toggle('is-win', win || top3);

    const causeTxt =
      result.cause === 'tnt'
        ? 'la TNT'
        : result.cause === 'laser'
          ? 'le laser'
          : result.cause === 'zone'
            ? 'la zone'
            : win
              ? ''
              : 'le chaos';
    el.sub.textContent = survie
      ? `Seul contre l'arène · ${Math.round(result.survived)} s`
      : win
        ? `Dernier curseur en vie · ${result.total} joueurs`
        : `Éliminé par ${causeTxt} · #${result.rank}/${result.total}`;

    el.newTag.hidden = true;

    /* --- stats --- */
    el.time.textContent = formatTime(result.survived);
    el.near.textContent = String(result.nearMisses || 0);
    el.kills.textContent = String(result.kills || 0);

    /* --- classement (compact) --- */
    el.ranks.innerHTML = '';
    if (el.me) {
      el.me.innerHTML = '';
      el.me.hidden = true;
    }

    const row = (r) => {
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
      } else if (r.cause === 'laser') {
        tag.textContent = 'Laser';
        tag.classList.add('is-laser');
      } else {
        tag.textContent = 'Zone';
        tag.classList.add('is-zone');
      }

      li.append(pos, dot, name, tag);
      return li;
    };

    // 15 joueurs en ligne : le top 10 défile, ta ligne reste épinglée dessous
    const top = result.ranking.slice(0, 10);
    for (const r of top) el.ranks.appendChild(row(r));

    const me = result.ranking.find((r) => r.isHuman);
    if (me && !top.includes(me) && el.me) {
      el.me.appendChild(row(me));
      el.me.hidden = false;
    }

    /* --- scores d'équipe (mode équipes) --- */
    if (el.teams) {
      el.teams.innerHTML = '';
      if (Array.isArray(result.teams) && result.teams.length >= 2) {
        const labels = ['Équipe 1', 'Équipe 2'];
        el.teams.innerHTML = result.teams
          .map(
            (score, i) =>
              '<span class="team-score"><b>' +
              labels[i] +
              '</b><span>' +
              score +
              ' éliminations</span></span>',
          )
          .join('');
        el.teams.hidden = false;
      } else {
        el.teams.hidden = true;
      }
    }

    /* --- boutons --- */
    if (el.spectate) el.spectate.hidden = win;
    if (el.skins) el.skins.hidden = true;
    if (el.note) {
      el.note.innerHTML = result.rank
        ? `Espace pour rejouer · <b>#${result.rank}/${result.total}</b>`
        : 'Espace pour rejouer';
    }

    this.overlay.hidden = false;
    // On force un reflow pour rejouer l'animation d'entrée
    this.overlay.style.animation = 'none';
    void this.overlay.offsetHeight;
    this.overlay.style.animation = '';
  }

  hide() {
    this.overlay.hidden = true;
  }

  get visible() {
    return !this.overlay.hidden;
  }
}
