import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeServerUrl, toWsUrl } from '../src/network/net.js';

// Ces URLs sont le branchement « page GitHub Pages → Worker Cloudflare » :
// la variable VITE_GAME_SERVER_URL vaut l'URL https://…workers.dev et le
// client doit la convertir en wss://…/ws sans se tromper de chemin.

test('sanitizeServerUrl accepte http/https et normalise ws/wss', () => {
  assert.deepEqual(sanitizeServerUrl('https://boomcursor.example.workers.dev'), {
    url: 'https://boomcursor.example.workers.dev',
    invalid: false,
  });
  assert.deepEqual(sanitizeServerUrl('https://h.example/'), {
    url: 'https://h.example',
    invalid: false,
  });
  assert.deepEqual(sanitizeServerUrl('wss://h.example/ws'), {
    url: 'https://h.example/ws',
    invalid: false,
  });
  assert.deepEqual(sanitizeServerUrl('ws://127.0.0.1:8787'), {
    url: 'http://127.0.0.1:8787',
    invalid: false,
  });
  assert.deepEqual(sanitizeServerUrl(''), { url: '', invalid: false });
  assert.equal(sanitizeServerUrl('ftp://h.example').invalid, true);
  assert.equal(sanitizeServerUrl('pas une url').invalid, true);
});

test('toWsUrl convertit en wss/ws et ajoute /ws sans le doubler', () => {
  assert.equal(
    toWsUrl('https://boomcursor.example.workers.dev'),
    'wss://boomcursor.example.workers.dev/ws',
  );
  assert.equal(toWsUrl('https://h.example/ws'), 'wss://h.example/ws');
  assert.equal(toWsUrl('http://127.0.0.1:8787/'), 'ws://127.0.0.1:8787/ws');
  assert.equal(toWsUrl('https://h.example/base?x=1#frag'), 'wss://h.example/base/ws');
});
