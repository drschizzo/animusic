import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planStir, stirAt, STIR } from '../src/core/stir.js';

const seat = (time, force = 0.6) => ({ time, force });
/** Une minute de notes égales, un tutti à 30 s. */
const seats = [...Array.from({ length: 240 }, (_, i) => seat(i * 0.25, i % 4 ? 0.4 : 0.9)), ...Array.from({ length: 8 }, () => seat(30, 1))];
const ensemble = { rosace: { seats }, instruments: [] };

test('le tutti fait sursauter le décor, un flux égal non', () => {
  const { frights } = planStir(ensemble);
  assert.deepEqual(frights.map((f) => f.time), [30]);
  assert.equal(planStir({ rosace: { seats: seats.slice(0, 240) }, instruments: [] }).frights.length, 0);
});

test('les coups de lumière sont toujours marqués, les sursauts espacés', () => {
  const { frights } = planStir(ensemble, [22]);
  assert.deepEqual(frights.map((f) => f.time), [22]);
  assert.ok(STIR.gap > 8);
});

test('la battue ne garde que les attaques appuyées', () => {
  const { beats } = planStir(ensemble);
  assert.ok(beats.length > 40 && beats.length < 70, `${beats.length}`);
});

test('dispersion : rien avant, brusque, puis tout revient ; bornée et continue', () => {
  const plan = planStir(ensemble);
  assert.equal(stirAt(plan, 29.99).flee, 0);
  assert.ok(stirAt(plan, 30.5).flee > 0.6);
  assert.ok(stirAt(plan, 30 + STIR.gap).flee < 0.02);
  let last = stirAt(plan, 0);
  for (let t = 0; t < 60; t += 1 / 60) {
    const now = stirAt(plan, t);
    for (const k of ['flee', 'dash', 'near', 'far']) {
      assert.ok(Math.abs(now[k]) <= 1, k);
      assert.ok(Math.abs(now[k] - last[k]) < 0.15, `${k} saute à ${t}`);
    }
    last = now;
  }
});

test('un morceau sans note ne fait rien', () => {
  assert.equal(stirAt(planStir({ instruments: [] }), 3).flee, 0);
});
