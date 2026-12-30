import test from 'node:test';
import assert from 'node:assert/strict';
import { gazeAt, planVisits, startleAt } from '../src/core/mascot.js';

test('le personnage n’est pas dans tous les plans, et change de place', () => {
  const takes = Array.from({ length: 12 }, (_, k) => ({ start: k * 4, end: k * 4 + 4, seats: k === 4 ? [] : [{ i: 1, score: 1 }, { i: 2, score: 0.8 }, { i: 3, score: 0.7 }] }));
  const v = planVisits(takes);
  assert.ok(v.length >= 4 && v.length <= 6);
  for (let i = 1; i < v.length; i++) {
    assert.ok(v[i].start >= v[i - 1].end);
    assert.notEqual(v[i].seat, v[i - 1].seat);
  }
});

test('son regard va aux chocs sans saut, et il dort quand rien ne joue', () => {
  const strikes = [{ time: 1, p: [0, 0, 0] }, { time: 2, p: [2, 0, 0] }, { time: 30, p: [5, 0, 0] }];
  assert.ok(gazeAt(strikes, 0.9).p[0] < 0.3);
  assert.ok(gazeAt(strikes, 1.9).p[0] > 1.7);
  let last = null;
  for (let t = 0.8; t < 2.3; t += 1 / 60) {
    const { p } = gazeAt(strikes, t);
    if (last !== null) assert.ok(Math.abs(p[0] - last) < 0.2);
    last = p[0];
  }
  assert.equal(gazeAt(strikes, 15).awake, 0);
  assert.equal(gazeAt(strikes, 1).awake, 1);
});

test('il a un recul aux sursauts', () => {
  const f = [{ time: 5, force: 1 }];
  assert.ok(startleAt(f, 5.24).hop > 0.9);
  assert.equal(startleAt(f, 4).hop, 0);
});
