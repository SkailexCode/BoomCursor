/**
 * BoomCursor — replay/player.js
 * -------------------------------------------------------------
 * Lecteur de replay interactif (données JSON du ReplayRecorder) :
 * lecture/pause, barre scrubbable, vitesses x0.5/x1/x2, choix du
 * joueur suivi par la caméra, export de clip sur une plage
 * début/fin en 16:9 ou 9:16 recadré sur le joueur suivi,
 * import/export du fichier `.json` de la partie.
 *
 * Le rendu est volontairement autonome (canvas 2D direct sur les
 * snapshots) : aucun lien avec le moteur de jeu en direct.
 */

import { CONFIG } from '../config.js';
import { downloadBlob, pickMimeType, mimeExtension } from './mediarec.js';
import { encodeReplay } from './share.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Interpole deux listes d'entités par id (union des deux frames). */
function lerpById(aList, bList, t, fields) {
  const aMap = new Map((aList || []).map((o) => [o.id, o]));
  const bMap = new Map((bList || []).map((o) => [o.id, o]));
  const out = [];
  for (const id of new Set([...aMap.keys(), ...bMap.keys()])) {
    const a = aMap.get(id);
    const b = bMap.get(id);
    const src = t < 0.5 ? a || b : b || a;
    const o = { ...src };
    if (a && b) {
      for (const f of fields) {
        if (typeof a[f] === 'number' && typeof b[f] === 'number') o[f] = lerp(a[f], b[f], t);
      }
    }
    out.push(o);
  }
  return out;
}

/** État interpolé à l'instant t (secondes de partie). */
export function frameAt(data, t) {
  const frames = data?.frames || [];
  if (!frames.length) return null;
  if (t <= frames[0].t) return frames[0];
  const last = frames[frames.length - 1];
  if (t >= last.t) return last;
  // Recherche dichotomique de la frame d'encadrement.
  let lo = 0;
  let hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = Math.max(1e-6, b.t - a.t);
  const k = clamp01((t - a.t) / span);
  return {
    t,
    timeScale: lerp(a.timeScale ?? 1, b.timeScale ?? 1, k),
    slowmo: t < b.t ? a.slowmo : b.slowmo,
    zone: {
      x: lerp(a.zone.x, b.zone.x, k),
      y: lerp(a.zone.y, b.zone.y, k),
      r: lerp(a.zone.r, b.zone.r, k),
      tx: lerp(a.zone.tx ?? b.zone.tx, b.zone.tx, k),
      ty: lerp(a.zone.ty ?? b.zone.ty, b.zone.ty, k),
      tr: lerp(a.zone.tr ?? b.zone.tr, b.zone.tr, k),
      phase: b.zone.phase,
    },
    wind: {
      vx: lerp(a.wind?.vx || 0, b.wind?.vx || 0, k),
      vy: lerp(a.wind?.vy || 0, b.wind?.vy || 0, k),
    },
    laser: b.laser || a.laser,
    tnts: lerpById(a.tnts, b.tnts, k, ['x', 'y', 'fuse', 'vx', 'vy']),
    pickups: lerpById(a.pickups, b.pickups, k, ['x', 'y', 'life']),
    players: lerpById(a.players, b.players, k, ['x', 'y', 'charge']),
    score: b.score,
    kills: b.kills,
  };
}

