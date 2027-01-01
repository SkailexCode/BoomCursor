/**
 * BoomCursor — test/settings.test.js
 * -------------------------------------------------------------
 * Vérifie les réglages d'accessibilité ajoutés (P3) : les défauts,
 * la persistance via loadSettings/saveSettings, et le cycle
 * reduceFx / distinct / mobile.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/utils/storage.js';

// localStorage absent en Node : on fournit un mock minimal pour
// tester la persistance (le code s'encapsule dans try/catch).
const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: (k) => _store.delete(k),
};

test('settings : défauts d’accessibilité présents', () => {
  assert.equal(DEFAULT_SETTINGS.contrast, false);
  assert.equal(DEFAULT_SETTINGS.reduceFx, false);
  assert.equal(DEFAULT_SETTINGS.distinct, false);
  assert.equal(DEFAULT_SETTINGS.mobile, false);
  // Les réglages de base restent cohérents.
  assert.equal(typeof DEFAULT_SETTINGS.sensitivity, 'number');
  assert.equal(typeof DEFAULT_SETTINGS.volume, 'number');
});

test('settings : loadSettings applique les défauts (pas de stockage)', () => {
  const s = loadSettings();
  assert.equal(s.reduceFx, false);
  assert.equal(s.distinct, false);
  assert.equal(s.mobile, false);
  assert.equal(s.contrast, false);
});

test('settings : cycle reduceFx/distinct/mobile persiste', () => {
  // On simule un stockage valide via saveSettings puis relecture.
  const s = loadSettings();
  s.reduceFx = true;
  s.distinct = true;
  s.mobile = true;
  saveSettings(s);
  const back = loadSettings();
  assert.equal(back.reduceFx, true, 'reduceFx est persistant');
  assert.equal(back.distinct, true, 'distinct est persistant');
  assert.equal(back.mobile, true, 'mobile est persistant');
});
