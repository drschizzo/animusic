import test from 'node:test';
import assert from 'node:assert/strict';
import { soakAt } from '../src/core/traces.js';

test('l’averse mouille la machine, qui sèche lentement', () => {
  const e = { start: 40, end: 46, back: 44 };
  assert.equal(soakAt(null, 41), 0);
  assert.equal(soakAt(e, 30), 0);
  assert.ok(soakAt(e, 44) > 0.98);
  assert.ok(soakAt(e, 60) > 0.6 && soakAt(e, 60) < 1);
  assert.equal(soakAt(e, 100), 0);
});
