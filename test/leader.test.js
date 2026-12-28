import test from 'node:test';
import assert from 'node:assert/strict';
import { LEADER, leaders, leading } from '../src/core/leader.js';

const heard = (parts) => (k, a, b) => parts[k].reduce((s, [x, y, force]) => s + force * Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);

test('Meneur : la lumière va à celui qu’on entend, et passe au suivant quand il se tait', () => {
  const turns = leaders(heard([[[0, 10, 1]], [[10, 20, 1]]]), 2, 0, 20);
  assert.deepEqual(turns.map((x) => x.k), [0, 1]);
  assert.equal(leading(turns, 0, 5), 1);
  assert.equal(leading(turns, 1, 5), LEADER.rest);
  assert.equal(leading(turns, 1, 15), 1);
});

test('Meneur : deux voix presque égales ne se disputent pas la lumière', () => {
  const ear = (k, a) => 1 + 0.1 * Math.sin(a * 7 + k * Math.PI);
  assert.equal(leaders(ear, 2, 0, 30).length, 1);
});

test('Meneur : la lumière ne saute jamais, et reste partagée pendant le passage', () => {
  const turns = leaders(heard([[[0, 10, 1]], [[8, 20, 3]]]), 2, 0, 20);
  for (let t = 0; t < 20; t += 1 / 60) for (const k of [0, 1]) assert.ok(Math.abs(leading(turns, k, t + 1 / 60) - leading(turns, k, t)) < 0.05);
});

test('Meneur : sans personne à entendre, chacun garde sa lumière', () => assert.equal(leading(leaders(() => 0, 3, 0, 5), 1, 2), 1));
