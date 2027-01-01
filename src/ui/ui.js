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
import { clamp } from '../utils/math.js';
import { DEFAULT_SETTINGS, saveSettings, setUrlParam } from '../utils/storage.js';
import { hydrateIcons, iconMarkup } from './icons.js';
import { setHighContrast } from '../renderer/theme.js';
import { setLang, getLang } from '../i18n.js';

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
    this._toasts = [];
  }

  init() {
    hydrateIcons(document);
    this.#buildDecor();
    this.#bindHome();
    this.#bindHover();
    this.#bindModals();
    this.#bindSettings();
    this.#bindPrivate();
    this.#bindPause();
    this.#bindKeyboard();
    this.#bindReconnect();
    this.#paintRail(null);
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
    const capsName = document.getElementById('caps-name');
    const paintName = () => {
      if (capsName) capsName.textContent = this.profile.pseudo || 'Curseur';
    };
    if (pseudo) {
      pseudo.value = this.profile.pseudo || '';
      pseudo.addEventListener('input', () => {
        this.profile.pseudo = pseudo.value.trim().slice(0, 12);
        this.profile.save?.();
        paintName();
      });
      pseudo.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          pseudo.blur();
          this.toggleQueue();
        }
      });
    }
    paintName();

    /* --- l'arène cliquable met en file d'attente --- */
    document.getElementById('btn-queue')?.addEventListener('click', () => this.toggleQueue());
    document.getElementById('btn-play')?.addEventListener('click', () => this.toggleQueue());
    /* --- accès direct Solo : partie locale immédiate, hors file --- */
    document.getElementById('btn-solo')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.actions.onSolo?.();
    });

    /* --- raccourci son --- */
    const sound = document.getElementById('btn-sound');
    this.paintSound = () => {
      if (!sound) return;
      const muted = !!this.settings.muted;
      sound.setAttribute('aria-pressed', String(muted));
      sound.setAttribute('aria-label', muted ? 'Réactiver le son' : 'Couper le son');
      const ico = sound.querySelector('[data-icon]');
      if (ico) ico.innerHTML = iconMarkup(muted ? 'mute' : 'sound');
    };
    sound?.addEventListener('click', () => {
      this.audio.unlock();
      this.settings.muted = !this.settings.muted;
      this.paintSound();
      this.paintSettings?.();
      this.#commitSettings();
      if (!this.settings.muted) this.audio.click();
    });
    this.paintSound();

    /* --- thème --- */
    const theme = document.getElementById('btn-theme');
    this.paintTheme = () => {
      if (!theme) return;
      const dark = document.documentElement.dataset.theme === 'dark';
      theme.setAttribute('aria-pressed', String(dark));
      theme.setAttribute('aria-label', dark ? 'Passer en thème clair' : 'Passer en thème sombre');
      const ico = theme.querySelector('[data-icon]');
      if (ico) ico.innerHTML = iconMarkup(dark ? 'sun' : 'moon');
    };
    theme?.addEventListener('click', () => {
      this.audio.click();
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      this.setTheme(next);
    });
    let savedTheme = 'light';
    try {
      savedTheme = localStorage.getItem('boomcursor.theme') || 'light';
    } catch {
      savedTheme = 'light';
    }
    this.setTheme(savedTheme, true);
  }

  /** Applique le thème et le mémorise. */
  setTheme(name, silent = false) {
    document.documentElement.dataset.theme = name === 'dark' ? 'dark' : 'light';
    try {
      localStorage.setItem('boomcursor.theme', name === 'dark' ? 'dark' : 'light');
    } catch {
      /* navigation privée : on ignore */
    }
    this.paintTheme?.();
    if (!silent) this.actions.onTheme?.(name);
  }

  /** Entre ou sort de la file d'attente de l'arène publique. */
  toggleQueue() {
    this.audio.unlock();
    this.audio.click();
    this.actions.onQueueToggle?.(this.queueProfile());
  }

  /** Portrait envoyé au serveur (pseudo + équipement). */
  queueProfile() {
    const skin = this.currentSkin();
    return {
      name: this.getPseudo(),
      color: skin.color,
      skin: skin.id,
      trail: this.currentTrail(),
      form: this.profile.form,
      blast: this.profile.blast,
    };
  }

  /**
   * Peint l'arène cliquable.
   * @param {{count:number, need:number, you:boolean, online:boolean, busy:boolean}} state
   */
  setQueue(state) {
    this.queue = { need: 15, ...state };
    const count = this.queue.count || 0;
    const need = this.queue.need || 15;
    const you = !!this.queue.you;
    const connecting = !!this.queue.connecting;
    const online = this.queue.online !== false;

    const countEl = document.getElementById('queue-count');
    const cta = document.getElementById('queue-cta');
    const kicker = document.getElementById('queue-kicker');
    const card = document.getElementById('btn-queue');

    if (countEl) countEl.innerHTML = `${count}<span class="ac-sep">/</span>${need}`;
    if (card) {
      card.classList.toggle('is-queued', you);
      card.classList.toggle('is-offline', !online && !connecting);
      card.classList.toggle('is-full', online && count >= need);
      card.setAttribute('aria-pressed', String(you));
      card.style.setProperty('--queue-ratio', String(Math.min(1, count / need)));
      // Points autour du cercle : un point par joueur présent dans la file
      const dots = card.querySelectorAll('.arena-card-dots i');
      dots.forEach((d, i) => d.classList.toggle('is-on', i < count));
    }
    // Compteur qui « pop » à chaque changement + son qui monte avec la file
    const prevCount = this._lastQueueCount;
    if (prevCount !== undefined && prevCount !== count) {
      if (countEl) {
        countEl.classList.remove('is-popping');
        void countEl.offsetWidth;
        countEl.classList.add('is-popping');
      }
      if (online && !connecting) this.audio.queueTick?.(count, need);
    }
    this._lastQueueCount = count;
    if (kicker) {
      if (connecting) kicker.textContent = 'CONNEXION AU SERVEUR…';
      else if (online && count >= need)
        kicker.textContent = you
          ? 'FILE COMPLÈTE · À TOI DE JOUER'
          : 'FILE COMPLÈTE · DÉPART IMMINENT';
      else
        kicker.textContent = online
          ? you
            ? 'TU ES DANS LA FILE'
            : 'ARÈNE PUBLIQUE'
          : 'SERVEUR HORS LIGNE';
    }
    if (cta) {
      if (connecting) {
        cta.textContent = 'CHARGEMENT…';
      } else if (!online) {
        cta.textContent = 'JOUER EN LOCAL (BOTS)';
      } else if (you) {
        const waitMs = Number(this.queue.wait) || 18000;
        const since = Number(this.queue.since) || 0;
        const left = since ? Math.max(0, Math.ceil((waitMs - (Date.now() - since)) / 1000)) : null;
        cta.textContent = left !== null ? `DÉPART DANS ${left}s · ANNULER` : 'CLIQUE POUR ANNULER';
      } else {
        cta.textContent = count > 0 ? 'REJOINDRE LA FILE' : 'CLIQUE POUR JOUER';
      }
    }
    const rail = document.querySelector('.rail-play .rail-label');
    if (rail) rail.textContent = you ? 'Annuler' : 'Jouer';
  }

  /** Décompte cinématique 3 · 2 · 1 · GO ! au lancement d'une partie. */
  showLaunchCount(step) {
    const wrap = document.getElementById('launch-count');
    if (!wrap) return;
    const num = wrap.querySelector('.launch-num');
    if (!num) return;
    num.textContent = step > 0 ? String(step) : 'GO !';
    num.classList.toggle('is-go', step <= 0);
    num.style.animation = 'none';
    void num.offsetWidth;
    num.style.animation = '';
    wrap.classList.add('is-show');
    clearTimeout(this._launchTimer);
    if (step <= 0) {
      this._launchTimer = setTimeout(() => wrap.classList.remove('is-show'), 640);
    }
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
    const drawer = target.classList.contains('drawer');
    this.modalRoot.dataset.variant = drawer ? 'drawer' : 'panel';
    document.body.classList.toggle('drawer-open', drawer);
    this.openModalId = id;
    this.#paintRail(id);
    if (!wasOpen) this.audio?.uiOpen();
    // petite animation d'entrée rejouée
    target.style.animation = 'none';
    void target.offsetHeight;
    target.style.animation = '';
    if (id === 'skins' && this.shop) this.shop.mount();
    else if (this.shop) this.shop.unmount();
    if (id === 'private') this.actions.onPrivateOpen?.();
  }

  /** Met le bouton du rail correspondant en surbrillance. */
  #paintRail(openId) {
    document.querySelectorAll('.rail-btn[data-modal]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-modal') === openId);
    });
    // par défaut c'est « Jouer » qui est en surbrillance
    document.querySelector('.rail-play')?.classList.toggle('is-active', !openId);
  }

  closeModals() {
    const wasOpen = !!this.openModalId;
    this.modalRoot.hidden = true;
    this.modalRoot.dataset.variant = '';
    document.body.classList.remove('drawer-open');
    this.openModalId = null;
    this.#paintRail(null);
    if (this.shop) this.shop.unmount();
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
      fullscreen: document.getElementById('set-fullscreen'),
      contrast: document.getElementById('set-contrast'),
      reducefx: document.getElementById('set-reducefx'),
      distinct: document.getElementById('set-distinct'),
      mobile: document.getElementById('set-mobile'),
      lang: document.getElementById('set-lang'),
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
      const fsOn = !!document.fullscreenElement;
      el.fullscreen?.setAttribute('aria-checked', String(fsOn));
      el.fullscreen?.classList.toggle('is-on', fsOn);
      el.contrast?.setAttribute('aria-checked', String(!!s.contrast));
      el.contrast?.classList.toggle('is-on', !!s.contrast);
      el.reducefx?.setAttribute('aria-checked', String(!!s.reduceFx));
      el.reducefx?.classList.toggle('is-on', !!s.reduceFx);
      el.distinct?.setAttribute('aria-checked', String(!!s.distinct));
      el.distinct?.classList.toggle('is-on', !!s.distinct);
      el.mobile?.setAttribute('aria-checked', String(!!s.mobile));
      el.mobile?.classList.toggle('is-on', !!s.mobile);
    };
    this.paintSettings = paint;
    paint();
    this.applyContrast(!!s.contrast);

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

    el.fullscreen?.addEventListener('click', () => {
      this.toggleFullscreen();
    });
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement;
      el.fullscreen?.setAttribute('aria-checked', String(on));
      el.fullscreen?.classList.toggle('is-on', on);
    });

    el.contrast?.addEventListener('click', () => {
      s.contrast = !s.contrast;
      this.applyContrast(!!s.contrast);
      paint();
      this.#commitSettings();
      this.audio.click();
    });

    el.reducefx?.addEventListener('click', () => {
      s.reduceFx = !s.reduceFx;
      paint();
      this.#commitSettings();
      this.audio.click();
    });

    el.distinct?.addEventListener('click', () => {
      s.distinct = !s.distinct;
      paint();
      this.#commitSettings();
      this.audio.click();
    });

    el.mobile?.addEventListener('click', () => {
      s.mobile = !s.mobile;
      this.actions.onSettings?.(s); // applique le zoom mobile immédiatement
      paint();
      this.#commitSettings();
      this.audio.click();
    });

    // Sélecteur de langue : applique immédiatement et retraduit l'UI.
    if (el.lang) {
      el.lang.value = getLang();
      el.lang.addEventListener('change', () => {
        const lang = el.lang.value;
        setLang(lang);
        paint();
        this.audio.click();
      });
    }

    el.reset.addEventListener('click', () => {
      Object.assign(s, DEFAULT_SETTINGS);
      this.applyContrast(!!s.contrast);
      paint();
      this.#commitSettings();
      this.audio.click();
    });
  }

  /** Mode contraste élevé / daltonien : UI (CSS) + Canvas, persistant. */
  applyContrast(on) {
    document.documentElement.dataset.contrast = on ? 'high' : '';
    setHighContrast(on);
  }

  /** Plein écran on/off (Fullscreen API), resynchronisé sur `fullscreenchange`. */
  toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch?.(() => {});
      } else {
        const p = document.documentElement.requestFullscreen?.();
        if (p && p.catch) {
          p.catch(() => this.toast('Plein écran refusé par le navigateur', 'warn'));
        }
      }
    } catch {
      this.toast('Plein écran non disponible ici', 'warn');
    }
  }

  /** Ping réseau dans le salon privé : valeur + qualité en toutes lettres. */
  setLobbyPing(ms) {
    const el = document.getElementById('lobby-ping');
    if (!el) return;
    if (typeof ms !== 'number' || !Number.isFinite(ms)) {
      el.textContent = 'Ping —';
      el.dataset.quality = '';
      return;
    }
    const q = ms < 80 ? 'BON' : ms < 180 ? 'MOYEN' : 'ÉLEVÉ';
    el.textContent = `Ping ${Math.round(ms)} ms · ${q}`;
    el.dataset.quality = ms < 80 ? 'good' : ms < 180 ? 'mid' : 'bad';
  }

  #bindReconnect() {
    document.getElementById('btn-reconnect-retry')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.actions.onReconnectRetry?.();
    });
  }

  /** « Reconnexion… » + compte à rebours du délai de grâce restant. */
  showReconnect(graceMs = 15000) {
    const overlay = document.getElementById('reconnect-overlay');
    const count = document.getElementById('reconnect-count');
    if (!overlay) return;
    overlay.hidden = false;
    const deadline = Date.now() + Math.max(1000, graceMs || 15000);
    clearInterval(this._reconnectTimer);
    const paint = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (count) count.textContent = `Retour dans le salon en cours… (${left} s restantes)`;
    };
    paint();
    this._reconnectTimer = setInterval(paint, 250);
  }

  hideReconnect() {
    const overlay = document.getElementById('reconnect-overlay');
    if (overlay) overlay.hidden = true;
    clearInterval(this._reconnectTimer);
    this._reconnectTimer = null;
  }

  #commitSettings() {
    saveSettings(this.settings);
    this.audio.setVolume(this.settings.volume);
    this.audio.setMuted(this.settings.muted);
    this.actions.onSettings?.(this.settings);
  }

  /* ============================================================== */
  currentTrail() {
    if (this.profile?.trail) return this.profile.trail;
    const skin = CONFIG.skins.find((s) => s.id === this.profile.skin) || CONFIG.skins[0];
    return skin.trail;
  }

  currentSkin() {
    return CONFIG.skins.find((s) => s.id === this.profile.skin) || CONFIG.skins[0];
  }

  /** Met à jour la couleur des petits curseurs de l'accueil (capsule + champ pseudo). */
  paintCursorSwatches() {
    const color = this.currentSkin().color;
    document.querySelectorAll('.caps-cursor, .name-cursor').forEach((path) => {
      path.setAttribute('fill', color);
    });
  }

  /* ============================================================== */
  /* Partie privée                                                 */
  /* ============================================================== */

  #bindPrivate() {
    this.el = this.el || {};
    const codeInput = document.getElementById('room-code');
    const entry = document.getElementById('private-entry');
    const lobby = document.getElementById('private-lobby');
    const codeOut = document.getElementById('room-code-out');
    const copyBtn = document.getElementById('btn-copy-room');
    const copyLabel = document.getElementById('copy-label');
    const note = document.getElementById('private-note');
    const createBtn = document.getElementById('btn-create');
    const createLabel = document.getElementById('btn-create-label');
    const joinBtn = document.getElementById('btn-join');
    const startBtn = document.getElementById('btn-start-room');
    const startLabel = document.getElementById('btn-start-room-label');
    const waitEl = document.getElementById('lobby-wait');
    const listEl = document.getElementById('lobby-list');
    const countEl = document.getElementById('lobby-count');
    const statusBox = document.getElementById('server-status');
    const statusTitle = document.getElementById('server-status-title');
    const statusDetail = document.getElementById('server-status-detail');
    const retryBtn = document.getElementById('btn-retry-server');
    const errorBox = document.getElementById('room-error');
    const errorText = document.getElementById('room-error-text');
    const roomOptionsEl = document.getElementById('room-options');
    const optMax = document.getElementById('room-opt-max');
    const optZone = document.getElementById('room-opt-zone');
    const optWind = document.getElementById('room-opt-wind');
    const optTnt = document.getElementById('room-opt-tnt');
    const optMode = document.getElementById('room-opt-mode');

    let serverState = {
      status: 'connecting',
      detail: 'Vérification du serveur WebSocket natif…',
      url: '',
      latencyMs: null,
    };
    let pendingAction = null;

    const normalize = (v) =>
      (v || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, CONFIG.network.roomCodeLength);

    const syncButtons = () => {
      const busy = !!pendingAction;
      const isOnline = serverState.status === 'online';
      const isConnecting = serverState.status === 'connecting';

      if (createBtn) createBtn.disabled = busy;
      if (joinBtn) joinBtn.disabled = busy;
      if (createLabel) {
        createLabel.textContent = pendingAction === 'create' ? 'Création…' : 'Créer un salon';
      }
      if (joinBtn) {
        joinBtn.textContent = pendingAction === 'join' ? 'Connexion…' : 'Rejoindre';
      }
      if (retryBtn) {
        retryBtn.disabled = isConnecting;
        retryBtn.textContent = isConnecting ? 'Test…' : 'Réessayer';
      }
      if (startBtn && !startBtn.hidden) {
        const playersCount = Number(countEl?.textContent) || 0;
        startBtn.disabled = busy || !isOnline || playersCount < 1;
      }
      if (startLabel) {
        startLabel.textContent = pendingAction === 'start' ? 'Lancement…' : 'Lancer la partie';
      }
    };

    this.setRoomError = (message) => {
      if (!errorBox || !errorText) return;
      const clean = String(message || '').trim();
      errorText.textContent = clean;
      errorBox.hidden = !clean;
    };

    // Options de salon récupérées depuis les <select> (custom).
    this.getRoomOptions = () => {
      const num = (el, fallback) => {
        const n = Number(el?.value);
        return Number.isFinite(n) ? n : fallback;
      };
      return {
        maxPlayers: Math.round(num(optMax, 8)),
        zoneSpeed: num(optZone, 1),
        wind: num(optWind, 1),
        tnt: num(optTnt, 1),
        mode: optMode?.value === 'teams' ? 'teams' : 'solo',
      };
    };

    this.setRoomPending = (action) => {
      pendingAction = action || null;
      if (action) this.setRoomError('');
      syncButtons();
    };

    this.setServerStatus = (info = {}) => {
      serverState = { ...serverState, ...info };
      const st = serverState.status || 'offline';
      if (statusBox) statusBox.dataset.state = st;

      if (statusTitle) {
        if (st === 'online') {
          statusTitle.textContent = serverState.latencyMs
            ? `Serveur en ligne · ${serverState.latencyMs} ms`
            : 'Serveur en ligne';
        } else if (st === 'connecting') {
          statusTitle.textContent = 'Connexion au serveur…';
        } else {
          statusTitle.textContent = 'Serveur hors ligne';
        }
      }

      if (statusDetail) {
        if (st === 'online') {
          statusDetail.textContent = serverState.url
            ? `Connecté à ${serverState.url}`
            : 'Liaison temps réel prête pour les salons privés.';
        } else if (st === 'connecting') {
          statusDetail.textContent =
            serverState.detail || 'Vérification du serveur WebSocket natif…';
        } else {
          let hostInfo = '';
          if (serverState.url) hostInfo = ` (${serverState.url})`;
          if (serverState.reason === 'static-host') {
            statusDetail.textContent = `${serverState.detail} Ouvre le jeu depuis l'adresse serveur hébergée ou ajoute ?server=https://… à l'URL.`;
          } else {
            statusDetail.textContent = `${serverState.detail || 'Impossible de joindre le serveur WebSocket natif.'}${hostInfo}`;
          }
        }
      }

      if (st === 'online' && errorBox && !errorBox.hidden) {
        if (
          /serveur|socket\.io|délai dépassé|injoignable|hébergeur statique/i.test(
            errorText?.textContent || '',
          )
        ) {
          this.setRoomError('');
        }
      }

      if (note && !this.roomCode) {
        note.textContent =
          st === 'offline'
            ? "Tu peux quand même jouer en solo contre des bots en cliquant sur l'arène d'accueil."
            : 'Le salon se joue en ligne : le créateur lance la partie quand tout le monde est là.';
      }

      syncButtons();
      if (roomOptionsEl) roomOptionsEl.hidden = serverState.status !== 'online';
    };

    retryBtn?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.setRoomError('');
      this.actions.onServerRetry?.();
    });

    codeInput?.addEventListener('input', () => {
      codeInput.value = normalize(codeInput.value);
      if (codeInput.value.length === CONFIG.network.roomCodeLength) this.setRoomError('');
    });

    // Salon présent dans l'URL (?room=XXXX)
    try {
      const fromUrl = new URL(window.location.href).searchParams.get('room');
      if (fromUrl && codeInput) codeInput.value = normalize(fromUrl);
    } catch {
      /* noop */
    }

    this.showLobby = (room) => {
      if (!entry || !lobby) return;
      if (roomOptionsEl) roomOptionsEl.hidden = !!room;
      if (!room) {
        entry.hidden = false;
        lobby.hidden = true;
        this.roomCode = null;
        if (waitEl) waitEl.hidden = true;
        setUrlParam('room', null);
        if (note) {
          note.textContent =
            serverState.status === 'offline'
              ? "Tu peux quand même jouer en solo contre des bots en cliquant sur l'arène d'accueil."
              : 'Le salon se joue en ligne : le créateur lance la partie quand tout le monde est là.';
        }
        syncButtons();
        return;
      }
      this.setRoomError('');
      this.roomCode = room.code;
      entry.hidden = true;
      lobby.hidden = false;
      codeOut.textContent = room.code;
      codeOut.title = 'Cliquer pour copier le code';
      codeOut.classList.remove('is-copied');
      setUrlParam('room', room.code);
      note.textContent = 'Partage le lien : tes amis arrivent directement dans ce salon.';

      const players = room.players || [];
      if (countEl) countEl.textContent = String(players.length);
      if (listEl) {
        listEl.innerHTML = '';
        for (const p of players) {
          const li = document.createElement('li');
          li.className = 'lobby-row';
          const dot = document.createElement('span');
          dot.className = 'lobby-dot';
          const c = p.color || '#e8590c';
          dot.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 3.1 19.6 12l-6.9 1.5-2.4 5.9z" fill="${c}" stroke="#1b1712" stroke-width="2" stroke-linejoin="round"/></svg>`;
          const name = document.createElement('span');
          name.className = 'lobby-name';
          name.textContent = p.away ? `${p.name} · hors ligne` : p.name;
          li.append(dot, name);
          if (p.host) {
            const tag = document.createElement('span');
            tag.className = 'lobby-tag';
            tag.textContent = '👑 HÔTE';
            li.appendChild(tag);
          }
          if (p.away) li.classList.add('is-away');
          if (p.id === room.you) li.classList.add('is-me');
          listEl.appendChild(li);
        }
      }
      const isHost = room.hostId === room.you;
      if (startBtn) {
        startBtn.hidden = !isHost;
      }
      if (waitEl) {
        if (room.started) {
          waitEl.hidden = false;
          waitEl.textContent = 'Partie en cours…';
        } else if (!isHost) {
          waitEl.hidden = false;
          waitEl.textContent = "En attente de l'hôte…";
        } else {
          waitEl.hidden = true;
        }
      }
      syncButtons();
    };

    createBtn?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.setRoomError('');
      this.actions.onRoomCreate?.(this.queueProfile(), this.getRoomOptions());
    });

    joinBtn?.addEventListener('click', () => {
      this.audio.unlock();
      const code = normalize(codeInput.value);
      if (code.length < CONFIG.network.roomCodeLength) {
        this.audio.error?.();
        const msg = `Entre un code de salon à ${CONFIG.network.roomCodeLength} caractères.`;
        this.setRoomError(msg);
        this.toast(msg, 'warn');
        return;
      }
      this.audio.click();
      this.setRoomError('');
      this.actions.onRoomJoin?.(code, this.queueProfile());
    });

    codeInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinBtn?.click();
    });

    copyBtn?.addEventListener('click', async () => {
      const code = this.roomCode || normalize(codeInput.value);
      if (!code) return;
      let link = '';
      if (this.actions.getInviteUrl) {
        link = this.actions.getInviteUrl(code);
      } else {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('room', code);
          link = url.toString();
        } catch {
          link = `room=${code}`;
        }
      }
      try {
        await navigator.clipboard.writeText(link);
      } catch {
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
      if (codeOut) codeOut.classList.add('is-copied');
      if (copyLabel) copyLabel.textContent = 'Lien copié !';
      const ico = copyBtn.querySelector('span[data-icon]');
      if (ico) ico.innerHTML = iconMarkup('check');
      setTimeout(() => {
        if (copyLabel) copyLabel.textContent = "Copier le lien d'invitation";
        if (codeOut) codeOut.classList.remove('is-copied');
        if (ico) ico.innerHTML = iconMarkup('link');
      }, 1800);
    });

    // Code géant cliquable : copie le code lui-même (retour « Copié ! »)
    codeOut?.addEventListener('click', async () => {
      const code = this.roomCode || normalize(codeInput?.value);
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
      } catch {
        const tmp = document.createElement('input');
        tmp.value = code;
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
      codeOut.classList.add('is-copied');
      setTimeout(() => codeOut.classList.remove('is-copied'), 1600);
    });

    startBtn?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.click();
      this.setRoomError('');
      this.actions.onRoomStart?.();
    });

    document.getElementById('btn-leave-room')?.addEventListener('click', () => {
      this.audio.click();
      this.setRoomError('');
      this.actions.onRoomLeave?.();
      this.showLobby(null);
    });

    syncButtons();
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

  showPause(online = false) {
    // en ligne, la partie continue côté serveur : on le dit franchement
    const title = document.getElementById('pause-title');
    const sub = document.getElementById('pause-sub');
    const note = document.getElementById('pause-note');
    if (title && sub && note) {
      title.textContent = online ? 'En ligne' : 'Pause';
      sub.textContent = online
        ? 'La partie continue sans toi. Reprends vite, ou quitte le match.'
        : 'Le pointeur est libéré. Clique pour reprendre.';
      note.textContent = online
        ? 'Échap pour reprendre'
        : 'Échap pour reprendre · réglages dans le menu';
    }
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
    const dot = document.createElement('i');
    const label = document.createElement('span');
    label.textContent = String(text);
    el.append(dot, label);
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
    this.paintSound?.();
  }

  /** Attache la collection (instanciée par main.js). */
  attachExtras({ shop } = {}) {
    this.shop = shop;
    this.paintSound?.();
    this.paintCursorSwatches();
  }
}
