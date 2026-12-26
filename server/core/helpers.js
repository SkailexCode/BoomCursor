/**
 * BoomCursor — server/core/helpers.js
 * -------------------------------------------------------------
 * Fonctions utilitaires pures du cœur de jeu (autrefois en haut de
 * game-core.js) : sanitisation des entrées, portrait réseau d'un
 * joueur, code de salon, rate-limit. Aucune dépendance d'état
 * global : `makeCode` prend la Map des salons en paramètre.
 */

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Génère un code de salon privé à 4 caractères, unique dans `existing`. */
export function makeCode(existing = new Map()) {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `R${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

export const clampName = (v) => String(v || 'Curseur').trim().slice(0, 12) || 'Curseur';
export const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : fallback);
export const sanitizeToken = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);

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