/* Dessin d'une frame interpolée (réutilisé par l'export de clip). */
export function drawReplayFrame(ctx, W, H, frame, followId, events, tNow) {
  ctx.save();
  ctx.fillStyle = '#f6f1e5';
  ctx.fillRect(0, 0, W, H);

  const followed = followId ? frame.players.find((p) => p.id === followId) : null;
  const cx = followed ? followed.x : 0;
  const cy = followed ? followed.y : 0;
  const viewR = followed ? 640 : Math.max(420, frame.zone.r + 110);
  const scale = Math.min(W, H) / (2 * viewR);
  const X = (x) => W / 2 + (x - cx) * scale;
  const Y = (y) => H / 2 + (y - cy) * scale;

  // grille pointillée façon papier
  ctx.fillStyle = 'rgba(33,37,41,0.10)';
  const step = 64 * scale;
  if (step > 14) {
    for (let gx = (W / 2) % step; gx < W; gx += step) ctx.fillRect(gx, 0, 1.4, H);
    for (let gy = (H / 2) % step; gy < H; gy += step) ctx.fillRect(0, gy, W, 1.4);
  }

  // arène + zone
  const R = CONFIG.arena.worldRadius * scale;
  ctx.beginPath();
  ctx.arc(X(0), Y(0), R, 0, TAU);
  ctx.fillStyle = '#fffdf6';
  ctx.fill();
  ctx.lineWidth = Math.max(2, 3 * scale);
  ctx.strokeStyle = '#212529';
  ctx.stroke();

  const zc = frame.zone;
  if (Math.abs(zc.tx - zc.x) > 2 || Math.abs(zc.ty - zc.y) > 2 || Math.abs(zc.tr - zc.r) > 2) {
    ctx.beginPath();
    ctx.setLineDash([8, 7]);
    ctx.arc(X(zc.tx), Y(zc.ty), Math.max(1, zc.tr * scale), 0, TAU);
    ctx.strokeStyle = 'rgba(201,42,42,0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.beginPath();
  ctx.arc(X(zc.x), Y(zc.y), Math.max(1, zc.r * scale), 0, TAU);
  ctx.strokeStyle = '#c92a2a';
  ctx.lineWidth = Math.max(2, 3.4 * scale);
  ctx.stroke();

  // vent (flèche)
  const wmag = Math.hypot(frame.wind.vx, frame.wind.vy);
  if (wmag > 1) {
    const a = Math.atan2(frame.wind.vy, frame.wind.vx);
    ctx.strokeStyle = '#1971c2';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(X(zc.x) + Math.cos(a) * 46, Y(zc.y) + Math.sin(a) * 46);
    ctx.lineTo(X(zc.x) + Math.cos(a) * 86, Y(zc.y) + Math.sin(a) * 86);
    ctx.stroke();
  }

  // laser
  if (frame.laser && frame.laser.phase && frame.laser.phase !== 'idle') {
    const warn = frame.laser.phase === 'warning';
    ctx.save();
    ctx.globalAlpha = warn ? 0.45 : 0.9;
    ctx.strokeStyle = warn ? '#f08c00' : '#7048e8';
    ctx.lineWidth = Math.max(3, (frame.laser.w || 5) * 2 * scale * (warn ? 0.6 : 1));
    ctx.beginPath();
    ctx.moveTo(X(zc.x), Y(zc.y));
    ctx.lineTo(
      X(zc.x) + Math.cos(frame.laser.angle) * zc.r * scale,
      Y(zc.y) + Math.sin(frame.laser.angle) * zc.r * scale,
    );
    ctx.stroke();
    ctx.restore();
  }

  // bonus au sol
  for (const pk of frame.pickups) {
    const col = pk.type === 'shield' ? '#1971c2' : pk.type === 'slowmo' ? '#7048e8' : '#f08c00';
    ctx.beginPath();
    ctx.arc(X(pk.x), Y(pk.y), Math.max(5, 17 * scale), 0, TAU);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#212529';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(9, 15 * scale)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      pk.type === 'shield' ? 'B' : pk.type === 'slowmo' ? 'S' : '⚡',
      X(pk.x),
      Y(pk.y) + 1,
    );
  }

  // dynamites
  for (const t of frame.tnts) {
    const x = X(t.x);
    const y = Y(t.y);
    const s = Math.max(9, 15 * scale);
    ctx.save();
    ctx.translate(x, y);
    if (t.vx || t.vy) ctx.rotate(Math.atan2(t.vy, t.vx));
    ctx.fillStyle = '#a61e4d';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.roundRect(i * s * 0.42 - s * 0.18, -s * 0.55, s * 0.36, s * 1.1, 3);
      ctx.fill();
      ctx.strokeStyle = '#212529';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();
    const prog = t.d ? Math.min(1, (t.fuse || 0) / t.d) : 0;
    ctx.beginPath();
    ctx.arc(x, y, s * 1.5, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
    ctx.strokeStyle = prog > 0.8 ? '#c92a2a' : '#212529';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    if (t.heldBy) {
      ctx.beginPath();
      ctx.arc(x, y, s * 1.9, 0, TAU);
      ctx.strokeStyle = '#f08c00';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }

  // joueurs
  for (const p of frame.players) {
    if (!p.alive) continue;
    const x = X(p.x);
    const y = Y(p.y);
    const r = Math.max(6, (p.r || 16) * scale);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = p.color || '#e8590c';
    ctx.fill();
    ctx.lineWidth = p.isHuman ? 3.4 : 2;
    ctx.strokeStyle = '#212529';
    ctx.stroke();
    if (p.shield) {
      ctx.beginPath();
      ctx.arc(x, y, r + 4, 0, TAU);
      ctx.strokeStyle = '#1971c2';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }
    if (p.stock) {
      ctx.beginPath();
      ctx.arc(x + r * 0.8, y - r * 0.8, Math.max(3, r * 0.34), 0, TAU);
      ctx.fillStyle = '#7048e8';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    if (p.charge > 0.02) {
      ctx.beginPath();
      ctx.arc(x, y, r + 2, -Math.PI / 2, -Math.PI / 2 + p.charge * TAU);
      ctx.strokeStyle = '#212529';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    ctx.fillStyle = '#212529';
    ctx.font = `600 ${Math.max(9, 12)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(p.name || '', x, y - r - 7);
  }

  // survivants éliminés (petites croix discrètes)
  ctx.strokeStyle = 'rgba(33,37,41,0.5)';
  ctx.lineWidth = 2;
  for (const p of frame.players) {
    if (p.alive) continue;
    const x = X(p.x);
    const y = Y(p.y);
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 5);
    ctx.lineTo(x + 5, y + 5);
    ctx.moveTo(x + 5, y - 5);
    ctx.lineTo(x - 5, y + 5);
    ctx.stroke();
  }

  // événement récent (mort / annonce) en haut
  if (events && events.length) {
    let ev = null;
    for (const e of events) {
      if (e.t <= tNow && tNow - e.t < 2.6) ev = e;
    }
    if (ev) {
      const label =
        ev.type === 'death'
          ? `${ev.name || '?'} éliminé${ev.cause ? ' — ' + ev.cause : ''}`
          : ev.type === 'announce'
            ? ev.text || ''
            : ev.type === 'slowmo-start'
              ? `Slow Motion par ${ev.byName || '?'}`
              : '';
      if (label) {
        ctx.globalAlpha = clamp01(1 - (tNow - ev.t) / 2.6);
        ctx.font = `700 ${Math.max(13, H * 0.028)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#212529';
        ctx.fillText(label, W / 2, Math.max(26, H * 0.055));
        ctx.globalAlpha = 1;
      }
    }
  }

  // vignette Slow Motion
  if (frame.slowmo) {
    const grad = ctx.createRadialGradient(
      W / 2,
      H / 2,
      Math.min(W, H) * 0.42,
      W / 2,
      H / 2,
      Math.max(W, H) * 0.75,
    );
    grad.addColorStop(0, 'rgba(112,72,232,0)');
    grad.addColorStop(1, 'rgba(112,72,232,0.34)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.font = `700 ${Math.max(12, H * 0.024)}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7048e8';
    ctx.fillText(`SLOW MOTION${frame.slowmo.byName ? ' — ' + frame.slowmo.byName : ''}`, 14, 24);
  }

  // horodatage
  ctx.font = `600 ${Math.max(10, H * 0.02)}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#495057';
  ctx.fillText(`${tNow.toFixed(1)}s`, W - 12, H - 12);

  ctx.restore();
}

export class ReplayPlayer {
  constructor(root = document) {
    this.root = root;
    this.data = null;
    this.playing = false;
    this.speed = 1;
    this.t = 0;
    this.lastTs = 0;
    this.followId = null;
    this._build();
  }

  _build() {
    const wrap = document.createElement('div');
    wrap.id = 'replay-overlay';
    wrap.hidden = true;
    wrap.innerHTML = `
      <div class="replay-modal" role="dialog" aria-label="Revoir la partie">
        <div class="replay-head">
          <strong>Revoir la partie</strong>
          <span class="replay-status" id="rp-status"></span>
          <button type="button" id="rp-close" class="btn-secondary btn-compact">Fermer</button>
        </div>
        <canvas id="rp-canvas" width="960" height="540"></canvas>
        <input type="range" id="rp-seek" min="0" max="1000" value="0" step="1" aria-label="Position dans la partie" />
        <div class="replay-controls">
          <button type="button" id="rp-play" class="btn-primary btn-compact">Lecture</button>
          <button type="button" class="rp-speed btn-secondary btn-compact" data-speed="0.5">x0.5</button>
          <button type="button" class="rp-speed btn-secondary btn-compact" data-speed="1">x1</button>
          <button type="button" class="rp-speed btn-secondary btn-compact" data-speed="2">x2</button>
          <label class="replay-follow">Suivi
            <select id="rp-follow"></select>
          </label>
          <button type="button" id="rp-prev" class="btn-secondary btn-compact" title="Joueur précédent">←</button>
          <button type="button" id="rp-next" class="btn-secondary btn-compact" title="Joueur suivant">→</button>
        </div>
        <div class="replay-export">
          <label>Clip de <input type="number" id="rp-clip-start" min="0" step="0.5" value="0" /></label>
          <label>à <input type="number" id="rp-clip-end" min="0" step="0.5" value="10" /></label>
          <select id="rp-clip-format" aria-label="Format du clip">
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
          </select>
          <button type="button" id="rp-export-clip" class="btn-secondary btn-compact">Exporter le clip</button>
        </div>
        <div class="replay-file">
          <button type="button" id="rp-export-json" class="btn-secondary btn-compact">Exporter .json</button>
          <button type="button" id="rp-share" class="btn-secondary btn-compact">Partager le lien</button>
          <label class="btn-secondary btn-compact replay-import">Importer .json
            <input type="file" id="rp-import-json" accept=".json,application/json" hidden />
          </label>
        </div>
      </div>`;
    this.root.body.appendChild(wrap);
    this.el = {
      wrap,
      canvas: wrap.querySelector('#rp-canvas'),
      seek: wrap.querySelector('#rp-seek'),
      play: wrap.querySelector('#rp-play'),
      follow: wrap.querySelector('#rp-follow'),
      status: wrap.querySelector('#rp-status'),
    };
    wrap.querySelector('#rp-close').addEventListener('click', () => this.close());
    this.el.play.addEventListener('click', () => this.toggle());
    this.el.seek.addEventListener('input', () => {
      if (!this.data) return;
      this.t = (Number(this.el.seek.value) / 1000) * this.data.duration;
      this._draw();
    });
    wrap.querySelectorAll('.rp-speed').forEach((b) => {
      b.addEventListener('click', () => {
        this.speed = Number(b.dataset.speed) || 1;
        wrap.querySelectorAll('.rp-speed').forEach((x) => x.classList.toggle('is-on', x === b));
      });
    });
    wrap.querySelector('.rp-speed[data-speed="1"]')?.classList.add('is-on');
    this.el.follow.addEventListener('change', () => {
      this.followId = this.el.follow.value || null;
      this._draw();
    });
    wrap.querySelector('#rp-prev').addEventListener('click', () => this._cycleFollow(-1));
    wrap.querySelector('#rp-next').addEventListener('click', () => this._cycleFollow(1));
    wrap.querySelector('#rp-export-clip').addEventListener('click', () => this.exportClip());
    wrap.querySelector('#rp-export-json').addEventListener('click', () => this.exportJSON());
    wrap.querySelector('#rp-share')?.addEventListener('click', () => this.share());
    wrap
      .querySelector('#rp-import-json')
      .addEventListener('change', (e) => this.importJSON(e.target.files?.[0]));
  }

  _setStatus(msg) {
    if (this.el.status) this.el.status.textContent = msg || '';
  }

  _cycleFollow(dir) {
    const ids = (this.data?.meta?.players || []).map((p) => p.id);
    if (!ids.length) return;
    let i = ids.indexOf(this.followId);
    i = (((i + dir) % ids.length) + ids.length) % ids.length;
    this.followId = ids[i];
    this.el.follow.value = this.followId;
    this._draw();
  }

  open(data) {
    if (!data || !Array.isArray(data.frames) || data.frames.length < 2) {
      this._setStatus('Aucune donnée de replay exploitable.');
      return false;
    }
    this.data = data;
    this.t = 0;
    this.playing = true;
    this.el.play.textContent = 'Pause';
    // Joueurs suivables (méta, sinon première frame).
    const players = data.meta?.players?.length
      ? data.meta.players
      : data.frames[0].players.map((p) => ({ id: p.id, name: p.name, isHuman: p.isHuman }));
    this.followId = players.find((p) => p.isHuman)?.id || players[0]?.id || null;
    this.el.follow.innerHTML =
      `<option value="">Arène entière</option>` +
      players
        .map(
          (p) =>
            `<option value="${p.id}"${p.id === this.followId ? ' selected' : ''}>${(p.name || p.id).replace(/</g, '')}</option>`,
        )
        .join('');
    wrapClipBounds(this);
    this.el.wrap.hidden = false;
    this.lastTs = performance.now();
    this._draw();
    return true;
  }

  close() {
    this.playing = false;
    this.el.wrap.hidden = true;
    if (this.el.play) this.el.play.textContent = 'Lecture';
  }

  get isOpen() {
    return this.el && !this.el.wrap.hidden;
  }

  toggle() {
    this.playing = !this.playing;
    this.el.play.textContent = this.playing ? 'Pause' : 'Lecture';
    this.lastTs = performance.now();
    if (this.playing) this._loop();
  }

  /** Boucle de lecture (appelée une fois par toggle/open via rAF chaîné). */
  _loop = () => {
    if (!this.playing || !this.data) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastTs) / 1000);
    this.lastTs = now;
    this.t += dt * this.speed;
    if (this.t >= this.data.duration) {
      this.t = this.data.duration;
      this.playing = false;
      this.el.play.textContent = 'Lecture';
    }
    this._draw(); // _draw relance la chaîne rAF unique (requestAnimationFrameOnce)
  };

  _draw() {
    if (!this.data) return;
    if (this.playing) requestAnimationFrameOnce(this);
    const frame = frameAt(this.data, this.t);
    if (!frame) return;
    const ctx = this.el.canvas.getContext('2d');
    drawReplayFrame(
      ctx,
      this.el.canvas.width,
      this.el.canvas.height,
      frame,
      this.followId,
      this.data.events,
      this.t,
    );
    this.el.seek.value = String(Math.round((this.t / Math.max(0.01, this.data.duration)) * 1000));
  }

  /** Export JSON de la partie affichée. */
  exportJSON() {
    if (!this.data) return;
    downloadBlob(
      new Blob([JSON.stringify(this.data)], { type: 'application/json' }),
      'boomcursor-replay.json',
    );
    this._setStatus('Replay .json téléchargé.');
  }

  /**
   * Partage le replay via un lien `?replay=<token>` compressé.
   * Copie le lien dans le presse-papiers (repli : on affiche le lien).
   */
  async share() {
    if (!this.data) return;
    this._setStatus('Compresse le replay…');
    try {
      const token = await encodeReplay(this.data);
      const url = new URL(window.location.href);
      url.search = '';
      url.hash = '';
      url.searchParams.set('replay', token);
      const link = url.toString();
      this._setStatus('Lien de partage généré.');
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(link);
          this._setStatus('Lien copié dans le presse-papiers.');
          return;
        } catch {
          /* repli : on affiche le lien */
        }
      }
      window.prompt('Copie ce lien de replay :', link);
    } catch (err) {
      this._setStatus('Partage impossible : ' + (err?.message || 'erreur'));
    }
  }

  /** Import d'un replay .json (validation minimale). */
  async importJSON(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (this.open(data)) this._setStatus('Replay importé : ' + (file.name || ''));
      else this._setStatus('Fichier invalide : aucune frame exploitable.');
    } catch {
      this._setStatus('Import impossible : JSON illisible.');
    }
  }

  /**
   * Export vidéo d'un clip (plage début/fin, 16:9 ou 9:16 recadré
   * sur le joueur suivi), rendu en temps réel vers MediaRecorder.
   */
  async exportClip() {
    if (!this.data) return;
    const mime = pickMimeType();
    if (!mime) {
      this._setStatus('Export vidéo non supporté par ce navigateur (MediaRecorder absent).');
      return;
    }
    const start = Math.max(0, Number(this.el.wrap.querySelector('#rp-clip-start').value) || 0);
    let end = Number(this.el.wrap.querySelector('#rp-clip-end').value);
    if (!Number.isFinite(end) || end <= start) end = Math.min(this.data.duration, start + 10);
    end = Math.min(end, this.data.duration);
    const format = this.el.wrap.querySelector('#rp-clip-format').value;
    const [W, H] = format === '9:16' ? [720, 1280] : [1280, 720];

    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const octx = off.getContext('2d');
    const rec = new MediaRecorder(off.captureStream(CONFIG.recording.fps || 60), {
      mimeType: mime,
      videoBitsPerSecond: CONFIG.recording.maxBitrate || 4500000,
    });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(200);
    this._setStatus('Export du clip en cours… (temps réel)');
    const t0 = performance.now();
    await new Promise((resolve) => {
      const step = () => {
        const now = start + (performance.now() - t0) / 1000;
        if (now >= end) return resolve();
        const frame = frameAt(this.data, now);
        if (frame) drawReplayFrame(octx, W, H, frame, this.followId, this.data.events, now);
        requestAnimationFrame(step);
      };
      step();
    });
    rec.stop();
    await done;
    const blob = new Blob(chunks, { type: mime });
    downloadBlob(blob, `boomcursor-clip-${format.replace(':', 'x')}.${mimeExtension(mime)}`);
    this._setStatus('Clip téléchargé.');
  }
}

/* Petits utilitaires de boucle (une seule chaîne rAF à la fois). */
function requestAnimationFrameOnce(player) {
  if (player._rafPending) return;
  player._rafPending = true;
  requestAnimationFrame(() => {
    player._rafPending = false;
    if (player.playing) player._loop();
  });
}

function wrapClipBounds(player) {
  const startEl = player.el.wrap.querySelector('#rp-clip-start');
  const endEl = player.el.wrap.querySelector('#rp-clip-end');
  if (startEl) startEl.value = '0';
  if (endEl) endEl.value = String(Math.min(player.data.duration, 10));
}
