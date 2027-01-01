/**
 * BoomCursor — main.js
 * -------------------------------------------------------------
 * Point d'entrée : assemble les modules et pilote la boucle
 * requestAnimationFrame. C'est le seul fichier qui "colle" le DOM,
 * la simulation, le rendu, l'audio et le réseau.
 *
 * Deux façons de jouer :
 *   · l'arène publique : file d'attente de 15 joueurs (serveur) ;
 *   · les salons privés : code + lien, l'hôte lance la partie.
 * Si aucun serveur ne répond, le bouton lance une partie locale
 * contre des bots pour que le jeu reste jouable hors ligne.
 */

import { CONFIG } from './config.js';
import { loadSettings, saveSettings } from './utils/storage.js';
import { initLang, applyTranslations, t as tr } from './i18n.js';
import { Profile } from './profile/profile.js';
import { Game, STATE } from './engine/game.js';
import { Input } from './engine/input.js';
import { Renderer } from './renderer/renderer.js';
import { AudioEngine } from './audio/audio.js';
import { UI } from './ui/ui.js';
import { HUD } from './ui/hud.js';
import { EndScreen } from './ui/endscreen.js';
import { MatchRecorder, downloadBlob, mimeExtension } from './replay/mediarec.js';
import { ReplayPlayer } from './replay/player.js';
import { Shop } from './ui/shop.js';
import { HomeLive } from './ui/homelive.js';
import { Net } from './network/net.js';
import { AccountClient } from './accounts/account-client.js';
import { AccountUI } from './accounts/account-ui.js';

/* ------------------------------------------------------------------ */
/* 1. État applicatif                                                  */
/* ------------------------------------------------------------------ */

const settings = loadSettings();
const profile = Profile.load();

const canvas = document.getElementById('game-canvas');
const renderer = new Renderer(canvas, { flashEl: document.getElementById('flash') });
const audio = new AudioEngine({ volume: settings.volume, muted: settings.muted });
const game = new Game({ settings });
const input = new Input(canvas);
input.attach();
game.camera = renderer;

/* --- Zoom carte : molette (bornée, non passive pour empêcher le
   zoom du navigateur), clavier +/−/0, double-clic = recentrage --- */
window.addEventListener(
  'wheel',
  (e) => {
    if (game.state !== STATE.PLAYING && game.state !== STATE.SPECTATE) return;
    e.preventDefault();
    renderer.zoomByWheel(e.deltaY);
  },
  { passive: false },
);
window.addEventListener('dblclick', (e) => {
  if (e.target === canvas) renderer.resetZoom();
});
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
  if (e.code === 'Equal' || e.code === 'NumpadAdd') renderer.zoomStep(1);
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') renderer.zoomStep(-1);
  else if (e.code === 'Digit0' || e.code === 'Numpad0') renderer.resetZoom();
});

const hud = new HUD(document);
const endScreen = new EndScreen(document, {
  onReplay: () => replay(),
  onMenu: () => quitToMenu(),
  onSpectate: () => spectateGame(),
  onSkins: () => {
    endScreen.hide();
    ui.openModal('skins');
  },
  onCopy: () => copyScore(),
  onWatchReplay: () => {
    const data = game.recorder?.lastData;
    if (data && replayPlayer.open(data)) {
      /* lecteur ouvert */
    } else {
      ui.toast('Aucun replay disponible pour cette partie', 'warn');
    }
  },
  onExportVideo: (last15) => exportMatchVideo(last15),
});

/* Enregistrement vidéo de la partie (démarré à chaque 'start'). */
const matchRecorder = new MatchRecorder(canvas, audio);
const replayPlayer = new ReplayPlayer(document);

/** Export vidéo 1 clic depuis l'écran de fin (complète ou 15 s). */
async function exportMatchVideo(last15) {
  if (!MatchRecorder.isSupported()) {
    ui.toast('Export vidéo non supporté par ce navigateur', 'warn');
    return;
  }
  ui.toast(last15 ? 'Export des 15 dernières secondes…' : 'Export de la partie complète…', 'info');
  const blob = await matchRecorder.buildBlob({ lastSec: last15 ? CONFIG.recording.clipSec : 0 });
  if (!blob) {
    ui.toast('Aucune vidéo enregistrée pour cette partie', 'warn');
    return;
  }
  downloadBlob(
    blob,
    `boomcursor-${last15 ? 'clip15' : 'partie'}.${mimeExtension(matchRecorder.mime)}`,
  );
  ui.toast('Vidéo téléchargée', 'info');
}

