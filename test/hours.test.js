import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOURS, clockOf, hourAt } from '../src/core/hours.js';
import { THEMES } from '../src/core/theme.js';

const piece = { end: 100, instruments: [{ onsets: [4, 50] }, { onsets: [6] }] };

test('l’heure avance sans jamais reculer, de la première note à la dernière', () => {
  const clock = clockOf(piece);
  assert.equal(clock(-3), 0);
  assert.equal(clock(4), 0);
  assert.equal(clock(100), 2);
  assert.equal(clock(130), 2);
  let last = 0;
  for (let t = 0; t < 110; t += 0.5) {
    assert.ok(clock(t) >= last && clock(t) - last < 0.05);
    last = clock(t);
  }
});

test('chaque monde a ses heures, et midi est l’éclairage réglé', () => {
  for (const world of Object.keys(THEMES)) {
    assert.ok(HOURS[world], world);
    const noon = hourAt(world, 1);
    assert.deepEqual([noon.key, noon.sky, noon.lamp, noon.loss, noon.rise], [[1, 1, 1], [1, 1, 1], 1, 1, 0]);
    assert.ok(HOURS[world].every((h, i, l) => !i || h.at > l[i - 1].at));
    assert.equal(HOURS[world][0].at, 0);
    assert.equal(HOURS[world].at(-1).at, 2);
  }
});

test('la lumière glisse d’une heure à l’autre, et une frappe reste éclairée à toute heure', () => {
  for (const world of Object.keys(THEMES)) {
    let last = hourAt(world, 0);
    for (let h = 0; h <= 2; h += 0.01) {
      const now = hourAt(world, h);
      now.key.forEach((v, i) => assert.ok(Math.abs(v - last.key[i]) < 0.05));
      assert.ok((now.key[0] + now.key[1] + now.key[2]) / 3 > 0.2 && now.lamp >= 1);
      last = now;
    }
  }
});
