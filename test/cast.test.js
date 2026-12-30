import test from 'node:test';
import assert from 'node:assert/strict';
import { planCast } from '../src/core/cast.js';
import { planRoost, roostAt } from '../src/core/roost.js';

const run = (a, b, step = 0.5) => Array.from({ length: Math.floor((b - a) / step) }, (_, i) => a + i * step);
const instruments = [{ onsets: run(0, 100) }, { onsets: [...run(20, 40), ...run(60, 100)] }, { onsets: run(45, 100) }];
const cast = planCast(instruments, [{ time: 30, force: 0.6 }, { time: 80, force: 1 }], 99.5);
const dice = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);

test('entrées : chaque première note, et chaque reprise après un silence', () => {
  assert.deepEqual(cast.entrances.map((e) => [e.time, e.k]), [[0, 0], [20, 1], [45, 2], [60, 1]]);
  assert.ok(cast.silent(1, 50) && !cast.silent(1, 30) && !cast.silent(1, 58.5));
  assert.equal(cast.coming(1, 50), 10);
});

test('distribution : la troupe ne fait que grandir, complète au sommet', () => {
  let last = 0;
  for (let t = -5; t < 100; t += 0.5) {
    const p = cast.presence(t);
    assert.ok(p >= last);
    last = p;
  }
  assert.equal(cast.peak, 80);
  assert.equal(cast.presence(80), 1);
  assert.equal(cast.arrival(0.1), -Infinity);
  assert.ok(cast.arrival(1) <= 80 && cast.arrival(0.6) < cast.arrival(0.9));
});

test('perchoirs : l’instrument qui va jouer est quitté avant sa note', () => {
  const perches = Array.from({ length: 36 }, (_, i) => ({ at: [(i % 12) * 0.5 + 8 * Math.floor(i / 12), 2, 1], out: [0, 1], rail: Math.floor(i / 12), of: Math.floor(i / 12) }));
  const all = planRoost(perches, 14, [{ time: 80, force: 1 }], [-5, 105], dice(5), () => true, {}, cast);
  const seated = (t, k) => all.filter((one) => {
    const s = roostAt(one, perches, t);
    return !s.gone && s.air === 0 && perches[s.perch].of === k;
  }).length;
  assert.ok(seated(18.5, 1) + seated(43.5, 2) + seated(58.5, 1) >= 3, 'personne n’attendait sur les muets');
  for (const [t, k] of [[20, 1], [45, 2], [60, 1]]) assert.equal(seated(t, k), 0, `encore posé à ${t}`);
  const here = (t) => all.filter((one) => !roostAt(one, perches, t).gone).length;
  assert.ok(here(-2) <= 6 && here(-2) >= 2);
  assert.equal(here(86), 14);
  // Le calme de la fin.
  for (const one of all) for (const l of one.legs) assert.ok(l.t0 < 94);
});