/* Réactions spectateur : cooldown d'affichage local (le serveur
   applique aussi le sien). Flotteurs en bord d'écran uniquement. */
let lastReactionAt = 0;
let lastReactionFloatAt = 0;
function tryReact(emoji) {
  const now = performance.now();
  if (now - lastReactionAt < (CONFIG.spectator?.reactionCooldownMs || 1200)) return;
  lastReactionAt = now;
  game.react(emoji);
}
function spawnReactionFloater(emoji) {
  const now = performance.now();
  if (now - lastReactionFloatAt < 260) return; // anti-spam visuel
  lastReactionFloatAt = now;
  const host = document.getElementById('screen-game') || document.body;
  const el = document.createElement('div');
  el.className = 'reaction-floater';
  el.textContent = emoji;
  const leftSide = Math.random() < 0.5;
  el.style.left = leftSide ? '10px' : 'auto';
  el.style.right = leftSide ? 'auto' : '10px';
  el.style.top = `${18 + Math.random() * 46}%`;
  host.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

const ui = new UI({
  settings,
  profile,
  audio,
  actions: {
    onQueueToggle: (p) => net.toggleQueue(p),
    onRoomCreate: (p, options) => net.createRoom(p, options),
    onRoomJoin: (code, p) => net.joinRoom(code, p),
    onRoomStart: () => net.startRoom(),
    onRoomLeave: () => {
      net.leaveRoom();
      net.queue.you = false;
    },
    onServerRetry: () => net.retry(ui.queueProfile()),
    onPrivateOpen: () => {
      ui.setServerStatus?.(net.status);
      if (net.status.status === 'offline' && !net.loading) {
        net.retry(ui.queueProfile());
      }
    },
    getInviteUrl: (code) => net.buildInviteUrl(code),
    onResume: () => resumeGame(),
    onQuit: () => quitToMenu(),
    onSettings: (s) => {
      input.setSensitivity(s.sensitivity);
      audio.setVolume(s.volume);
      audio.setMuted(s.muted);
      renderer.setMobile?.(s.mobile);
    },
  },
});

const shop = new Shop({
  profile,
  audio,
  onEquip: () => ui.paintCursorSwatches(),
});

/* ------------------------------------------------------------------ */
/* 2. Réseau                                                           */
/* ------------------------------------------------------------------ */

let serverOnline = false;
let lastMode = 'online';
let lastRoom = null;
let lockEverAcquired = false;
let lastBoomAt = 0;
let lastFuseAt = 0;
let lastDeniedAt = 0;
let lastBumpAt = 0;

const net = new Net({
  handlers: {
    onStatus: (status) => {
      ui.setServerStatus?.(status);
      if (status.status === 'online') {
        serverOnline = true;
      } else if (status.status === 'offline') {
        serverOnline = false;
      }
    },
    onOpen: () => {
      serverOnline = true;
      ui.setQueue({ ...net.queue, online: true });
      if (pendingInviteCode) {
        const code = pendingInviteCode;
        pendingInviteCode = null;
        ui.openModal('private');
        const field = document.getElementById('room-code');
        if (field) field.value = code;
        net.joinRoom(code, ui.queueProfile());
      }
    },
    onOffline: () => {
      serverOnline = false;
      ui.setQueue({ count: 0, need: CONFIG.network.maxPlayers, you: false, online: false });
      if (pendingInviteCode) {
        const code = pendingInviteCode;
        pendingInviteCode = null;
        ui.openModal('private');
        const field = document.getElementById('room-code');
        if (field) field.value = code;
        ui.setRoomError?.(
          net.status.detail || 'Serveur hors ligne : impossible de rejoindre ce salon.',
        );
      }
    },
    onClose: () => {
      serverOnline = false;
      if (game.state === STATE.MENU) {
        ui.setQueue({ count: 0, need: CONFIG.network.maxPlayers, you: false, online: false });
      }
    },
    onQueue: (q) => ui.setQueue({ ...q, online: serverOnline }),
    onRoom: (room) => {
      ui.hideReconnect?.();
      ui.showLobby?.(room);
    },
    onRoomPending: (action) => ui.setRoomPending?.(action),
    onRoomError: (message) => {
      ui.hideReconnect?.();
      ui.setRoomError?.(message);
      ui.toast(message, 'warn');
    },
    onMatchStart: (match) => {
      ui.hideReconnect?.();
      startOnlineGame(match);
    },
    onSnapshot: (snap) => {
      if (game.online) {
        game.netApply(snap);
        // timeScale serveur (resync à chaque snapshot, fondu client).
        if (snap.slowmo) game.netSlowmoState(snap.slowmo);
        else if (game.netSlowmo) game.netSlowmoState({ leftSec: 0 });
      }
    },
    onSlowmo: (slowmo) => {
      if (game.online) game.netSlowmoState(slowmo);
    },
    onTntGrab: (grab) => {
      if (game.online) game.netGrabState(grab);
    },
    onReaction: (reaction) => {
      // Le serveur diffuse aussi à l'émetteur : on ignore la nôtre
      // (déjà affichée localement par game.react).
      if (game.online && reaction?.byId !== game.myId) game.netReaction(reaction);
    },
    onBooms: (booms) => {
      if (game.online) game.netApplyBooms(booms);
    },
    onWind: (wind) => {
      if (game.online) game.netApplyWind(wind);
    },
    onDash: (dash) => {
      if (game.online) game.netRemoteDash(dash);
    },
    onPushed: (push) => {
      if (game.online) game.netApplyPush(push);
    },
    onBump: (bump) => {
      if (game.online) game.netApplyBump(bump);
    },
    onMine: (mine) => {
      if (game.online) game.netApplyMine(mine);
    },
    onMineBoom: (mine) => {
      if (game.online) game.netApplyMineBoom(mine);
    },
    onGraze: (graze) => {
      if (game.online) game.netApplyGraze(graze);
    },
    onPing: (ms) => {
      hud.setPing?.(ms);
      ui.setLobbyPing?.(ms);
    },
    onReconnecting: ({ graceMs } = {}) => {
      ui.showReconnect?.(graceMs);
    },
    onReconnected: () => {
      ui.hideReconnect?.();
    },
    onPickup: (pickup) => {
      if (game.online) game.netApplyPickup(pickup);
    },
    onPickupSpawn: (payload) => {
      if (game.online) game.netApplyPickupSpawn(payload);
    },
    onShieldBreak: (payload) => {
      if (game.online) game.netApplyShieldBreak(payload);
    },
    onArenaEvent: (payload) => {
      if (game.online) game.netApplyArenaEvent(payload);
    },
    onDead: (dead) => {
      if (dead.id !== net.id && game.online) game.netRemoteDead(dead);
    },
    onYouDead: (dead) => {
      if (game.online) game.netKillHuman(dead);
    },
    onMatchEnd: (payload) => {
      // En spectateur : passer par la fin normale (écran de fin avec
      // classement) plutôt que quitter brutalement l'arène.
      if (game.online) game.netMatchEnd(payload?.ranking, payload?.teams);
    },
  },
});

let pendingInviteCode = null;
try {
  const roomParam = new URL(window.location.href).searchParams.get('room');
  if (roomParam) {
    const clean = roomParam
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, CONFIG.network.roomCodeLength);
    if (clean.length === CONFIG.network.roomCodeLength) pendingInviteCode = clean;
  }
} catch {
  /* noop */
}

