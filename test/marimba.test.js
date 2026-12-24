import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMarimba, barDip, barState, malletAngle } from '../src/models/marimba.js';
import { classifyTrack, buildEnsemble } from '../src/core/arranger.js';
import { stationBall } from '../src/models/ballistics.js';

const tune = (n, lo = 55) => Array.from({ length: 3 * n }, (_, i) => ({ midi: lo + (i % n), time: 1 + i * 0.3, duration: 0.2, velocity: 0.8, track: 0 }));

test('marimba : les lames accordées en bois la jouent, à l’échelle des autres instruments', () => {
  for (const p of [12, 13, 15]) assert.equal(classifyTrack({ program: p, notes: tune(8) }), 'marimba');
  for (const n of [1, 8, 20, 40, 61]) {
    const m = buildMarimba(tune(n, 36));
    assert.ok(m.width > 1.5 && m.width < 5, `${n} : ${m.width}`);
  }
});

test('marimba : grave à gauche, lames plus courtes vers l’aigu, aucune ne touche sa voisine', () => {
  const m = buildMarimba(tune(40, 36));
  for (const sharp of [false, true]) {
    const rank = m.bars.filter((b) => b.sharp === sharp);
    for (let i = 1; i < rank.length; i++) {
      assert.ok(rank[i].x - rank[i - 1].x > (rank[i].width + rank[i - 1].width) / 2);
      assert.ok(rank[i].length < rank[i - 1].length);
    }
  }
});

test('marimba : la bille touche le dessus de la lame à l’instant de la note', () => {
  const m = buildMarimba(tune(13), { player: 'balls' });
  const p = [0, 0, 0];
  assert.equal(m.row.stations.length, 13);
  for (const st of m.row.stations) {
    stationBall(st, 0, p);
    const bar = m.bars.find((b) => Math.abs(b.x - p[0]) < 1e-6);
    assert.ok(bar, 'une lame sous la bille');
    assert.ok(Math.abs(p[1] - m.row.ballRadius - bar.top) < 1e-6);
    assert.ok(Math.abs(p[2] - bar.z) < bar.length / 2);
  }
});

test('marimba : la mailloche touche à la note, la lame s’éclaire et s’enfonce', () => {
  const m = buildMarimba(tune(5));
  const b = m.bars.find((x) => x.hits.length);
  const t = b.hits[0].time;
  assert.ok(Math.abs(malletAngle(m, b, t)) < 1e-6 && malletAngle(m, b, t - 0.1) > 0.1);
  assert.equal(barState(m, b, t - 0.01).pulse, 0);
  assert.ok(barState(m, b, t + 0.01).pulse > 0.7);
  assert.ok(Math.abs(barDip(m, b, t + 0.02)) > 0);
});

test('marimba : placée dans l’ensemble, dans les deux styles', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ marimba: tune(12) }, [], [], { style });
    assert.equal(Boolean(e.instruments.find((i) => i.kind === 'marimba').model.row), style === 'balls');
  }
});
