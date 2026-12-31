/**
 * BoomCursor — test/zone.test.js
 * Fin de partie mobile : phases classiques inchangées, puis
 * déplacements A → B (warn/move ×3), puis fermeture finale à 0.
 * Le centre courant (mobile) est la référence partout.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { Zone } from '../src/engine/zone.js';
import { laserHit } from '../src/engine/laser.js';
import { makeRng } from '../src/utils/math.js';

/** Avance la zone jusqu'à `closed` (ou maxSeconds) en gardant la séquence d'états. */
function simulate(zone, maxSeconds = 600) {
  const seq = [zone.state];
  let t = 0;
  while (t < maxSeconds && zone.state !== 'closed') {
    zone.update(1 / 60);
    t += 1 / 60;
    if (zone.state !== seq[seq.length - 1]) seq.push(zone.state);
  }
  return { seq, seconds: t };
}

test('phases classiques : keyframes inchangées avant le seuil mobile', () => {
  const z = new Zone(CONFIG, makeRng(42));
  assert.equal(z.state, 'classic');
  assert.equal(z.radiusAt(0), 600);
  assert.equal(z.radiusAt(28), 508);
  assert.equal(z.radiusAt(174), 88);
  z.time = 100; // rayon ~246 : encore au-dessus du seuil mobile (180)
  z.update(0.016);
  assert.equal(z.state, 'classic');
  assert.equal(z.x, 0);
  assert.equal(z.y, 0);
});

test('fin de partie mobile : 3 déplacements puis fermeture à 0', () => {
  const z = new Zone(CONFIG, makeRng(7));
  z.time = 130; // rayon ≤ 180 : bascule imminente
  const { seq } = simulate(z);
  assert.deepEqual(seq, [
    'classic',
    'mobile-warn',
    'mobile-move',
    'mobile-warn',
    'mobile-move',
    'mobile-warn',
    'mobile-move',
    'final',
    'closed',
  ]);
  assert.equal(z.movesDone, CONFIG.zoneEndgame.moves);
  assert.equal(z.radius, CONFIG.zoneEndgame.finalRadius);
  assert.equal(z.progress, 1);
  assert.equal(z.hudLabel, '100%');
});

test("durée totale d'une partie complète < maxDuration", () => {
  const z = new Zone(CONFIG, makeRng(21));
  const { seq, seconds } = simulate(z);
  assert.equal(seq[seq.length - 1], 'closed');
  assert.ok(seconds < CONFIG.arena.maxDuration, `${seconds}s >= ${CONFIG.arena.maxDuration}s`);
});

test('destinations : éloignées du centre actuel et entièrement dans la carte', () => {
  const z = new Zone(CONFIG, makeRng(99));
  z.time = 130;
  let checked = 0;
  for (let i = 0; i < 60 * 200 && z.state !== 'closed'; i++) {
    const before = z.state;
    z.update(1 / 60);
    if (z.state === 'mobile-warn' && before !== 'mobile-warn') {
      const d = Math.hypot(z.targetX - z.x, z.targetY - z.y);
      assert.ok(
        d >= CONFIG.zoneEndgame.targetDistanceMin * 0.6,
        `destination trop proche : ${Math.round(d)}px`,
      );
      const reach = Math.hypot(z.targetX, z.targetY) + z.targetRadius;
      assert.ok(
        reach <= CONFIG.arena.worldRadius + 1,
        `destination hors carte : ${Math.round(reach)}`,
      );
      assert.ok(z.targetRadius > 0, 'rayon cible positif pendant les déplacements');
      checked++;
    }
  }
  assert.equal(checked, CONFIG.zoneEndgame.moves);
});

