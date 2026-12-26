import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSteelpans, zoneState, malletAngle, dishZ } from '../src/models/steelpan.js';
import { classifyTrack, buildEnsemble } from '../src/core/arranger.js';
import { stationBall } from '../src/models/ballistics.js';

const tune = (n, track = 0) => Array.from({ length: 3 * n }, (_, i) => ({ midi: 55 + (i % n), time: 1 + i * 0.3, duration: 0.2, velocity: 0.8, track }));

test('steelpans : les percussions accordées (113–118) les jouent ; clochette au carillon, cymbale inversée à la marimba', () => {
  for (const p of [113, 114, 116, 118]) assert.equal(classifyTrack({ program: p, notes: tune(8) }), 'steelpan');
  assert.equal(classifyTrack({ program: 112, notes: tune(8) }), 'bells');
  assert.equal(classifyTrack({ program: 119, notes: tune(8) }), 'marimba');
  const low = [0, 1, 2, 3].map((i) => ({ midi: 36 + i, time: i, duration: 0.3, velocity: 0.8 }));
  assert.equal(classifyTrack({ program: 116, notes: low }), 'steelpan');
});

test('steelpans : grave à gauche, zones à des abscisses distinctes, chacune dans son pan, pans disjoints', () => {
  for (const n of [1, 2, 5, 9, 16, 24, 40]) {
    const m = buildSteelpans(tune(n));
    assert.equal(m.zones.length, n);
    for (let i = 1; i < n; i++) assert.ok(m.zones[i].x - m.zones[i - 1].x >= m.options.minSpacing - 1e-9 && m.zones[i].midi > m.zones[i - 1].midi);
    for (const p of m.pans) for (const z of p.zones) assert.ok(Math.hypot(z.x - p.x, z.y - p.y) + Math.max(z.rx, z.ry) < p.r - 0.015, `${n} : zone hors du pan`);
    for (let i = 1; i < m.pans.length; i++) assert.ok(m.pans[i].x - m.pans[i - 1].x > m.pans[i].r + m.pans[i - 1].r + 0.04);
    for (const p of m.pans) {
      // Coque bombée vers les billes : le centre est le plus en avant, le bord recule d'un seul mouvement.
      const depths = Array.from({ length: 11 }, (_, k) => dishZ(m, p, (p.r * k) / 10));
      assert.ok(depths[0] < 0, `${n} : la coque dépasse le plan des zones`);
      for (let k = 1; k < 11; k++) assert.ok(depths[k] < depths[k - 1], `${n} : la coque n'est pas bombée`);
    }
  }
});

test('steelpans : la bille frappe le sommet de sa zone à l\'instant de la note', () => {
  const m = buildSteelpans(tune(9), { player: 'balls' });
  const p = [0, 0, 0];
  m.row.stations.forEach((st, i) => {
    const z = m.zones[i];
    stationBall(st, 0, p);
    assert.ok(Math.abs(p[0] - z.x) < 1e-9 && Math.abs(p[1] - z.y) < 1e-9);
    // Elle touche la face z = 0 : son centre est à un rayon devant.
    assert.ok(Math.abs(p[2] - m.row.ballRadius) < 1e-9);
  });
  const z = m.zones[3];
  const t = z.hits[0].time;
  assert.equal(zoneState(m, z, t - 0.01).pulse, 0);
  assert.ok(zoneState(m, z, t + 0.01).pulse > 0.7);
});

test('steelpans : sans billes, la mailloche touche la zone à l\'instant de la note', () => {
  const m = buildSteelpans(tune(5));
  const z = m.zones[1];
  const t = z.hits[0].time;
  assert.ok(malletAngle(m, z, t) < 1e-6);
  assert.ok(malletAngle(m, z, t - 0.1) > 0.1);
});

test('steelpans : placés dans l\'ensemble, dans les deux styles', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ steelpan: tune(10, 1), balls: tune(20, 0).map((n) => ({ ...n, midi: n.midi + 20 })) }, [], [], { style });
    const s = e.instruments.find((i) => i.kind === 'steelpan');
    assert.ok(s);
    assert.equal(Boolean(s.model.row), style === 'balls');
  }
});