// Partage de replay via ?replay=<token> (compresé) : on ouvre le lecteur.
(async function loadSharedReplay() {
  try {
    const token = new URL(window.location.href).searchParams.get('replay');
    if (!token) return;
    const { decodeReplay } = await import('./replay/share.js');
    const data = await decodeReplay(token);
    if (data && replayPlayer.open(data)) {
      replayPlayer._setStatus?.('Replay partagé chargé.');
    } else {
      ui.toast(tr('toast.replayInvalid'), 'warn');
    }
  } catch {
    ui.toast(tr('toast.replayInvalid'), 'warn');
  }
})();

// Internationalisation : langue persistée, traductions appliquées.
initLang();

ui.init();
ui.attachExtras({ shop });
applyTranslations(document);

// Comptes optionnels : le Worker Cloudflare répond à /api/auth/me. Sur un
// hébergeur statique ou le serveur Node, le client reste simplement en invité.
const accounts = new AccountClient();
const accountUI = new AccountUI({
  client: accounts,
  profile,
  getProfile: () => ui.queueProfile(),
  applyProfile: applyAccountProfile,
  toast: (message, kind) => ui.toast(message, kind),
});
accountUI.init();
void accounts.refresh();

ui.setServerStatus?.(net.status);
ui.setQueue({
  count: 0,
  need: CONFIG.network.maxPlayers,
  you: false,
  online: false,
  connecting: true,
});
game.settings = settings;
renderer.setMobile?.(settings.mobile);

