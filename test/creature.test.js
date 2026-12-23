import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mood, lean, SHUT_AFTER } from '../src/models/creature.js';

const at = (o, id = 3.2, t = 12) => mood({}, id, t, o);

test('billote : toutes ses valeurs restent finies et bornées, même sans choc avant ni après', () => {
  for (let i = 0; i < 400; i++) {
    const cases = [{}, { since: i / 200 }, { until: i / 200, free: i / 100, freeUntil: 1 }, { since: i / 200, until: 0.3, grounded: true }];
    for (const o of cases) {
      const m = at(o, i * 0.731, i * 0.17);
      for (const [k, v] of Object.entries(m)) assert.ok(Number.isFinite(v), `${k} = ${v}`);
      for (const k of ['lidL', 'lidR', 'grin', 'wide', 'tuft', 'limbs']) assert.ok(m[k] >= 0 && m[k] <= 1, `${k} = ${m[k]}`);
    }
  }
});

test('billote : yeux écarquillés avant la note, plissés au choc, sourire ensuite', () => {
  const aim = at({ until: 0.12, force: 1 });
  assert.ok(aim.wide > 0.8 && aim.lidL < 0.1);
  assert.ok(at({ until: 0.001 }).lidL > 0.95);
  assert.equal(at({ since: SHUT_AFTER / 2 }).lidR, 1);
  assert.ok(at({ since: 0.4 }).grin > 0.9);
});

test('billote : bras, pieds et houppe rentrés dans les tuyaux ; ni bras ni pieds au choc ou sur une voie', () => {
  assert.equal(at({ free: 0 }).tuft, 0);
  assert.equal(at({ since: 0 }).limbs, 0);
  assert.equal(at({ until: 0 }).limbs, 0);
  assert.equal(at({ grounded: true }).limbs, 0);
});

test('billote : même instant, même mine ; regard borné', () => {
  assert.deepEqual(at({ since: 0.3 }), at({ since: 0.3 }));
  assert.ok(Math.hypot(...lean([0, 0, 0], [30, -40, 10])) < 1);
});

test('billote : brute elle dort, la peinture la réveille en sursaut', () => {
  const raw = at({ asleep: 1, grounded: true });
  assert.deepEqual([raw.lidL, raw.lidR, raw.sleep, raw.grin], [1, 1, 1, 0]);
  const woken = at({ woken: 0.1 });
  assert.ok(woken.wide > 0.5 && woken.lidL < 0.1);
  assert.equal(at({ woken: 5 }).wide, 0);
});

test('billote : sans place autour d’elle, les bras restent rentrés', () => {
  assert.equal(at({ room: -0.5 }).limbs, 0);
  assert.equal(at({ room: 1 }).limbs, 1);
});
