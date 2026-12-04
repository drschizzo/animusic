import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKalimba, vOrder, tineAngle, tineState, malletAngle } from '../src/models/kalimba.js';
import { classifyTrack, buildEnsemble } from '../src/core/arranger.js';
import { stationBall } from '../src/models/ballistics.js';

const tune = (n, track = 0) => Array.from({ length: 3 * n }, (_, i) => ({ midi: 60 + (i % n), time: 1 + i * 0.3, duration: 0.2, velocity: 0.8, track }));

test('kalimba : le programme 108 le joue, même dans le grave', () => {
  assert.equal(classifyTrack({ program: 108, notes: tune(6) }), 'kalimba');
  const low = [0, 1, 2, 3].map((i) => ({ midi: 36 + i, time: i, duration: 0.3, velocity: 0.8 }));
  assert.equal(classifyTrack({ program: 108, notes: low }), 'kalimba');
});

test('kalimba : lames en V, la plus grave et la plus longue au centre, chaque place prise une fois', () => {
  for (const n of [1, 2, 5, 8, 17, 30]) {
    const order = vOrder(n);
    assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
    const m = buildKalimba(tune(n));
    const xs = m.tines.map((t) => t.x).sort((a, b) => a - b);
    for (let i = 1; i < n; i++) assert.ok(xs[i] - xs[i - 1] > 2 * m.tines[0].width * 0.9 - 1e-9 && xs[i] - xs[i - 1] >= 0.119);
    for (let i = 1; i < n; i++) assert.ok(m.tines[i].length < m.tines[i - 1].length);
    // Les grandes au milieu : la lame la plus éloignée du centre est parmi les plus courtes.
    const far = [...m.tines].sort((a, b) => Math.abs(b.x) - Math.abs(a.x))[0];
    assert.ok(far.u >= 0.5 || n < 3);
  }
});

test('kalimba : la bille frappe sa lame entre la barre et le bout, à l\'instant de la note ; la lame vibre ensuite', () => {
  const m = buildKalimba(tune(9), { player: 'balls' });
  const p = [0, 0, 0];
  const byX = [...m.tines].sort((a, b) => a.x - b.x);
  m.row.stations.forEach((st, i) => {
    const t = byX[i];
    stationBall(st, 0, p);
    assert.ok(Math.abs(p[0] - t.x) < 1e-9 && p[1] > m.options.barY + 0.05 && p[1] <= t.tip);
    assert.ok(Math.abs(p[2] - m.row.ballRadius) < 1e-9, 'contre la face avant de la lame');
  });
  const t = m.tines[2];
  const h = t.hits[0].time;
  assert.ok(Math.abs(tineAngle(m, t, h)) < 1e-9, 'la lame est au repos à l\'impact');
  assert.ok(tineAngle(m, t, h + 0.02) > 0, 'puis repoussée vers l\'arrière');
  assert.ok(tineState(m, t, h + 0.01).pulse > 0.7);
  assert.ok(Math.abs(tineAngle(m, t, h + 0.25)) < 0.5 * m.options.vibration.amp);
});

test('kalimba : sans billes, la mailloche touche la lame à l\'instant de la note', () => {
  const m = buildKalimba(tune(5));
  const t = m.tines[1];
  assert.ok(malletAngle(m, t, t.hits[0].time) < 1e-6);
  assert.ok(malletAngle(m, t, t.hits[0].time - 0.1) > 0.1);
});

test('kalimba : placé dans l\'ensemble, dans les deux styles', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ kalimba: tune(10, 1), balls: tune(20, 0).map((n) => ({ ...n, midi: n.midi + 12 })) }, [], [], { style });
    const k = e.instruments.find((i) => i.kind === 'kalimba');
    assert.ok(k);
    assert.equal(Boolean(k.model.row), style === 'balls');
  }
});
