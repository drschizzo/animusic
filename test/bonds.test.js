import test from 'node:test';
import assert from 'node:assert/strict';
import { bondAt, planBonds, sits } from '../src/core/bonds.js';

const perches = [0, 0.8, 5].map((x) => ({ at: [x, 1, 0] }));
const all = [{ home: 0, legs: [] }, { home: 1, legs: [] }, { home: 2, legs: [{ t0: 21, t1: 23, from: 2, to: 2 }] }];
const seen = new Map([[0, 1], [1, 0.5], [2, 0.4]]);
const scenes = [0, 20, 40, 60].map((start) => ({ start, end: start + 5, seen }));
const strikes = Array.from({ length: 200 }, (_, i) => ({ time: i * 0.5, p: [(i % 4) * 0.5, 2, 0] }));

test('sits : posé tout ce temps, ou pas', () => {
  assert.equal(sits(all[2], 10, 20), 2);
  assert.equal(sits(all[2], 20, 25), -1);
});

test('des moments rares, à l’image, entre êtres posés', () => {
  const bonds = planBonds({ all, perches, scenes, strikes, last: 100 });
  assert.deepEqual(bonds.map((b) => b.kind), ['watch', 'talk', 'watch', 'talk']);
  for (const b of bonds) for (const i of b.who) assert.ok(sits(all[i], b.t0, b.t1) >= 0);
  const a = bondAt(bonds, bonds[0].who[0], 2.2, {});
  assert.ok(a.look > 0.9);
  assert.deepEqual(a.eye, [0, 2, 0]);
  const [x, y] = bonds[1].who;
  assert.ok(bondAt(bonds, x, 20.35 + 0.23).call > 0.5 && bondAt(bonds, y, 20.35 + 0.23).look === 0);
  assert.ok(bondAt(bonds, y, 20.35 + 1.08).call > 0.5);
  assert.equal(bondAt(bonds, x, 30).look, 0);
});

test('la vague passe de proche en proche', () => {
  const perches = [0, 0.8, 1.7].map((x) => ({ at: [x, 1, 0] }));
  const [b] = planBonds({ all, perches, scenes, strikes, last: 100, kind: 'wave' });
  assert.deepEqual(b.who, [0, 1, 2]);
  assert.ok(bondAt([b], 0, 0.7).call > bondAt([b], 1, 0.7).call);
});
