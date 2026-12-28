import test from 'node:test';
import assert from 'node:assert/strict';
import { TINKLE, lastChord, pitchesOf, tinkle } from '../src/models/tinkle.js';

const chord = [{ time: 0, end: 1, midi: 61 }, ...[60, 64, 67].map((midi) => ({ time: 8, end: 10, midi })), { time: 9, end: 10, midi: null }];

test('tintements : l’accord est celui de la fin, sans la batterie', () => {
  assert.deepEqual(lastChord(chord), [0, 4, 7]);
  assert.ok(lastChord([{ time: 0, end: 1, midi: null }]).length);
});

test('tintements : dans l’accord, une grosse bille plus grave qu’une petite', () => {
  const p = pitchesOf(chord, { pick: [1, 1, 4], grown: [0.08, 0.02, 0.03] });
  assert.ok(p[0] < p[1]);
  for (const m of p) assert.ok([0, 4, 7].includes(m % 12));
});

test('tintements : chaque choc sonne à son instant, du bon côté, sans saturer', () => {
  const hits = Float32Array.from([9, -10, 5, 0, 4, 0, 11, 10, 5, 0, 4, 1]);
  const s = tinkle({ hits, from: 8, length: 5, pitches: [84, 96], radius: [0.04, 0.04], half: 12 });
  const power = (list, a, b) => list.subarray(a * s.rate, b * s.rate).reduce((m, v) => m + v * v, 0);
  assert.equal(power(s.left, 0, 0.999), 0);
  const first = s.left.findIndex((v) => Math.abs(v) > 1e-3);
  assert.ok(Math.abs(first / s.rate - 1) < 0.002);
  assert.ok(power(s.left, 1, 1.5) > 3 * power(s.right, 1, 1.5));
  assert.ok(power(s.right, 3, 3.5) > 3 * power(s.left, 3, 3.5));
  for (const c of [s.left, s.right]) for (const v of c) if (!(Math.abs(v) <= TINKLE.peak + 1e-6)) assert.fail(`échantillon ${v}`);
});
