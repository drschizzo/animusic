import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Slots } from '../src/render/slots.js';

test('plages de cases : rendues, elles resservent sans vider la texture', () => {
  const s = new Slots(10);
  assert.equal(s.take(4), 0);
  const free = s.releaser(0);
  assert.equal(s.take(4), 4);
  assert.equal(s.take(4), null);
  free();
  free();
  assert.equal(s.take(3), 0);
  assert.equal(s.take(2), 8);
  assert.equal(s.take(1), 3);
  assert.equal(s.take(1), null);
});
