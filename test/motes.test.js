import test from 'node:test';
import assert from 'node:assert/strict';
import { liveMotes, planMotes } from '../src/core/motes.js';

test('un grain garde sa place toute sa vie, et la réserve ne déborde jamais', () => {
  const lists = [{ strikes: Array.from({ length: 300 }, (_, i) => ({ time: i * 0.05, p: [i, 0, 0] })) }, { drum: true, strikes: [{ time: 3, p: [0, 1, 0] }] }];
  const plan = planMotes(lists);
  assert.ok(plan.length < 130, 'trop de frappes retenues');
  const drum = plan.find((s) => s.k === 1);
  assert.ok(drum.n > 2 * plan[5].n);
  let before = new Map();
  for (let t = 0; t < 16; t += 1 / 60) {
    const now = new Map();
    liveMotes(plan, t, 1.5, 64, (slot, s, id, age) => {
      assert.ok(!now.has(slot) && slot < 64 && age >= 0 && age < 1.5);
      now.set(slot, id);
    });
    for (const [slot, id] of now) if (before.has(slot)) assert.ok(id >= before.get(slot));
    before = now;
  }
});