test('déplacement : le centre arrive exactement à la destination visée', () => {
  const z = new Zone(CONFIG, makeRng(5));
  z.time = 130;
  let sawMove = false;
  let arrived = false;
  for (let i = 0; i < 60 * 60 && !arrived; i++) {
    const st = z.state;
    const pt = { x: z.targetX, y: z.targetY };
    const from = { x: z.x, y: z.y };
    z.update(1 / 60);
    if (st === 'mobile-move') {
      sawMove = true;
      // collinéaire et borné entre le départ et la destination
      const dTotal = Math.hypot(pt.x - from.x, pt.y - from.y);
      const dNow = Math.hypot(z.x - from.x, z.y - from.y);
      assert.ok(dNow <= dTotal + 1e-6, 'centre sorti du segment A → B');
      if (z.state === 'mobile-warn' || z.state === 'final') {
        assert.ok(Math.hypot(z.x - pt.x, z.y - pt.y) < 1e-6, 'arrivée à la destination');
        arrived = true;
      }
    }
  }
  assert.ok(sawMove && arrived, 'aucun déplacement observé');
});

test("hors-zone calculé depuis le centre courant, pas l'origine", () => {
  const z = new Zone(CONFIG, makeRng(1));
  z.x = 200;
  z.y = -100;
  z.radius = 60;
  assert.equal(z.isOutside(200, -100), false);
  assert.equal(z.isOutside(261, -100), true);
  assert.equal(z.isOutside(0, 0), true); // l'ancienne origine est maintenant dehors
  assert.equal(z.edgeDistance(200, -100), 60);
  assert.equal(z.edgeDistance(230, -100), 30);
});

test('spawnAnchor : mi-trajectoire A → B pendant la parade mobile', () => {
  const z = new Zone(CONFIG, makeRng(3));
  z.time = 130;
  for (let i = 0; i < 60 * 5 && z.state === 'classic'; i++) z.update(1 / 60);
  assert.equal(z.state, 'mobile-warn');
  const mid = z.spawnAnchor(0.5);
  assert.ok(Math.abs(mid.x - (z.x + z.targetX) / 2) < 1e-9);
  assert.ok(Math.abs(mid.y - (z.y + z.targetY) / 2) < 1e-9);
  assert.ok(mid.r > 0 && mid.r <= z.radius);
  const a0 = z.spawnAnchor(0);
  assert.equal(a0.x, z.x);
  assert.equal(a0.y, z.y);
});

test("fermeture finale : le rayon décroît jusqu'à finalRadius en gardant le centre", () => {
  const z = new Zone(CONFIG, makeRng(8));
  z.time = 130;
  let finalCentre = null;
  let prevR = Infinity;
  for (let i = 0; i < 60 * 300 && z.state !== 'closed'; i++) {
    z.update(1 / 60);
    if (z.state === 'final') {
      if (!finalCentre) finalCentre = { x: z.x, y: z.y };
      assert.ok(Math.abs(z.x - finalCentre.x) < 1e-9 && Math.abs(z.y - finalCentre.y) < 1e-9);
      assert.ok(z.radius <= prevR + 1e-9, 'le rayon final ne doit jamais remonter');
      prevR = z.radius;
    }
  }
  assert.equal(z.state, 'closed');
  assert.equal(z.radius, 0);
  assert.ok(prevR <= 1, 'fermeture bien amenée à ~0');
});

test('zoneEndgame désactivé : comportement classique historique', () => {
  const cfg = structuredClone(CONFIG);
  cfg.zoneEndgame.enable = false;
  const z = new Zone(cfg, makeRng(11));
  const { seq } = simulate(z, 300);
  assert.deepEqual(seq, ['classic']);
  assert.equal(z.radius, CONFIG.arena.minRadius);
  assert.equal(z.progress, 1);
});

test('laserHit : émetteur décalé (centre mobile), origine par défaut inchangée', () => {
  // Faisceau vers l'est émis depuis (100, 100)
  assert.equal(laserHit(180, 100, 0, 200, 5, 100, 100), true);
  assert.equal(laserHit(180, 100, 0, 200, 5), false); // depuis (0,0) : le point est à côté
  assert.equal(laserHit(50, 0, 0, 200, 5), true); // défaut (0,0) : comportement historique
  assert.equal(laserHit(180, 100, 0, 50, 5, 100, 100), false); // au-delà de la portée
});
