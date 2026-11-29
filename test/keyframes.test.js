import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decimate, sample } from '../src/core/keyframes.js';

const frames = (n, fps, f) => {
  const times = new Float32Array(n);
  const values = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    times[i] = i / fps;
    values.set(f(i / fps), i * 3);
  }
  return { times, values };
};

/** Écart maximal entre la courbe d'origine et la courbe allégée, à chaque image d'origine. */
const maxError = (src, out) => {
  let e = 0;
  for (let i = 0; i < src.times.length; i++) {
    const v = sample(out.times, out.values, 3, src.times[i]);
    for (let c = 0; c < 3; c++) e = Math.max(e, Math.abs(v[c] - src.values[i * 3 + c]));
  }
  return e;
};

test('un palier et une ligne droite se réduisent à leurs deux bouts', () => {
  const still = frames(3000, 30, () => [1, 2, 3]);
  assert.equal(decimate(still.times, still.values, 3, 1e-4).times.length, 2);
  const line = frames(3000, 30, (t) => [t, -2 * t, 0.5]);
  assert.equal(decimate(line.times, line.values, 3, 1e-4).times.length, 2);
});

test('un mouvement lent (caméra, pièce qui pivote) reste dans la tolérance avec bien moins de clés', () => {
  const arc = frames(900, 30, (t) => [Math.sin(t * 0.5), 0.2 * t * t, Math.cos(t * 0.3)]);
  const out = decimate(arc.times, arc.values, 3, 1e-3);
  assert.ok(maxError(arc, out) <= 1e-3 + 1e-6);
  assert.ok(out.times.length < arc.times.length / 2, `${out.times.length} clés`);
});

test("un saut d'une image à la suivante est gardé de part et d'autre", () => {
  const pop = frames(300, 30, (t) => (t < 4 ? [0, 0, 0] : [1, 1, 1]));
  const out = decimate(pop.times, pop.values, 3, 1e-3);
  assert.equal(maxError(pop, out), 0);
  assert.equal(out.times.length, 4);
});
