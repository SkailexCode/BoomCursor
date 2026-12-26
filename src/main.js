/**
 * BoomCursor — main.js
 * -------------------------------------------------------------
 * Point d'entrée : assemble les modules et pilote la boucle
 * requestAnimationFrame. C'est le seul fichier qui "colle" le DOM,
 * la simulation, le rendu et l'audio.
 */

import { CONFIG } from './config.js';
import { loadSettings, loadProfile, saveSettings } from './utils/storage.js';
import { Game, STATE } from './engine/game.js';
import { Input } from './engine/input.js';
import { Renderer } from './renderer/renderer.js';
import { AudioEngine } from './audio/audio.js';
import { UI } from './ui/ui.js';
import { HUD } from './ui/hud.js';
import { EndScreen } from './ui/endscreen.js';
import { createSession } from './network/session.js';

/* ------------------------------------------------------------------ */
/* 1. État applicatif                                                  */
/* ------------------------------------------------------------------ */

const settings = loadSettings();
const profile = loadProfile();

const canvas = document.getElementById('game-canvas');
const renderer = new Renderer(canvas, { flashEl: document.getElementById('flash') });
const audio = new AudioEngine({ volume: settings.volume, muted: settings.muted });
const game = new Game({ settings });
const input = new Input(canvas);
input.attach();
game.camera = renderer; // mapping écran → monde (mode repli pointeur)

const hud = new HUD(document);
const endScreen = new EndScreen(document, {
  onReplay: () => startGame({ mode: lastMode, room: session?.room }),
  onMenu: () => quitToMenu(),
});

const ui = new UI({
  settings,
  profile,
  audio,
  actions: {
    onPlay: (opts) => startGame(opts),
    onResume: () => resumeGame(),
    onQuit: () => quitToMenu(),
    onSettings: (s) => {
      input.setSensitivity(1); // la sensibilité est lue à chaque frame dans le Game
      audio.setVolume(s.volume);
      audio.setMuted(s.muted);
    },
    onProfile: () => {},
  },
});
ui.init();
game.settings = settings;

let lastMode = 'solo';
let session = null;
let lockEverAcquired = false;
let lastBoomAt = 0;
let lastFuseAt = 0;
let lastDeniedAt = 0;
let running = false;

/* ------------------------------------------------------------------ */
/* 2. Lancement / fin de partie                                        */
/* ------------------------------------------------------------------ */

function startGame({ mode = 'solo', room = null } = {}) {
  lastMode = mode;
  audio.unlock();

  // 1. Afficher la scène (le canvas doit avoir une taille avant le lock)
  ui.showGame();
  endScreen.hide();
  hud.reset();
  renderer.reset();
  renderer.resize();

  // 2. Capture du pointeur : DOIT être dans le geste utilisateur
  lockEverAcquired = false;
  input.setEnabled(true);
  const lockPromise = input.requestLock();

  // 3. Réseau (salon privé) — session locale si aucun serveur configuré
  if (session) session.close();
  session = createSession({
    room,
    profile: {
      pseudo: ui.getPseudo(),
      color: ui.currentSkin().color,
      trail: ui.currentTrail(),
    },
    handlers: {
      onOpen: () => ui.toast('Salon connecté', 'info'),
      onOffline: () => {
        if (mode === 'private') ui.toast('Serveur hors ligne · mode local', 'warn');
      },
      onPlayers: (players) => {
        for (const p of players) {
          if (session && p.id === session.id) continue;
          game.applyRemoteState({ id: p.id, name: p.name, color: p.color, trail: p.trail, x: 0, y: 0 });
        }
      },
      onState: (msg) => game.applyRemoteState(msg),
      onStart: (msg) => {
        ui.toast('La partie démarre !', 'info');
        if (msg.seed) game.seed = msg.seed;
      },
    },
  });
  session.connect();

  // 4. Démarrage de la simulation
  const seed = room ? hashSeed(room + Date.now()) : (Math.random() * 0xffffffff) >>> 0;
  game.start({
    name: ui.getPseudo(),
    skin: profile.skin,
    trail: ui.currentTrail(),
    seed,
    mode,
  });
  if (mode === 'private' && session.connected) session.startGame(seed);

  if (room) ui.toast(`Salon ${room}`, 'info');

  lockPromise.then((ok) => {
    if (ok) {
      lockEverAcquired = true;
    } else {
      // Repli : le curseur suivra le pointeur (iframes, mobile…)
      canvas.parentElement?.classList.add('is-unlocked');
    }
  });

  // 5. Annonce audio (le contexte peut être encore suspendu : on réessaie)
  setTimeout(() => audio.launch(3), 60);
  running = true;
}

function pauseGame() {
  if (game.state !== STATE.PLAYING) return;
  game.pause();
  input.setEnabled(false);
  input.releaseLock();
  ui.showPause();
}

