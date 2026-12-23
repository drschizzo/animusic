import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mood, lean, castOf, TROUPE, SHUT_AFTER } from '../src/models/creature.js';

const at = (o, id = 3.2, t = 12) => mood({}, id, t, { who: 0, ...o });
const each = (f) => TROUPE.forEach((_, who) => f(who));

test('billote : toutes ses valeurs restent finies et bornées, même sans choc avant ni après', () => {
  for (let i = 0; i < 400; i++) {
    const cases = [{}, { since: i / 200 }, { until: i / 200, free: i / 100, freeUntil: 1 }, { since: i / 200, until: 0.3, grounded: true }];
    for (const o of cases) {
      const m = at({ ...o, who: i % TROUPE.length }, i * 0.731, i * 0.17);
      for (const [k, v] of Object.entries(m)) assert.ok(Number.isFinite(v), `${k} = ${v}`);
      for (const k of ['lidL', 'lidR', 'grin', 'wide', 'tuft', 'limbs', 'tongue', 'sleep']) assert.ok(m[k] >= 0 && m[k] <= 1, `${k} = ${m[k]}`);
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
  each((who) => {
    assert.equal(at({ who, free: 0 }).tuft, 0);
    assert.equal(at({ who, since: 0 }).limbs, 0);
    assert.equal(at({ who, until: 0 }).limbs, 0);
    assert.equal(at({ who, grounded: true }).limbs, 0);
  });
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

test('troupe : les huit personnages sont tous distribués, à parts voisines, et une note garde le sien', () => {
  const n = TROUPE.map(() => 0);
  for (let i = 0; i < 4000; i++) n[castOf(i * 0.137 + (i % 5) * 0.37)]++;
  for (const [k, v] of n.entries()) assert.ok(v > 300 && v < 700, `${TROUPE[k].name} : ${v}`);
  assert.equal(at({ who: undefined, since: 0.4 }, 7.31).who, castOf(7.31));
});

test('troupe : chacun ferme les yeux au choc, et les gestes ne sautent pas d\'une image à l\'autre', () => {
  each((who) => {
    // Un arc de 0,5 s avant la note, puis 0,6 s de rebond.
    const pose = (dt) => at({ who, since: dt >= 0 ? dt : Infinity, until: dt < 0 ? -dt : Infinity, free: dt + 0.5, freeUntil: 0.6 - dt }, 5.3, 20 + dt);
    assert.ok(pose(-0.001).lidL > 0.95 && pose(0.05).lidR === 1, TROUPE[who].name);
    const step = 1 / 480;
    for (let dt = -0.49; dt < 0.59; dt += step) {
      const a = pose(dt);
      const b = pose(dt + step);
      for (const k of ['yaw', 'flip', 'roll']) {
        // Un tour complet ramène à la même pose.
        const d = Math.abs(a[k] - b[k]) % (2 * Math.PI);
        assert.ok(Math.min(d, 2 * Math.PI - d) < 0.25, `${TROUPE[who].name} : ${k} saute à ${dt.toFixed(3)} s`);
      }
      if (Math.min(a.limbs, b.limbs) > 0.15) for (const k of ['armL', 'armR']) assert.ok(Math.abs(a[k] - b[k]) < 0.3, `${TROUPE[who].name} : ${k} saute à ${dt.toFixed(3)} s`);
    }
  });
});

test('troupe : salto du casse-cou et pirouette du danseur finis avant la note, jamais dans un tuyau', () => {
  for (const [who, k] of [[2, 'flip'], [5, 'yaw']]) {
    const full = (o) => Math.cos(at({ who, ...o })[k]) > 0.999;
    assert.ok(full({ until: 0.28, free: 0.9, freeUntil: 1.3 }));
    assert.ok(!full({ until: 0.7, free: 0.5, freeUntil: 1.3 }));
    assert.ok(full({ free: 0, freeUntil: 0 }));
    assert.ok(full({ grounded: true, free: 0 }));
  }
});
