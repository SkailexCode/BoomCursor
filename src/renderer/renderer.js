/**
 * BoomCursor — renderer/renderer.js
 * -------------------------------------------------------------
 * Rendu Canvas 2D. Aucune logique de jeu ici : le renderer lit
 * l'état du Game, consomme ses événements et produit l'image.
 *
 * Deux espaces :
 *  - monde (arène) : transformé via translate/scale,
 *  - écran : curseurs, TNT, textes (taille constante, lisible).
 *
 * Le renderer expose aussi `screenToWorld` (utilisé en mode repli
 * pointeur) et gère le screen shake + le flash d'explosion.
 */

import { CONFIG } from '../config.js';
import { TAU, clamp } from '../utils/math.js';
import { drawArena } from './arena.js';
import { drawPlayer } from './cursors.js';
import { drawTnt, WindVisuals } from './hazards.js';
import { Particles } from './particles.js';

export class Renderer {
  constructor(canvas, { flashEl = null } = {}) {
    this.canvas = canvas;
    // `desynchronized` réduit la latence d'affichage quand c'est supporté.
    this.ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
    this.flashEl = flashEl;
    this.dpr = 1;
    this.w = 1;
    this.h = 1;
    this.scale = 1;
    this.cx = 0;
    this.cy = 0;

    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeAmp = 0;
    this.flashAmount = 0;
    this.time = 0;

    this.particles = new Particles();
    this.windFx = new WindVisuals();

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    this.resize();
  }

  destroy() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width || window.innerWidth);
    const h = Math.max(1, rect.height || window.innerHeight);
    // Budget de pixels : sur un écran très large en Retina, on plafonne la
    // résolution interne pour garantir 60 fps même sur GPU modeste.
    const maxPixels = 2_400_000;
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w * h * dpr * dpr > maxPixels) {
      dpr = Math.max(1, Math.sqrt(maxPixels / (w * h)));
    }
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);

    // On cadre le disque complet de l'arène
    this.scale = Math.min(w, h) / (2 * CONFIG.arena.worldRadius * 1.03);
    this.cx = w / 2;
    this.cy = h / 2;
  }

  /* ------------------------------------------------------------ */
  /* Repères                                                      */
  /* ------------------------------------------------------------ */

  screenToWorld(px, py) {
    return {
      x: (px - this.cx) / this.scale,
      y: (py - this.cy) / this.scale,
    };
  }

  worldToScreen(x, y) {
    return [this.cx + x * this.scale + this.shakeX, this.cy + y * this.scale + this.shakeY];
  }

  /* ------------------------------------------------------------ */
  /* Effets                                                       */
  /* ------------------------------------------------------------ */

  shake(amount) {
    this.shakeAmp = Math.min(CONFIG.feel.shakeMax * 1.6, this.shakeAmp + amount);
  }

  flash(amount = 1) {
    this.flashAmount = Math.min(1, this.flashAmount + amount);
  }

  /** Consomme un événement du Game (explosions, morts…). */
  handleEvent(ev, game) {
    switch (ev.type) {
      case 'boom': {
        const p = clamp(ev.power ?? 1, 0.4, 1.4);
        this.particles.explosion(ev.x, ev.y, ev.radius, p);
        this.shakeAmp = Math.min(CONFIG.feel.shakeMax * 1.7, this.shakeAmp + 8 * p);
        this.flash(0.22 * p);
        break;
      }
      case 'death': {
        const player = game?.players?.find((pl) => pl.id === ev.id);
        this.particles.death(ev.x, ev.y, player?.color || '#e8590c');
        if (ev.isHuman) {
          this.shakeAmp = Math.min(CONFIG.feel.shakeMax * 1.5, this.shakeAmp + 7);
          this.flash(0.18);
        }
        break;
      }
      case 'wave': {
        // petite secousse d'annonce
        this.shakeAmp = Math.min(CONFIG.feel.shakeMax, this.shakeAmp + 1.6);
        break;
      }
      case 'wind': {
        this.windFx.intensity = 1;
        break;
      }
      default:
        break;
    }
  }

  reset() {
    this.particles.reset();
    this.windFx.reset();
    this.shakeAmp = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.flashAmount = 0;
  }

  /* ------------------------------------------------------------ */
  /* Boucle de rendu                                              */
  /* ------------------------------------------------------------ */

  render(game, dt) {
    const ctx = this.ctx;
    this.time += dt;

    // --- shake ---
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 34);
    const amp = this.shakeAmp;
    this.shakeX = Math.sin(this.time * 61.7) * amp * 0.9 + Math.sin(this.time * 23.1) * amp * 0.4;
    this.shakeY = Math.cos(this.time * 53.3) * amp * 0.9 + Math.cos(this.time * 31.7) * amp * 0.4;

    // --- flash DOM (gratuit, au-dessus du canvas) ---
    if (this.flashEl) {
      this.flashAmount = Math.max(0, this.flashAmount - dt * 6);
      this.flashEl.style.opacity = String(this.flashAmount * 0.85);
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    const project = (x, y) => this.worldToScreen(x, y);

    this.particles.update(dt);
    this.windFx.update(dt, game.wind, game.zone.radius);

    /* ---------- 1. Arène (espace monde) ---------- */
    ctx.save();
    ctx.translate(this.cx + this.shakeX, this.cy + this.shakeY);
    ctx.scale(this.scale, this.scale);
    drawArena(ctx, { zone: game.zone, time: this.time, scale: this.scale });
    ctx.restore();

    /* ---------- 2. Traînées de vent ---------- */
    this.windFx.draw(ctx, project, this.scale);

    /* ---------- 3. TNT ---------- */
    for (const t of game.tnt.list) {
      drawTnt(ctx, t, project, this.scale, this.time);
    }

    /* ---------- 4. Curseurs ---------- */
    for (const p of game.players) {
      if (!p.alive) continue;
      drawPlayer(ctx, p, project, this.scale, { isSelf: p === game.human });
    }

    /* ---------- 5. Particules & explosions ---------- */
    this.particles.draw(ctx, project, this.scale);

    // La vignette de bord est gérée en CSS (#danger-vignette, cf. hud.js) :
    // un dégradé plein écran en canvas coûtait très cher pour rien.
  }

  /** Pas de simulation mais un rendu "vivant" pour l'écran d'accueil. */
  static drawIdlePreview() {
    return TAU;
  }
}
