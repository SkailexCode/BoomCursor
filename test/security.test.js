/**
 * Tests du durcissement transport (server/core/security.js) et des
 * garde-fous ajoutés au cœur de jeu : codes de salon, allowlist
 * d'origines, en-têtes de sécurité, rate-limit par IP, métriques.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { CONFIG } from '../src/config.js';
import { makeCode, normalizeRoomCode, ROOM_CODE_LENGTH } from '../server/core/helpers.js';
import {
  WS_MAX_PAYLOAD_BYTES,
  parseAllowedOrigins,
  isAllowedOrigin,
  buildContentSecurityPolicy,
  buildMetaContentSecurityPolicy,
  securityHeaders,
  ipFromNodeRequest,
} from '../server/core/security.js';
import { createGameCore } from '../server/game-core.js';

test('codes de salon : longueur CONFIG, alphabet restreint, normalisation', () => {
  assert.equal(ROOM_CODE_LENGTH, CONFIG.network.roomCodeLength);
  assert.ok(ROOM_CODE_LENGTH >= 6, 'espace de codes assez grand (31^6)');
  const existing = new Map();
  for (let i = 0; i < 50; i++) {
    const code = makeCode(existing);
    assert.equal(code.length, ROOM_CODE_LENGTH);
    assert.match(code, /^[A-HJ-NP-Z2-9]+$/);
    existing.set(code, {});
  }
  assert.equal(normalizeRoomCode(' ab-cd12 '), 'ABCD12');
  assert.equal(normalizeRoomCode('abcdefXXXXXXX'), 'ABCDEF');
});

test('origines : défauts (local, Pages, workers.dev) et rejets', () => {
  assert.equal(isAllowedOrigin(undefined), true, 'client non navigateur (smoke-tests, curl)');
  assert.equal(isAllowedOrigin('http://localhost:5173'), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:3100'), true);
  assert.equal(isAllowedOrigin('https://skailexcode.github.io'), true);
  assert.equal(isAllowedOrigin('https://boomcursor.fancy-account.workers.dev'), true);
  assert.equal(isAllowedOrigin('https://evil.example.com'), false);
  assert.equal(isAllowedOrigin('pas-une-url'), false);
});

test('origines : ALLOWED_ORIGINS ajoute des motifs exacts et *.domaine', () => {
  const allowed = parseAllowedOrigins('https://party.example.com, *.friends.example');
  assert.deepEqual(allowed, ['https://party.example.com', '*.friends.example']);
  assert.equal(isAllowedOrigin('https://party.example.com', allowed), true);
  assert.equal(isAllowedOrigin('https://game.friends.example', allowed), true);
  assert.equal(
    isAllowedOrigin('https://friends.example', allowed),
    false,
    '*. ne couvre pas le domaine nu',
  );
  assert.equal(isAllowedOrigin('https://other.example.com', allowed), false);
});

test('en-têtes de sécurité : CSP stricte, HSTS, anti-sniffing/clickjacking', () => {
  const headers = securityHeaders();
  assert.match(headers['content-security-policy'], /default-src 'self'/);
  assert.match(headers['content-security-policy'], /script-src 'self'/);
  assert.match(headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(headers['content-security-policy'], /object-src 'none'/);
  assert.match(headers['strict-transport-security'], /^max-age=\d+/);
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['referrer-policy'], 'no-referrer');

  const meta = buildMetaContentSecurityPolicy();
  assert.doesNotMatch(
    meta,
    /frame-ancestors/,
    'ignoré dans une <meta>, réservé à l\u2019en-tête HTTP',
  );
  assert.match(meta, /script-src 'self'/);

  const csp = buildContentSecurityPolicy(parseAllowedOrigins('https://party.example.com'));
  assert.ok(csp.includes('wss://party.example.com'), 'origine autorisée propagée à connect-src');
});

test('WebSocket : payload maximal borné', () => {
  assert.equal(WS_MAX_PAYLOAD_BYTES, 64 * 1024);
});

test('IP cliente Node : X-Forwarded-For seulement si proxy de confiance', () => {
  const req = {
    headers: { 'x-forwarded-for': '9.9.9.9, 10.0.0.1' },
    socket: { remoteAddress: '::ffff:203.0.113.7' },
  };
  assert.equal(ipFromNodeRequest(req, false), '203.0.113.7');
  assert.equal(ipFromNodeRequest(req, true), '9.9.9.9');
});

test('game-core : pas de helpers dupliqués (régression du refactor)', async () => {
  const src = await readFile(new URL('../server/game-core.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\nfunction makeCode\(/);
  assert.doesNotMatch(src, /\nfunction rateLimited\(/);
  assert.doesNotMatch(src, /\nconst clampName =/);
  assert.match(src, /from '\.\/core\/helpers\.js'/);
});

function fakeSession(id, ip = null) {
  return {
    id,
    data: { matchId: null, room: null, _rl: {}, ip },
    sent: [],
    send(event, payload) {
      this.sent.push({ event, payload });
    },
    find(event) {
      return [...this.sent].reverse().find((m) => m.event === event)?.payload;
    },
  };
}

const quietLogger = { info() {} };

test('game-core : rate-limit par IP malgré la rotation de sockets', () => {
  const core = createGameCore({ logger: quietLogger });
  const ip = '198.51.100.23';
  let errors = 0;
  // 10 sockets, même IP, chacun sous sa limite par-socket (20/min) :
  // sans la limite IP, 150 énumérations de codes passeraient.
  for (let s = 0; s < 10; s++) {
    const fake = fakeSession(`enum-${s}`, ip);
    core.connect(fake);
    for (let i = 0; i < 15; i++) {
      core.message(fake, 'room:join', { code: 'ZZZZZZ', profile: { name: 'E' } });
    }
    errors += fake.sent.filter((m) => m.event === 'room:error').length;
  }
  const h = core.health();
  assert.ok(h.metrics.ipRateLimited >= 1, `ipRateLimited=${h.metrics.ipRateLimited}`);
  assert.ok(errors < 150, `erreurs reçues=${errors} (les tentatives bloquées sont silencieuses)`);
});

test('game-core : métriques de santé et événement pos-clamped sur téléportage', () => {
  const core = createGameCore({ logger: quietLogger });
  const host = fakeSession('h1', '203.0.113.1');
  const friend = fakeSession('f1', '203.0.113.2');
  core.connect(host);
  core.connect(friend);

  core.message(host, 'room:create', { name: 'H' });
  const code = host.find('room:state').code;
  assert.equal(code.length, ROOM_CODE_LENGTH);
  core.message(friend, 'room:join', { code, profile: { name: 'F' } });
  core.message(host, 'room:start', {});

  const me = host.find('match:start').players.find((p) => p.id === 'h1');
  assert.ok(me, 'joueur hôte présent au départ');
  core.message(host, 'pos', { x: me.x, y: me.y });
  core.message(host, 'pos', { x: 90000, y: 90000 });

  const h = core.health();
  assert.ok(h.uptimeMs >= 0);
  assert.equal(h.metrics.connections, 2);
  assert.equal(h.metrics.roomsCreated, 1);
  assert.equal(h.metrics.matchesStarted, 1);
  assert.ok(h.metrics.messages >= 5);
  assert.ok((h.metrics.securityEvents['pos-clamped'] || 0) >= 1, 'téléportage ramené et compté');
});
