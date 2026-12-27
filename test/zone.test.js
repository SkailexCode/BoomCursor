/**
 * BoomCursor — test/zone.test.js
 * Cycle classic → half → shift ×N → final → closed, géométrie des
 * cibles, debug de phase, Slow Motion et fermeture forcée à rayon 0.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { Zone } from '../src/engine/zone.js';
import { Player } from '../src/engine/player.js';
import { TntField } from '../src/engine/hazards.js';
import { laserHit } from '../src/engine/laser.js';
import { makeRng } from '../src/utils/math.js';

const EPS = 1e-6;

function simulate(zone, maxSeconds = 180) {
  const states = [zone.state];
  const clocks = [`${zone.state}:${zone.clock}`];
  let t = 0;
  while (t < maxSeconds && zone.state !== 'closed') {
    zone.update(1 / 60);
    t += 1 / 60;
    if (zone.state !== states[states.length - 1]) states.push(zone.state);
    const key = `${zone.state}:${zone.clock}`;
    if (key !== clocks[clocks.length - 1]) clocks.push(key);
  }
  return { states, clocks, seconds: t };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

test('classic : la prochaine zone est entièrement dans le cercle actuel', () => {
  const z = new Zone(CONFIG, makeRng(42));
  const p = CONFIG.ZONE_PHASES.classic;
  assert.equal(z.state, 'classic');
  assert.equal(z.clock, 'wait');
  assert.equal(z.radius, p.startRadius);
  assert.equal(z.phaseLeft, p.wait);
  const d = distance(z, { x: z.targetX, y: z.targetY });
  assert.ok(d + z.targetRadius + p.containmentMargin <= z.radius + EPS);
});

test('cycle complet : quatre phases, N shifts et fermeture à 0', () => {
  const z = new Zone(CONFIG, makeRng(7));
  const { states, clocks, seconds } = simulate(z);
  assert.deepEqual(states, ['classic', 'half', 'shift', 'final', 'closed']);
  assert.equal(z.movesDone, CONFIG.ZONE_PHASES.shift.count);
  assert.equal(z.radius, 0);
  assert.equal(z.clock, 'closed');
  assert.equal(z.progress, 1);
  assert.equal(z.hudLabel, '100%');
  assert.equal(clocks.filter((k) => k === 'shift:moving').length, CONFIG.ZONE_PHASES.shift.count);
  assert.ok(clocks.includes('final:wait') && clocks.includes('final:moving'));
  assert.ok(seconds < CONFIG.arena.maxDuration, `${seconds}s >= maxDuration`);
});

test('le nombre de shift et les pauses sont configurables', () => {
  const cfg = structuredClone(CONFIG);
  cfg.ZONE_PHASES.shift.count = 2;
  cfg.ZONE_PHASES.shift.waitMin = 0;
  cfg.ZONE_PHASES.shift.waitMax = 0;
  const z = new Zone(cfg, makeRng(11));
  const { states } = simulate(z);
  assert.deepEqual(states, ['classic', 'half', 'shift', 'final', 'closed']);
  assert.equal(z.movesDone, 2);
  assert.equal(z.radius, 0);
});

test('géométrie : half chevauche, shift reste jouable et final garde son centre', () => {
  for (let seed = 0; seed < 40; seed++) {
    const z = new Zone(CONFIG, makeRng(seed));
    let oldState = z.state;
    let oldClock = z.clock;
    let finalCenter = null;
    let previousRadius = Infinity;
    for (let i = 0; i < 60 * 180 && z.state !== 'closed'; i++) {
      z.update(1 / 60);
      if (z.state !== oldState || z.clock !== oldClock) {
        if (z.state === 'half' && z.clock === 'wait') {
          const d = distance(z, { x: z.targetX, y: z.targetY });
          assert.ok(d < z.radius + z.targetRadius - CONFIG.ZONE_PHASES.half.minOverlap + EPS);
          assert.ok(
            d > Math.abs(z.radius - z.targetRadius) + CONFIG.ZONE_PHASES.half.minOverlap - EPS,
          );
          assert.ok(d + z.targetRadius > z.radius + CONFIG.ZONE_PHASES.half.minOverlap - EPS);
        }
        if (z.state === 'shift' && z.clock === 'wait') {
          const d = distance(z, { x: z.targetX, y: z.targetY });
          assert.ok(d > z.radius, 'le centre cible doit être fortement décalé');
          assert.ok(
            d >= z.radius + z.targetRadius + CONFIG.ZONE_PHASES.shift.gap - EPS ||
              d >= z.radius + z.targetRadius * 0.5 - EPS,
          );
          assert.ok(
            Math.hypot(z.targetX, z.targetY) + z.targetRadius <= CONFIG.arena.worldRadius + EPS,
          );
        }
        if (z.state === 'final') finalCenter = { x: z.x, y: z.y };
        oldState = z.state;
        oldClock = z.clock;
      }
      if (z.state === 'shift') {
        assert.equal(z.radius, CONFIG.ZONE_PHASES.shift.radius, 'shift conserve un rayon fixe');
      }
      if (z.state === 'final') {
        assert.ok(Math.hypot(z.x - finalCenter.x, z.y - finalCenter.y) < EPS);
        assert.ok(z.radius <= previousRadius + EPS);
        previousRadius = z.radius;
      }
    }
    assert.equal(z.state, 'closed');
    assert.equal(z.radius, 0);
  }
});

test('DEBUG_START_PHASE ouvre directement half, shift et final avec des spawns sûrs', () => {
  for (const phase of ['half', 'shift', 'final']) {
    const cfg = structuredClone(CONFIG);
    cfg.DEBUG_START_PHASE = phase;
    const z = new Zone(cfg, makeRng(5));
    assert.equal(z.state, phase);
    assert.equal(z.clock, 'wait');
    for (let i = 0; i < 30; i++) {
      const at = z.spawnPoint();
      assert.ok(distance(at, z) <= z.radius + EPS, `${phase}: spawn hors zone`);
    }
    const { states } = simulate(z);
    assert.equal(states[states.length - 1], 'closed');
    assert.equal(z.radius, 0);
  }
});

test('spawnAnchor ne place jamais les dynamites dans la tempête vide', () => {
  const cfg = structuredClone(CONFIG);
  cfg.DEBUG_START_PHASE = 'shift';
  const z = new Zone(cfg, makeRng(19));
  for (let i = 0; i <= 20; i++) {
    const anchor = z.spawnAnchor(i / 20);
    assert.ok(distance(anchor, z) + anchor.r <= z.radius + EPS);
  }
});

test('dynamite déjà posée : elle suit la zone active au lieu de rester dans la tempête', () => {
  const cfg = structuredClone(CONFIG);
  cfg.DEBUG_START_PHASE = 'shift';
  const z = new Zone(cfg, makeRng(23));
  const field = new TntField(makeRng(23), CONFIG);
  field.timer = 999;
  field.list = [
    {
      id: 'old',
      x: z.targetX,
      y: z.targetY,
      radius: 40,
      fuse: 0,
      duration: 30,
      wave: 1,
      mega: false,
      lastBeep: 99,
      crackle: 0,
      heldBy: null,
      vx: 0,
      vy: 0,
    },
  ];
  field.update(1 / 60, { time: 1, zone: z, players: [], human: null, events: [] });
  const t = field.list[0];
  assert.ok(distance(t, z) <= z.radius + EPS);
});

test('Slow Motion : un dt réduit ralentit chrono et déplacement', () => {
  const cfg = structuredClone(CONFIG);
  cfg.DEBUG_START_PHASE = 'half';
  cfg.ZONE_PHASES.half.wait = 0;
  const normal = new Zone(cfg, makeRng(3));
  const slow = new Zone(cfg, makeRng(3));
  normal.update(5);
  slow.update(5 * 0.4);
  assert.ok(slow.time < normal.time);
  assert.equal(normal.clock, 'moving');
  assert.equal(slow.clock, 'moving');
  assert.ok(distance(slow, normal) > 0, 'les deux trajectoires sont distinctes');
  assert.ok(slow.radius > normal.radius, 'le rétrécissement est ralenti');
});

test('fermeture finale : centre fixe, rayon exactement 0 et centre non sûr', () => {
  const cfg = structuredClone(CONFIG);
  cfg.DEBUG_START_PHASE = 'final';
  const z = new Zone(cfg, makeRng(8));
  const center = { x: z.x, y: z.y };
  for (let i = 0; i < 60 * 30 && z.state !== 'closed'; i++) z.update(1 / 60);
  assert.equal(z.state, 'closed');
  assert.equal(z.radius, 0);
  assert.ok(distance(z, center) < EPS);
  assert.equal(z.isOutside(center.x, center.y), true);
});

test('rayon 0 : force ignore bouclier et invulnérabilité', () => {
  const p = new Player({ name: 'Zone' });
  p.shield = 1;
  p.invuln = 2;
  assert.equal(p.kill('zone', 1, true), 'dead');
  assert.equal(p.alive, false);
  assert.equal(p.deathCause, 'zone');
  assert.equal(p.shield, 0);
  assert.equal(p.invuln, 0);
});

test('laserHit : émetteur pivoté sur le centre courant de la zone', () => {
  assert.equal(laserHit(180, 100, 0, 200, 5, 100, 100), true);
  assert.equal(laserHit(180, 100, 0, 200, 5), false);
  assert.equal(laserHit(50, 0, 0, 200, 5), true);
  assert.equal(laserHit(180, 100, 0, 50, 5, 100, 100), false);
});
