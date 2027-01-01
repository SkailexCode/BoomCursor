/**
 * BoomCursor — test/i18n.test.js
 * -------------------------------------------------------------
 * Vérifie le système de traduction léger : t(), setLang/getLang,
 * persistance de la langue, et applyTranslations sur un DOM minimal.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { t, getLang, setLang, initLang, applyTranslations, FR, EN } from '../src/i18n.js';

// localStorage absent en Node : mock minimal (le code s'encapsule).
const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: (k) => _store.delete(k),
};

test('i18n : t() traduit selon la langue courante', () => {
  setLang('fr');
  assert.equal(t('home.play'), 'Jouer');
  setLang('en');
  assert.equal(t('home.play'), 'Play');
  // Repli sur la clé si absente.
  assert.equal(t('clé.inexistante'), 'clé.inexistante');
});

test('i18n : setLang persiste et getLang reflète la langue', () => {
  setLang('en');
  assert.equal(getLang(), 'en');
  // La persistance est relancée au init.
  setLang('fr');
  assert.equal(getLang(), 'fr');
  initLang();
  assert.equal(getLang(), 'fr');
});

test('i18n : les deux dictionnaires ont les mêmes clés', () => {
  const frKeys = Object.keys(FR).sort();
  const enKeys = Object.keys(EN).sort();
  assert.deepEqual(frKeys, enKeys, 'FR et EN ont le même ensemble de clés');
});

test('i18n : applyTranslations traduit les data-i18n du DOM', () => {
  setLang('en');
  // DOM minimal simulé avec querySelectorAll.
  const els = [
    {
      childNodes: [{ nodeType: 3, textContent: '' }],
      getAttribute: () => 'home.play',
      setAttribute: () => {},
      textContent: '',
    },
  ];
  const root = {
    querySelectorAll: (sel) => (sel === '[data-i18n]' ? els : []),
  };
  applyTranslations(root);
  assert.equal(els[0].textContent, 'Play');
});
