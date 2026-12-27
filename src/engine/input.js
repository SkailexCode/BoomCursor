/**
 * BoomCursor — engine/input.js
 * -------------------------------------------------------------
 * Gestion du contrôle "curseur virtuel" :
 *  - Priorité à la Pointer Lock API (movementX / movementY).
 *  - Repli automatique sur le suivi du pointeur (iframes sandboxées,
 *    navigateurs sans pointer lock, tactile/pen) : le curseur suit
 *    alors la position du pointeur avec une dérive de vent.
 *  - Flèches du clavier : équivalent souris (delta ajouté en mode
 *    verrouillé, pointeur virtuel déplacé en mode repli).
 *
 * L'input ne connaît pas la physique : il expose un état brut
 * (delta accumulé / position pointeur) que le jeu consomme.
 */

import { CONFIG } from '../config.js';

const ARROW_CODES = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = 'pointer'; // 'lock' | 'pointer'
    this.locked = false;
    this.enabled = false;

    // Deltas accumulés depuis la dernière frame (mode lock).
    this.dx = 0;
    this.dy = 0;

    // Position du pointeur en px CSS dans le canvas (mode pointer).
    this.pointerX = 0;
    this.pointerY = 0;
    this.pointerSeen = false;

    // Multiplicateurs appliqués côté jeu.
    this.sensitivity = 1;

    // Clics / taps à consommer (dash).
    this.clicks = 0;

    // Boutons souris + Espace (miroir du clic gauche pour le clavier) :
    // états maintenus, horodatages et fronts montants/descendants que
    // le jeu consomme une fois par frame (charge, mine, vortex).
    this.leftHeld = false;
    this.rightHeld = false;
    this._leftDownAt = 0;
    this._rightDownAt = 0;
    this._leftDownEdge = false;
    this._leftUpEdge = false;
    this._rightDownEdge = false;
    this._rightUpEdge = false;
    this._spaceHeld = false;
    this.lastRightHoldMs = 0; // durée du dernier maintien droit relâché
    this._slowmoEdge = false; // front descendant de la touche G (Slow Motion)

    // Tactile : déplacement RELATIF au doigt (le curseur n'est jamais
    // caché sous le doigt, aucun pointer lock requis sur mobile).
    this.touchRelative = false;
    this._touchId = null;
    this._touchLX = 0;
    this._touchLY = 0;

    // Flèches maintenues (code physique, indépendant du layout clavier).
    this.keys = new Set();
    // Vitesse clavier en px écran/s (même ressenti que la souris).
    this.keyboardSpeed = CONFIG.cursor.keyboardSpeed ?? 950;

    this.onLockChange = null;
    this._bound = false;
    this._lockPending = false;
    // Quand la capture s'active, le navigateur envoie parfois un énorme
    // delta parasite (recentrage du pointeur) : on ignore les 2 premiers.
    this._skipMoves = 0;
  }

  attach() {
    if (this._bound) return;
    this._bound = true;

    this._onMouseMove = (e) => {
      if (!this.enabled) return;
      if (this.locked) {
        if (this._skipMoves > 0) {
          this._skipMoves--;
          return;
        }
        this.dx += e.movementX || 0;
        this.dy += e.movementY || 0;
      } else {
        const rect = this.canvas.getBoundingClientRect();
        this.pointerX = e.clientX - rect.left;
        this.pointerY = e.clientY - rect.top;
        this.pointerSeen = true;
      }
    };

    this._onMouseDown = (e) => {
      if (!this.enabled) return;
      if (e.button !== 0 && e.button !== 2) return;
      // On ignore les clics sur l'interface (HUD, boutons, modales)
      const t = e.target;
      if (t && t.closest && t.closest('button, a, input, label, .modal-root, .overlay')) return;
      if (e.button === 0) {
        this.clicks++;
        if (!this.leftHeld) {
          this.leftHeld = true;
          this._leftDownAt = performance.now();
          this._leftDownEdge = true;
        }
      } else {
        if (!this.rightHeld) {
          this.rightHeld = true;
          this._rightDownAt = performance.now();
          this._rightDownEdge = true;
        }
      }
    };

    this._onMouseUp = (e) => {
      if (!this.enabled) return;
      if (e.button === 0 && this.leftHeld) {
        this.leftHeld = false;
        this._leftUpEdge = true;
      } else if (e.button === 2 && this.rightHeld) {
        this.rightHeld = false;
        this.lastRightHoldMs = performance.now() - this._rightDownAt;
        this._rightUpEdge = true;
      }
    };

    // Le clic droit est un verbe de jeu (mine/vortex) : pas de menu.
    this._onContextMenu = (e) => {
      if (this.enabled) e.preventDefault();
    };

    this._onTouchStart = (e) => {
      if (!this.enabled) return;
      const t0 = e.changedTouches?.[0];
      if (t0 && this._touchId === null) {
        this._touchId = t0.identifier;
        this._touchLX = t0.clientX;
        this._touchLY = t0.clientY;
        this.touchRelative = true;
      }
      this.clicks++;
      if (!this.leftHeld) {
        this.leftHeld = true;
        this._leftDownAt = performance.now();
        this._leftDownEdge = true;
      }
    };

    this._onTouchMove = (e) => {
      if (!this.enabled || this._touchId === null) return;
      let t0 = null;
      for (const tc of e.changedTouches || []) {
        if (tc.identifier === this._touchId) t0 = tc;
      }
      if (!t0) return;
      e.preventDefault();
      const sens = CONFIG.touch?.sensitivity ?? 1.7;
      const dx = (t0.clientX - this._touchLX) * sens;
      const dy = (t0.clientY - this._touchLY) * sens;
      this._touchLX = t0.clientX;
      this._touchLY = t0.clientY;
      if (Math.hypot(dx, dy) >= (CONFIG.touch?.deadzone ?? 0)) {
        this.dx += dx;
        this.dy += dy;
      }
    };

    this._onTouchEnd = (e) => {
      for (const tc of e.changedTouches || []) {
        if (tc.identifier === this._touchId) this._touchId = null;
      }
      if (this.leftHeld) {
        this.leftHeld = false;
        this._leftUpEdge = true;
      }
    };

    this._onKeyDown = (e) => {
      if (!this.enabled) return;
      // Espace = miroir du clic gauche maintenu (charge d'impulsion
      // pour les joueurs au clavier), hors champs texte et boutons.
      if (e.code === 'Space') {
        const t0 = e.target;
        if (t0 && t0.closest && t0.closest('input, textarea, select, [contenteditable], button, a'))
          return;
        e.preventDefault();
        if (!e.repeat && !this._spaceHeld) {
          this._spaceHeld = true;
          this.leftHeld = true;
          this._leftDownAt = performance.now();
          this._leftDownEdge = true;
        }
        return;
      }
      if (e.code === 'KeyG') {
        const tg = e.target;
        if (
          !e.repeat &&
          !(tg && tg.closest && tg.closest('input, textarea, select, [contenteditable]'))
        ) {
          this._slowmoEdge = true;
        }
        return;
      }
      if (!ARROW_CODES.has(e.code)) return;
      // Ne pas voler les flèches des champs texte (pseudo, code de salon…)
      const t = e.target;
      if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
      this.keys.add(e.code);
      e.preventDefault();
    };

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space' && this._spaceHeld) {
        this._spaceHeld = false;
        if (this.leftHeld) {
          this.leftHeld = false;
          this._leftUpEdge = true;
        }
      }
    };

    this._onBlur = () => {
      this.keys.clear();
      this.leftHeld = false;
      this.rightHeld = false;
      this._spaceHeld = false;
    };

    this._onLockChange = () => {
      this.locked = document.pointerLockElement === this.canvas;
      this.mode = this.locked ? 'lock' : 'pointer';
      if (this.locked) this._skipMoves = 2;
      this._lockPending = false;
      if (!this.locked) {
        // Repasser en mode pointeur : on évite un saut brutal.
        this.pointerSeen = false;
      }
      if (this.onLockChange) this.onLockChange(this.locked);
    };

    this._onLockError = () => {
      // L'erreur d'une tentative refusée (option `unadjustedMovement` non
      // supportée) peut arriver APRÈS le succès de la tentative suivante :
      // si le pointeur est capturé ou qu'un essai est en cours, on l'ignore,
      // sinon la partie se mettait en pause toute seule au lancement.
      if (this._lockPending || document.pointerLockElement === this.canvas) return;
      this._lockPending = false;
      this.mode = 'pointer';
      this.locked = false;
      if (this.onLockChange) this.onLockChange(false);
    };

    // Les listeners souris sont sur window : en pointer lock, les
    // événements continuent d'arriver même si le curseur sort du canvas.
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown, true);
    window.addEventListener('mouseup', this._onMouseUp, true);
    window.addEventListener('contextmenu', this._onContextMenu, true);
    window.addEventListener('touchstart', this._onTouchStart, { passive: true });
    window.addEventListener('touchmove', this._onTouchMove, { passive: false });
    window.addEventListener('touchend', this._onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this._onTouchEnd, { passive: true });
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', this._onLockError);
  }

  detach() {
    if (!this._bound) return;
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown, true);
    window.removeEventListener('mouseup', this._onMouseUp, true);
    window.removeEventListener('contextmenu', this._onContextMenu, true);
    window.removeEventListener('touchstart', this._onTouchStart);
    window.removeEventListener('touchmove', this._onTouchMove);
    window.removeEventListener('touchend', this._onTouchEnd);
    window.removeEventListener('touchcancel', this._onTouchEnd);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    document.removeEventListener('pointerlockerror', this._onLockError);
    this.keys.clear();
    this._bound = false;
  }

  /** Active/désactive la capture des mouvements. */
  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) {
      this.dx = 0;
      this.dy = 0;
      this.clicks = 0;
      this.keys.clear();
      this.leftHeld = false;
      this.rightHeld = false;
      this._spaceHeld = false;
      this._leftDownEdge = false;
      this._leftUpEdge = false;
      this._rightDownEdge = false;
      this._rightUpEdge = false;
    }
  }

  setSensitivity(value) {
    this.sensitivity = value;
  }

  /** Direction clavier normalisée depuis les flèches maintenues. */
  keyboardDirection() {
    let x = 0;
    let y = 0;
    if (this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('ArrowDown')) y += 1;
    if (!x && !y) return { x: 0, y: 0 };
    const l = Math.hypot(x, y);
    return { x: x / l, y: y / l };
  }

  /**
   * Avance le contrôle d'une frame selon les flèches maintenues.
   * Mode verrouillé : renvoie un delta (px écran) à ajouter au delta souris.
   * Mode repli : déplace le pointeur virtuel, amorcé sur le curseur
   * (`primeScreen`, px écran) s'il n'a jamais été vu.
   */
  tickKeyboard(dt, primeScreen = null) {
    const dir = this.keyboardDirection();
    if (!dir.x && !dir.y) return { dx: 0, dy: 0 };
    if (!(dt > 0)) return { dx: 0, dy: 0 };
    const dist = this.keyboardSpeed * dt;
    const dx = dir.x * dist;
    const dy = dir.y * dist;
    if (this.locked) return { dx, dy };
    if (!this.pointerSeen) {
      if (primeScreen && Number.isFinite(primeScreen.x) && Number.isFinite(primeScreen.y)) {
        this.pointerX = primeScreen.x;
        this.pointerY = primeScreen.y;
      } else if (this.canvas && typeof this.canvas.getBoundingClientRect === 'function') {
        const r = this.canvas.getBoundingClientRect();
        this.pointerX = r.width / 2;
        this.pointerY = r.height / 2;
      } else {
        this.pointerX = 0;
        this.pointerY = 0;
      }
      this.pointerSeen = true;
    }
    this.pointerX += dx;
    this.pointerY += dy;
    return { dx: 0, dy: 0 };
  }

  /**
   * Tente la capture du pointeur. Échoue silencieusement (repli pointeur).
   * `unadjustedMovement` supprime l'accélération système quand c'est dispo.
   */
  async requestLock() {
    if (this.locked || this._lockPending) return this.locked;
    const el = this.canvas;
    if (!el || !el.requestPointerLock) {
      this.mode = 'pointer';
      return false;
    }
    this._lockPending = true;
    try {
      const maybePromise = el.requestPointerLock({ unadjustedMovement: true });
      if (maybePromise && typeof maybePromise.then === 'function') {
        await maybePromise;
      }
    } catch {
      // Certains navigateurs refusent l'option : on retente sans.
      try {
        const p2 = el.requestPointerLock();
        if (p2 && typeof p2.then === 'function') await p2;
      } catch {
        this._lockPending = false;
        this.mode = 'pointer';
        this.locked = false;
        if (this.onLockChange) this.onLockChange(false);
        return false;
      }
    }
    this._lockPending = false;
    return document.pointerLockElement === el;
  }

  releaseLock() {
    if (document.pointerLockElement === this.canvas && document.exitPointerLock) {
      document.exitPointerLock();
    }
    this.locked = false;
    this.mode = 'pointer';
  }

  /** Récupère le nombre de clics depuis la dernière frame. */
  takeClicks() {
    const c = this.clicks;
    this.clicks = 0;
    return c;
  }

  /** Front montant du clic gauche / Espace / tactile (une fois). */
  takeLeftDown() {
    const e = this._leftDownEdge;
    this._leftDownEdge = false;
    return e;
  }

  /** Front descendant du clic gauche (charge relâchée, une fois). */
  takeLeftUp() {
    const e = this._leftUpEdge;
    this._leftUpEdge = false;
    return e;
  }

  /** Front montant du clic droit (mine potentielle / début de canal). */
  takeRightDown() {
    const e = this._rightDownEdge;
    this._rightDownEdge = false;
    return e;
  }

  /** Front descendant du clic droit (tap = mine, maintien = vortex). */
  takeRightUp() {
    const e = this._rightUpEdge;
    this._rightUpEdge = false;
    return e;
  }

  /** Front montant de la touche G (activation Slow Motion). */
  takeSlowmoKey() {
    const e = this._slowmoEdge;
    this._slowmoEdge = false;
    return e;
  }

  /** Durée du maintien gauche courant (ms), 0 s'il est relâché. */
  leftHoldMs() {
    return this.leftHeld ? performance.now() - this._leftDownAt : 0;
  }

  /** Durée du maintien droit courant (ms), 0 s'il est relâché. */
  rightHoldMs() {
    return this.rightHeld ? performance.now() - this._rightDownAt : 0;
  }

  /** Récupère les deltas de la frame (remis à zéro). */
  takeDelta() {
    const d = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    return d;
  }

  get usingPointerFallback() {
    return !this.locked;
  }
}
