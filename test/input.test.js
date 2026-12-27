import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Input } from '../src/engine/input.js';

const fakeCanvas = () => ({
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
});

test('flèches en mode verrouillé : delta proportionnel à dt, diagonale normalisée', () => {
  const input = new Input(fakeCanvas());
  input.enabled = true;
  input.locked = true;

  input.keys.add('ArrowRight');
  const droite = input.tickKeyboard(0.1);
  assert.ok(Math.abs(droite.dx - input.keyboardSpeed * 0.1) < 1e-6);
  assert.equal(droite.dy, 0);

  input.keys.add('ArrowUp');
  const diag = input.tickKeyboard(0.1);
  assert.ok(Math.abs(Math.hypot(diag.dx, diag.dy) - input.keyboardSpeed * 0.1) < 1e-6);
  assert.ok(diag.dy < 0);
});

test('flèches en mode repli : le pointeur virtuel est amorcé puis déplacé', () => {
  const input = new Input(fakeCanvas());
  input.enabled = true;
  input.locked = false;
  input.keys.add('ArrowDown');

  const ret = input.tickKeyboard(0.1, { x: 200, y: 150 });
  assert.deepEqual(ret, { dx: 0, dy: 0 });
  assert.equal(input.pointerSeen, true);
  assert.equal(input.pointerX, 200);
  assert.ok(Math.abs(input.pointerY - (150 + input.keyboardSpeed * 0.1)) < 1e-6);
});

test('keydown/keyup suivent les flèches et ignorent les champs texte', () => {
  const handlers = {};
  globalThis.window = {
    addEventListener: (type, fn) => {
      handlers[type] = fn;
    },
    removeEventListener: () => {},
  };
  globalThis.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    pointerLockElement: null,
  };
  try {
    const input = new Input(fakeCanvas());
    input.attach();
    input.enabled = true;

    let prevented = false;
    handlers.keydown({
      code: 'ArrowLeft',
      target: {},
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(input.keys.has('ArrowLeft'), true);
    assert.equal(prevented, true);

    handlers.keyup({ code: 'ArrowLeft' });
    assert.equal(input.keys.has('ArrowLeft'), false);

    handlers.keydown({
      code: 'ArrowRight',
      target: { closest: () => true },
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(input.keys.has('ArrowRight'), false);

    input.detach();
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});
