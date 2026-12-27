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

/** Portrait réseau d'un joueur (ce que les autres voient). */
export const publicPlayer = (p) => ({
  id: p.id,
  name: p.name,
  color: p.color,
  skin: p.skin,
  trail: p.trail,
  form: p.form,
  blast: p.blast,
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
