/**
 * BoomCursor — utils/storage.js
 * Persistance locale (pseudo, réglages, skin).
 * Tout est encapsulé dans un try/catch : dans une iframe sandboxée
 * (preview) ou en navigation privée stricte, localStorage peut jeter.
 */

const KEYS = {
  settings: 'boomcursor.settings.v1',
  profile: 'boomcursor.profile.v1',
};

const safeGet = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const safeSet = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage indisponible : on ignore silencieusement */
  }
};

export const DEFAULT_SETTINGS = {
  sensitivity: 1, // multiplicateur 0.35 → 2.5
  smoothing: 0.45, // 0 = très lissé, 1 = brut
  maxSpeed: 3000, // px monde / s
  volume: 0.65, // 0 → 1
  muted: false,
  contrast: false, // mode contraste élevé / daltonien
  shareStats: true, // placeholder pour de futurs stats/leaderboard
  reduceFx: false, // atténue shake / flash
  distinct: false, // couleurs de curseur distinctes (daltonien)
  mobile: false, // optimisation mobile (zoom, boutons, tactile)
};

export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...safeGet(KEYS.settings, {}) };
}

export function saveSettings(settings) {
  safeSet(KEYS.settings, settings);
}

/** Lecture/écriture génériques (utilisées par la couche profile). */
export function readJSON(key, fallback = null) {
  return safeGet(key, fallback);
}

export function writeJSON(key, value) {
  safeSet(key, value);
}

export function removeKey(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* noop */
  }
}

export function loadProfile() {
  return { pseudo: '', skin: 'orange', trail: 'fade', ...safeGet(KEYS.profile, {}) };
}

export function saveProfile(profile) {
  safeSet(KEYS.profile, profile);
}

/** Ajoute un paramètre d'URL sans recharger la page. */
export function setUrlParam(key, value) {
  try {
    const url = new URL(window.location.href);
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    window.history.replaceState({}, '', url);
  } catch {
    /* noop */
  }
}

export function getUrlParam(key) {
  try {
    return new URL(window.location.href).searchParams.get(key);
  } catch {
    return null;
  }
}
