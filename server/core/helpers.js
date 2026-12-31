/**
 * BoomCursor — server/core/helpers.js
 * -------------------------------------------------------------
 * Fonctions utilitaires pures du cœur de jeu (autrefois en haut de
 * game-core.js) : sanitisation des entrées, portrait réseau d'un
 * joueur, code de salon, rate-limit. Aucune dépendance d'état
 * global : `makeCode` prend la Map des salons en paramètre.
 */

import { CONFIG } from '../../src/config.js';

/** Longueur du code d'un salon privé (source unique : CONFIG). */
export const ROOM_CODE_LENGTH = CONFIG.network.roomCodeLength || 6;

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Tirage uniforme d'un caractère de l'alphabet (crypto si dispo, rejet sans biais modulo). */
function randomRoomChar() {
  const webCrypto = globalThis.crypto;
  if (webCrypto?.getRandomValues) {
    const limit = Math.floor(0x100000000 / ROOM_ALPHABET.length) * ROOM_ALPHABET.length;
    const buf = new Uint32Array(1);
    do {
      webCrypto.getRandomValues(buf);
    } while (buf[0] >= limit);
    return ROOM_ALPHABET[buf[0] % ROOM_ALPHABET.length];
  }
  // Repli navigateurs/Node anciens sans WebCrypto global.
  return ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
}

/** Génère un code de salon privé unique dans `existing` (longueur CONFIG). */
export function makeCode(existing = new Map()) {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += randomRoomChar();
    if (!existing.has(code)) return code;
  }
  const suffix = Date.now()
    .toString(36)
    .slice(-(ROOM_CODE_LENGTH - 1))
    .toUpperCase();
  return `R${suffix.padStart(ROOM_CODE_LENGTH - 1, 'A')}`.slice(0, ROOM_CODE_LENGTH);
}

/** Normalise un code saisi ou reçu : majuscules, alphanumérique, tronqué à la longueur des salons. */
export const normalizeRoomCode = (v) =>
  String(v || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);

export const clampName = (v) =>
  String(v || 'Curseur')
    .trim()
    .slice(0, 12) || 'Curseur';
export const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : fallback);
export const sanitizeToken = (v) =>
  String(v || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);

/**
 * Options de salon custom, sanitisées et bornées. Toutes les options
 * sont facultatives : un salon sans options joue avec les défauts.
 *   - maxPlayers  : 4–15 (défaut 8 pour un salon privé)
 *   - zoneSpeed   : multiplicateur de la vitesse de la zone (0,5–2)
 *   - wind        : multiplicateur du vent (0–2)
 *   - tnt         : multiplicateur de densité de TNT (0,5–2)
 *   - mode        : 'solo' | 'teams' (défaut 'solo')
 */
export function sanitizeRoomOptions(input = {}) {
  const opts = input && typeof input === 'object' ? input : {};
  const num = (v, min, max, fallback) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  return {
    maxPlayers: Math.round(num(opts.maxPlayers, 4, 15, 8)),
    zoneSpeed: num(opts.zoneSpeed, 0.5, 2, 1),
    wind: num(opts.wind, 0, 2, 1),
    tnt: num(opts.tnt, 0.5, 2, 1),
    mode: opts.mode === 'teams' ? 'teams' : 'solo',
  };
}

/** Portrait réseau d'un joueur (ce que les autres voient). */
export const publicPlayer = (p) => ({
  id: p.id,
  name: p.name,
  color: p.color,
  skin: p.skin,
  trail: p.trail,
  form: p.form,
  blast: p.blast,
  team: p.team ?? null,
  bot: !!p.bot,
  alive: p.alive,
  x: Math.round(p.x),
  y: Math.round(p.y),
});

/**
 * Rate-limit glissant par socket : retourne true si la limite est
 * dépassée (l'événement doit être ignoré). Protège les salons et la
 * file contre le spam sans gêner un client honnête.
 */
export function rateLimited(socket, key, max, windowMs) {
  const now = Date.now();
  const store = (socket.data._rl ??= {});
  const recent = (store[key] || []).filter((t) => now - t < windowMs);
  recent.push(now);
  store[key] = recent;
  return recent.length > max;
}