const homeLive = new HomeLive('home-live');
homeLive.start();

// Met à jour le compte à rebours de la file publique chaque seconde.
setInterval(() => {
  if (game.state === STATE.MENU && serverOnline && net.queue.you) {
    ui.setQueue({ ...net.queue, online: true });
  }
}, 500);

// Connexion silencieuse : si aucun serveur ne répond, l'accueil et la modale privée le signalent.
net.connect(ui.queueProfile());

/* ------------------------------------------------------------------ */
/* 3. Lancement / fin de partie                                        */
/* ------------------------------------------------------------------ */

/** Applique un profil cloud validé par le Worker au profil local du jeu. */
function applyAccountProfile(remote) {
  if (!remote) return;
  const name = String(remote.name || remote.username || '')
    .trim()
    .slice(0, 12);
  if (name) {
    profile.pseudo = name;
    const pseudoInput = document.getElementById('pseudo');
    const capsName = document.getElementById('caps-name');
    if (pseudoInput) pseudoInput.value = name;
    if (capsName) capsName.textContent = name;
  }
  const collections = {
    skin: CONFIG.skins,
    trail: CONFIG.trails,
    form: CONFIG.forms,
    blast: CONFIG.blasts,
  };
  for (const [key, values] of Object.entries(collections)) {
    if (values.some((item) => item.id === remote[key])) profile[key] = remote[key];
  }
  profile.save();
  ui.paintCursorSwatches?.();
}

function prepareStage() {
  homeLive.stop();
  transitionToGame();
  ui.showGame();
  endScreen.hide();
  hud.reset();
  renderer.reset();
  renderer.resize();
  lockEverAcquired = false;
  input.setEnabled(true);
  const lockPromise = input.requestLock();
  lockPromise.then((ok) => {
    if (ok) lockEverAcquired = true;
    else canvas.parentElement?.classList.add('is-unlocked');
  });
  // Décompte cinématique 3 · 2 · 1 · GO ! (son + visuel synchronisés)
  setTimeout(() => {
    audio.launch(1);
    ui.showLaunchCount(3);
  }, 60);
  setTimeout(() => {
    audio.launch(1);
    ui.showLaunchCount(2);
  }, 520);
  setTimeout(() => {
    audio.launch(1);
    ui.showLaunchCount(1);
  }, 980);
  setTimeout(() => {
    audio.launch(3);
    ui.showLaunchCount(0);
  }, 1440);
}

/** Partie en ligne : la liste des curseurs vient du serveur. */
function startOnlineGame(match) {
  audio.unlock();
  lastMode = 'online';
  lastRoom = match.code || null;

  const pseudo = ui.getPseudo();
  if (profile.pseudo !== pseudo) profile.pseudo = pseudo;

  prepareStage();

  game.startOnline({
    roster: match.players || [],
    myId: net.id,
    seed: match.seed,
    matchId: match.matchId,
    mode: match.mode,
    profile: ui.queueProfile(),
  });

  ui.closeModals();
  ui.toast(
    lastRoom
      ? `Salon ${lastRoom} · ${match.total} curseurs`
      : `${match.total} curseurs · bonne chance`,
    'info',
  );
}

/** Repli hors ligne : arène locale contre des bots. */
function startLocalGame() {
  audio.unlock();
  lastMode = 'solo';
  lastRoom = null;
  prepareStage();
  net.queue.you = false;
  ui.setQueue({ ...net.queue, online: serverOnline });

  game.start({
    name: ui.getPseudo(),
    skin: profile.skin,
    trail: profile.trail,
    form: profile.form,
    blast: profile.blast,
    seed: (Math.random() * 0xffffffff) >>> 0,
    mode: 'solo',
  });
  ui.toast('Partie locale · 10 bots', 'info');
}

/** Le clic sur l'arène : file d'attente, ou partie locale hors ligne. */
ui.actions.onQueueToggle = (payload) => {
  if (serverOnline) net.toggleQueue(payload);
  else startLocalGame();
};

/** Bouton Solo de l'accueil : partie locale immédiate, sans passer par la file. */
ui.actions.onSolo = () => startLocalGame();

/** Bouton « Réessayer » de l'overlay de reconnexion rapide. */
ui.actions.onReconnectRetry = () => net.retry(net.profile);

