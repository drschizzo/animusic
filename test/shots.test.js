import test from 'node:test';
import assert from 'node:assert/strict';
import { strikeAim, strikeSpot, hearStrikes, operate, trackAt, veil, journeyPose, planJourney } from '../src/core/shots.js';
import { listen, bestAccent, meterOf, swellAt } from '../src/core/listen.js';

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

test('l\'opérateur laisse vivre le sujet dans son cadre, puis le rattrape sans filer', () => {
  const still = operate((t) => [0.05 * Math.sin(t * 6), 1, 0], 0, 4, { slack: 0.1 });
  const xs = still.points.map((p) => p[0]);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 0.02, 'il ne suit pas chaque petit écart');
  const step = operate((t) => [t < 1 ? 0 : 1, 1, 0], 0, 4, { slack: 0.1, speed: 1.2 });
  assert.ok(trackAt(step, 1.1)[0] < 0.05, 'il réagit avec un temps de retard');
  assert.ok(Math.abs(trackAt(step, 3.8)[0] - 1) < 0.1, 'il y arrive');
  let last = trackAt(step, 0)[0];
  for (let t = 0.01; t < 4; t += 0.01) {
    const x = trackAt(step, t)[0];
    assert.ok(Math.abs(x - last) / 0.01 < 1.4, 'sans filer');
    last = x;
  }
});

const voice = (kind, notes) => ({ kind, onsets: notes.map((n) => n.time), loud: notes.map((n) => ({ end: n.time + 0.3, energy: 0.2, ...n })) });

test('écoute : une voix noyée ne s\'entend pas, une mélodie passe au-dessus de la basse et de la batterie', () => {
  const every = (step, o) => Array.from({ length: Math.floor(20 / step) }, (_, i) => ({ time: i * step, ...o }));
  const { heard } = listen({ start: 0, end: 20, instruments: [voice('winds', every(1, { midi: 76 })), voice('bass', every(0.5, { midi: 36, energy: 0.3 })), voice('drums', every(0.5, { midi: 36, energy: 0.4 })), voice('keys', every(1, { midi: 75, energy: 0.0005 }))] });
  const mean = (l) => l.reduce((s, n) => s + n.heard, 0) / l.length;
  assert.ok(mean(heard[0]) > mean(heard[1]) && mean(heard[0]) > mean(heard[2]));
  assert.ok(mean(heard[3]) < 0.1, `voix noyée : ${mean(heard[3]).toFixed(2)}`);
  const strikes = hearStrikes(run([0, 1, 1.5]), heard[0]);
  assert.ok(strikes[1].heard > 0.5 && strikes[2].heard < 0.1, 'une frappe sans note audible ne compte pas');
});

test('écoute : on coupe sur le premier temps plutôt que sur l\'attaque la plus proche', () => {
  const header = { ppq: 480, timeSignatures: [{ ticks: 0, timeSignature: [4, 4] }], ticksToSeconds: (t) => t / 960 };
  const meter = meterOf(header, 20);
  assert.deepEqual(meter.slice(0, 5).map((b) => [b.time, b.bar]), [[0, true], [0.5, false], [1, false], [1.5, false], [2, true]]);
  const notes = Array.from({ length: 80 }, (_, i) => ({ time: i * 0.25, midi: 60, energy: i % 8 ? 0.1 : 0.4 }));
  const ear = listen({ start: 0, end: 20, meter, instruments: [voice('keys', notes)] });
  assert.equal(bestAccent(ear.accents, 5.6, 0.9), 6);
  assert.equal(swellAt(ear.pulse, 2, 6, 2), 0);
  assert.equal(swellAt(ear.pulse, 2, 6, 6), 1);
});
