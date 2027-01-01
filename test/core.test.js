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
import { Game, STATE } from '../src/engine/game.js';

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

test('Zone : rayon monotone décroissant, borné start→min', () => {
  const zone = new Zone(CONFIG);
  let prev = Infinity;
  for (let t = 0; t <= 200; t += 5) {
    const r = zone.radiusAt(t);
    assert.ok(r <= prev + 1e-9, `t=${t} r=${r} prev=${prev}`);
    assert.ok(r >= CONFIG.arena.minRadius && r <= CONFIG.arena.startRadius);
    prev = r;
  }
  assert.equal(zone.radiusAt(0), CONFIG.arena.startRadius);
  assert.equal(zone.radiusAt(9999), CONFIG.arena.minRadius);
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
  assert.ok(rushed.radius <= normal.radius);
});

test('Zone : isOutside / edgeDistance cohérents', () => {
  const zone = new Zone(CONFIG);
  assert.equal(zone.isOutside(0, 0), false);
  assert.equal(zone.isOutside(CONFIG.arena.startRadius + 1, 0), true);
  assert.ok(zone.edgeDistance(0, 0) > 0);
  assert.ok(zone.edgeDistance(CONFIG.arena.startRadius + 10, 0) < 0);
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

test('EventDirector : météores et brouillard sont déclenchables en fin de partie', () => {
  const zone = new Zone(CONFIG);
  // On fait avancer la zone pour que la progression soit haute (fin de partie).
  for (let i = 0; i < 500; i++) zone.update(0.25);
  assert.ok(zone.progress > 0.5, `progression=${zone.progress}`);
  const ctx = fakeCtx({ zone });
  ctx.wind = { forceGust: () => ({ dirX: 1, dirY: 0, strength: 300, duration: 1.5 }) };
  let meteors = 0;
  ctx.tnt = {
    spawnPattern: () => 'single',
    spawnMega: () => 'mega',
    spawnMeteor: () => {
      meteors++;
      return 'meteor';
    },
  };
  const director = new EventDirector(makeRng(7), CONFIG);
  let fogs = 0;
  for (let i = 0; i < 600 && !(meteors > 0 && fogs > 0); i++) {
    ctx.time += 0.25;
    zone.update(0.25);
    director.update(0.25, ctx);
    fogs = ctx.events.filter((e) => e.type === 'arena-event' && e.id === 'fog').length;
  }
  assert.ok(meteors > 0, 'le directeur peut déclencher une tempête de météores');
  assert.ok(fogs > 0, 'le directeur peut déclencher un brouillard');
});

test('TntField.spawnMeteor : météores tombent puis deviennent dynamites', () => {
  const zone = new Zone(CONFIG);
  const ctx = fakeCtx({ zone });
  const field = new TntField(makeRng(11), CONFIG);
  // Empêche les vagues normales de s'ajouter pendant la boucle.
  field.timer = Infinity;
  field.spawnMeteor(ctx, { count: 3, fallTime: 1, blastRadius: 200 });
  assert.equal(field.list.length, 3);
  for (const t of field.list) {
    assert.equal(t.meteor, true);
    assert.equal(t.fall > 0, true);
    // Pendant la chute : pas de mèche, pas d'AoE visible.
    assert.equal(t.fuse, 0);
  }
  // La chute achève la dynamite, la mèche démarre (chute 0.8–1.2 s).
  const before = field.list.map((t) => ({ x: t.x, y: t.y }));
  for (let i = 0; i < 120; i++) {
    field.update(1 / 60, { ...ctx, time: 1 + i / 60 });
  }
  assert.equal(field.list.length, 3, 'les météores ne disparaissent pas à l’arrivée');
  assert.equal(
    field.list.every((t) => !t.meteor),
    true,
    'chute terminée : dynamite classique',
  );
  assert.equal(
    field.list.every((t) => t.fuse > 0),
    true,
    'la mèche démarre après l’impact',
  );
  // La position a avancé vers la cible.
  const moved = field.list.some((t, i) => Math.hypot(t.x - before[i].x, t.y - before[i].y) > 1);
  assert.ok(moved, 'les météores descendent vers leur cible');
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

/* ---------------- Spectateur enrichi ---------------- */

test('Spectateur : selectSpectateAt suit le joueur le plus proche du clic', () => {
  const game = new Game({});
  game.state = STATE.SPECTATE;
  game.human = new Player({ name: 'Moi', x: 0, y: 0 });
  game.human.id = 'moi';
  const a = new Player({ name: 'A', x: 100, y: 0 });
  a.id = 'a';
  a.pos = { x: 100, y: 0 };
  const b = new Player({ name: 'B', x: 0, y: 100 });
  b.id = 'b';
  b.pos = { x: 0, y: 100 };
  game.players = [game.human, a, b];

  // Clic près de A → on suit A.
  const picked = game.selectSpectateAt(105, 0);
  assert.ok(picked, 'un joueur est sélectionné');
  assert.equal(picked.id, 'a');
  assert.equal(game.spectateTarget().id, 'a');

  // Clic près de B → on suit B.
  const picked2 = game.selectSpectateAt(0, 105);
  assert.equal(picked2.id, 'b');
  assert.equal(game.spectateTarget().id, 'b');

  // Clic dans le vide (hors rayon) → null, target inchangé.
  const none = game.selectSpectateAt(500, 500);
  assert.equal(none, null);
  assert.equal(game.spectateTarget().id, 'b');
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
  assert.deepEqual(profile.itemState('skin', { id: 'blue' }), {
    equipped: true,
    owned: true,
    locked: false,
  });
});

test('Config : invariants (skins uniques, keyframes cohérentes)', () => {
  const skinIds = new Set(CONFIG.skins.map((s) => s.id));
  assert.equal(skinIds.size, CONFIG.skins.length);
  assert.equal(CONFIG.zoneKeyframes[0].r, CONFIG.arena.startRadius);
  assert.equal(CONFIG.zoneKeyframes.at(-1).r, CONFIG.arena.minRadius);
  for (const listName of ['trails', 'blasts', 'forms']) {
    const ids = new Set(CONFIG[listName].map((x) => x.id));
    assert.equal(ids.size, CONFIG[listName].length, listName);
  }
  assert.ok(CONFIG.tnt.patterns.single, 'motif single présent');
});