function replay() {
  endScreen.hide();
  if (lastMode === 'solo') {
    // Relance instantanée du solo (ni file, ni serveur requis)
    quitToMenu();
    startLocalGame();
    return;
  }
  const returnToRoom = lastMode === 'online' && lastRoom && net.roomState && serverOnline;
  quitToMenu();
  if (returnToRoom) {
    ui.openModal('private');
    ui.showLobby?.(net.roomState);
  } else if (serverOnline) {
    net.joinQueue(ui.queueProfile());
  } else {
    // hors ligne, il n'y a pas de file : on relance directement l'arène locale
    startLocalGame();
  }
}

function pauseGame() {
  if (game.state !== STATE.PLAYING) return;
  game.pause();
  input.setEnabled(false);
  input.releaseLock();
  ui.showPause(game.online);
}

function resumeGame() {
  if (game.state !== STATE.PAUSED) return;
  ui.hidePause();
  input.setEnabled(true);
  input.requestLock().then((ok) => {
    if (!ok) canvas.parentElement?.classList.add('is-unlocked');
  });
  game.resume();
}

function quitToMenu() {
  input.setEnabled(false);
  input.releaseLock();
  if (game.online) net.leaveMatch();
  game.toMenu();
  game.online = false;
  ui.hideReconnect?.();
  ui.showHome();
  ui.refreshSettingsUI();
  ui.setQueue({ ...net.queue, online: serverOnline });
  homeLive.start();
}

function onGameEnd(result) {
  ui.hidePause();
  input.setEnabled(false);
  input.releaseLock();
  hud.setSpectator(false);
  audio.stopTension();

  endScreen.show(result);
  endScreen.setVideoState({
    supported: MatchRecorder.isSupported(),
    hasReplay: !!game.recorder?.hasData(),
  });
  document.getElementById('screen-game')?.classList.remove('is-slowmo');
  audio.setSlowmoPitch(false);

  if (result.kind === 'win') audio.win();
  else audio.lose();
}

/** Copie un résumé de la partie au format Discord. */
async function copyScore() {
  const result = endScreen.lastResult || game.result;
  if (!result) return;
  const text = profile.shareText(result);
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch {
      ok = false;
    }
  }
  audio.click();
  ui.toast(
    ok ? 'Score copié · colle-le sur Discord' : 'Copie impossible ici',
    ok ? 'info' : 'warn',
  );
}

/** Zoom de l'accueil vers l'arène. */
function transitionToGame() {
  const home = document.getElementById('screen-home');
  const gameEl = document.getElementById('screen-game');
  if (!home || !gameEl) return;
  home.classList.add('is-zooming');
  gameEl.classList.add('is-entering');
  setTimeout(() => {
    home.classList.remove('is-zooming');
    gameEl.classList.remove('is-entering');
  }, 400);
}

/* ------------------------------------------------------------------ */
/* 4. Boucle principale                                                */
/* ------------------------------------------------------------------ */

let last = performance.now();

function frame(now) {
  const rawDt = (now - last) / 1000;
  last = now;
  const dt = Math.min(0.05, Math.max(0.0001, rawDt));

  if (game.state === STATE.PLAYING || game.state === STATE.SPECTATE) {
    game.update(dt, input);
    if (game.online && game.human && game.human.alive) net.tick(dt, game.human);
  }

  // certains événements viennent du réseau (mort, fin de match) : on les
  // consomme même quand la simulation est déjà passée en `gameover`.
  consumeEvents();

  if (game.state !== STATE.MENU) {
    renderer.render(game, game.state === STATE.PAUSED ? 0 : dt);
    hud.update(game, settings);
    updateTensionAudio();
    // Classement en direct : rafraîchir périodiquement en spectateur.
    if (game.state === STATE.SPECTATE && specScoresOpen) {
      _specScoreAcc = (_specScoreAcc || 0) + dt;
      if (_specScoreAcc >= 0.4) {
        _specScoreAcc = 0;
        updateSpectatorScores();
      }
    }
  }

  requestAnimationFrame(frame);
}

