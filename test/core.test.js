/**
 * Tests unitaires du moteur pur (aucun DOM) : RNG, zone, TNT, vent,
 * bonus (formats local ET serveur x/y), directeur d'événements,
 * bouclier du joueur, profil et invariants de config.
 *
 * Lancement : npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../src/config.js';
import { makeRng } from '../src/utils/math.js';
import { Zone } from '../src/engine/zone.js';
import { TntField, WindSystem } from '../src/engine/hazards.js';
import { PickupField } from '../src/engine/pickups.js';
import { EventDirector } from '../src/engine/events.js';
import { Player } from '../src/engine/player.js';
import { Profile } from '../src/profile/profile.js';

/* ---------------- RNG ---------------- */

test('RNG déterministe : même graine, même suite', () => {
  const a = makeRng(42);
  const b = makeRng(42);
  const seqA = Array.from({ length: 20 }, () => a());
  const seqB = Array.from({ length: 20 }, () => b());
  assert.deepEqual(seqA, seqB);
  const c = makeRng(7);
  assert.notDeepEqual(
    Array.from({ length: 5 }, () => c()),
    seqA.slice(0, 5),
  );
});

test('RNG : range/int bornés', () => {
  const rng = makeRng(1);
  for (let i = 0; i < 200; i++) {
    const v = rng.range(-3, 5);
    assert.ok(v >= -3 && v < 5, `range=${v}`);
    const n = rng.int(2, 4);
    assert.ok(Number.isInteger(n) && n >= 2 && n <= 4, `int=${n}`);
  }
});

/* ---------------- Zone ---------------- */

test('Zone : le rayon initial et la prévision viennent de ZONE_PHASES', () => {
  const zone = new Zone(CONFIG);
  assert.equal(zone.radius, CONFIG.ZONE_PHASES.classic.startRadius);
  assert.equal(zone.state, 'classic');
  assert.equal(zone.clock, 'wait');
  assert.equal(zone.radiusAt(0), CONFIG.ZONE_PHASES.classic.startRadius);
  assert.equal(zone.radiusAt(9999), CONFIG.ZONE_PHASES.classic.endRadius);
});

test('Zone : setRate accélère l’horloge propre', () => {
  const normal = new Zone(CONFIG);
  const rushed = new Zone(CONFIG);
  rushed.setRate(2.5, 5);
  for (let i = 0; i < 50; i++) {
    normal.update(0.2);
    rushed.update(0.2);
  }
  assert.ok(rushed.time > normal.time, `${rushed.time} > ${normal.time}`);
  assert.ok(rushed.phase >= normal.phase);
  assert.ok(rushed.radius <= normal.radius + 1e-9);
});

test('Zone : isOutside / edgeDistance cohérents', () => {
  const zone = new Zone(CONFIG);
  const start = CONFIG.ZONE_PHASES.classic.startRadius;
  assert.equal(zone.isOutside(0, 0), false);
  assert.equal(zone.isOutside(start + 1, 0), true);
  assert.ok(zone.edgeDistance(0, 0) > 0);
  assert.ok(zone.edgeDistance(start + 10, 0) < 0);
  zone.radius = 0;
  assert.equal(zone.isOutside(zone.x, zone.y), true, 'le centre à rayon 0 n’est pas sûr');
});

/* ---------------- TNT & vent ---------------- */

function fakeCtx(overrides = {}) {
  const zone = new Zone(CONFIG);
  return {
    time: 3,
    zone,
    players: [{ alive: true, pos: { x: 10, y: -20 } }],
    human: null,
    events: [],
    tnt: null,
    wind: null,
    ...overrides,
  };
}

test('TNT : chaque motif produit des caisses aux ids uniques', () => {
  for (const pattern of ['single', 'cluster', 'line', 'cross', 'ring']) {
    const tnt = new TntField(makeRng(99), CONFIG);
    const ctx = fakeCtx();
    ctx.tnt = tnt;
    tnt.spawnPattern(ctx, pattern);
    assert.ok(tnt.list.length > 0, pattern);
    const ids = new Set(tnt.list.map((t) => t.id));
    assert.equal(ids.size, tnt.list.length, pattern);
    for (const t of tnt.list) assert.ok(t.radius > 0 && t.duration > 0);
  }
});

test('TNT : la mèche finit par exploser', () => {
  const tnt = new TntField(makeRng(5), CONFIG);
  const ctx = fakeCtx();
  ctx.tnt = tnt;
  tnt.spawnPattern(ctx, 'single');
  let booms = [];
  for (let i = 0; i < 200 && booms.length === 0; i++) {
    ctx.time += 0.1;
    booms = tnt.update(0.1, ctx);
  }
  assert.ok(booms.length > 0, 'au moins une explosion après la mèche');
});

test('Vent : forceGust donne une direction unitaire', () => {
  const wind = new WindSystem(makeRng(3), CONFIG);
  const g = wind.forceGust(0.5, null, new Zone(CONFIG), 1.6);
  assert.ok(Math.abs(Math.hypot(g.dirX, g.dirY) - 1) < 1e-9);
  assert.ok(g.strength > 0 && g.duration > 0);
});

/* ---------------- Bonus (local + serveur) ---------------- */

