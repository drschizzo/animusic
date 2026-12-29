import test from 'node:test';
import assert from 'node:assert/strict';
import { heading } from '../src/ui/fly.js';

test('vue libre : une diagonale ne va pas plus vite, deux touches opposées s’annulent', () => {
  assert.deepEqual(heading(['KeyW']), [0, 0, 1]);
  assert.ok(Math.abs(Math.hypot(...heading(['KeyW', 'KeyD', 'KeyR'])) - 1) < 1e-9);
  assert.deepEqual(heading(['KeyA', 'KeyD']), [0, 0, 0]);
  assert.deepEqual(heading(['KeyZ']), [0, 0, 0]);
});
