/**
 * BoomCursor — utils/math.js
 * Petits helpers mathématiques partagés par la simulation et le rendu.
 */

export const TAU = Math.PI * 2;

export const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const inv01 = (v, a, b) => clamp((v - a) / (b - a || 1), 0, 1);
export const smoothstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
/** Interpolation adoucie (ease-in-out) — utilisée pour la zone. */
export const easeInOut = (t) => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
};

export const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
export const dist2 = (ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
};
export const length = (x, y) => Math.hypot(x, y);

/** Normalise un vecteur (renvoie [0,0] si nul). */
export function normalize(x, y) {
  const l = Math.hypot(x, y);
  return l < 1e-6 ? [0, 0] : [x / l, y / l];
}

/** Suivi exponentiel indépendant du framerate : 0 → jamais, 1 → instantané. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/** Borne un facteur de zoom carte (CONFIG.camera), NaN → 1 (vue neutre). */
export function clampZoom(z, cfg) {
  if (!Number.isFinite(z)) return 1;
  const mn = cfg?.minZoom ?? 0.55;
  const mx = cfg?.maxZoom ?? 2.2;
  return Math.min(mx, Math.max(mn, z));
}

/**
 * Facteur multiplicatif d'un cran de molette : deltaY < 0 (haut) zoome,
 * deltaY > 0 (bas) dézoome. Exponentiel → sensation constante par cran.
 */
export function zoomFactorFromWheel(deltaY, cfg) {
  const speed = cfg?.wheelSpeed ?? 0.0012;
  if (!Number.isFinite(deltaY)) return 1;
  return Math.exp(-deltaY * speed);
}

/** Angle → vecteur unitaire. */
export const fromAngle = (a, len = 1) => [Math.cos(a) * len, Math.sin(a) * len];
export const angleTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);

/** RNG déterministe (mulberry32) — même graine = même partie. */
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (min, max) => min + rng() * (max - min);
  rng.int = (min, max) => Math.floor(rng.range(min, max + 1));
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  rng.chance = (p) => rng() < p;
  rng.signed = () => rng() * 2 - 1;
  // État interne exposé pour la persistance des parties (snapshot/restore
  // déterministes). L'état est un entier uint32 ; setState restaure exactement
  // la position du générateur, ce qui permet de rejouer les suites aléatoires.
  rng.state = () => a >>> 0;
  rng.setState = (s) => {
    a = s >>> 0;
  };
  return rng;
}

/** Hash lisible → seed (pour les codes de salon). */
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Formate un temps en mm:ss. */
export function formatTime(seconds) {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = Math.floor(s % 60);
  return `${String(m).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}