/** Traite les événements de simulation : audio, fx, UI. */
function consumeEvents() {
  const events = game.drainEvents();
  if (!events.length) return;

  for (const ev of events) {
    renderer.handleEvent(ev, game);

    switch (ev.type) {
      case 'beep':
        audio.beep(3 - ev.step, ev.mega);
        break;

      case 'fuse': {
        const tf = performance.now();
        if (tf - lastFuseAt > 130) {
          lastFuseAt = tf;
          audio.fuse();
        }
        break;
      }

      case 'dash':
        audio.dash();
        break;

      case 'net-dash':
        if (game.online) net.sendDash(ev.x, ev.y, ev.dx, ev.dy, ev.chargeMs || 0);
        break;

      case 'net-charge-start':
        if (game.online) net.sendChargeStart();
        break;

      case 'net-mine':
        if (game.online) net.sendMine();
        break;

      case 'net-vortex':
        if (game.online) net.sendVortex(ev.on);
        break;

      case 'net-slowmo':
        if (game.online) net.sendSlowmo();
        break;

      case 'net-grab-start':
        if (game.online) net.sendGrabStart(ev.id);
        break;

      case 'net-grab-throw':
        if (game.online) net.sendGrabThrow(ev.id, ev.vx, ev.vy);
        break;

      case 'net-reaction':
        if (game.online) net.sendReaction(ev.emoji);
        break;

      case 'slowmo-start':
        audio.setSlowmoPitch(true, CONFIG.slowmo.factor);
        audio.slowmoCue();
        document.getElementById('screen-game')?.classList.add('is-slowmo');
        if (!ev.isHuman && ev.byName) ui.toast(`Slow Motion de ${ev.byName}`, 'event');
        break;

      case 'slowmo-end':
        audio.setSlowmoPitch(false);
        document.getElementById('screen-game')?.classList.remove('is-slowmo');
        break;

      case 'tnt-grab':
        if (ev.isHuman) audio.grabCue();
        break;

      case 'tnt-throw':
        if (ev.isHuman) audio.throwCue();
        break;

      case 'spectator-start':
        // Bascule spectateur : on libère le pointeur, barre dédiée.
        input.releaseLock();
        hud.setSpectator(true);
        updateSpectatorInfo();
        break;

      case 'spectator-target':
        updateSpectatorInfo();
        break;

      case 'reaction':
        spawnReactionFloater(ev.emoji);
        break;

      case 'dash-wall':
        audio.denied();
        break;

      case 'dash-cooldown':
        if (performance.now() - lastDeniedAt > 220) {
          lastDeniedAt = performance.now();
          audio.denied();
        }
        break;

      case 'near-miss':
        audio.nearMiss(ev.combo);
        if (navigator.vibrate && ev.combo >= 3) navigator.vibrate(12);
        break;

      case 'charge-start':
        if (ev.isHuman) audio.chargeOn();
        break;

      case 'charge-release':
        if (ev.isHuman) audio.chargeRelease(ev.ratio || 0);
        break;

      case 'graze':
        audio.graze(ev.combo);
        if (navigator.vibrate && ev.combo >= 3) navigator.vibrate(10);
        break;

      case 'mine-place':
        if (ev.isHuman) audio.minePlace();
        break;

      case 'mine-beep':
        audio.mineBeep(ev.step || 0);
        break;

      case 'vortex-start':
        if (ev.isHuman) audio.vortexOn();
        break;

      case 'vortex-stop':
        if (ev.isHuman) audio.vortexOff();
        break;

      case 'pickup':
        audio.pickup(ev.kind);
        if (ev.isHuman) {
          ui.toast(
            ev.kind === 'shield'
              ? 'Bouclier +1'
              : ev.kind === 'slowmo'
                ? 'Slow Motion en réserve — G pour activer'
                : 'Surcharge !',
            'bonus',
          );
        }
        break;

      case 'shield-break':
        audio.shieldBreak();
        if (ev.isHuman) ui.toast('Bouclier encaissé', 'bonus');
        break;

      case 'arena-event':
        audio.alert();
        ui.toast(ev.label, 'event');
        break;

      case 'push':
        break;

      case 'laser-warning':
        audio.alert();
        ui.toast('Laser rotatif !', 'event');
        break;

      case 'bump': {
        const tb = performance.now();
        if (tb - lastBumpAt > 90) {
          lastBumpAt = tb;
          audio.bump();
        }
        break;
      }

      case 'boom': {
        const t = performance.now();
        if (t - lastBoomAt > 70) {
          lastBoomAt = t;
          audio.boom(Math.min(1.3, ev.power || 1));
        }
        break;
      }

      case 'wind':
        audio.wind(Math.min(1, (ev.strength || 200) / CONFIG.wind.strengthTo), ev.duration || 1.2);
        break;

      case 'death':
        audio.elimination(!!ev.isHuman);
        hud.pushKill(ev);
        break;

      case 'announce':
        ui.toast(ev.text, ev.kind);
        break;

      case 'wave':
        if (ev.wave === 1 || ev.wave % 4 === 0) audio.alert();
        break;

      case 'end':
        matchRecorder.stop();
        onGameEnd(ev.result);
        break;

      case 'start':
        audio.startTension();
        matchRecorder.start();
        break;

      default:
        break;
    }
  }
}

