/**
 * BoomCursor — ui/ui.js
 * -------------------------------------------------------------
 * Toute la couche DOM : accueil, modales (Aide / Skins /
 * Paramètres / Partie privée), toasts, pause.
 *
 * L'UI ne simule rien : elle lit/écrit les réglages, déclenche des
 * callbacks (`actions`) et affiche l'état.
 */

import { CONFIG } from '../config.js';
import { makeRoomCode, clamp } from '../utils/math.js';
import { DEFAULT_SETTINGS, saveProfile, saveSettings, setUrlParam } from '../utils/storage.js';
import { hydrateIcons, iconMarkup, setIcon } from './icons.js';
import { drawCursorShape, hexAlpha } from '../renderer/cursors.js';

export class UI {
  /**
   * @param {object} opts
   * @param {object} opts.settings réglages courants (mutés ici)
   * @param {object} opts.profile  pseudo + skin (muté ici)
   * @param {AudioEngine} opts.audio
   * @param {object} opts.actions { onPlay, onReplay, onResume, onQuit, onSettings, onProfile }
   */
  constructor({ settings, profile, audio, actions = {} }) {
    this.settings = settings;
    this.profile = profile;
    this.audio = audio;
    this.actions = actions;

    this.modalRoot = document.getElementById('modal-root');
    this.modals = Array.from(document.querySelectorAll('.modal[data-modal-id]'));
    this.toastStack = document.getElementById('toast-stack');
    this.pauseOverlay = document.getElementById('overlay-pause');
    this.homeScreen = document.getElementById('screen-home');
    this.gameScreen = document.getElementById('screen-game');

    this.openModalId = null;
    this.roomCode = null;
    this.previewRaf = null;
    this._toasts = [];
  }

  init() {
    hydrateIcons(document);
    this.#buildDecor();
    this.#bindHome();
    this.#bindHover();
    this.#bindModals();
    this.#bindSettings();
    this.#bindSkins();
    this.#bindPrivate();
    this.#bindPause();
    this.#bindKeyboard();
  }

  /* ============================================================== */
  /* Écrans                                                        */
  /* ============================================================== */

  showHome() {
    this.homeScreen.classList.add('is-active');
    this.gameScreen.classList.remove('is-active');
    this.closeModals();
    this.hidePause();
  }

  showGame() {
    this.homeScreen.classList.remove('is-active');
    this.gameScreen.classList.add('is-active');
    this.closeModals();
    this.hidePause();
  }

  /* ============================================================== */
  /* Décor                                                         */
  /* ============================================================== */

