import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChoir, voiceClearance, lipAngle, voiceState, vowelOf } from '../src/models/choir.js';
import { classifyTrack, buildEnsemble, groupParts } from '../src/core/arranger.js';

const held = (n, track = 0) => Array.from({ length: n }, (_, i) => ({ midi: 48 + i, time: 1 + (i % 3) * 2, duration: 1.8, velocity: 0.7, track }));

test('chœur : les voix (programmes 52–54) le jouent, même dans le grave ; la voyelle suit le programme', () => {
  for (const p of [52, 53, 54]) assert.equal(classifyTrack({ program: p, notes: held(8) }), 'choir');
  const low = [0, 1, 2, 3].map((i) => ({ midi: 38 + i, time: i * 2, duration: 1.8, velocity: 0.6 }));
  assert.equal(classifyTrack({ program: 52, notes: low }), 'choir');
  assert.equal(classifyTrack({ program: 55, notes: held(8) }), 'pads');
  assert.deepEqual([52, 53, 54].map(vowelOf), ['aah', 'ooh', 'synth']);
});

test('chœur : deux rangs, le second plus haut et en retrait ; les pavillons ne se touchent pas', () => {
  for (const n of [1, 2, 3, 7, 16, 24, 40]) {
    const m = buildChoir(held(n));
    assert.ok(voiceClearance(m) > 0.02, `${n} voix : jeu ${voiceClearance(m)}`);
    for (const v of m.voices) {
      assert.equal(v.rank, v.index % 2);
      // La bouche est devant la gorge, au-dessus du coude.
      assert.ok(v.mouth[1] > v.z && v.mouth[0] > v.h);
      // Le sommier porte toutes les gorges.
      assert.ok(v.z > m.options.chestBack + m.options.throat && v.z < m.options.frontZ + 0.01);
    }
    for (let i = 1; i < m.voices.length; i++) {
      const [a, b] = [m.voices[i - 1], m.voices[i]];
      if (a.rank === 0) assert.ok(b.mouth[0] > a.mouth[0] && b.mouth[1] < a.mouth[1]);
    }
  }
});

test('chœur : la bouche s\'ouvre pour la note, selon la voyelle, et se referme', () => {
  const notes = [{ midi: 60, time: 2, duration: 1.5, velocity: 0.8, track: 0 }, { midi: 64, time: 2, duration: 1.5, velocity: 0.8, track: 0 }];
  const aah = buildChoir(notes);
  const ooh = buildChoir(notes, { vowel: 'ooh' });
  const v = aah.voices[0];
  assert.equal(lipAngle(aah, v, 1), 0);
  assert.ok(lipAngle(aah, v, 1.95) > 0, 'l\'air arrive avant la note');
  assert.ok(Math.abs(lipAngle(aah, v, 2.8) - aah.open) < 1e-6);
  assert.ok(lipAngle(ooh, ooh.voices[0], 2.8) < 0.6 * lipAngle(aah, v, 2.8));
  assert.equal(lipAngle(aah, v, 3.5 + aah.options.release + 0.01), 0);
  assert.ok(voiceState(aah, v, 2.8).level > 0.9);
});

test('chœur : placé dans l\'ensemble, coupelles derrière le sommier dans le style billes', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ choir: held(9, 1), balls: held(30, 0).map((n) => ({ ...n, midi: n.midi + 20, duration: 0.2 })) }, [], [], { style });
    const c = e.instruments.find((i) => i.kind === 'choir');
    assert.ok(c);
    assert.equal(Boolean(c.model.row), style === 'balls');
    if (c.model.row) assert.ok(c.model.row.stations.every((st) => st.hit[2] < c.model.options.chestBack));
  }
});

test('trop de parties : une petite voix tenue (chœur, harmonica) rejoint l\'orgue plutôt que de déborder', () => {
  const line = (n, midi) => Array.from({ length: n }, (_, i) => ({ midi: midi + (i % 5), time: i, duration: 0.9, velocity: 0.7 }));
  const tracks = [
    { role: 'pads', program: 19, notes: line(40, 48) },
    { role: 'choir', program: 52, notes: line(10, 60) },
    { role: 'glass', program: 89, notes: line(12, 55) },
    ...['keys', 'plucked', 'winds', 'laser', 'bass', 'bowed', 'bells'].map((role, i) => ({ role, program: i, notes: line(30, 40 + i) })),
    { role: 'balls', program: 12, notes: line(50, 70) },
  ];
  const parts = groupParts(tracks, { maxParts: 10 });
  assert.equal(parts.length, 10);
  assert.ok(!parts.some((p) => p.kind === 'choir'), 'la plus petite (le chœur) a rejoint une voix tenue');
  assert.ok(parts.find((p) => p.kind === 'pads').tracks.includes(1));
  assert.ok(parts.some((p) => p.kind === 'glass'));
});
