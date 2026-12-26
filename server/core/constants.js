/**
 * BoomCursor — server/core/constants.js
 * -------------------------------------------------------------
 * Constantes partagées par le cœur de jeu (game-core) et la classe
 * Match. Issues de CONFIG pour rester la source unique d'équilibrage.
 */

import { CONFIG } from '../../src/config.js';

/** Places dans une partie. */
export const MAX_PLAYERS = 15;
/** Fréquence de simulation conseillée aux adaptateurs. */
export const TICK_MS = 50;
/** Fréquence de diffusion des snapshots. */
export const SNAPSHOT_MS = 100;

/* Validation des positions/dashs clients (anti-triche basique) :
   le client reste libre de son ressenti, mais le serveur borne le
   déplacement par message à la vitesse_max du jeu + marges pour le
   dash, les poussées et la gigue réseau. */
export const POS_TOLERANCE_PX = 80;
export const JUMP_ALLOWANCE_PX = CONFIG.dash.impulse + 220;
export const JUMP_WINDOW_MS = 900;
export const DASH_ORIGIN_TOLERANCE = 340;
/** Délai de grâce de reconnexion en salon privé (ms). */
export const GRACE_MS = CONFIG.network.graceMs || 15000;
