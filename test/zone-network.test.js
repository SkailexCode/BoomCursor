/** Intégration zone : autorité Node, interpolation client et replay. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { Game } from '../src/engine/game.js';
import { createMatch } from '../server/core/match.js';
import { frameAt } from '../src/replay/player.js';

function serverMatch(phase) {
  const sent = [];
  let ended = 0;
  const Match = createMatch({
    sessions: new Map(),
    sendTo() {},
    sendToMatch(id, event, payload) {
      sent.push({ id, event, payload });
    },
    allocMatchId: () => 'zone-test',
    endMatch: () => {
      ended++;
    },
  });
  const match = new Match('private', 'TEST');
  match.addClient('human', { name: 'Human' });
  match.fillWithBots(1);
  const cfg = structuredClone(CONFIG);
  cfg.DEBUG_START_PHASE = phase;
  match.zone.cfg = cfg;
  match.zone.phases = cfg.ZONE_PHASES;
  match.start();
  return { match, sent, ended: () => ended };
}

test('serveur : debug half/shift/final replace tous les spawns dans la zone active', () => {
  for (const phase of ['half', 'shift', 'final']) {
    const { match } = serverMatch(phase);
    assert.equal(match.zone.state, phase);
    for (const p of match.players.values()) {
      assert.ok(Math.hypot(p.x - match.zone.x, p.y - match.zone.y) <= match.zone.radius + 1e-6);
    }
    const zone = match.snapshot().zone;
    for (const key of ['x', 'y', 'r', 'tx', 'ty', 'tr', 'state', 'clock', 'phaseLeft']) {
      assert.ok(key in zone, `snapshot zone.${key}`);
    }
  }
});

test('serveur : closed élimine même avec bouclier et invulnérabilité puis termine', () => {
  const { match, sent, ended } = serverMatch('final');
  for (const p of match.players.values()) {
    p.shield = 1;
    p.invuln = 10;
  }
  match.zone.update(1000);
  match.tick(1 / 60);
  assert.equal(match.zone.state, 'closed');
  assert.equal(match.zone.radius, 0);
  assert.equal(match.aliveCount(), 0);
  assert.equal(match.over, true);
  assert.equal(ended(), 1);
  assert.ok(sent.some((m) => m.event === 'match:end'));
});

test('client : les snapshots donnent des cibles lissées, pas des sauts', () => {
  const game = new Game();
  game.startOnline({
    roster: [{ id: 'h', name: 'H', x: 0, y: 0 }],
    myId: 'h',
    seed: 1,
    matchId: 'm',
  });
  const initial = {
    t: 0,
    zone: {
      x: 0,
      y: 0,
      r: 600,
      tx: 0,
      ty: 0,
      tr: 600,
      prevX: 0,
      prevY: 0,
      prevR: 600,
      phase: 0,
      state: 'classic',
      clock: 'wait',
      phaseLeft: 8,
      moves: 0,
    },
    wind: { vx: 0, vy: 0 },
    tnt: [],
    pickups: [],
    p: [],
  };
  game.netApply(initial);
  game.netApply({
    ...initial,
    t: 0.1,
    zone: {
      ...initial.zone,
      x: 100,
      y: 50,
      r: 500,
      tx: 100,
      ty: 50,
      tr: 360,
      state: 'classic',
      clock: 'moving',
      phaseLeft: 14,
    },
  });
  assert.equal(game.zone.x, 0, 'le centre rendu ne saute pas au snapshot');
  assert.equal(game.zone.radius, 600);
  game.update(0.1, null);
  assert.ok(game.zone.x > 0 && game.zone.x < 100);
  assert.ok(game.zone.radius < 600 && game.zone.radius > 500);
  assert.equal(game.zone.clock, 'moving');
});

test('solo : timeScale Slow Motion ralentit l’horloge de zone', () => {
  const normal = new Game();
  const slow = new Game();
  normal.start({ mode: 'survie', seed: 9 });
  slow.start({ mode: 'survie', seed: 9 });
  slow.human.slowmoStock = true;
  assert.equal(slow.activateSlowmo(), true);
  normal.update(1, null);
  slow.update(1, null);
  assert.ok(slow.timeScale < 1);
  assert.ok(slow.zone.time < normal.zone.time);
  assert.ok(slow.zone.phaseLeft > normal.zone.phaseLeft);
});

test('replay solo : la frame closed à rayon 0 est conservée avant clôture', () => {
  const game = new Game();
  const cfg = structuredClone(CONFIG);
  cfg.DEBUG_START_PHASE = 'final';
  game.zone.cfg = cfg;
  game.zone.phases = cfg.ZONE_PHASES;
  game.start({ mode: 'survie', seed: 12 });
  game.zone.update(1000);
  game.update(1 / 60, null);
  const frames = game.recorder.lastData?.frames || [];
  const last = frames[frames.length - 1];
  assert.ok(last, 'au moins une frame replay');
  assert.equal(last.zone.state, 'closed');
  assert.equal(last.zone.clock, 'closed');
  assert.equal(last.zone.r, 0);
  assert.equal(last.zone.tr, 0);
});

test('replay : centre, rayon, cible et horloge sont interpolés et conservés', () => {
  const frame = (t, zone) => ({
    t,
    timeScale: 1,
    slowmo: null,
    zone,
    wind: { vx: 0, vy: 0 },
    laser: null,
    tnts: [],
    pickups: [],
    players: [],
    score: 0,
    kills: 0,
  });
  const data = {
    frames: [
      frame(0, {
        x: 0,
        y: 0,
        r: 600,
        tx: 100,
        ty: 50,
        tr: 360,
        prevX: 0,
        prevY: 0,
        prevR: 600,
        phase: 0,
        state: 'classic',
        clock: 'wait',
        phaseLeft: 8,
      }),
      frame(1, {
        x: 100,
        y: 50,
        r: 360,
        tx: 300,
        ty: 100,
        tr: 198,
        prevX: 0,
        prevY: 0,
        prevR: 600,
        phase: 1,
        state: 'half',
        clock: 'moving',
        phaseLeft: 14,
      }),
    ],
  };
  const mid = frameAt(data, 0.5);
  assert.equal(mid.zone.x, 50);
  assert.equal(mid.zone.y, 25);
  assert.equal(mid.zone.r, 480);
  assert.equal(mid.zone.tx, 200);
  assert.equal(mid.zone.tr, 279);
  assert.equal(mid.zone.state, 'classic');
  assert.equal(mid.zone.clock, 'wait');
  assert.equal(mid.zone.phaseLeft, 11);
  assert.equal(mid.zone.prevR, 600);
});