/** Bourdon de tension : monte quand la zone se referme et près du bord. */
function updateTensionAudio() {
  if (game.state !== STATE.PLAYING && game.state !== STATE.SPECTATE) return;
  // Boucles des mécaniques souris : calées chaque frame sur l'état
  // du curseur local (charge qui monte, nappe du vortex).
  const hh = game.human;
  if (hh?.charging) audio.setCharge(hh.chargeRatio || 0);
  else audio.setCharge(null);
  if (hh?.vortexing) audio.vortexOn();
  else audio.vortexOff();
  const zone = clamp01(game.zone.progress);
  const edge = game.human && game.human.alive ? game.humanEdge : 999;
  const peril = game.human && game.human.alive ? clamp01(1 - edge / 150) : 0;
  const pressure = game.state === STATE.SPECTATE ? 0.3 : peril;
  audio.setTension(Math.min(1, zone * 0.62 + pressure * 0.62));
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/* ------------------------------------------------------------------ */
/* 5. Clavier & cycle de vie                                           */
/* ------------------------------------------------------------------ */

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (ui.hasModalOpen) return;
    if (game.state === STATE.PLAYING) {
      e.preventDefault();
      pauseGame();
    } else if (game.state === STATE.PAUSED) {
      e.preventDefault();
      resumeGame();
    }
    return;
  }

  if (game.state === STATE.SPECTATE) {
    // Spectateur : ←/→ changent de suivi, 1/2/3 = réactions.
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      game.cycleSpectate(-1);
      updateSpectatorInfo();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      game.cycleSpectate(1);
      updateSpectatorInfo();
    } else if (e.key === '1') tryReact(CONFIG.spectator.reactions[0]);
    else if (e.key === '2') tryReact(CONFIG.spectator.reactions[1]);
    else if (e.key === '3') tryReact(CONFIG.spectator.reactions[2]);
    return;
  }

  if (game.state === STATE.GAMEOVER) {
    if (e.code === 'Space' || e.key === 'Enter') {
      e.preventDefault();
      replay();
    }
    return;
  }

  if (game.state === STATE.PLAYING && (e.key === 'm' || e.key === 'M')) {
    toggleMute();
  }
});

input.onLockChange = (locked) => {
  if (locked) {
    lockEverAcquired = true;
    canvas.parentElement?.classList.remove('is-unlocked');
  } else if (lockEverAcquired && game.state === STATE.PLAYING) {
    pauseGame();
  }
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === STATE.PLAYING) pauseGame();
});

function spectateGame() {
  if (!game.spectate()) return;
  endScreen.hide();
  hud.setSpectator(true);
  audio.startTension();
}

/** Bandeau spectateur : nom suivi + survivants. */
function updateSpectatorInfo() {
  const target = typeof game.spectateTarget === 'function' ? game.spectateTarget() : null;
  const totalPlayers = game.players.length;
  const aliveText = `${game.players.filter((p) => p.alive).length}/${totalPlayers}`;
  hud.setSpectatorInfo?.(target ? target.name : null, aliveText);
}

/* --- Panneau classement en direct (spectateur) --- */
let specScoresOpen = false;
let _specScoreAcc = 0;
function updateSpectatorScores() {
  const list = document.getElementById('spec-scores-list');
  if (!list) return;
  const scores = game.netScores || [];
  // Tri : survivants d'abord, puis kills décroissants.
  const sorted = [...scores].sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return (b.kills || 0) - (a.kills || 0);
  });
  const myId = game.myId;
  list.innerHTML = sorted
    .map((s, i) => {
      const dead = !s.alive;
      const teamTag =
        s.team != null
          ? `<span class="team-tag" style="background:${s.team === 0 ? '#e8590c' : '#1971c2'}">T${s.team + 1}</span>`
          : '';
      const meCls = s.id === myId ? ' is-me' : '';
      return `<li class="${dead ? 'is-dead' : ''}${meCls}">
        <span class="pos">${i + 1}</span>
        <span class="nm"><span class="dot" style="background:${s.color || '#e8590c'}"></span>${s.name}${teamTag}</span>
        <span class="kills">${s.kills || 0}</span>
        <span class="pos">${s.alive ? '★' : '✕'}</span>
      </li>`;
    })
    .join('');
}
function toggleSpecScores(force) {
  specScoresOpen = force ?? !specScoresOpen;
  const panel = document.getElementById('spectator-scores');
  const btn = document.getElementById('btn-spec-score');
  if (!panel) return;
  panel.hidden = !specScoresOpen;
  if (btn) btn.setAttribute('aria-pressed', String(specScoresOpen));
  if (specScoresOpen) updateSpectatorScores();
}

