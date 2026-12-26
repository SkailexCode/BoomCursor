/**
 * BoomCursor — ui/endscreen.js
 * -------------------------------------------------------------
 * Écran de fin orienté rejeu :
 *   badge TOP 1 / TOP 3 / ÉLIMINÉ · stats (temps, frôlements, KO)
 *   barre d'XP animée · récompenses (défis, déblocages, records)
 *   bouton REJOUER massif · « Copier mon score » · spectateur.
 *
 * Les gains sont calculés par `profile.applyRun()` (couche modèle) ;
 * l'écran ne fait que les afficher.
 */

import { formatTime } from '../utils/math.js';
import { hexAlpha } from '../renderer/cursors.js';
import { iconMarkup } from './icons.js';

export class EndScreen {
  constructor(root = document, { onReplay, onMenu, onSpectate, onSkins, onCopy } = {}) {
    this.overlay = root.getElementById('overlay-end');
    this.el = {
      badge: root.getElementById('end-badge'),
      newTag: root.getElementById('end-new'),
      title: root.getElementById('end-title'),
      sub: root.getElementById('end-sub'),
      time: root.getElementById('end-time'),
      near: root.getElementById('end-near'),
      kills: root.getElementById('end-kills'),
      level: root.getElementById('end-level'),
      xpGain: root.getElementById('end-xp-gain'),
      xpFill: root.getElementById('end-xp-fill'),
      xpText: root.getElementById('end-xp-text'),
      coins: root.getElementById('end-coins'),
      rewards: root.getElementById('end-rewards'),
      ranks: root.getElementById('end-ranks'),
      replay: root.getElementById('btn-replay'),
      copy: root.getElementById('btn-copy'),
      spectate: root.getElementById('btn-spectate'),
      skins: root.getElementById('btn-skins-end'),
      menu: root.getElementById('btn-menu'),
      note: root.getElementById('end-note'),
    };

    this.lastResult = null;
    this.xpRaf = null;

    const stop = (fn) => (e) => {
      e.stopPropagation();
      fn && fn();
    };
    this.el.replay?.addEventListener('click', stop(onReplay));
    this.el.menu?.addEventListener('click', stop(onMenu));
    this.el.spectate?.addEventListener('click', stop(onSpectate));
    this.el.skins?.addEventListener('click', stop(onSkins));
    this.el.copy?.addEventListener('click', stop(onCopy));
  }

  /**
   * @param {object} result résultat du Game
   * @param {object} summary bilan du Profile (xp, level, défis…)
   */
  show(result, summary = null) {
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

    el.title.textContent = survie ? 'Survie terminée' : win ? 'Victoire !' : top3 ? 'Sur le podium' : 'Éliminé !';
    el.title.classList.toggle('is-win', win || top3);

    const causeTxt =
      result.cause === 'tnt' ? 'la TNT' : result.cause === 'zone' ? 'la zone' : win ? '' : 'le chaos';
    el.sub.textContent = survie
      ? `Seul contre l'arène · ${Math.round(result.survived)} s`
      : win
        ? `Dernier curseur en vie · ${result.total} joueurs`
        : `Éliminé par ${causeTxt} · #${result.rank}/${result.total}`;

    const isRecord = !!(summary?.newBestTime || summary?.newBestScore);
    el.newTag.hidden = !isRecord;

    /* --- stats --- */
    el.time.textContent = formatTime(result.survived);
    el.near.textContent = String(result.nearMisses || 0);
    el.kills.textContent = String(result.kills || 0);

    /* --- XP --- */
    const prev = summary?.xpProgressPrev || { into: 0, need: 1, ratio: 0 };
    const now = summary?.xpProgress || prev;
    el.level.textContent = String(summary?.level || 1);
    el.xpGain.textContent = summary ? `+${summary.xp} XP` : '';
    el.coins.textContent = summary ? `+${summary.coins} pièces` : '';
    el.xpText.textContent = `${now.into} / ${now.need} XP`;
    this.#animateXp(prev.ratio, now.ratio, summary?.leveled);

    /* --- récompenses --- */
    el.rewards.innerHTML = '';
    if (summary) {
      for (const c of summary.challengesDone || []) {
        // la récompense se récupère dans le tiroir Défis
        this.#addReward(`Défi : ${c.label}`, `${c.xp} xp à récupérer`, 'check');
      }
      for (const u of summary.unlocks || []) {
        this.#addReward(`Débloqué : ${u.item.name}`, u.type, 'spark', true);
      }
      if (summary.newBestTime) this.#addReward('Nouveau record de survie', formatTime(result.survived), 'trophy');
      if (summary.newBestScore) this.#addReward('Nouveau record de score', String(result.score), 'trophy');
      if (summary.leveled) this.#addReward(`Niveau ${summary.level}`, `${summary.newLevels} niveau(x)`, 'bolt', true);
    }

    /* --- classement (compact) --- */
    el.ranks.innerHTML = '';
    for (const r of result.ranking.slice(0, 11)) {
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
      el.ranks.appendChild(li);
    }

    /* --- boutons --- */
    if (el.spectate) el.spectate.hidden = win;
    const hasUnlock = !!(summary && (summary.unlocks?.length || summary.leveled));
    if (el.skins) el.skins.hidden = !hasUnlock;
    if (el.note) {
      el.note.innerHTML = result.rank
        ? `Espace pour rejouer · <b>#${result.rank}/${result.total}</b> · ${result.score} pts`
        : `Espace pour rejouer · ${result.score} pts`;
    }

    this.overlay.hidden = false;
    // On force un reflow pour rejouer l'animation d'entrée
    this.overlay.style.animation = 'none';
    void this.overlay.offsetHeight;
    this.overlay.style.animation = '';
  }

  #addReward(label, detail, icon = 'spark', strong = false) {
    const chip = document.createElement('span');
    chip.className = 'reward-chip';
    if (strong) chip.classList.add('is-unlock');
    const ico = document.createElement('span');
    ico.className = 'r-ico';
    ico.innerHTML = iconMarkup(icon);
    const txt = document.createElement('span');
    txt.textContent = detail ? `${label} · ${detail}` : label;
    chip.append(ico, txt);
    this.el.rewards.appendChild(chip);
  }

  /** Remplit la barre d'XP de `from` à `to` (0 → 1). */
  #animateXp(from, to, leveled) {
    if (this.xpRaf) cancelAnimationFrame(this.xpRaf);
    const fill = this.el.xpFill;
    if (!fill) return;
    const start = leveled ? 0 : Math.max(0, Math.min(1, from));
    const end = Math.max(0.02, Math.min(1, to));
    fill.style.transition = 'none';
    fill.style.transform = `scaleX(${start})`;
    let t0 = null;
    const step = (now) => {
      if (t0 === null) t0 = now;
      const k = Math.min(1, (now - t0) / 820);
      const eased = 1 - Math.pow(1 - k, 3);
      // petit rebond quand le palier est atteint
      fill.style.transform = `scaleX(${(start + (end - start) * eased).toFixed(4)})`;
      if (k < 1) this.xpRaf = requestAnimationFrame(step);
    };
    this.xpRaf = requestAnimationFrame(step);
  }

  hide() {
    this.overlay.hidden = true;
    if (this.xpRaf) cancelAnimationFrame(this.xpRaf);
    this.xpRaf = null;
  }

  get visible() {
    return !this.overlay.hidden;
  }
}
