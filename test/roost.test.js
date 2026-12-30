import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRoost, roostAt, ROOST } from '../src/core/roost.js';
import { OpenAir } from '../src/core/openAir.js';

const dice = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const perches = Array.from({ length: 40 }, (_, i) => ({ at: [(i % 20) * 0.5, 1.5 + 3 * Math.floor(i / 20), 1], out: [0, 1], rail: Math.floor(i / 20) }));
const frights = [{ time: 30, force: 1 }, { time: 70, force: 0.7 }];
const plan = () => planRoost(perches, 12, frights, [-5, 100], dice(9));

test('un sursaut fait envoler presque tout le monde, et chacun revient se poser', () => {
  const all = plan();
  assert.equal(all.length, 12);
  const up = (t) => all.filter((one) => roostAt(one, perches, t).air > 0.5).length;
  assert.ok(up(31) >= 8, `${up(31)} en vol`);
  assert.ok(up(29.9) <= 3);
  assert.ok(up(40) <= 5);
});

test('jamais deux sur le même perchoir, ni de saut dans l’espace', () => {
  const all = plan();
  const last = [];
  for (let t = -5; t < 100; t += 1 / 60) {
    const poses = all.map((one) => roostAt(one, perches, t, {}));
    const still = poses.filter((p) => p.air === 0 && p.since === Infinity);
    for (let i = 0; i < still.length; i++) for (let j = i + 1; j < still.length; j++) assert.ok(Math.hypot(still[i].x - still[j].x, still[i].y - still[j].y, still[i].z - still[j].z) > ROOST.apart - 1e-6);
    poses.forEach((p, i) => {
      if (last[i]) assert.ok(Math.hypot(p.x - last[i].x, p.y - last[i].y, p.z - last[i].z) < 0.25, `saut à ${t}`);
      last[i] = { ...p };
    });
  }
});

test('un trajet évite ce qui est plein', () => {
  // Un mur devant la moitié des perchoirs.
  const wall = [-1, 0, 1.6, 5, 0, 1.6, 5, 9, 1.6, -1, 0, 1.6, 5, 9, 1.6, -1, 9, 1.6];
  const air = new OpenAir(wall, [-2, 0, -2], [12, 10, 6]);
  assert.ok(!air.clear(2, 3, 1.6, 0.1) && air.clear(2, 3, 3, 0.3) && air.clear(8, 3, 1.6, 0.3));
  const all = planRoost(perches, 12, frights, [-5, 100], dice(4), (...a) => air.clear(...a));
  const p = {};
  for (const one of all) for (const leg of one.legs) for (let u = 0.2; u < 0.8; u += 0.05) {
    roostAt(one, perches, leg.t0 + u * (leg.t1 - leg.t0), p);
    assert.ok(p.x > 4.5 || p.z < 1.6, 'à travers le mur');
  }
});

test('des oiseaux serrés ne se touchent jamais, ni posés ni en vol', () => {
  // Des places à 18 cm l'une de l'autre, des plans qui les attirent au même endroit, des envols généraux.
  const tight = Array.from({ length: 60 }, (_, i) => ({ at: [(i % 30) * 0.184, 1.5 + 3 * Math.floor(i / 30), 1], out: [0, 1], rail: Math.floor(i / 30), of: Math.floor(i / 30) }));
  const cast = { entrances: [{ k: 0, time: 20 }, { k: 1, time: 45 }], last: 95, coming: () => 10, silent: () => true, arrival: (x) => x * 8 };
  const scenes = Array.from({ length: 16 }, (_, k) => ({ start: k * 6, end: k * 6 + 6, seen: new Map([0, 1, 2, 3, 4, 5, 6].map((i) => [((k * 11) % 50) + i, 1])) }));
  const all = planRoost(tight, 14, frights, [-5, 100], dice(5), () => true, { apart: 0.38 }, cast, scenes);
  assert.ok(all.reduce((n, one) => n + one.legs.length, 0) > 40);
  for (let t = -5; t < 100; t += 1 / 30) {
    const poses = all.map((one) => roostAt(one, tight, t, {})).filter((p) => !p.gone);
    for (let i = 0; i < poses.length; i++) for (let j = i + 1; j < poses.length; j++) assert.ok(Math.hypot(poses[i].x - poses[j].x, poses[i].y - poses[j].y, poses[i].z - poses[j].z) > 0.27, `${i} touche ${j} à ${t.toFixed(2)}`);
  }
});
