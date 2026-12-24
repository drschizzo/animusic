import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { exchangeBalls, mortarKick, planFlight, sag, EXCHANGE } from '../src/models/exchange.js';
import { TOUR } from '../src/models/tour.js';
import { exitSpan, lineBalls } from '../src/models/trunks.js';
import { GRAVITY } from '../src/models/ballistics.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const seq = (m0, track, step, dur) => Array.from({ length: Math.floor(60 / step) }, (_, i) => ({ midi: m0 + ((i * 5) % 12), time: i * step, duration: dur, velocity: 0.8, track }));
const e = buildEnsemble({ balls: seq(60, 0, 0.4, 0.2), bass: seq(36, 1, 0.25, 0.2), keys: seq(64, 2, 0.15, 0.1), bells: seq(72, 3, 0.4, 0.3), pads: seq(48, 4, 1, 0.9) }, [], [], { style: 'balls' });
const list = e.trunks.exchanges.filter((x) => x.balls.length);

test('échanges : la même bille joue chez A, puis chez B, à l\'heure de sa note', () => {
  assert.ok(list.length >= 1, 'au moins un échange');
  for (const x of list) {
    assert.notEqual(x.from.instrument, x.to.instrument);
    const given = x.from.balls.filter((b) => b.to === x);
    const taken = x.to.balls.filter((b) => b.from);
    assert.equal(given.length, x.balls.length, 'une bille donnée par tir');
    assert.equal(taken.length, x.balls.length, 'une bille reçue par tir');
    const legs = e.trunks.tour?.legs ?? [];
    x.balls.forEach(({ gone, come: b, fire }, i) => {
      assert.ok(gone.to === x && b.from.exchange === x && b.from.fire === fire);
      const rail = x.kind === 'rail';
      const star = legs.some((l) => l.by === x && l.back === gone);
      const ready = gone.time + (rail ? x.crest : exitSpan(x.from) + x.load);
      if (rail) assert.ok(Math.abs(fire - ready) < 1e-9, 'une voie directe n\'attend pas');
      else assert.ok(fire >= ready - 1e-9 && fire - ready <= (star ? TOUR.wait : EXCHANGE.wait) + 1e-9, 'tirée après être arrivée au mortier, sans y attendre trop longtemps');
      const early = b.from.join - (fire + x.path.span + x.hidden);
      assert.ok(early > -1e-9 && early < (rail ? Math.max(EXCHANGE.slack, TOUR.wait) : 1e-9) + 1e-9, 'dans la file de B à l\'heure');
      if (i) assert.ok(fire - x.balls[i - 1].fire >= EXCHANGE.rest - 1e-9, 'le mortier se recharge');
      // Ni au dépôt, ni sur son tapis : elle n'existe nulle part ailleurs pendant son vol.
      const seen = (l, ball, t) => {
        let n = 0;
        lineBalls(e.trunks, l, t, (q) => q === ball && n++);
        return n;
      };
      const mid = fire + x.path.span / 2;
      assert.equal(seen(x.to, b, mid) + seen(x.from, gone, mid), 0);
    });
  }
});

test('échanges : vol en vraie parabole, dans la vasque sans saut, billes toujours à distance', () => {
  for (const x of list) {
    const flying = (i) => !x.rail || x.rail.track.pieces.some((p) => p.look === 'air' && i - 2 >= p.from && i <= p.to);
    for (let i = 2; i < x.fly; i++) {
      if (!flying(i) || x.bounces.some((q) => i > q.from && i <= q.to + 2)) continue;
      const dt = x.times[i];
      assert.ok(Math.abs((x.points[i][1] - 2 * x.points[i - 1][1] + x.points[i - 2][1]) / (dt * dt) + GRAVITY) < 0.05);
    }
    for (let i = 1; i < x.points.length; i++) assert.ok(dist(x.points[i], x.points[i - 1]) < 0.3);
    const t0 = x.balls[0].fire;
    for (let t = t0; t < t0 + 20; t += 0.05) {
      const on = [];
      exchangeBalls(x, t, (b, p) => on.push([...p]));
      for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) assert.ok(dist(on[i], on[j]) > 2 * x.ball, `t=${t.toFixed(2)} : ${dist(on[i], on[j]).toFixed(3)} m`);
    }
    assert.equal(mortarKick(x, t0 - 0.01).kick, 0);
    assert.ok(mortarKick(x, t0 + 0.03).kick > 0.95, 'le tube recule au tir');
  }
});

test('échanges : un tremplin ne rend jamais plus qu\'il ne reçoit, et seulement selon sa normale', () => {
  const flights = [];
  for (const apex of [3.6, 4.4, 5.2]) for (const w of [0, 0.9, -1.7]) for (const D of [8, 14]) for (const pads of [[[D / 2, w]], [[D * 0.36, w], [D * 0.7, -w]]]) flights.push(planFlight([0, 0], [D, 0], apex, 0.04, EXCHANGE, pads));
  const all = flights.filter(Boolean).flatMap((x) => x.bounces.map((q) => [x, q]));
  assert.ok(all.length >= 20, `${all.length} rebonds`);
  for (const [x, q] of all) {
    const speed = (i) => x.points[i].map((v, k) => (v - x.points[i - 1][k]) / x.times[i]);
    const [a, b] = [speed(q.from), speed(q.to + 1)];
    const dot = (v) => v[0] * q.normal[0] + v[1] * q.normal[1] + v[2] * q.normal[2];
    assert.ok(dot(a) < 0 && dot(b) > 0 && dot(b) <= -dot(a) + 0.15);
    const slip = a.map((v, k) => v - dot(a) * q.normal[k] - (b[k] - dot(b) * q.normal[k]));
    assert.ok(Math.hypot(...slip) < 0.15, `glissement ${Math.hypot(...slip).toFixed(2)} m/s`);
    assert.ok(Math.abs(dist(x.points[q.from], q.at) - 0.04) < 1e-6 && Math.abs(sag(q, EXCHANGE.contact / 2) - q.depth) < 1e-9);
  }
});
