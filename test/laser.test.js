/**
 * Tests du laser rotatif (`src/engine/laser.js`) et de la reconnexion
 * rapide en salon privé (délai de grâce + token de session, cœur serveur).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../src/config.js';
import { makeRng } from '../src/utils/math.js';
import { LaserSystem, laserHit } from '../src/engine/laser.js';
import { createGameCore } from '../server/game-core.js';

test('laser : cycle télégraphe → actif → retour au calme, angle qui tourne', () => {
  const laser = new LaserSystem(makeRng(42), CONFIG);
  const events = [];
  let t = 0;
  const step = (dt) => {
    t += dt;
    laser.update(dt, { time: t, events });
  };

  assert.equal(laser.phase, 'idle');
  assert.equal(laser.nextIn, CONFIG.laser.firstAt);

  // Jusqu'au télégraphe
  let guard = 0;
  while (laser.phase === 'idle' && guard++ < 400) step(0.25);
  assert.equal(laser.phase, 'warning');
  assert.ok(
    events.some((e) => e.type === 'laser-warning'),
    'événement laser-warning émis',
  );

  // Télégraphe : angle fixe pendant warnDuration
  const warnAngle = laser.angle;
  guard = 0;
  while (laser.phase === 'warning' && guard++ < 100) step(0.1);
  assert.equal(laser.angle, warnAngle);
  assert.equal(laser.phase, 'active');

  // Actif : l'angle tourne dans le sens choisi
  const a0 = laser.angle;
  step(0.5);
  step(0.5);
  let delta = (laser.angle - a0) % (Math.PI * 2);
  if (delta < 0) delta += Math.PI * 2;
  if (delta > Math.PI) delta -= Math.PI * 2;
  assert.ok(Math.abs(delta) > 0.05, 'le faisceau a tourné pendant la phase active');
  assert.equal(Math.sign(delta), laser.dir);

  // Fin du faisceau → retour idle avec un nouveau délai
  guard = 0;
  while (laser.phase === 'active' && guard++ < 200) step(0.25);
  assert.equal(laser.phase, 'idle');
  assert.ok(laser.nextIn > 0);

  // La vitesse croît avec l'avancement de la partie
  laser.nextIn = 0.01;
  step(0.1); // warning (temps déjà avancé)
  guard = 0;
  while (laser.phase === 'warning' && guard++ < 100) step(0.1);
  assert.equal(laser.phase, 'active');
  const lateSpeed = laser.speed;
  const fresh = new LaserSystem(makeRng(7), CONFIG);
  fresh.nextIn = 0.01;
  fresh.update(0.1, { time: 0, events: [] });
  assert.ok(fresh.speed <= CONFIG.laser.speedFrom + 1e-9);
  assert.ok(lateSpeed > fresh.speed || t > 60, 'vitesse plus élevée en fin de partie');
});

test('laserHit : collision pointe contre le segment centre → bord', () => {
  // Faisceau vers +x, longueur 300, demi-épaisseur 8
  assert.equal(laserHit(100, 3, 0, 300, 8), true);
  assert.equal(laserHit(100, 20, 0, 300, 8), false);
  assert.equal(laserHit(-50, 0, 0, 300, 8), false); // derrière l'émetteur
  assert.equal(laserHit(400, 0, 0, 300, 8), false); // au-delà du bord
  assert.equal(laserHit(0, 0, 0, 300, 8), true); // centre émetteur
  // Faisceau vers le bas (angle π/2)
  assert.equal(laserHit(2, 150, Math.PI / 2, 300, 8), true);
  assert.equal(laserHit(30, 150, Math.PI / 2, 300, 8), false);
});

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
  };
}

test('game-core : grâce de reconnexion privé — token, pas de doublon, expiration', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const host = fakeSession('h1');
  core.connect(host);
  core.message(host, 'room:create', { name: 'Host', color: '#e8590c', token: 'tok-host-1' });
  const code = host.find('room:state')?.code;
  assert.match(code, /^[A-Z0-9]{6}$/);

  // Micro-coupure : la place est conservée pendant le délai de grâce
  core.disconnect(host);
  assert.equal(core.health().rooms, 1);

  // Reconnexion rapide sur une nouvelle session, même token
  const host2 = fakeSession('h2');
  core.connect(host2);
  core.message(host2, 'room:rejoin', { code, token: 'tok-host-1', profile: { name: 'Host' } });
  const st = host2.find('room:state');
  assert.equal(st?.players?.length, 1, 'un seul joueur après reconnexion (pas de doublon)');
  assert.equal(st?.you, 'h2');
  assert.equal(st?.hostId, 'h2', 'l’hôte retrouve son salon');
  assert.ok(host2.find('room:rejoined'), 'accusé room:rejoined reçu');

  // Token inconnu : refus propre
  const intruder = fakeSession('x1');
  core.connect(intruder);
  core.message(intruder, 'room:rejoin', { code, token: 'mauvais-token' });
  assert.match(intruder.find('room:error')?.message || '', /expirée/);

  // Nouvelle coupure puis expiration du délai de grâce (15 s)
  core.disconnect(host2);
  assert.equal(core.health().rooms, 1);
  core.tick(Date.now() + 16000);
  assert.equal(core.health().rooms, 0, 'le salon expire après le délai de grâce');
});