  #buildDecor() {
    const host = document.getElementById('decor');
    if (!host) return;
    // Placement déterministe (stable d'une session à l'autre)
    const circles = [
      { x: 8, y: 18, s: 120, k: 'solid', d: 'a' },
      { x: 78, y: 12, s: 74, k: 'dashed', d: 'b' },
      { x: 88, y: 62, s: 160, k: 'solid', d: 'c' },
      { x: 16, y: 74, s: 58, k: 'accent', d: 'a' },
      { x: 34, y: 8, s: 34, k: 'accent', d: 'b' },
      { x: 62, y: 84, s: 96, k: 'dashed', d: 'c' },
      { x: 46, y: 46, s: 200, k: 'dashed', d: 'b' },
      { x: 4, y: 48, s: 46, k: 'solid', d: 'b' },
      { x: 70, y: 36, s: 28, k: 'accent', d: 'c' },
      { x: 92, y: 88, s: 44, k: 'solid', d: 'a' },
      { x: 26, y: 92, s: 66, k: 'dashed', d: 'b' },
      { x: 54, y: 6, s: 22, k: 'solid', d: 'c' },
    ];
    const frag = document.createDocumentFragment();
    for (const c of circles) {
      const i = document.createElement('i');
      i.className = `${c.k} drift-${c.d}`;
      i.style.left = `${c.x}%`;
      i.style.top = `${c.y}%`;
      i.style.width = `${c.s}px`;
      i.style.height = `${c.s}px`;
      i.style.marginLeft = `${-c.s / 2}px`;
      i.style.marginTop = `${-c.s / 2}px`;
      i.style.animationDelay = `${(c.x + c.y) * -0.12}s`;
      frag.appendChild(i);
    }
    host.appendChild(frag);
  }

  /* ============================================================== */
  /* Accueil                                                       */
  /* ============================================================== */

  #bindHome() {
    const pseudo = document.getElementById('pseudo');
    pseudo.value = this.profile.pseudo || '';
    pseudo.addEventListener('input', () => {
      this.profile.pseudo = pseudo.value.trim().slice(0, 12);
      saveProfile(this.profile);
    });
    pseudo.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.audio.click();
        this.actions.onPlay?.({ mode: 'solo' });
      }
    });

    document.getElementById('btn-play').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.actions.onPlay?.({ mode: 'solo' });
    });

    document.getElementById('btn-private').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.openModal('private');
    });
  }

  /* ============================================================== */
  /* Modales                                                       */
  /* ============================================================== */

  /** Petit tick au survol : le jeu « répond » avant même le clic. */
  #bindHover() {
    let last = 0;
    document.addEventListener(
      'pointerover',
      (e) => {
        const t = e.target;
        if (!t || !t.closest) return;
        if (!t.closest('button, .btn-primary, .btn-secondary, .chip-btn')) return;
        const now = performance.now();
        if (now - last < 55) return;
        last = now;
        this.audio.hover();
      },
      true,
    );
  }

  #bindModals() {
    document.querySelectorAll('[data-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.click();
        this.openModal(btn.getAttribute('data-modal'));
      });
    });

    this.modals.forEach((m) => {
      m.querySelectorAll('[data-close-modal]').forEach((btn) =>
        btn.addEventListener('click', () => {
          this.audio.click();
          this.closeModals();
        }),
      );
    });

    const backdrop = this.modalRoot.querySelector('.modal-backdrop');
    backdrop?.addEventListener('click', () => this.closeModals());
  }

  openModal(id) {
    const target = this.modals.find((m) => m.getAttribute('data-modal-id') === id);
    if (!target) return;
    const wasOpen = !!this.openModalId;
    this.modals.forEach((m) => (m.hidden = m !== target));
    this.modalRoot.hidden = false;
    this.openModalId = id;
    if (!wasOpen) this.audio?.uiOpen();
    // petite animation d'entrée rejouée
    target.style.animation = 'none';
    void target.offsetHeight;
    target.style.animation = '';
    if (id === 'skins') this.#startPreview();
    else this.#stopPreview();
  }

  closeModals() {
    const wasOpen = !!this.openModalId;
    this.modalRoot.hidden = true;
    this.openModalId = null;
    this.#stopPreview();
    if (wasOpen) this.audio?.uiClose();
  }

  get hasModalOpen() {
    return !this.modalRoot.hidden;
  }

  /* ============================================================== */
  /* Paramètres                                                    */
  /* ============================================================== */

  #bindSettings() {
    const s = this.settings;
    const el = {
      sens: document.getElementById('set-sens'),
      speed: document.getElementById('set-speed'),
      smooth: document.getElementById('set-smooth'),
      vol: document.getElementById('set-vol'),
      mute: document.getElementById('set-mute'),
      reset: document.getElementById('set-reset'),
      outSens: document.getElementById('out-sens'),
      outSpeed: document.getElementById('out-speed'),
      outSmooth: document.getElementById('out-smooth'),
      outVol: document.getElementById('out-vol'),
    };

    const paint = () => {
      el.sens.value = String(s.sensitivity);
      el.speed.value = String(s.maxSpeed);
      el.smooth.value = String(s.smoothing);
      el.vol.value = String(s.volume);
      el.outSens.textContent = `${s.sensitivity.toFixed(2)}×`;
      el.outSpeed.textContent = String(Math.round(s.maxSpeed));
      el.outSmooth.textContent = `${Math.round(s.smoothing * 100)}%`;
      el.outVol.textContent = `${Math.round(s.volume * 100)}%`;
      el.mute.setAttribute('aria-checked', String(!!s.muted));
      el.mute.classList.toggle('is-on', !!s.muted);
    };
    this.paintSettings = paint;
    paint();

    el.sens.addEventListener('input', () => {
      s.sensitivity = clamp(parseFloat(el.sens.value), 0.35, 2.5);
      paint();
      this.#commitSettings();
    });
    el.speed.addEventListener('input', () => {
      s.maxSpeed = clamp(parseFloat(el.speed.value), 900, 5200);
      paint();
      this.#commitSettings();
    });
    el.smooth.addEventListener('input', () => {
      s.smoothing = clamp(parseFloat(el.smooth.value), 0, 1);
      paint();
      this.#commitSettings();
    });
    el.vol.addEventListener('input', () => {
      s.volume = clamp(parseFloat(el.vol.value), 0, 1);
      if (s.volume > 0 && s.muted) s.muted = false;
      paint();
      this.#commitSettings();
    });

    el.mute.addEventListener('click', () => {
      s.muted = !s.muted;
      paint();
      this.#commitSettings();
      if (!s.muted) this.audio.click();
    });

    el.reset.addEventListener('click', () => {
      Object.assign(s, DEFAULT_SETTINGS);
      paint();
      this.#commitSettings();
      this.audio.click();
    });
  }

  #commitSettings() {
    saveSettings(this.settings);
    this.audio.setVolume(this.settings.volume);
    this.audio.setMuted(this.settings.muted);
    this.actions.onSettings?.(this.settings);
  }

  /* ============================================================== */
  /* Skins                                                         */
  /* ============================================================== */

  #bindSkins() {
    const swatchHost = document.getElementById('skin-swatches');
    const trailHost = document.getElementById('trail-options');

    const paintSelection = () => {
      swatchHost.querySelectorAll('.swatch').forEach((b) => {
        b.classList.toggle('is-selected', b.dataset.skin === this.profile.skin);
      });
      trailHost.querySelectorAll('.trail-opt').forEach((b) => {
        b.classList.toggle('is-selected', b.dataset.trail === this.currentTrail());
      });
    };
    this.paintSkins = paintSelection;

    for (const skin of CONFIG.skins) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.dataset.skin = skin.id;
      b.style.background = skin.color;
      b.setAttribute('aria-label', skin.name);
      b.title = skin.name;
      b.addEventListener('click', () => {
        this.profile.skin = skin.id;
        this.profile.trail = skin.trail;
        saveProfile(this.profile);
        this.audio.click();
        paintSelection();
        this.actions.onProfile?.(this.profile);
      });
      swatchHost.appendChild(b);
    }

    for (const t of CONFIG.trails) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'trail-opt';
      b.dataset.trail = t.id;
      b.textContent = t.name;
      b.addEventListener('click', () => {
        this.profile.trail = t.id;
        saveProfile(this.profile);
        this.audio.click();
        paintSelection();
        this.actions.onProfile?.(this.profile);
      });
      trailHost.appendChild(b);
    }

    paintSelection();
  }

  currentTrail() {
    if (this.profile.trail) return this.profile.trail;
    const skin = CONFIG.skins.find((s) => s.id === this.profile.skin) || CONFIG.skins[0];
    return skin.trail;
  }

  currentSkin() {
    return CONFIG.skins.find((s) => s.id === this.profile.skin) || CONFIG.skins[0];
  }

  /** Aperçu animé : un curseur en mouvement avec sa traînée. */
  #startPreview() {
    const stage = document.getElementById('skin-preview-stage');
    if (!stage) return;
    this.#stopPreview();
    stage.innerHTML = '';
    const canvas = document.createElement('canvas');
    stage.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      const r = stage.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
    };
    resize();

    const trail = [];
    let last = performance.now();

    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const skin = this.currentSkin();
      const t = now / 1000;

      // trajectoire de Lissajous dans la zone d'aperçu
      const px = w / 2 + Math.sin(t * 1.15) * w * 0.3 + Math.sin(t * 0.47) * w * 0.06;
      const py = h / 2 + Math.sin(t * 1.7 + 1.2) * h * 0.26;

      trail.push({ x: px, y: py, age: 0 });
      if (trail.length > 26) trail.shift();
      for (const p of trail) p.age += dt;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // traînée
      const style = this.currentTrail();
      if (style === 'fade') {
        for (let i = 1; i < trail.length; i++) {
          const a = 1 - trail[i].age / 0.42;
          if (a <= 0) continue;
          ctx.globalAlpha = a * 0.5;
          ctx.strokeStyle = skin.color;
          ctx.lineWidth = 1 + (i / trail.length) * 5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
          ctx.lineTo(trail[i].x, trail[i].y);
          ctx.stroke();
        }
      } else {
        for (let i = 0; i < trail.length; i++) {
          const a = 1 - trail[i].age / 0.42;
          if (a <= 0) continue;
          const rr = (style === 'spark' ? 2.2 : 3) * (i / trail.length);
          ctx.globalAlpha = a * 0.55;
          ctx.fillStyle = skin.color;
          ctx.beginPath();
          ctx.arc(trail[i].x, trail[i].y, Math.max(0.4, rr), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // halo + curseur
      const g = ctx.createRadialGradient(px, py, 0, px, py, 40);
      g.addColorStop(0, hexAlpha(skin.color, 0.2));
      g.addColorStop(1, hexAlpha(skin.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(px - 40, py - 40, 80, 80);

      drawCursorShape(ctx, px - 7, py - 11, 30, CONFIG.cursor.tilt, skin.color, { outline: 2.4 });

      this.previewRaf = requestAnimationFrame(loop);
    };
    this.previewRaf = requestAnimationFrame(loop);
  }

  #stopPreview() {
    if (this.previewRaf) cancelAnimationFrame(this.previewRaf);
    this.previewRaf = null;
  }

  /* ============================================================== */
  /* Partie privée                                                 */
  /* ============================================================== */

  #bindPrivate() {
    const codeInput = document.getElementById('room-code');
    const result = document.getElementById('room-result');
    const codeOut = document.getElementById('room-code-out');
    const copyBtn = document.getElementById('btn-copy');
    const copyLabel = document.getElementById('copy-label');
    const note = document.getElementById('private-note');

    const normalize = (v) => (v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

    codeInput.addEventListener('input', () => {
      codeInput.value = normalize(codeInput.value);
    });

    // Salon présent dans l'URL (?room=XXXXX)
    try {
      const fromUrl = new URL(window.location.href).searchParams.get('room');
      if (fromUrl) codeInput.value = normalize(fromUrl);
    } catch {
      /* noop */
    }

    const revealRoom = (code) => {
      this.roomCode = code;
      codeOut.textContent = code;
      result.hidden = false;
      setUrlParam('room', code);
      note.textContent = CONFIG.network.url
        ? 'Partage le lien : les joueurs rejoignent ton salon automatiquement.'
        : 'Aucun serveur configuré : la partie se lance en local avec des bots, mais le code et le lien fonctionnent déjà.';
    };

    document.getElementById('btn-create').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      revealRoom(makeRoomCode());
    });

    document.getElementById('btn-join').addEventListener('click', () => {
      const code = normalize(codeInput.value);
      if (code.length < 5) {
        this.audio.error();
        this.toast('Code invalide (5 caractères)', 'warn');
        return;
      }
      this.audio.click();
      revealRoom(code);
    });

    copyBtn.addEventListener('click', async () => {
      const code = this.roomCode || normalize(codeInput.value);
      if (!code) return;
      let link = '';
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('room', code);
        link = url.toString();
      } catch {
        link = `room=${code}`;
      }
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        // repli : champ temporaire
        const tmp = document.createElement('input');
        tmp.value = link;
        document.body.appendChild(tmp);
        tmp.select();
        try {
          document.execCommand('copy');
        } catch {
          /* noop */
        }
        tmp.remove();
      }
      this.audio.click();
      copyLabel.textContent = 'Lien copié !';
      copyBtn.querySelector('span[data-icon]').innerHTML = iconMarkup('check');
      setTimeout(() => {
        copyLabel.textContent = 'Copier le lien d’invitation';
        copyBtn.querySelector('span[data-icon]').innerHTML = iconMarkup('link');
      }, 1800);
    });

    document.getElementById('btn-start-room').addEventListener('click', () => {
      this.audio.click();
      this.actions.onPlay?.({ mode: 'private', room: this.roomCode || normalize(codeInput.value) });
    });
  }

  /* ============================================================== */
  /* Pause                                                         */
  /* ============================================================== */

  #bindPause() {
    document.getElementById('btn-resume').addEventListener('click', () => {
      this.audio.click();
      this.actions.onResume?.();
    });
    document.getElementById('btn-quit').addEventListener('click', () => {
      this.audio.click();
      this.actions.onQuit?.();
    });
    this.pauseOverlay.addEventListener('click', (e) => {
      if (e.target === this.pauseOverlay) this.actions.onResume?.();
    });
  }

  showPause() {
    this.pauseOverlay.hidden = false;
  }

  hidePause() {
    this.pauseOverlay.hidden = true;
  }

  get pauseVisible() {
    return !this.pauseOverlay.hidden;
  }

  /* ============================================================== */
  /* Clavier                                                       */
  /* ============================================================== */

  #bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.hasModalOpen) {
        e.preventDefault();
        this.closeModals();
      }
    });
  }

  /* ============================================================== */
  /* Toasts                                                        */
  /* ============================================================== */

  toast(text, kind = 'info') {
    if (!text) return;
    // évite les doublons collés
    if (this._toasts.some((t) => t.text === text && performance.now() - t.at < 900)) return;

    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<i></i><span>${text}</span>`;
    const kindClass = {
      dead: 'is-dead',
      zone: 'is-warm',
      warn: 'is-warm',
      bonus: 'is-bonus',
      event: 'is-event',
      kill: 'is-kill',
      start: 'is-event',
    }[kind];
    if (kindClass) el.classList.add(kindClass);
    this.toastStack.appendChild(el);

    const entry = { text, at: performance.now(), el };
    this._toasts.push(entry);

    setTimeout(() => {
      el.classList.add('is-out');
      setTimeout(() => {
        el.remove();
        this._toasts = this._toasts.filter((t) => t !== entry);
      }, 240);
    }, 2000);

    // maximum 3 toasts simultanés
    while (this.toastStack.children.length > 3) {
      this.toastStack.firstChild.remove();
    }
  }

  /* ============================================================== */
  /* Divers                                                        */
  /* ============================================================== */

  getPseudo() {
    const input = document.getElementById('pseudo');
    const value = (input?.value || '').trim().slice(0, 12);
    return value || 'Curseur';
  }

  refreshSettingsUI() {
    this.paintSettings?.();
    this.paintSkins?.();
  }
}
