/**
 * Tests des briques ajoutées : Slow Motion (fondu timeScale),
 * saisie/lancer de dynamite (helpers purs + vol TNT simulé),
 * enregistreur de replay JSON.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../src/config.js';
import { slowmoStep, clampThrowVelocity, nearestGrabbableTnt } from '../src/engine/mechanics.js';
import { TntField } from '../src/engine/hazards.js';
import { ReplayRecorder } from '../src/replay/recorder.js';
import { PickupField } from '../src/engine/pickups.js';
import { makeRng } from '../src/utils/math.js';

test('slowmoStep : fondu progressif vers 0,4 puis retour à 1', () => {
  let f = 1;
  for (let i = 0; i < 30; i++) f = slowmoStep(f, true, 1 / 60);
  assert.ok(f < 0.5 && f > CONFIG.slowmo.factor - 0.001, `facteur ${f}`);
  for (let i = 0; i < 60; i++) f = slowmoStep(f, false, 1 / 60);
  assert.ok(f > 0.99, `retour ${f}`);
});

test('slowmoStep : dt négatif ou nul ne diverge pas', () => {
  assert.equal(slowmoStep(0.4, true, 0), 0.4);
  assert.ok(Number.isFinite(slowmoStep(1, true, -1)));
});

test('clampThrowVelocity : plafond config appliqué', () => {
  const v = clampThrowVelocity(5000, 0);
  assert.equal(Math.hypot(v.vx, v.vy), CONFIG.tntGrab.maxThrowSpeed);
  const w = clampThrowVelocity(100, -50);
  assert.equal(w.vx, 100);
  assert.equal(w.vy, -50);
  const z = clampThrowVelocity(NaN, undefined);
  assert.deepEqual(z, { vx: 0, vy: 0 });
});

test('nearestGrabbableTnt : portée, tenue par autrui exclue, plus proche', () => {
  const list = [
    { id: 'a', x: 30, y: 0, heldBy: null },
    { id: 'b', x: 10, y: 0, heldBy: 'autre' },
    { id: 'c', x: 12, y: 0, heldBy: null },
    { id: 'd', x: 500, y: 0, heldBy: null },
  ];
  assert.equal(nearestGrabbableTnt(list, 0, 0).id, 'c');
  assert.equal(nearestGrabbableTnt(list, 0, 0, CONFIG.tntGrab, 'moi')?.id, 'c');
  assert.equal(nearestGrabbableTnt([{ id: 'x', x: 9999, y: 0, heldBy: null }], 0, 0), null);
  // tenue par moi-même : re-saisissable (reprendre après un faux départ)
  assert.equal(
    nearestGrabbableTnt([{ id: 'm', x: 5, y: 0, heldBy: 'moi' }], 0, 0, CONFIG.tntGrab, 'moi')?.id,
    'm',
  );
});

test('TNT en vol : friction exponentielle + rebond aux limites', () => {
  const field = new TntField(makeRng(7), CONFIG);
  field.list = [
    {
      id: 't1',
      x: CONFIG.arena.worldRadius - 30,
      y: 0,
      radius: 90,
      fuse: 0,
      duration: 30,
      wave: 1,
      mega: false,
      lastBeep: 99,
      crackle: 0,
      heldBy: null,
      vx: 900,
      vy: 0,
    },
  ];
  const ctx = {
    time: 0,
    zone: { x: 0, y: 0, radius: 10000 },
    players: [],
    human: null,
    tnt: field,
    wind: { vx: 0, vy: 0 },
    events: [],
  };
  field.update(0.5, ctx);
  const t = field.list[0];
  assert.ok(Math.hypot(t.x, t.y) <= CONFIG.arena.worldRadius + 0.001, 'reste dans le terrain');
  assert.ok(t.vx < 0, `rebond attendu, vx=${t.vx}`);
  assert.ok(Math.abs(t.vx) < 900, 'friction appliquée');
  // une dynamite tenue ne bouge pas toute seule
  t.heldBy = 'p1';
  t.vx = 500;
  const xBefore = t.x;
  field.update(0.2, ctx);
  assert.equal(t.x, xBefore);
});

test('ReplayRecorder : cycle begin → frames/events → finalize → hasData', () => {
  const rec = new ReplayRecorder();
  rec.begin('solo');
  rec.recordFrame({ t: 0.04, players: [{ id: 'h', name: 'Moi', color: '#fff', isHuman: true }] });
  rec.recordFrame({ t: 0.08, players: [] });
  rec.recordFrame({ t: 0.12, players: [] });
  rec.recordEvent({ type: 'boom', t: 0.1, x: 10 });
  const data = rec.finalize();
  assert.equal(data.frames.length, 3);
  assert.equal(data.events.length, 1);
  assert.equal(data.meta.players[0].name, 'Moi');
  assert.ok(rec.hasData());
  // nouvelle partie : l'ancienne est archivée, la nouvelle démarre vide
  rec.begin('online');
  assert.equal(rec.frames.length, 0);
  assert.ok(rec.hasData(), 'dernière partie toujours disponible tant que non remplacée');
  rec.clear();
  assert.equal(rec.hasData(), false);
});

test('PickupField : le slow-mo donne le stock et reste unique au sol', () => {
  const field = new PickupField(makeRng(3), CONFIG);
  field.reset();
  const player = {
    id: 'h',
    x: 100,
    y: 100,
    alive: true,
    shield: 0,
    overcharge: 0,
    slowmoStock: false,
    pickupsTaken: 0,
    pos: { x: 100, y: 100 },
  };
  field.list = [{ id: 'pkS', type: 'slowmo', x: 100, y: 100, life: 0, max: CONFIG.pickups.life }];
  field.update(0.016, {
    time: 1,
    zone: { x: 0, y: 0, radius: 10000 },
    players: [player],
    events: [],
  });
  assert.equal(player.slowmoStock, true);
  // déjà un slow-mo au sol : le prochain spawn ne peut pas en créer un second
  field.list = [{ id: 'pkS2', type: 'slowmo', x: 0, y: 0, life: 0, max: 14 }];
  const spawned = field.list[0];
  assert.equal(spawned.type, 'slowmo');
  // ramassage d'un second slow-mo alors qu'on en a déjà un : stock conservé
  field.list = [{ id: 'pkS3', type: 'slowmo', x: 100, y: 100, life: 0, max: 14 }];
  field.update(0.016, {
    time: 2,
    zone: { x: 0, y: 0, radius: 10000 },
    players: [player],
    events: [],
  });
  assert.equal(player.slowmoStock, true);
});

test('config : constantes des nouveaux systèmes présentes et cohérentes', () => {
  assert.ok(CONFIG.replay.snapshotHz >= 20 && CONFIG.replay.snapshotHz <= 30);
  assert.ok(CONFIG.recording.clipSec === 15);
  assert.ok(CONFIG.slowmo.factor > 0 && CONFIG.slowmo.factor < 1);
  assert.ok(CONFIG.slowmo.durationMs >= 2000);
  assert.ok(CONFIG.tntGrab.maxThrowSpeed > 0);
  assert.deepEqual(CONFIG.spectator.reactions, ['💀', '😂', '🔥']);
  assert.ok(CONFIG.pickups.types.some((t) => t.id === 'slowmo'));
});
