/**
 * Tests unitaires du zoom carte (bornes + exponibilité molette).
 * Helpers purs : src/utils/math.js (clampZoom, zoomFactorFromWheel).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { clampZoom, zoomFactorFromWheel } from '../src/utils/math.js';

const CAM = CONFIG.camera;

test('clampZoom : identité dans les bornes, saturation aux limites', () => {
  assert.equal(clampZoom(1, CAM), 1);
  assert.equal(clampZoom(CAM.minZoom, CAM), CAM.minZoom);
  assert.equal(clampZoom(CAM.maxZoom, CAM), CAM.maxZoom);
  assert.equal(clampZoom(0.01, CAM), CAM.minZoom);
  assert.equal(clampZoom(99, CAM), CAM.maxZoom);
});

test('clampZoom : valeurs aberrantes ramenées à la vue neutre', () => {
  assert.equal(clampZoom(NaN, CAM), 1);
  assert.equal(clampZoom(Infinity, CAM), 1);
  assert.equal(clampZoom(undefined, CAM), 1);
  // cfg absent → défauts intégrés
  assert.equal(clampZoom(50), 2.2);
  assert.equal(clampZoom(0.01), 0.55);
});

test('zoomFactorFromWheel : haut zoome, bas dézoome, exponentiel symétrique', () => {
  assert.equal(zoomFactorFromWheel(0, CAM), 1);
  assert.ok(zoomFactorFromWheel(-100, CAM) > 1, 'molette haut → zoom avant');
  assert.ok(zoomFactorFromWheel(100, CAM) < 1, 'molette bas → zoom arrière');
  assert.equal(zoomFactorFromWheel(NaN, CAM), 1);
  // réciprocité : +100 puis −100 revient au départ (à flottant près)
  const f = zoomFactorFromWheel(100, CAM) * zoomFactorFromWheel(-100, CAM);
  assert.ok(Math.abs(f - 1) < 1e-12, `produit ≈ 1 (${f})`);
});

test('zoom molette répété : saturation douce aux deux limites', () => {
  let z = 1;
  for (let i = 0; i < 200; i++) z = clampZoom(z * zoomFactorFromWheel(-120, CAM), CAM);
  assert.equal(z, CAM.maxZoom);
  for (let i = 0; i < 400; i++) z = clampZoom(z * zoomFactorFromWheel(120, CAM), CAM);
  assert.equal(z, CAM.minZoom);
});

test('zoom molette : un cran raisonnable (≈ +12 % par cran de 100)', () => {
  const f = zoomFactorFromWheel(-100, CAM);
  assert.ok(f > 1.1 && f < 1.16, `facteur=${f.toFixed(4)}`);
});
