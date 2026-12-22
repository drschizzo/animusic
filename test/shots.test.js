import test from 'node:test';
import assert from 'node:assert/strict';
import { strikeAim, strikeSpot, veil, journeyPose, planJourney } from '../src/core/shots.js';

const run = (times, x = () => 0) => times.map((time, i) => ({ time, p: [x(i), 1, 0] }));

test('gros plan : seulement si l\'instrument joue dès la coupe et sans trou', () => {
  const steady = run([0.2, 0.7, 1.2, 1.7, 2.2, 2.7, 3.2]);
  assert.ok(strikeSpot(steady, 0, 4));
  assert.equal(strikeSpot(run([1.5, 1.8, 2.1, 2.4, 2.7]), 0, 3), null, 'il se tait à l\'ouverture');
  assert.equal(strikeSpot(run([0.1, 0.4, 0.7, 2.6, 2.9]), 0, 3), null, 'trou au milieu');
});

test('gros plan : l\'opérateur suit la mélodie sans à-coup', () => {
  const s = run(Array.from({ length: 20 }, (_, i) => i * 0.4), (i) => (i % 2 ? 0.6 : 0) + i * 0.1);
  let prev = strikeAim(s, 0, [0, 1, 0]);
  for (let t = 1 / 60; t < 8; t += 1 / 60) {
    const p = strikeAim(s, t, [0, 1, 0]);
    assert.ok(Math.abs(p[0] - prev[0]) * 60 < 1.5, `visée à ${(Math.abs(p[0] - prev[0]) * 60).toFixed(1)} m/s`);
    prev = p;
  }
});

test('un tube entre l\'objectif et le sujet masque, un tube derrière non', () => {
  const [p, q] = [[0, 1, 5], [0, 1, 0]];
  assert.ok(veil([[0, 1, 3]], p, q, 0.6) > 0.5);
  assert.equal(veil([[0, 1, -1]], p, q, 0.6), 0);
  assert.equal(veil([[2, 1, 3]], p, q, 0.6), 0);
});

test('bille suivie : le voyage couvre tout le vol, bille au centre, caméra à une place libre', () => {
  const points = Array.from({ length: 21 }, (_, i) => [i * 0.4, 1 + 2 * Math.sin((Math.PI * i) / 20), 0]);
  const m = { exchange: { points, times: points.map((_, i) => (i ? 0.1 : 0)), fly: 20, balls: [{ fire: 12 }] } };
  const plan = planJourney(m, { free: (p) => p[2] > 1, sees: () => true, random: () => 0.9 });
  assert.deepEqual(plan.times, [12]);
  const j = { ...plan.journey, t0: 12 };
  for (let t = 12; t < 14; t += 0.1) {
    const pose = journeyPose(j, t);
    assert.ok(pose.position[2] > 1);
    const ball = points[Math.min(20, Math.round((t - 12) / 0.1))];
    assert.ok(Math.hypot(...pose.target.map((v, k) => v - ball[k])) < 0.35, 'la visée tient la bille');
  }
  assert.equal(planJourney(m, { free: () => false, sees: () => true, random: () => 0.9 }), null);
});