test('PickupField : apparition après le timer initial', () => {
  const field = new PickupField(makeRng(11), CONFIG);
  field.timer = 0;
  const events = [];
  field.update(0.01, { time: 10, zone: new Zone(CONFIG), players: [], events });
  assert.equal(field.list.length, 1);
  assert.ok(events.some((e) => e.type === 'pickup-spawn'));
});

test('PickupField : ramassage sur joueur local (pos)', () => {
  const field = new PickupField(makeRng(11), CONFIG);
  field.list.push({ id: 'pk1', type: 'shield', x: 30, y: 40, life: 0, max: 16 });
  const player = { id: 'you', alive: true, pos: { x: 32, y: 41 }, shield: 0, overcharge: 0 };
  const events = [];
  field.update(0.01, { time: 1, zone: new Zone(CONFIG), players: [player], events });
  assert.equal(player.shield, 1);
  assert.equal(field.list.length, 0);
  assert.ok(events.some((e) => e.type === 'pickup' && e.isHuman !== undefined));
});

test('PickupField : ramassage sur entrée serveur (x/y, sans pos)', () => {
  const field = new PickupField(makeRng(11), CONFIG);
  field.list.push({ id: 'pk2', type: 'overcharge', x: -10, y: 5, life: 0, max: 16 });
  const entry = { id: 'sock1', alive: true, bot: false, x: -12, y: 6, shield: 0, overcharge: 0 };
  field.update(0.01, { time: 1, zone: new Zone(CONFIG), players: [entry], events: [] });
  assert.equal(entry.overcharge, CONFIG.pickups.overchargeDuration);
  assert.equal(field.list.length, 0);
});

/* ---------------- Événements ---------------- */

test('EventDirector : un premier événement est annoncé', () => {
  const zone = new Zone(CONFIG);
  const ctx = fakeCtx({ zone });
  ctx.wind = { forceGust: () => ({ dirX: 1, dirY: 0, strength: 300, duration: 1.5 }) };
  ctx.tnt = {
    spawnPattern: () => 'single',
    spawnMega: () => 'mega',
  };
  const director = new EventDirector(makeRng(2024), CONFIG);
  for (let i = 0; i < 120; i++) {
    ctx.time += 0.25;
    zone.update(0.25);
    director.update(0.25, ctx);
  }
  const announced = ctx.events.filter((e) => e.type === 'arena-event');
  assert.ok(announced.length >= 1, `événements=${JSON.stringify(ctx.events.map((e) => e.type))}`);
  assert.ok(['rain', 'gust', 'rush', 'mega'].includes(announced[0].id));
});

/* ---------------- Joueur : bouclier ---------------- */

test('Player.kill : le bouclier encaisse un coup, puis invulnérabilité', () => {
  const p = new Player({ name: 'Test', x: 0, y: 0 });
  p.shield = 1;
  assert.equal(p.kill('tnt', 0), 'shielded');
  assert.equal(p.alive, true);
  assert.equal(p.shield, 0);
  assert.ok(p.invuln > 0);
  // Pendant l’invulnérabilité, nouvel impact absorbé sans bouclier.
  assert.equal(p.kill('zone', 0), 'shielded');
  assert.equal(p.alive, true);
  p.invuln = 0;
  assert.equal(p.kill('tnt', 1), 'dead');
  assert.equal(p.alive, false);
});

test('Player : cooldownmax divisé par deux sous surcharge', () => {
  const p = new Player({ name: 'Test' });
  assert.equal(p.cooldownMax, CONFIG.dash.cooldown);
  p.overcharge = 5;
  assert.equal(p.cooldownMax, CONFIG.dash.cooldown * CONFIG.dash.overchargeFactor);
});

/* ---------------- Profil & config ---------------- */

test('Profile : défauts, sélection d’équipement, pseudo tronqué', () => {
  const profile = Profile.load(); // localStorage absent (Node) : repli mémoire
  assert.equal(profile.pseudo, '');
  profile.pseudo = 'UnPseudoBeaucoupTropLong';
  assert.ok(profile.pseudo.length <= 12);
  assert.equal(profile.selectItem('skin', { id: 'blue' }).ok, true);
  assert.equal(profile.skin, 'blue');
  assert.equal(profile.selectItem('nope', { id: 'x' }).ok, false);
  assert.deepEqual(profile.itemState('skin', { id: 'blue' }), { equipped: true, owned: true });
});

test('Config : invariants (skins uniques, cycle de zone centralisé)', () => {
  const skinIds = new Set(CONFIG.skins.map((s) => s.id));
  assert.equal(skinIds.size, CONFIG.skins.length);
  const phases = CONFIG.ZONE_PHASES;
  assert.ok(phases.classic.startRadius > phases.classic.endRadius);
  assert.ok(phases.half.duration > 0 && phases.shift.duration > 0 && phases.final.duration > 0);
  assert.ok(phases.shift.count === 2 || phases.shift.count === 3);
  assert.equal(phases.final.radius, 0);
  assert.equal(CONFIG.DEBUG_START_PHASE, null);
  for (const listName of ['trails', 'blasts', 'forms']) {
    const ids = new Set(CONFIG[listName].map((x) => x.id));
    assert.equal(ids.size, CONFIG[listName].length, listName);
  }
  assert.ok(CONFIG.tnt.patterns.single, 'motif single présent');
});
