/**
 * Tests unitaires des mécaniques souris partagées
 * (src/engine/mechanics.js) : impulsion chargée, vortex,
 * frôlement franc, champ de mines.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import {
  MineField,
  chargePower,
  chargeRatio,
  inGrazeBand,
  vortexAccel,
} from '../src/engine/mechanics.js';

const CH = CONFIG.mousePlay.charge;
const VO = CONFIG.mousePlay.vortex;
const MI = CONFIG.mousePlay.mine;
const GR = CONFIG.mousePlay.graze;

/* --- impulsion chargée --- */

test('chargeRatio : borné 0 → 1, négatif ignoré', () => {
  assert.equal(chargeRatio(0), 0);
  assert.equal(chargeRatio(-50), 0);
  assert.equal(chargeRatio(CH.maxMs / 2), 0.5);
  assert.equal(chargeRatio(CH.maxMs), 1);
  assert.equal(chargeRatio(CH.maxMs * 3), 1);
});

test('chargePower : sous tapMs = dash classique inchangé', () => {
  const pw = chargePower(CH.tapMs - 1);
  assert.equal(pw.ratio, 0);
  assert.equal(pw.impulseMult, 1);
  assert.equal(pw.pushMult, 1);
  assert.equal(pw.radiusMult, 1);
});

test('chargePower : pleine charge = bonus max du config', () => {
  const pw = chargePower(CH.maxMs);
  assert.equal(pw.ratio, 1);
  assert.equal(pw.impulseMult, 1 + CH.impulseBonus);
  assert.equal(pw.pushMult, 1 + CH.pushBonus);
  assert.equal(pw.radiusMult, 1 + CH.radiusBonus);
  // au-delà de maxMs : toujours plafonné
  assert.equal(chargePower(CH.maxMs * 5).impulseMult, pw.impulseMult);
});

test('chargePower : mi-charge proportionnelle', () => {
  const pw = chargePower(CH.maxMs / 2);
  assert.equal(pw.ratio, 0.5);
  assert.equal(pw.impulseMult, 1 + CH.impulseBonus / 2);
});

/* --- vortex --- */

test('vortexAccel : max au centre, nul au bord et au-delà', () => {
  assert.equal(vortexAccel(0), VO.strength);
  assert.equal(vortexAccel(VO.radius), 0);
  assert.equal(vortexAccel(VO.radius + 50), 0);
  assert.equal(vortexAccel(-1), 0);
  const a = vortexAccel(40);
  const b = vortexAccel(120);
  const c = vortexAccel(220);
  assert.ok(a > b && b > c && c > 0, 'décroissance monotone');
});

/* --- frôlement franc --- */

test('inGrazeBand : couronne [rayon de corps, +band]', () => {
  const R = CONFIG.cursor.bodyRadius;
  assert.equal(inGrazeBand(R), true);
  assert.equal(inGrazeBand(R + GR.band), true);
  assert.equal(inGrazeBand(R - 0.5), false);
  assert.equal(inGrazeBand(R + GR.band + 0.5), false);
});

/* --- mines --- */

const playerAt = (x, y, id = 'p1') => ({ id, x, y, alive: true });

test('MineField : une seule mine active par joueur', () => {
  const f = new MineField();
  const m = f.place('alice', 10, 20, '#f00', 0);
  assert.ok(m, 'première pose acceptée');
  assert.equal(m.armed, false);
  assert.equal(f.place('alice', 0, 0, '#f00', 1), null, 'deuxième pose refusée');
  assert.ok(f.place('bob', 5, 5, '#0f0', 1), 'autre joueur accepté');
});

test('MineField : pas de déclenchement avant armement', () => {
  const f = new MineField();
  f.place('alice', 100, 100, '#f00', 10);
  const early = f.update(0.016, { time: 10 + MI.armMs / 1000 / 2, players: [playerAt(100, 100)] });
  assert.equal(early.length, 0, 'joueur sur la mine mais pas encore armée');
  const armed = f.update(0.016, {
    time: 10 + MI.armMs / 1000 + 0.05,
    players: [playerAt(100, 100)],
  });
  assert.equal(armed.length, 1);
  assert.equal(armed[0].expired, false);
  assert.equal(f.list.length, 0, 'mine consommée');
});

test('MineField : déclenchement au rayon, pas au-delà ; le poseur n’est pas immunisé', () => {
  const f = new MineField();
  f.place('alice', 0, 0, '#f00', 0);
  const t = MI.armMs / 1000 + 0.1;
  const far = f.update(0.016, { time: t, players: [playerAt(MI.triggerRadius + 1, 0, 'bob')] });
  assert.equal(far.length, 0, 'hors rayon : rien');
  const own = f.update(0.016, { time: t + 0.02, players: [playerAt(0, 0, 'alice')] });
  assert.equal(own.length, 1, 'le poseur déclenche sa propre mine');
  assert.equal(own[0].ownerId, 'alice');
});

test('MineField : cooldown entre poses, même après détonation', () => {
  const f = new MineField();
  f.place('alice', 0, 0, '#f00', 0);
  const tArm = MI.armMs / 1000 + 0.1;
  f.update(0.016, { time: tArm, players: [playerAt(0, 0)] }); // détonation
  assert.equal(f.place('alice', 50, 50, '#f00', tArm + 0.1), null, 'cooldown non écoulé');
  assert.ok(f.place('alice', 50, 50, '#f00', MI.cooldown / 1000 + 0.01), 'pose à nouveau possible');
});

test('MineField : désamorçage automatique après lifeMs', () => {
  const f = new MineField();
  f.place('alice', 0, 0, '#f00', 100);
  const out = f.update(0.016, { time: 100 + MI.lifeMs / 1000 + 1, players: [playerAt(0, 0)] });
  assert.equal(out.length, 1);
  assert.equal(out[0].expired, true);
  assert.equal(f.list.length, 0);
});

test('MineField : un joueur mort ne déclenche pas', () => {
  const f = new MineField();
  f.place('alice', 0, 0, '#f00', 0);
  const out = f.update(0.016, {
    time: MI.armMs / 1000 + 0.1,
    players: [{ id: 'ghost', x: 0, y: 0, alive: false }],
  });
  assert.equal(out.length, 0);
  assert.equal(f.list.length, 1);
});
