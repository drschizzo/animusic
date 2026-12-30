import test from 'node:test';
import assert from 'node:assert/strict';
import { restAfter } from '../src/core/leisure.js';

/** Durée totale d'un calcul de `need` ms, demandé dans `left` ms. */
const lasts = (need, left) => {
  let [now, worked] = [0, 0];
  while (worked < need) {
    now += 6;
    worked += 6;
    now += restAfter(6, worked / need, worked, left - now);
  }
  return now;
};

test('calcul de fond : prêt à temps, sans se presser quand il a le temps', () => {
  assert.ok(lasts(27000, 420000) < 27000 * 7.1 && lasts(27000, 420000) > 27000 * 6);
  assert.ok(lasts(27000, 150000) < 130000 && lasts(27000, 150000) > 50000);
  assert.ok(lasts(27000, 20000) <= 27006); // en retard : jamais de repos
  assert.equal(restAfter(6, 0.5, 1000, -1), 0);
});
