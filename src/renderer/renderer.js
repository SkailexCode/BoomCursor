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
import { clamp, clampZoom, damp, zoomFactorFromWheel } from '../utils/math.js';
import { drawArena } from './arena.js';
import { drawPlayer } from './cursors.js';
import { drawTnt, drawMine, drawPickup, WindVisuals, drawLaser } from './hazards.js';
import { Particles } from './particles.js';

export class Renderer {
  constructor(canvas, { flashEl = null } = {}) {
    this.canvas = canvas;
    // `desynchronized` réduit la latence d'affichage quand c'est supporté.
    let ctx = null;
    try {
      ctx = canvas?.getContext('2d', { alpha: true, desynchronized: true }) || null;
    } catch {
      ctx = null;
    }
    this.ctx = ctx || canvas?.getContext('2d', { alpha: true }) || canvas?.getContext('2d') || null;
    this.flashEl = flashEl;
    this.dpr = 1;
    this.w = 1;
    this.h = 1;
    this.scale = 1;
    this.cx = 0;
    this.cy = 0;

    /* --- zoom carte (molette/clavier, CONFIG.camera) --- */
    this.baseScale = 1; // échelle de cadrage "vue complète" (resize)
    this.mobileScale = 1; // multiplicateur de baseScale (optimisation mobile)
    this.zoom = 1; // facteur utilisateur courant (lissé)
    this.zoomTarget = 1; // facteur visé
    this.camX = 0; // décentrage caméra en unités monde (suivi du joueur)
    this.camY = 0;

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

    // On cadre le disque complet de l'arène (puis zoom utilisateur)
    this.baseScale = (Math.min(w, h) / (2 * CONFIG.arena.worldRadius * 1.03)) * this.mobileScale;
    this.scale = this.baseScale * this.zoom;
    this.cx = w / 2;
    this.cy = h / 2;
  }

  /* ------------------------------------------------------------ */
  /* Repères                                                      */
  /* ------------------------------------------------------------ */

  screenToWorld(px, py) {
    return {
      x: (px - this.cx) / this.scale + this.camX,
      y: (py - this.cy) / this.scale + this.camY,
    };
  }

  worldToScreen(x, y) {
    return [
      this.cx + (x - this.camX) * this.scale + this.shakeX,
      this.cy + (y - this.camY) * this.scale + this.shakeY,
    ];
  }

  /* ------------------------------------------------------------ */
  /* Zoom carte : molette / clavier, borné par CONFIG.camera     */
  /* ------------------------------------------------------------ */

  /** Molette : deltaY > 0 (bas) dézoome, deltaY < 0 (haut) zoome. */
  zoomByWheel(deltaY) {
    if (!Number.isFinite(deltaY) || !deltaY) return;
    this.zoomTarget = clampZoom(
      this.zoomTarget * zoomFactorFromWheel(deltaY, CONFIG.camera),
      CONFIG.camera,
    );
  }

  /** Pas de zoom clavier (± ×1,18). */
  zoomStep(dir) {
    this.zoomTarget = clampZoom(this.zoomTarget * (dir > 0 ? 1.18 : 1 / 1.18), CONFIG.camera);
  }

  /** Retour à la vue complète (×1). */
  resetZoom() {
    this.zoomTarget = 1;
  }

  /** Pourcentage de zoom visé (100 = neutre), pour affichage éventuel. */
  get zoomPercent() {
    return Math.round(this.zoomTarget * 100);
  }

