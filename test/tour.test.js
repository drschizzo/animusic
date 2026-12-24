import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { planPov } from '../src/core/pov.js';
import { LINK, OBSTACLES, buildTrack, layRoute, placeTrack } from '../src/models/link.js';
import { tourTrack } from '../src/models/tour.js';
import { GRAVITY } from '../src/models/ballistics.js';

const dist = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
const b = 0.035;

test('voies directes : chaque obstacle tient sur une droite, sans saut ni accélération impossible', () => {
  const route = layRoute([[0, 0], [12, 0]], LINK.bend);
  for (const name of Object.keys(OBSTACLES)) {
    const t = [3, 3.6, 4.5].flatMap((H) => LINK.slopes.map((slope) => buildTrack({ route, H, end: 0.8, b, menu: [name], after: 1.2, slope }))).find(Boolean);
    assert.ok(t, `${name} ne tient jamais`);
    for (let i = 1; i < t.points.length; i++) {
      const d = dist(t.points[i], t.points[i - 1]);
      assert.ok(d < 0.2 && t.times[i] > 0, `${name} : pas ${i}`);
      assert.ok(d / t.times[i] < 8, `${name} : ${(d / t.times[i]).toFixed(1)} m/s`);
    }
    for (const p of t.pieces.filter((q) => q.look === 'air'))
      for (let i = p.from + 2; i <= p.to; i++) assert.ok(Math.abs((t.points[i][1] - 2 * t.points[i - 1][1] + t.points[i - 2][1]) / t.times[i] ** 2 + GRAVITY) < 0.05, `${name} : vol en parabole`);
    assert.ok(Math.abs(t.points.at(-1)[1] - 0.8) < 1e-6 && Math.abs(t.points.at(-1)[0] - route.length) < 1e-6);
  }
});

test('voies directes : posées sur leur tracé, elles tournent sans se couper', () => {
  const route = layRoute([[0, 0], [3, 0], [3, 7], [-3, 9]], LINK.bend);
  const t = LINK.slopes.map((slope) => buildTrack({ route, H: 3.4, end: 0.8, b, menu: ['tornado'], after: 1.2, slope })).find(Boolean);
  const { world, ups } = placeTrack(t, route);
  for (let i = 1; i < world.length; i++) assert.ok(dist(world[i], world[i - 1]) < 0.2);
  for (const u of ups) assert.ok(Math.abs(Math.hypot(...u) - 1) < 1e-6 && u[1] > 0);
  assert.equal(layRoute([[0, 0], [1, 0], [0, 0.1]], LINK.bend), null, 'pas de demi-tour');
});

const seq = (m0, track, step, dur) => Array.from({ length: Math.floor(120 / step) }, (_, i) => ({ midi: m0 + ((i * 5) % 12), time: i * step, duration: dur, velocity: 0.8, track }));
const e = buildEnsemble({ bass: seq(36, 0, 0.4, 0.3), keys: seq(64, 1, 0.3, 0.2), bells: seq(72, 2, 0.4, 0.3), winds: seq(60, 3, 0.6, 0.5), pads: seq(48, 4, 1, 0.9) }, [], [], { style: 'balls' });

test('tournée : une seule bille joue une vraie note chez chaque instrument, dans l\'ordre du temps', () => {
  const { tour } = e.trunks;
  assert.ok(tour.count >= 3, `${tour.count} instruments`);
  assert.equal(new Set(tour.legs.map((l) => l.instrument)).size, tour.count);
  tour.legs.forEach((leg, i) => {
    assert.ok(e.instruments[leg.instrument].onsets.some((t) => Math.abs(t - leg.note.strike) < 1e-3), 'une note du morceau');
    assert.ok(leg.feed.time <= leg.note.due + 1e-6 && leg.back.time >= leg.after.due - 1e-6, 'elle a le temps d\'y aller, puis d\'en revenir');
    const next = tour.legs[i + 1];
    if (!next) return;
    assert.equal(leg.back.to, leg.by);
    assert.equal(next.feed.from.exchange, leg.by);
    const ball = leg.by.balls.find((q) => q.gone === leg.back);
    assert.equal(ball.come, next.feed, 'la bille qui part est celle qui arrive');
  });
});

test('tournée : trajet sans saut, et caméra douce au-dessus du plancher', () => {
  const ride = tourTrack(e);
  for (let i = 1; i < ride.count; i++) if (ride.seen[i] && ride.seen[i - 1]) {
    const d = dist(ride.points.subarray(i * 3, i * 3 + 3), ride.points.subarray(i * 3 - 3, i * 3));
    assert.ok(d < 0.35, `${d.toFixed(2)} m à ${(ride.t0 + i / ride.rate).toFixed(2)} s`);
  }
  // À couvert, elle ne traverse pas la scène en un clin d'œil.
  for (let i = 1, a = 0; i < ride.count; i++) {
    if (!ride.seen[i]) continue;
    const d = dist(ride.points.subarray(i * 3, i * 3 + 3), ride.points.subarray(a * 3, a * 3 + 3));
    if (i > a + 1) assert.ok(d < 1 || (d * ride.rate) / (i - a) < 22, `${d.toFixed(1)} m à couvert en ${((i - a) / ride.rate).toFixed(2)} s`);
    a = i;
  }
  const pov = planPov(e);
  assert.equal(pov.at(pov.t0 - 1), null);
  assert.equal(pov.at(pov.t1 + 1), null);
  let last = null;
  for (let t = pov.t0; t < pov.t1 - 0.05; t += 1 / 60) {
    const { position, focus } = pov.at(t);
    assert.ok(position.every(Number.isFinite) && position[1] > 0.1 && focus > 0.05);
    if (last) assert.ok(dist(position, last) < 0.4, `caméra : ${dist(position, last).toFixed(2)} m en une image à ${t.toFixed(2)} s`);
    last = position;
  }
  pov.stops.forEach((s, i) => assert.equal(pov.stopAt(s.time), i));
});
