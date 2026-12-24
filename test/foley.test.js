import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFoley, effectOf, EFFECTS, boxState, playedTime, devicePose } from '../src/models/foley.js';
import { classifyTrack, buildEnsemble } from '../src/core/arranger.js';

const fx = (n, track = 0) => Array.from({ length: 2 * n }, (_, i) => ({ midi: 60 + (i % n), time: 1 + i * 0.7, duration: 0.5, velocity: 0.8, track }));

test('cabinet de bruitage : les bruitages (120–127) le jouent, une machine par programme', () => {
  for (const p of [120, 123, 127]) assert.equal(classifyTrack({ program: p, notes: fx(3) }), 'foley');
  assert.equal(classifyTrack({ program: 119, notes: fx(3) }), 'marimba');
  assert.deepEqual([120, 121, 122, 123, 124, 125, 126, 127].map(effectOf), EFFECTS);
});

test('cabinet de bruitage : la machine ne bouge que pendant les notes, et la même image au même instant', () => {
  for (const effect of EFFECTS) {
    const m = buildFoley(fx(3), { effect });
    const b = m.boxes[0];
    const [n0, n1] = b.notes;
    assert.equal(playedTime(b, n0.start), 0);
    assert.ok(Math.abs(playedTime(b, n1.start) - (n0.end - n0.start)) < 1e-9);
    // Entre deux notes (après l'extinction), la machine est immobile.
    const quiet = n0.end + m.options.release + 0.01;
    if (quiet < n1.start - m.options.anticipation) {
      assert.equal(boxState(m, b, quiet).level, 0);
      const a = JSON.stringify(devicePose(m, b, quiet));
      if (effect !== 'slapstick') assert.equal(JSON.stringify(devicePose(m, b, quiet + 0.05)), a, effect);
    }
    assert.deepEqual(devicePose(m, b, n0.start + 0.2), devicePose(m, b, n0.start + 0.2));
  }
});

test('cabinet de bruitage : la planche à claquer tombe au début de la note', () => {
  const m = buildFoley(fx(2), { effect: 'slapstick' });
  const b = m.boxes[0];
  const t = b.notes[0].start;
  assert.ok(devicePose(m, b, t - 0.01).open > 0.5);
  assert.equal(devicePose(m, b, t + 0.1).open, 0);
  assert.ok(devicePose(m, b, t + 1).open > 0.5);
});

test('cabinet de bruitage : placé dans l\'ensemble, coupelles derrière le meuble avec les billes', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ foley: fx(4, 1), balls: fx(20, 0).map((n) => ({ ...n, midi: n.midi + 12, duration: 0.2 })) }, [], [], { style });
    const f = e.instruments.find((i) => i.kind === 'foley');
    assert.ok(f);
    assert.equal(Boolean(f.model.row), style === 'balls');
    if (f.model.row) assert.equal(f.model.row.sign, -1);
  }
});
