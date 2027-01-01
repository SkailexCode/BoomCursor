/**
 * Tests de persistance des parties en cours (P3 item 11).
 * `Match.persist()` capture l'état serveur complet (RNG, zone, dangers,
 * joueurs + bots) ; `Match.restore()` le reconstitue déterministement.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch } from '../server/core/match.js';
import { makeRng } from '../src/utils/math.js';

function makeCtx(counter = { n: 0 }) {
  return {
    sessions: new Map(),
    sendTo: () => {},
    sendToMatch: () => {},
    allocMatchId: () => `m${++counter.n}`,
    onSecurityEvent: () => {},
    endMatch: () => {},
  };
}

/** Crée un match public avec un humain + 3 bots, démarré et tiqueté. */
function buildMatch(ctx) {
  const Match = createMatch(ctx);
  const match = new Match('public');
  match.addClient('h1', { name: 'Humain', color: '#e8590c' });
  match.fillWithBots(3);
  match.start();
  for (let i = 0; i < 40; i++) match.tick(0.05);
  return match;
}

test('RNG : state/setState restaure exactement la position du générateur', () => {
  const rng = makeRng(1234);
  // Avance d'un certain nombre de tirages.
  for (let i = 0; i < 50; i++) rng();
  const st = rng.state();
  const suiteApres = Array.from({ length: 10 }, () => rng());

  // Nouvelle instance : même seed, même état interne → même suite.
  const rng2 = makeRng(1234);
  for (let i = 0; i < 50; i++) rng2();
  rng2.setState(st);
  const suiteApres2 = Array.from({ length: 10 }, () => rng2());

  assert.deepEqual(suiteApres, suiteApres2);
});

test('persist : capture un objet JSON-sérialisable avec l’état complet', () => {
  const match = buildMatch(makeCtx());
  const snap = match.persist();
  assert.equal(snap.v, 1);
  assert.equal(snap.mode, 'public');
  assert.equal(snap.time, match.time);
  assert.equal(snap.rngState, match.rng.state());
  assert.ok(snap.zone && typeof snap.zone.radius === 'number');
  assert.ok(Array.isArray(snap.tnt.list));
  assert.ok(Array.isArray(snap.players));
  assert.equal(snap.players.length, match.players.size);
  // Les bots ont leur body + brain sérialisés.
  const bot = snap.players.find((p) => p.bot);
  assert.ok(bot, 'un bot est présent dans le snapshot');
  assert.ok(bot.body, 'le body du bot est capturé');
  assert.ok(bot.ai, 'le brain du bot est capturé');
  // Round-trip JSON (sérialisation réelle).
  const json = JSON.stringify(snap);
  assert.equal(JSON.parse(json).v, 1);
});

test('restore : reconstitue un match équivalent (état + RNG déterministe)', () => {
  const match = buildMatch(makeCtx());
  const snap = match.persist();
  const timeBefore = match.time;
  const zoneRadiusBefore = match.zone.radius;
  const tntCountBefore = match.tnt.list.length;
  const rngStateBefore = match.rng.state();
  const playersBefore = match.players.size;

  // Nouveau match (même mode) + restore.
  const Match = createMatch(makeCtx());
  const restored = new Match('public');
  restored.restore(snap);

  assert.equal(restored.time, timeBefore);
  assert.equal(restored.zone.radius, zoneRadiusBefore);
  assert.equal(restored.tnt.list.length, tntCountBefore);
  assert.equal(restored.rng.state(), rngStateBefore);
  assert.equal(restored.players.size, playersBefore);
  assert.equal(restored.mode, match.mode);
  assert.equal(restored.id, snap.id);

  // Les bots sont reconstitués avec body + brain.
  const bot = [...restored.players.values()].find((p) => p.bot);
  assert.ok(bot, 'le bot est restauré');
  assert.ok(bot.body, 'le body du bot est restauré');
  assert.ok(bot.ai, 'le brain du bot est restauré');
  assert.ok(restored.bodies.includes(bot.body), 'le body est dans bodies');
});

test('restore : la suite aléatoire est déterministe après reprise', () => {
  const match = buildMatch(makeCtx());
  const snap = match.persist();

  // Suite aléatoire après le snapshot (match original).
  const suiteOriginal = Array.from({ length: 15 }, () => match.rng());

  // Match restauré : même état RNG → même suite.
  const Match = createMatch(makeCtx());
  const restored = new Match('public');
  restored.restore(snap);
  const suiteRestauree = Array.from({ length: 15 }, () => restored.rng());

  assert.deepEqual(suiteRestauree, suiteOriginal);
});

test('restore : le tick reprend sans erreur et avance le temps', () => {
  const match = buildMatch(makeCtx());
  const snap = match.persist();
  const timeAtSnap = match.time;

  const Match = createMatch(makeCtx());
  const restored = new Match('public');
  restored.restore(snap);
  const t0 = restored.time;
  for (let i = 0; i < 20; i++) restored.tick(0.05);
  assert.ok(restored.time > t0, 'le temps avance après reprise');
  assert.ok(restored.time >= timeAtSnap - 1e-9, 'le temps est cohérent');
});

test('restore : un snapshot invalide lève une erreur', () => {
  const Match = createMatch(makeCtx());
  const restored = new Match('public');
  assert.throws(() => restored.restore(null), /invalide/);
  assert.throws(() => restored.restore({ v: 99 }), /invalide/);
});

test('persist/restore : round-trip sur un match d’équipes', () => {
  const ctx1 = makeCtx();
  const Match1 = createMatch(ctx1);
  const match = new Match1('teams');
  match.addClient('h1', { name: 'A', color: '#e8590c' });
  match.addClient('h2', { name: 'B', color: '#1971c2' });
  match.fillWithBots(2);
  match.start();
  for (let i = 0; i < 30; i++) match.tick(0.05);
  const snap = match.persist();

  const Match2 = createMatch(makeCtx());
  const restored = new Match2('teams');
  restored.restore(snap);
  assert.equal(restored.players.size, match.players.size);
  assert.ok(restored.teams, 'les équipes sont restaurées');
  assert.deepEqual(
    restored.teams.map((t) => t.score),
    snap.teams,
  );
  // Le tick reste fonctionnel.
  for (let i = 0; i < 10; i++) restored.tick(0.05);
  assert.ok(restored.time > snap.time);
});
