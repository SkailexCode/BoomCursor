/**
 * Tests des modules extraits du cœur de jeu serveur
 * (server/core/{constants,helpers}.js). Aucun DOM, aucun transport :
 * fonctions pures et constantes dérivées de CONFIG.
 *
 * Lancement : npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../src/config.js';
import {
  MAX_PLAYERS,
  TICK_MS,
  SNAPSHOT_MS,
  POS_TOLERANCE_PX,
  JUMP_ALLOWANCE_PX,
  JUMP_WINDOW_MS,
  DASH_ORIGIN_TOLERANCE,
  GRACE_MS,
} from '../server/core/constants.js';
import {
  makeCode,
  clampName,
  hex,
  sanitizeToken,
  publicPlayer,
  rateLimited,
  sanitizeRoomOptions,
} from '../server/core/helpers.js';

/* ---------------- Constantes dérivées de CONFIG ---------------- */

test('constants : bornes d’anti-triche dérivées de CONFIG', () => {
  assert.equal(MAX_PLAYERS, 15);
  assert.equal(TICK_MS, 50);
  assert.equal(SNAPSHOT_MS, 100);
  assert.equal(POS_TOLERANCE_PX, 80);
  assert.equal(JUMP_ALLOWANCE_PX, CONFIG.dash.impulse + 220);
  assert.equal(JUMP_WINDOW_MS, 900);
  assert.equal(DASH_ORIGIN_TOLERANCE, 340);
  assert.equal(GRACE_MS, CONFIG.network.graceMs || 15000);
});

/* ---------------- makeCode ---------------- */

test('makeCode : codes à 6 caractères, uniques, alphabet restreint', () => {
  const existing = new Map();
  const codes = new Set();
  for (let i = 0; i < 200; i++) {
    const code = makeCode(existing);
    assert.equal(code.length, 6);
    assert.match(code, /^[A-Z0-9]{6}$/);
    assert.ok(!codes.has(code), `doublon ${code}`);
    codes.add(code);
    existing.set(code, {});
  }
});

test('makeCode : évite un code déjà présent', () => {
  const existing = new Map();
  existing.set('ABCD', {});
  const code = makeCode(existing);
  assert.notEqual(code, 'ABCD');
});

/* ---------------- clampName / hex / sanitizeToken ---------------- */

test('clampName : tronque à 12 et repli Curseur', () => {
  assert.equal(clampName('').length <= 12, true);
  assert.equal(clampName('x'.repeat(50)), 'x'.repeat(12));
  assert.equal(clampName('   '), 'Curseur');
  assert.equal(clampName('Alice'), 'Alice');
});

test('hex : valide 6 chiffres hex, sinon repli', () => {
  assert.equal(hex('#e8590c', '#000000'), '#e8590c');
  assert.equal(hex('NOPE', '#123456'), '#123456');
  assert.equal(hex('#zzz', '#abcdef'), '#abcdef');
});

test('sanitizeToken : alphanum + _ - uniquement, max 64', () => {
  const t = sanitizeToken('a b!c@d#e/f(ghi)');
  assert.equal(t, 'abcdefghi');
  const long = sanitizeToken('x'.repeat(200));
  assert.equal(long.length, 64);
});

/* ---------------- publicPlayer ---------------- */

test('publicPlayer : portrait réseau arrondi, sans état sensible', () => {
  const p = {
    id: 's1',
    name: 'Bob',
    color: '#fff',
    skin: 'orange',
    trail: 'fade',
    form: 'arrow',
    blast: 'classic',
    bot: false,
    alive: true,
    x: 12.7,
    y: -3.2,
  };
  const out = publicPlayer(p);
  assert.deepEqual(Object.keys(out).sort(), [
    'alive',
    'blast',
    'bot',
    'color',
    'form',
    'id',
    'name',
    'skin',
    'team',
    'trail',
    'x',
    'y',
  ]);
  assert.equal(out.x, 13);
  assert.equal(out.y, -3);
  assert.equal(out.bot, false);
});

/* ---------------- rateLimited ---------------- */

test('rateLimited : bascule après le seuil, puis se réinitialise', () => {
  const socket = { data: {} };
  // 5 events sous 1000 ms : les 5 premiers passent, le 6e est bloqué.
  for (let i = 0; i < 5; i++) assert.equal(rateLimited(socket, 'k', 5, 1000), false);
  assert.equal(rateLimited(socket, 'k', 5, 1000), true);
  // Clés distinctes ne se mélangent pas.
  assert.equal(rateLimited(socket, 'other', 5, 1000), false);
  // Après la fenêtre, le compteur repart.
  const old = Date.now;
  try {
    Date.now = () => old() + 2000;
    assert.equal(rateLimited(socket, 'k', 5, 1000), false);
  } finally {
    Date.now = old;
  }
});

/* ---------------- options de salon ---------------- */

test('sanitizeRoomOptions : bornes et défauts', () => {
  const opts = sanitizeRoomOptions({
    maxPlayers: 99,
    zoneSpeed: 5,
    wind: -1,
    tnt: 2,
    mode: 'invalid',
  });
  assert.equal(opts.maxPlayers, 15);
  assert.equal(opts.zoneSpeed, 2);
  assert.equal(opts.wind, 0);
  assert.equal(opts.tnt, 2);
  assert.equal(opts.mode, 'solo');

  const def = sanitizeRoomOptions();
  assert.equal(def.maxPlayers, 8);
  assert.equal(def.zoneSpeed, 1);
  assert.equal(def.wind, 1);
  assert.equal(def.tnt, 1);
  assert.equal(def.mode, 'solo');

  const teams = sanitizeRoomOptions({ mode: 'teams', maxPlayers: 4 });
  assert.equal(teams.mode, 'teams');
  assert.equal(teams.maxPlayers, 4);
});
