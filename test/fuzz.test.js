/**
 * BoomCursor — test/fuzz.test.js
 * -------------------------------------------------------------
 * Fuzz des messages côté serveur : on bombarde `core.message` avec
 * des événements connus/inconnus et des payloads arbitraires (types
 * imbriqués, profondeur, chaînes, null, tableaux) pour vérifier que
 * le cœur autoritaire ne jette jamais et reste robuste face à des
 * données malformées (le JSON.parse côté transport est déjà try/câché
 * ; on couvre la validation côté message).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGameCore } from '../server/game-core.js';

/** Générateur de payloads arbitraires (déterministe) reposant sur un LCG. */
function makeFuzzPayloads(seed = 12345, n = 2000) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

  function gen(depth) {
    const t = rnd();
    if (depth <= 0 || t < 0.3)
      return pick([null, true, false, 0, 1, -5, 3.14, '', 'x', 'a'.repeat(200)]);
    if (t < 0.5) return Array.from({ length: Math.floor(rnd() * 6) }, () => gen(depth - 1));
    if (t < 0.85) {
      const obj = {};
      const keys = pick([
        ['name', 'color', 'code'],
        ['x', 'y', 'id'],
        ['profile', 'options'],
        ['x'],
        [],
      ]);
      for (const k of keys) obj[k] = gen(depth - 1);
      return obj;
    }
    return String(rnd());
  }

  const payloads = [];
  for (let i = 0; i < n; i++) payloads.push(gen(6));
  return payloads;
}

/** Événements connus + inconnus à tester. */
const EVENTS = [
  'queue:join',
  'queue:leave',
  'room:create',
  'room:join',
  'room:leave',
  'room:start',
  'room:chat',
  'leave-match',
  'grab:request',
  'grab:throw',
  'dash',
  '__ping',
  'totally:unknown',
  '',
  'room:create',
];

function fakeSession(id) {
  const sent = [];
  return {
    id,
    data: {},
    sent,
    send(event, payload) {
      sent.push({ event, payload });
    },
  };
}

test('fuzz : core.message ne jette jamais sur des payloads arbitraires', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const session = fakeSession('fuzz');
  core.connect(session);
  const payloads = makeFuzzPayloads(42, 1500);

  for (let i = 0; i < payloads.length; i++) {
    const event = EVENTS[i % EVENTS.length];
    const payload = payloads[i];
    const safe = (() => {
      try {
        return JSON.stringify(payload)?.slice(0, 80);
      } catch {
        return String(payload);
      }
    })();
    assert.doesNotThrow(() => {
      core.message(session, event, payload);
    }, `message #${i} (${event}) a jeté sur payload ${safe}`);
  }
  core.disconnect(session);
});

test('fuzz : plusieurs sessions + payloads imbriqués restent stables', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const sessions = ['s1', 's2', 's3', 's4'].map(fakeSession);
  sessions.forEach((s) => core.connect(s));
  const payloads = makeFuzzPayloads(999, 1000);

  for (let i = 0; i < payloads.length; i++) {
    const session = sessions[i % sessions.length];
    const event = EVENTS[i % EVENTS.length];
    assert.doesNotThrow(() => {
      core.message(session, event, payloads[i]);
    });
  }
  // Le registre reste cohérent après le bombardement.
  assert.ok(core.sessions.size === 4, 'les sessions restent connectées');
  sessions.forEach((s) => core.disconnect(s));
});

test('fuzz : payloads hostiles (cycles, fondu) ne crashent pas', () => {
  const core = createGameCore({ queueMaxWait: 18000 });
  const session = fakeSession('hostile');
  core.connect(session);

  // Objet cyclique (pas sérialisable par JSON, mais on teste la
  // robustesse de la validation en mémoire).
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  // Profondeur importante.
  let deep = { v: 0 };
  for (let i = 0; i < 200; i++) deep = { child: deep };

  const hostiles = [cyclic, deep, { toString: () => ({ throw: true }) }, [cyclic], deep];
  for (const payload of hostiles) {
    for (const event of EVENTS) {
      assert.doesNotThrow(() => {
        core.message(session, event, payload);
      }, `hostile ${event} a jeté`);
    }
  }
  core.disconnect(session);
});
