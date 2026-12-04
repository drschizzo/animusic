import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTesla, coilState, arcPath } from '../src/models/tesla.js';
import { classifyTrack, buildEnsemble } from '../src/core/arranger.js';

const held = (n, track = 0) => Array.from({ length: n }, (_, i) => ({ midi: 48 + i, time: 1 + (i % 3) * 2, duration: 1.5, velocity: 0.7, track }));

test('bobines Tesla : les effets de synthé (96–103, sauf le cristal) les jouent, même dans le grave', () => {
  for (const p of [96, 99, 103]) assert.equal(classifyTrack({ program: p, notes: held(8) }), 'tesla');
  assert.equal(classifyTrack({ program: 98, notes: held(8) }), 'bells');
  const low = [0, 1, 2, 3].map((i) => ({ midi: 36 + i, time: i * 2, duration: 1.8, velocity: 0.6 }));
  assert.equal(classifyTrack({ program: 101, notes: low }), 'tesla');
});

test('bobines Tesla : grave à gauche et plus grand ; les tores ne se touchent pas ; la barre de terre au-dessus de toutes', () => {
  for (const n of [1, 2, 6, 16, 30, 50]) {
    const m = buildTesla(held(n));
    for (let i = 1; i < m.coils.length; i++) {
      const [a, b] = [m.coils[i - 1], m.coils[i]];
      assert.ok(b.x > a.x && b.h < a.h);
      assert.ok(b.x - a.x > a.torus[0] + a.torus[1] + b.torus[0] + b.torus[1] + 0.03, `${n} bobines : tores trop proches`);
    }
    for (const c of m.coils) assert.ok(m.groundY - c.tip[0] >= m.options.arcMin - 1e-9);
  }
});

test('bobines Tesla : l\'arc dure autant que la note, de la pointe à la barre, sans quitter sa colonne', () => {
  const m = buildTesla(held(6));
  const c = m.coils[2];
  const [n0] = c.notes;
  assert.equal(coilState(m, c, n0.start - 0.2).level, 0);
  assert.ok(coilState(m, c, n0.start + 0.05).level > 0.5);
  assert.equal(coilState(m, c, n0.end + m.options.release + 0.01).level, 0);
  for (const t of [1.01, 1.4, 2.2]) {
    const path = arcPath(m, c, t);
    assert.ok(Math.abs(path[0][0] - c.x) < 1e-12 && path[0][1] === c.tip[0] && Math.abs(path[0][2]) < 1e-12);
    assert.ok(Math.abs(path[path.length - 1][1] - (m.groundY - m.options.barR)) < 1e-9);
    for (const p of path) assert.ok(Math.abs(p[0] - c.x) < m.spacing / 2 - 0.02 && Math.abs(p[2]) < m.spacing / 2);
  }
  // Même instant, même éclair ; un trentième de seconde plus tard, un autre.
  assert.deepEqual(arcPath(m, c, 1.4), arcPath(m, c, 1.4));
  assert.notDeepEqual(arcPath(m, c, 1.4), arcPath(m, c, 1.44));
});

test('bobines Tesla : placées dans l\'ensemble, coupelles derrière le banc avec les billes', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ tesla: held(8, 1), balls: held(30, 0).map((n) => ({ ...n, midi: n.midi + 20, duration: 0.2 })) }, [], [], { style });
    const c = e.instruments.find((i) => i.kind === 'tesla');
    assert.ok(c);
    assert.equal(Boolean(c.model.row), style === 'balls');
    if (c.model.row) assert.ok(c.model.row.stations.every((st) => st.hit[2] < c.model.options.benchBack));
  }
});
