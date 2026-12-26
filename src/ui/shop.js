/**
 * BoomCursor — ui/shop.js
 * -------------------------------------------------------------
 * Collection : curseurs, traînées, formes de curseur, styles
 * d'explosion. Déblocages par pièces (gagnées en jouant) ou par
 * exploits précis (« survivre 1 min 30 »…), avec aperçu animé.
 *
 * Le Shop ne calcule aucun prix : il lit `profile.itemState()` et
 * délègue l'achat à `profile.selectItem()`.
 */

import { CONFIG } from '../config.js';
import { iconMarkup } from './icons.js';
import { drawCursorShape, hexAlpha } from '../renderer/cursors.js';
import { Particles } from '../renderer/particles.js';
import { TAU } from '../utils/math.js';

const TABS = [
  { id: 'skin', label: 'Curseurs', list: () => CONFIG.skins },
  { id: 'trail', label: 'Traînées', list: () => CONFIG.trails },
  { id: 'form', label: 'Formes', list: () => CONFIG.forms },
  { id: 'blast', label: 'Explosions', list: () => CONFIG.blasts },
];

/** Petits pictogrammes de carte (SVG inline, aucune requête réseau). */
const GLYPH = {
  fade: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 15h7" opacity=".35"/><path d="M7 11h8" opacity=".65"/><path d="M9 7h10"/></svg>',
  dots: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="16" r="1.8" opacity=".35"/><circle cx="10" cy="13" r="2.1" opacity=".6"/><circle cx="15" cy="10" r="2.3" opacity=".8"/><circle cx="20" cy="7" r="2.5"/></svg>',
  spark: iconMarkup('spark'),
  comet:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 19c5 0 11-3 14-8" opacity=".5"/><circle cx="18" cy="7" r="3" fill="currentColor" stroke="none"/></svg>',
  zigzag:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M3 17l4-6 4 5 4-7 4 5"/></svg>',
  arrow:
    '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3l0 15 4-3.6 2.6 5.6 2.8-1.3-2.6-5.6 5 .4z"/></svg>',
  needle:
    '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M9 2l0 18 3-4 1.8 3.6L16 18l-1.8-3.6 3 .2z"/></svg>',
  chunky:
    '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 3l0 16 5-4 2.6 5.6 3.4-1.6-2.6-5.6 6-1.4z"/></svg>',
  classic: iconMarkup('bomb'),
  confetti:
    '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="4" width="3" height="3" rx=".6"/><rect x="10" y="3" width="3" height="3" rx=".6" opacity=".7"/><rect x="16" y="6" width="3" height="3" rx=".6"/><rect x="6" y="11" width="3" height="3" rx=".6" opacity=".7"/><rect x="13" y="12" width="3" height="3" rx=".6"/><rect x="8" y="18" width="3" height="3" rx=".6" opacity=".7"/><rect x="17" y="17" width="3" height="3" rx=".6"/></svg>',
  star: iconMarkup('spark'),
  ink: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="13" r="6"/><circle cx="17" cy="8" r="2.2"/><circle cx="7" cy="7" r="1.6" opacity=".7"/></svg>',
};