/* --- Bouton HUD Slow Motion (cliquable / tactile) --- */
hud.onSlowmo = () => {
  if (game.state === STATE.PLAYING) game.activateSlowmo();
};

/* --- Barre spectateur : suivi ←/→, réactions, aide clavier --- */
document.getElementById('btn-spec-score')?.addEventListener('click', () => {
  toggleSpecScores();
});
document.getElementById('btn-spec-scores-close')?.addEventListener('click', () => {
  toggleSpecScores(false);
});
document.getElementById('btn-spec-prev')?.addEventListener('click', () => {
  game.cycleSpectate(-1);
  updateSpectatorInfo();
});
document.getElementById('btn-spec-next')?.addEventListener('click', () => {
  game.cycleSpectate(1);
  updateSpectatorInfo();
});

/* --- Caméra libre : clic sur l'arène = suivre le joueur le plus proche --- */
canvas.addEventListener('mousedown', (e) => {
  if (game.state !== STATE.SPECTATE) return;
  if (e.button !== 0) return;
  const t = e.target;
  if (t && t.closest && t.closest('button, a, input, label, .modal-root, .overlay')) return;
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const world = renderer.screenToWorld(px, py);
  const picked = game.selectSpectateAt?.(world.x, world.y);
  if (picked) {
    updateSpectatorInfo();
    renderer.flash?.(0.12);
  }
});
canvas.addEventListener(
  'touchstart',
  (e) => {
    if (game.state !== STATE.SPECTATE) return;
    const t0 = e.changedTouches?.[0];
    if (!t0) return;
    const rect = canvas.getBoundingClientRect();
    const world = renderer.screenToWorld(t0.clientX - rect.left, t0.clientY - rect.top);
    const picked = game.selectSpectateAt?.(world.x, world.y);
    if (picked) updateSpectatorInfo();
  },
  { passive: true },
);
document.querySelectorAll('.spec-react').forEach((btn) => {
  btn.addEventListener('click', () => tryReact(btn.dataset.emoji));
});

/* --- Salon privé : bouton explicite « Copier le code » --- */
document.getElementById('btn-copy-code')?.addEventListener('click', () => {
  // Réutilise le handler existant du code géant (copie + feedback).
  document.getElementById('room-code-out')?.click();
});

/* --- Tactile : classe dédiée (gros bouton Slow Motion, safe-area) --- */
if (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window) {
  document.body.classList.add('is-touch');
}

document.getElementById('btn-spectate')?.addEventListener('click', spectateGame);
document.getElementById('btn-spec-replay')?.addEventListener('click', () => {
  hud.setSpectator(false);
  replay();
});
document.getElementById('btn-spec-menu')?.addEventListener('click', () => {
  hud.setSpectator(false);
  toggleSpecScores(false);
  quitToMenu();
});

document.getElementById('btn-pause').addEventListener('click', () => {
  if (game.state === STATE.PLAYING) pauseGame();
});

function toggleMute() {
  settings.muted = !settings.muted;
  audio.setMuted(settings.muted);
  saveSettings(settings);
  ui.refreshSettingsUI();
  if (!settings.muted) audio.click();
}

document.getElementById('btn-mute').addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});

if (settings.muted) audio.setMuted(true);
audio.setVolume(settings.volume);

/* Lien d'invitation : ?room=XXXX est géré dès la fin de connexion serveur (voir pendingInviteCode plus haut). */

/* Démarrage de la boucle */
requestAnimationFrame((t) => {
  last = t;
  requestAnimationFrame(frame);
});

window.addEventListener('load', () => renderer.resize());
if (document.fonts?.ready) document.fonts.ready.then(() => renderer.resize());

/* ------------------------------------------------------------------ */
/* 6. Debug (accessible en console)                                    */
/* ------------------------------------------------------------------ */

window.__boom = {
  game,
  renderer,
  ui,
  hud,
  audio,
  input,
  settings,
  profile,
  net,
  startLocalGame,
  pauseGame,
  resumeGame,
  quitToMenu,
  get serverOnline() {
    return serverOnline;
  },
};
