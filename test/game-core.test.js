/**
 * Tests du cœur autoritaire partagé (`server/game-core.js`) avec des
 * sessions de transport simulées : c'est ce même code qui tourne
 * dans le serveur Node local et dans le Durable Object Cloudflare.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameCore } from '../server/game-core.js';

function fakeSession(id) {
  return {
    id,
    data: { matchId: null, room: null, _rl: {} },
    sent: [],
    send(event, payload) {
      this.sent.push({ event, payload });
    },
    find(event) {
      return [...this.sent].reverse().find((m) => m.event === event)?.payload;
    },
    findAll(event) {
      return this.sent.filter((m) => m.event === event).map((m) => m.payload);
    },
  };
}

function tickFor(core, startMs, steps, stepMs = 50) {
  let now = startMs;
  core.tick(now);
  for (let i = 0; i < steps; i++) {
    now += stepMs;
    core.tick(now);
  }
  return now;
}

test('game-core : salon privé à deux, seul l’hôte lance, snapshots émis', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const host = fakeSession('host1');
  const friend = fakeSession('friend1');
  core.connect(host);
  core.connect(friend);
  assert.equal(host.sent[0].event, '__id');
  assert.deepEqual(host.sent[0].payload, { id: 'host1' });

  core.message(host, 'room:create', { name: 'Host', color: '#e8590c' });
  const code = host.find('room:state')?.code;
  assert.match(code, /^[A-Z0-9]{6}$/);

  core.message(friend, 'room:join', { code, profile: { name: 'Friend' } });
  assert.equal(friend.find('room:state')?.players?.length, 2);

  // Un non-hôte ne peut pas lancer.
  core.message(friend, 'room:start', {});
  assert.match(friend.find('room:error')?.message || '', /hôte/);

  core.message(host, 'room:start', {});
  const start = host.find('match:start');
  assert.ok(start, 'match:start reçu par l’hôte');
  assert.equal(start.total, 8); // 2 humains + bots jusqu’à 8
  assert.ok(friend.find('match:start'), 'match:start reçu par l’ami');

  const t0 = Date.now();
  tickFor(core, t0, 30);
  const snap = friend.find('match:snap');
  assert.ok(snap, 'snapshot reçu');
  assert.equal(snap.p.length, 8);
  assert.ok(Array.isArray(snap.pickups));
  assert.ok(snap.event && typeof snap.event.nextIn === 'number');

  // Déconnexion : la session disparaît du registre.
  core.disconnect(friend);
  assert.equal(core.sessions.has('friend1'), false);
  core.disconnect(host);
});

test('game-core : téléportage ramené, dash en spam accepté une seule fois', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const host = fakeSession('h');
  const friend = fakeSession('f');
  core.connect(host);
  core.connect(friend);
  core.message(host, 'room:create', { name: 'H' });
  const code = host.find('room:state').code;
  core.message(friend, 'room:join', { code, profile: { name: 'F' } });
  core.message(host, 'room:start', {});

  const me = host.find('match:start').players.find((p) => p.id === 'h');
  const t0 = Date.now();
  tickFor(core, t0, 4);

  // Positions honnêtes répétées (comme le client à 20 Hz) puis saut brutal.
  for (let i = 0; i < 6; i++) core.message(host, 'pos', { x: me.x, y: me.y });
  core.message(host, 'pos', { x: 900, y: 900 });
  tickFor(core, t0 + 4 * 50, 6);
  const row = host.find('match:snap')?.p?.find((r) => r[0] === 'h');
  assert.ok(row, 'ligne du joueur dans le snapshot');
  const moved = Math.hypot(row[1] - me.x, row[2] - me.y);
  assert.ok(moved < 600, `déplacement après téléportage : ${Math.round(moved)} px`);
  // Le vrai objectif : le joueur ne doit pas avoir atteint la cible téléportée (900, 900).
  assert.ok(
    Math.hypot(row[1] - 900, row[2] - 900) > 500,
    'le joueur a été téléporté vers la cible',
  );
  assert.equal(row[3], 1, 'toujours vivant');

  // Deux dashs dans la foulée : un seul match:dash diffusé.
  const before = friend.findAll('match:dash').length;
  core.message(host, 'dash', { x: me.x, y: me.y, dx: 1, dy: 0 });
  core.message(host, 'dash', { x: me.x, y: me.y, dx: 1, dy: 0 });
  const after = friend.findAll('match:dash').length;
  assert.equal(after - before, 1);

  core.disconnect(host);
  core.disconnect(friend);
});

test('game-core : fin de match nettoie le salon sans erreur', () => {
  const core = createGameCore({});
  const host = fakeSession('finish-host');
  const friend = fakeSession('finish-friend');
  core.connect(host);
  core.connect(friend);
  core.message(host, 'room:create', { name: 'Host' });
  const code = host.find('room:state').code;
  core.message(friend, 'room:join', { code, profile: { name: 'Friend' } });
  core.message(host, 'room:start', {});
  assert.ok(host.find('match:start'));

  // Quand les derniers humains quittent, Match.finish() doit appeler le
  // callback endMatch du registre et émettre match:end.
  core.message(host, 'leave-match', {});
  core.message(friend, 'leave-match', {});
  assert.ok(friend.find('match:end'), 'match:end émis à la dernière session encore connectée');
  assert.equal(host.find('room:state')?.started, false);

  core.disconnect(host);
  core.disconnect(friend);
});

test('game-core : health() reflète file/salons/matchs', () => {
  const core = createGameCore({});
  const h = core.health();
  assert.equal(h.ok, true);
  assert.equal(h.queue, 0);
  assert.equal(h.max, 15);
  assert.equal(h.transport, 'native-ws');
});

test('game-core : salon équipes assigne les équipes dans match:start', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const host = fakeSession('h1');
  const friend = fakeSession('h2');
  core.connect(host);
  core.connect(friend);
  core.message(host, 'room:create', { name: 'H', options: { mode: 'teams', maxPlayers: 8 } });
  const code = host.find('room:state').code;
  core.message(friend, 'room:join', { code, profile: { name: 'F' } });
  core.message(host, 'room:start', {});

  const players = host.find('match:start')?.players || [];
  assert.ok(players.length >= 2, 'au moins 2 joueurs');
  const teams = new Set(players.map((p) => p.team));
  assert.equal(teams.size, 2, 'deux équipes présentes');
  assert.ok(teams.has(0) && teams.has(1), 'équipes 0 et 1');

  core.disconnect(host);
  core.disconnect(friend);
});

test('game-core : metricsText produit un texte Prometheus valide', () => {
  const core = createGameCore({});
  const text = core.metricsText();
  assert.equal(typeof text, 'string');
  assert.ok(text.length > 0);
  // Chaque ligne de métrique a un nom valide ou un commentaire.
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    assert.match(line, /^[a-zA-Z_:][a-zA-Z0-9_:]*\s+[0-9.]+$/, `ligne invalide : ${line}`);
  }
  // Les compteurs clés sont présents.
  assert.match(text, /boomcursor_connections_total/);
  assert.match(text, /boomcursor_messages_total/);
  assert.match(text, /boomcursor_uptime_seconds/);
  assert.match(text, /boomcursor_matches_active/);
});
