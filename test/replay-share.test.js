/**
 * BoomCursor — test/replay-share.test.js
 * -------------------------------------------------------------
 * Vérifie le round-trip du partage de replay : encodeReplay →
 * decodeReplay doit redonner un replay exploitable (compression
 * deflate + base64 URL-safe), et un token invalide est refusé.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeReplay, decodeReplay } from '../src/replay/share.js';

const sampleReplay = {
  meta: {
    version: 1,
    app: 'BoomCursor',
    mode: 'online',
    players: [
      { id: 'a', name: 'A', color: '#e8590c', isHuman: true },
      { id: 'b', name: 'B', color: '#1971c2', isHuman: false },
    ],
  },
  duration: 12.5,
  frames: Array.from({ length: 20 }, (_, i) => ({
    t: (i * 12.5) / 19,
    timeScale: 1,
    zone: { x: 0, y: 0, r: 600, tx: 0, ty: 0, tr: 600, phase: 'classic' },
    wind: { vx: 0, vy: 0 },
    tnts: [],
    pickups: [],
    players: [
      { id: 'a', x: 10 + i, y: 20, charge: 0 },
      { id: 'b', x: -10 - i, y: -20, charge: 0 },
    ],
    score: 0,
    kills: 0,
  })),
  events: [],
};

test('replay share : encode → decode conserve le replay', async () => {
  const token = await encodeReplay(sampleReplay);
  assert.equal(typeof token, 'string');
  assert.ok(token.length > 0);
  // Base64 URL-safe : pas de caractères interdits.
  assert.ok(!/[^A-Za-z0-9_-]/.test(token), 'le token est URL-safe');

  const data = await decodeReplay(token);
  assert.ok(data, 'le replay est décodable');
  assert.equal(data.frames.length, 20);
  assert.equal(data.meta.players.length, 2);
  assert.equal(data.meta.players[0].isHuman, true);
  assert.equal(data.duration, 12.5);
});

test('replay share : un token invalide retourne null', async () => {
  const bad = await decodeReplay('!!!pas-du-base64!!!');
  assert.equal(bad, null);
  assert.equal(await decodeReplay(''), null);
  assert.equal(await decodeReplay(null), null);
});

test('replay share : le joueur minimal est conservé', async () => {
  const token = await encodeReplay(sampleReplay);
  const data = await decodeReplay(token);
  // Le méta ne contient que les champs nécessaires (pas de surcharge).
  assert.ok(data.meta.players);
  assert.ok(Array.isArray(data.frames));
  assert.ok(data.frames.length >= 2, 'le lecteur peut ouvrir le replay');
});