export class Shop {
  constructor({ profile, audio, onEquip } = {}) {
    this.profile = profile;
    this.audio = audio;
    this.onEquip = onEquip;

    this.root = document.getElementById('modal-root');
    this.modal = document.querySelector('[data-modal-id="skins"]');
    this.grid = document.getElementById('shop-grid');
    this.tabsEl = document.getElementById('shop-tabs');
    this.coinsEl = document.getElementById('shop-coins');
    this.canvas = document.getElementById('shop-preview');
    this.noteEl = document.getElementById('shop-note');

    this.tab = 'skin';
    this.raf = null;
    this.particles = new Particles();
    this.ghost = this.#makeGhost();
    this.blastTimer = 0;

    if (this.tabsEl) {
      this.tabsEl.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => {
          this.tab = b.dataset.tab;
          this.audio?.click();
          this.#paintTabs();
          this.#paintGrid();
        });
      });
    }
  }

  /** Faux joueur utilisé pour dessiner l'aperçu (traînée + forme). */
  #makeGhost() {
    return {
      color: CONFIG.skins[0].color,
      trailStyle: 'fade',
      form: 'arrow',
      trail: [],
      alive: true,
    };
  }

  /* ------------------------------------------------------------ */
  /* Cycle de vie                                                 */
  /* ------------------------------------------------------------ */

  mount() {
    this.#paintTabs();
    this.#paintGrid();
    this.#startPreview();
    this.profile.markSeen('shop');
  }

  unmount() {
    this.#stopPreview();
  }

  /** Rafraîchit (après un achat, un gain de pièces…). */
  refresh() {
    if (!this.modal || this.modal.hidden) return;
    this.#paintGrid();
  }

  /* ------------------------------------------------------------ */
  /* Rendu de la grille                                           */
  /* ------------------------------------------------------------ */

  #paintTabs() {
    if (!this.tabsEl) return;
    this.tabsEl.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.tab === this.tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === this.tab));
    });
  }

  #paintGrid() {
    if (!this.grid) return;
    const tab = TABS.find((t) => t.id === this.tab) || TABS[0];
    const list = tab.list();
    this.grid.innerHTML = '';

    if (this.coinsEl) this.coinsEl.textContent = String(this.profile.coins);

    for (const item of list) {
      const state = this.profile.itemState(tab.id, item);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'shop-card';
      if (state.equipped) card.classList.add('is-equipped');
      if (!state.owned) card.classList.add('is-locked');
      card.dataset.type = tab.id;
      card.dataset.id = item.id;

      // visuel
      if (tab.id === 'skin') {
        const dot = document.createElement('span');
        dot.className = 'sc-dot';
        dot.style.background = item.color;
        card.appendChild(dot);
      } else {
        const glyph = document.createElement('span');
        glyph.className = 'sc-glyph';
        glyph.innerHTML = GLYPH[item.id] || iconMarkup('spark');
        card.appendChild(glyph);
      }

      const name = document.createElement('span');
      name.className = 'sc-name';
      name.textContent = item.name;
      card.appendChild(name);

      // état / prix / condition
      const tag = document.createElement('span');
      tag.className = 'sc-tag';
      if (state.equipped) {
        tag.classList.add('is-equipped');
        tag.textContent = 'Équipé';
      } else if (state.owned) {
        tag.textContent = 'Choisir';
      } else if (state.unlock.kind === 'coins') {
        tag.classList.add('is-price');
        tag.innerHTML = `<span class="sc-ico">${iconMarkup('coin')}</span>${state.unlock.coins}`;
        if (!state.canBuy) tag.style.opacity = '0.55';
      } else {
        tag.textContent = state.unlock.label || 'À débloquer';
        tag.style.whiteSpace = 'normal';
        tag.style.lineHeight = '1.15';
        tag.style.textAlign = 'center';
      }
      card.appendChild(tag);

      // progression des déblocages par exploit
      if (!state.owned && state.progress) {
        const bar = document.createElement('span');
        bar.className = 'sc-progress';
        const fill = document.createElement('i');
        fill.style.width = `${Math.min(100, (state.progress.value / state.progress.target) * 100)}%`;
        bar.appendChild(fill);
        card.appendChild(bar);
      }

      if (!state.owned) {
        const lock = document.createElement('span');
        lock.className = 'sc-lock';
        lock.innerHTML = iconMarkup('lock');
        card.appendChild(lock);
      }

      card.addEventListener('click', () => this.#onPick(tab.id, item, state));
      this.grid.appendChild(card);
    }

    if (this.noteEl) {
      this.noteEl.textContent =
        this.tab === 'skin'
          ? 'Les curseurs « exploit » se débloquent en jouant, les autres avec des pièces.'
          : 'Déblocages permanents sur cet appareil · les pièces se gagnent en jouant.';
    }

    this.#syncGhost();
  }

  #onPick(type, item, state) {
    if (!state.owned && state.unlock.kind !== 'coins') {
      this.audio?.denied();
      return;
    }
    const res = this.profile.selectItem(type, item);
    if (!res.ok) {
      this.audio?.denied();
      return;
    }
    if (res.bought) this.audio?.levelUp();
    else this.audio?.click();
    this.#paintGrid();
    this.#syncGhost();
    this.onEquip?.(this.profile);
  }

  /** Met l'aperçu à jour avec l'équipement courant. */
  #syncGhost() {
    const skin = CONFIG.skins.find((s) => s.id === this.profile.skin) || CONFIG.skins[0];
    this.ghost.color = skin.color;
    this.ghost.trailStyle = this.profile.trail;
    this.ghost.form = this.profile.form;
    this.blastStyle = this.profile.blast;
  }

  /* ------------------------------------------------------------ */
  /* Aperçu animé                                                 */
  /* ------------------------------------------------------------ */

  #startPreview() {
    const canvas = this.canvas;
    if (!canvas) return;
    this.#stopPreview();
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
    };
    resize();

    let last = performance.now();
    const trail = [];
    this.particles.reset();
    this.blastTimer = 1.2;

    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const t = now / 1000;

      // amplitude bornée : dans un tiroir large, le curseur ne doit pas se perdre
      const swing = Math.min(w * 0.28, h * 1.15);
      const px = w / 2 + Math.sin(t * 1.15) * swing + Math.sin(t * 0.47) * swing * 0.22;
      const py = h * 0.56 + Math.sin(t * 1.7 + 1.2) * h * 0.24;

      trail.push({ x: px, y: py, age: 0 });
      if (trail.length > 30) trail.shift();
      for (const p of trail) p.age += dt;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // fond : mini arène
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = '#1b1712';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.ellipse(w / 2, h / 2, Math.min(w * 0.42, h * 0.9), h * 0.42, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();

      // traînée
      this.ghost.trail = trail;
      const style = this.profile.trail;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < trail.length; i++) {
        const a = 1 - trail[i].age / 0.55;
        if (a <= 0) continue;
        if (style === 'dots' || style === 'spark') {
          ctx.globalAlpha = a * 0.55;
          ctx.fillStyle = this.ghost.color;
          ctx.beginPath();
          ctx.arc(trail[i].x, trail[i].y, (style === 'spark' ? 2.2 : 2.8) * (i / trail.length) * 2.2, 0, TAU);
          ctx.fill();
        } else {
          ctx.globalAlpha = a * 0.5;
          ctx.strokeStyle = this.ghost.color;
          ctx.lineWidth = Math.max(0.8, (i / trail.length) * 8);
          ctx.beginPath();
          ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
          ctx.lineTo(trail[i].x, trail[i].y);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // curseur : taille proportionnelle à l'aperçu
      const csize = Math.max(24, Math.min(46, h * 0.44));
      drawCursorShape(ctx, px - csize * 0.17, py - csize * 0.3, csize, CONFIG.cursor.tilt, this.ghost.color, {
        outline: 2.4,
        form: this.profile.form,
      });

      // démo d'explosion du style équipé
      this.blastTimer -= dt;
      if (this.blastTimer <= 0) {
        this.blastTimer = 2.6;
        const bx = w * (0.24 + Math.random() * 0.52);
        const by = h * (0.3 + Math.random() * 0.4);
        this.particles.death(bx, by, this.ghost.color, this.profile.blast);
        this.particles.ring(bx, by, 40, { color: hexAlpha(this.ghost.color, 0.9), width: 2.4, max: 0.44 });
      }
      this.particles.update(dt);
      this.particles.draw(ctx, (x, y) => [x, y], 1);

      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  #stopPreview() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }
}
