import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAir } from '../src/core/openAir.js';

const wall = new Float32Array([1, 0, 0, 1, 2, 0, 1, 0, 2, 1, 2, 2, 1, 2, 0, 1, 0, 2]);

test('air libre : un grand pan de mur est plein partout, pas seulement à ses coins', () => {
  const air = new OpenAir(wall, [0, 0, 0], [2, 2, 2]);
  for (let y = 0.1; y < 2; y += 0.17) for (let z = 0.1; z < 2; z += 0.17) assert.equal(air.clear(1, y, z, 0.1), false);
  assert.equal(air.clear(0.4, 1, 1, 0.3), true);
  assert.equal(air.clear(5, 5, 5, 0.3), true); // (hors de l'espace surveillé)
});

test('air libre : les billes se distinguent des pièces', () => {
  const air = new OpenAir(wall, [0, 0, 0], [2, 2, 2]);
  air.mark(0.3, 0.3, 0.3);
  assert.equal(air.clear(0.3, 0.3, 0.3, 0.1), false);
  assert.equal(air.clear(0.3, 0.3, 0.3, 0.1, 1), true);
  assert.equal(air.clear(1, 1, 1, 0.1, 2), true);
});