  /**
   * Optimisation mobile : zoom de base plus grand (l'arène est plus
   * lisible sur petit écran) et classe CSS `is-mobile` sur le corps
   * (boutons plus larges, tactile optimisé).
   */
  setMobile(on) {
    this.mobileScale = on ? 1.35 : 1;
    this.resize();
    document.body?.classList.toggle('is-mobile', !!on);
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
        const p = clamp(ev.power ?? 1, 0.4, 1.6);
        // Explosion BD (Style 02) : dessinée dans Particles, calée sur l'AoE réelle.
        this.particles.explosion(ev.x, ev.y, ev.radius, p);
        this.shakeAmp = Math.min(
          CONFIG.feel.shakeMax * 1.8,
          this.shakeAmp + (ev.mega ? 22 : 9 * p),
        );
        this.flash(ev.mega ? 0.42 : 0.22 * p);
        break;
      }
      case 'shockwave': {
        this.particles.ring(ev.x, ev.y, ev.radius, {
          color: ev.color || '#1b1712',
          width: 4,
          max: 0.34,
        });
        this.particles.ring(ev.x, ev.y, ev.radius * 0.62, {
          color: '#f2ede3',
          width: 2,
          max: 0.26,
        });
        this.particles.burst(ev.x, ev.y, ev.color || '#e8590c', ev.isHuman ? 10 : 5, 240);
        this.shakeAmp = Math.min(CONFIG.feel.shakeMax, this.shakeAmp + (ev.isHuman ? 4 : 2));
        break;
      }
      case 'near-miss': {
        // mini-étincelle + pop « CHAUD ! »
        this.particles.burst(ev.x, ev.y, '#e8590c', 9, 200);
        this.particles.ring(ev.x, ev.y, 56, { color: '#e8590c', width: 2.4, max: 0.3 });
        const label = ev.combo > 1 ? `CHAUD ! ×${ev.combo}` : 'CHAUD !';
        this.particles.text(ev.x, ev.y - 36, label, {
          color: ev.combo > 2 ? '#c92a2a' : '#e8590c',
          size: 15 + Math.min(6, ev.combo),
          life: 0.95,
        });
        if (ev.combo > 1) {
          this.particles.text(ev.x, ev.y - 14, `+${ev.score}`, {
            color: '#1b1712',
            size: 12,
            life: 0.8,
          });
        }
        this.shakeAmp = Math.min(CONFIG.feel.shakeMax, this.shakeAmp + 1.2);
        break;
      }
      case 'graze': {
        // frôlement franc : bleu distinct + texte (signal non-coloré)
        this.particles.burst(ev.x, ev.y, '#1971c2', 10, 220);
        this.particles.ring(ev.x, ev.y, 52, { color: '#1971c2', width: 2.4, max: 0.3 });
        const glabel = ev.combo > 1 ? `FRÔLÉ ! ×${ev.combo}` : 'FRÔLÉ !';
        this.particles.text(ev.x, ev.y - 34, glabel, {
          color: '#1864ab',
          size: 15 + Math.min(6, ev.combo || 1),
          life: 0.95,
        });
        if (ev.combo > 1) {
          this.particles.text(ev.x, ev.y - 12, `+${ev.score}`, {
            color: '#1b1712',
            size: 12,
            life: 0.8,
          });
        }
        break;
      }
      case 'mine-place': {
        this.particles.ring(ev.x, ev.y, 40, {
          color: ev.color || '#c92a2a',
          width: 2.4,
          max: 0.35,
        });
        break;
      }
      case 'dash-wall': {
        this.particles.ring(ev.x, ev.y, 44, { color: '#1b1712', width: 2.4, max: 0.26 });
        this.shakeAmp = Math.min(CONFIG.feel.shakeMax, this.shakeAmp + 3);
        break;
      }
      case 'push': {
        this.particles.burst(ev.x, ev.y, '#1b1712', 4, 150);
        break;
      }
      case 'bump': {
        // contact souple entre curseurs : micro-étincelle discrète
        this.particles.burst(ev.x, ev.y, '#f2ede3', 5, 130);
        break;
      }
      case 'shield-break': {
        this.particles.ring(ev.x, ev.y, 70, { color: '#1971c2', width: 4, max: 0.42 });
        this.particles.burst(ev.x, ev.y, '#1971c2', 12, 260);
        if (ev.isHuman) {
          this.particles.text(ev.x, ev.y - 28, 'BOUCLIER !', {
            color: '#1971c2',
            size: 13,
            life: 0.9,
          });
        }
        break;
      }
      case 'pickup': {
        const color = ev.kind === 'shield' ? '#1971c2' : '#f08c00';
        this.particles.ring(ev.x, ev.y, 54, { color, width: 2.6, max: 0.36 });
        this.particles.burst(ev.x, ev.y, color, 10, 220);
        if (ev.isHuman) {
          this.particles.text(ev.x, ev.y - 30, ev.kind === 'shield' ? 'BOUCLIER' : 'SURCHARGE', {
            color,
            size: 14,
            life: 1,
          });
        }
        break;
      }
      case 'pickup-spawn': {
        this.particles.burst(ev.x, ev.y, ev.kind === 'shield' ? '#1971c2' : '#f08c00', 5, 90);
        break;
      }
      case 'death': {
        const player = game?.players?.find((pl) => pl.id === ev.id);
        this.particles.death(ev.x, ev.y, player?.color || '#e8590c', player?.blast || 'classic');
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
    // Réduction des effets : on atténue fortement le tremblement.
    const reduceFx = !!game.settings?.reduceFx;
    const fxScale = reduceFx ? 0.2 : 1;
    const amp = this.shakeAmp * fxScale;
    this.shakeX = Math.sin(this.time * 61.7) * amp * 0.9 + Math.sin(this.time * 23.1) * amp * 0.4;
    this.shakeY = Math.cos(this.time * 53.3) * amp * 0.9 + Math.cos(this.time * 31.7) * amp * 0.4;

    // --- zoom lissé + suivi doux du joueur (bornés CONFIG.camera) ---
    // Le zoom change l'échelle effective : tout le monde (curseurs,
    // TNT, mines, particules) suit via `scale`/`project`, avec les
    // tailles écran déjà bornées côté rendu.
    const camCfg = CONFIG.camera;
    if (dt > 0) {
      this.zoom += (this.zoomTarget - this.zoom) * damp(camCfg.smoothRate, dt);
      const follow = clamp((this.zoom - 1) * camCfg.followGain, 0, camCfg.followMax);
      // Spectateur : la caméra cadre pleinement le joueur suivi.
      const specTarget = typeof game.spectateTarget === 'function' ? game.spectateTarget() : null;
      const hum =
        specTarget && specTarget.alive
          ? specTarget
          : game.human && game.human.alive
            ? game.human
            : null;
      const effFollow = specTarget && specTarget.alive ? 1 : follow;
      const tx = hum ? hum.pos.x * effFollow : 0;
      const ty = hum ? hum.pos.y * effFollow : 0;
      const kf = damp(camCfg.followRate, dt);
      this.camX += (tx - this.camX) * kf;
      this.camY += (ty - this.camY) * kf;
    }
    this.scale = this.baseScale * this.zoom;

    // --- flash DOM (gratuit, au-dessus du canvas) ---
    if (this.flashEl) {
      this.flashAmount = Math.max(0, this.flashAmount - dt * 6);
      this.flashEl.style.opacity = String(this.flashAmount * 0.85 * fxScale);
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    const project = (x, y) => this.worldToScreen(x, y);

    this.particles.update(dt);
    this.windFx.update(dt, game.wind, game.zone.radius);

    /* ---------- 1. Arène (espace monde) ---------- */
    ctx.save();
    ctx.translate(
      this.cx + this.shakeX - this.camX * this.scale,
      this.cy + this.shakeY - this.camY * this.scale,
    );
    ctx.scale(this.scale, this.scale);
    drawArena(ctx, { zone: game.zone, time: this.time, scale: this.scale });
    const laserState = game.getLaserState?.();
    if (laserState)
      drawLaser(ctx, laserState, game.zone.radius, this.time, this.scale, game.zone.x, game.zone.y);
    ctx.restore();

    /* ---------- 2. Traînées de vent ---------- */
    this.windFx.draw(ctx, project, this.scale);

    /* ---------- 2b. Bonus ---------- */
    for (const pk of game.pickups.list) {
      drawPickup(ctx, pk, project, this.scale, this.time);
    }

    /* ---------- 3. TNT ---------- */
    for (const t of game.tnt.list) {
      drawTnt(ctx, t, project, this.scale, this.time);
      // Saisie de dynamite : anneau du porteur (or) et indicateur
      // « saisissable » (pointillés pulsants) quand l'humain est à portée.
      const humP = game.human;
      if (humP?.alive && !game.spectating) {
        const [txs, tys] = project(t.x, t.y);
        const heldByMe = t.heldBy && t.heldBy === humP.id;
        const grabbable =
          !t.heldBy &&
          !game.holdTntId &&
          Math.hypot(humP.pos.x - t.x, humP.pos.y - t.y) <= CONFIG.tntGrab.grabRadius;
        if (heldByMe || grabbable) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(txs, tys, 30 + Math.sin(this.time * (heldByMe ? 6 : 3.4)) * 3.5, 0, Math.PI * 2);
          if (heldByMe) {
            ctx.strokeStyle = '#f08c00';
            ctx.lineWidth = 3;
          } else {
            ctx.setLineDash([6, 5]);
            ctx.lineDashOffset = -this.time * 30;
            ctx.strokeStyle = 'rgba(112,72,232,0.9)';
            ctx.lineWidth = 2.4;
          }
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    /* ---------- 3b. Mines magnétiques ---------- */
    for (const m of game.mines?.list || []) {
      drawMine(ctx, m, project, this.scale, this.time);
    }

    /* ---------- 4. Curseurs ---------- */
    // Sur un écran étroit, afficher les 11 pseudos rend l'arène illisible :
    // on garde le joueur et ses voisins immédiats.
    const narrow = this.w < 560;
    const distinct = !!game.settings?.distinct;
    let cursorIdx = 0;
    for (const p of game.players) {
      if (!p.alive) continue;
      const isSelf = p === game.human;
      drawPlayer(ctx, p, project, this.scale, {
        isSelf,
        time: this.time,
        // Écran étroit : seul le pseudo du joueur reste affiché.
        showName: !narrow || isSelf,
        distinct,
        // En équipes : la couleur d'équipe. En solo : l'index du curseur.
        colorIndex: p.team ?? cursorIdx,
      });
      cursorIdx++;
    }

    /* ---------- 5. Particules & explosions ---------- */
    this.particles.draw(ctx, project, this.scale);

    /* ---------- 5b. Brouillard (événement) : masque autour du joueur ---------- */
    if (game.director?.active?.id === 'fog') {
      const hum = game.human;
      if (hum) {
        const [hx, hy] = project(hum.pos.x, hum.pos.y);
        const density = CONFIG.events.fog.density;
        const grad = ctx.createRadialGradient(
          hx,
          hy,
          60 * this.scale,
          hx,
          hy,
          Math.max(this.w, this.h) * 0.7,
        );
        grad.addColorStop(0, 'rgba(8,12,20,0)');
        grad.addColorStop(0.45, `rgba(8,12,20,${(density * 0.55).toFixed(3)})`);
        grad.addColorStop(1, `rgba(8,12,20,${density.toFixed(3)})`);
        ctx.save();
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, this.w, this.h);
        ctx.restore();
      }
    }

    // La vignette de bord est gérée en CSS (#danger-vignette, cf. hud.js) :
    // un dégradé plein écran en canvas coûtait très cher pour rien.
  }
}