function resumeGame() {
  if (game.state !== STATE.PAUSED) return;
  ui.hidePause();
  input.setEnabled(true);
  // Nouvelle tentative de capture (geste utilisateur requis)
  input.requestLock().then((ok) => {
    if (!ok) canvas.parentElement?.classList.add('is-unlocked');
  });
  game.resume();
}

function quitToMenu() {
  input.setEnabled(false);
  input.releaseLock();
  if (session) {
    session.close();
    session = null;
  }
  game.toMenu();
  ui.showHome();
  ui.refreshSettingsUI();
  running = false;
}

function onGameEnd(result) {
  input.setEnabled(false);
  input.releaseLock();
  hud.setSpectator(false);
  audio.stopTension();
  endScreen.show(result);
  if (result.kind === 'win') {
    audio.win();
  } else {
    audio.lose();
  }
}

/* ------------------------------------------------------------------ */
/* 3. Boucle principale                                                */
/* ------------------------------------------------------------------ */

let last = performance.now();

function frame(now) {
  const rawDt = (now - last) / 1000;
  last = now;
  // dt clampé : les onglets en arrière-plan ne doivent pas casser la physique
  const dt = Math.min(0.05, Math.max(0.0001, rawDt));

  if (game.state === STATE.PLAYING || game.state === STATE.SPECTATE) {
    game.update(dt, input);
    consumeEvents();
    if (session) session.tick(dt, game.human);
  }

  if (game.state !== STATE.MENU) {
    // En pause, on fige les particules mais on garde l'image.
    renderer.render(game, game.state === STATE.PAUSED ? 0 : dt);
    hud.update(game, settings);
    updateTensionAudio();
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
        // Grésillement throttlé : sinon 14 mèches saturent le mixage.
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
        // Petit retour haptique sur mobile, si disponible.
        if (navigator.vibrate && ev.combo >= 3) navigator.vibrate(12);
        break;

      case 'pickup':
        audio.pickup(ev.kind);
        if (ev.isHuman) ui.toast(ev.kind === 'shield' ? 'Bouclier +1' : 'Surcharge !', 'bonus');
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

      case 'boom': {
        // Throttle audio : plusieurs explosions simultanées = un seul boom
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
        onGameEnd(ev.result);
        break;

      case 'start':
        audio.startTension();
        break;

      default:
        break;
    }
  }
}

/** Bourdon de tension : monte quand la zone se referme et quand on frôle le bord. */
function updateTensionAudio() {
  if (game.state !== STATE.PLAYING && game.state !== STATE.SPECTATE) return;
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
/* 4. Clavier & cycle de vie                                           */
/* ------------------------------------------------------------------ */

window.addEventListener('keydown', (e) => {
  // Échap : pause / reprise (en plus de la sortie de pointer lock)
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

  if (game.state === STATE.GAMEOVER) {
    if (e.code === 'Space' || e.key === 'Enter') {
      e.preventDefault();
      endScreen.hide();
      startGame({ mode: lastMode, room: session?.room });
    }
    return;
  }

  if (game.state === STATE.PLAYING && (e.key === 'm' || e.key === 'M')) {
    toggleMute();
  }
});

/** Sortie de pointer lock (Échap système, alt-tab…) → pause. */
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

/* Mode spectateur : on continue la partie en observateur. */
function spectateGame() {
  if (!game.spectate()) return;
  endScreen.hide();
  hud.setSpectator(true);
  audio.startTension();
}

document.getElementById('btn-spectate')?.addEventListener('click', spectateGame);
document.getElementById('btn-spec-replay')?.addEventListener('click', () => {
  hud.setSpectator(false);
  startGame({ mode: lastMode, room: session?.room });
});
document.getElementById('btn-spec-menu')?.addEventListener('click', () => {
  hud.setSpectator(false);
  quitToMenu();
});

/* Boutons du HUD */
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

/* Salon dans l'URL : on ouvre la modale « Partie privée » préremplie. */
try {
  const roomParam = new URL(window.location.href).searchParams.get('room');
  if (roomParam) {
    setTimeout(() => ui.openModal('private'), 400);
  }
} catch {
  /* noop */
}

/* Démarrage de la boucle */
requestAnimationFrame((t) => {
  last = t;
  requestAnimationFrame(frame);
});

/* Sécurité : la taille du canvas peut être fausse au premier layout. */
window.addEventListener('load', () => renderer.resize());
if (document.fonts?.ready) document.fonts.ready.then(() => renderer.resize());

/* Petit hash local pour les graines de salon. */
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ */
/* 5. Debug (accessible en console)                                    */
/* ------------------------------------------------------------------ */

window.__boom = { game, renderer, ui, hud, audio, input, settings, profile, startGame, pauseGame, resumeGame, quitToMenu };
