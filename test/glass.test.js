import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGlassHarmonica, nestClearance, fingerPose, leverLift, glassState, DRIVE } from '../src/models/glass.js';
import { classifyTrack, buildEnsemble } from '../src/core/arranger.js';

const chord = (n, track = 0) => Array.from({ length: n }, (_, i) => ({ midi: 40 + i, time: 1 + (i % 4) * 2, duration: 1.6, velocity: 0.7, track }));

test('harmonica de verre : les nappes de synthé (programmes 88–95) le jouent, même dans le grave', () => {
  const long = chord(8);
  for (const p of [88, 91, 95]) assert.equal(classifyTrack({ program: p, notes: long }), 'glass');
  const low = [0, 1, 2, 3].map((i) => ({ midi: 36 + i, time: i * 2, duration: 1.8, velocity: 0.6 }));
  assert.equal(classifyTrack({ program: 89, notes: low }), 'glass');
  assert.equal(classifyTrack({ program: 87, notes: long }), 'laser');
  assert.equal(classifyTrack({ program: 96, notes: long }), 'tesla');
});

test('harmonica de verre : bols emboîtés sans se toucher, grave à gauche, centré', () => {
  for (const n of [1, 2, 7, 24, 48, 70]) {
    const m = buildGlassHarmonica(chord(n));
    assert.ok(nestClearance(m) > 0.01, `${n} bols : jeu ${nestClearance(m)}`);
    for (let i = 1; i < m.bowls.length; i++) {
      assert.ok(m.bowls[i].r < m.bowls[i - 1].r && m.bowls[i].x > m.bowls[i - 1].x);
      // Chaque bol est logé dans le précédent : sa lèvre dépasse, son fond est à l'intérieur.
      assert.ok(m.bowls[i].x - m.bowls[i].depth < m.bowls[i - 1].x);
    }
    assert.ok(Math.abs(m.axis.x0 - DRIVE + m.axis.x1) < 1e-9, 'centré en x, entraînement compris');
    assert.ok(Math.abs(m.width - (m.axis.x1 - m.axis.x0 + DRIVE)) < 1e-9);
  }
});

test('harmonica de verre : le feutre se pose sur la lèvre, sans jamais traverser le verre', () => {
  const m = buildGlassHarmonica(chord(12));
  const travel = m.options.travel;
  for (const b of m.bowls) {
    const rest = fingerPose(m, b, 0);
    assert.ok(rest.angle > 0 && rest.press === 0, 'relevé au repos');
    // Garde au repos : près d'un centimètre entre le feutre et le verre.
    assert.ok(rest.angle * Math.abs(b.hand[1] - m.pivotZ) > 0.009);
    assert.ok(Math.abs(fingerPose(m, b, -0.9 * travel).angle) < 1e-9, 'contact aux neuf dixièmes de la course');
    // Au-delà (rebond du poussoir), le feutre s'écrase d'un peu, jamais de toute son épaisseur.
    const deep = fingerPose(m, b, -1.15 * travel);
    assert.ok(deep.press > 0 && deep.press < 0.3 * m.options.felt);
  }
});

test('harmonica de verre : sans billes le doigt descend avant la note ; avec, la bille le pose', () => {
  const notes = [{ midi: 60, time: 2, duration: 1.5, velocity: 0.8, track: 0 }, { midi: 64, time: 2, duration: 1.5, velocity: 0.8, track: 0 }];
  const m = buildGlassHarmonica(notes);
  assert.ok(leverLift(m, 0, 2) < -0.99 * m.options.travel);
  assert.ok(Math.abs(leverLift(m, 0, 1)) < 1e-12);
  assert.ok(glassState(m, m.bowls[0], 2.5).level > 0.9);
  assert.ok(glassState(m, m.bowls[0], 3.5 + m.options.release + 0.01).level === 0);
  const b = buildGlassHarmonica(notes, { player: 'balls' });
  assert.equal(b.row.stations.length, 2);
  assert.ok(Math.abs(leverLift(b, 0, 1.9)) < 1e-12);
  assert.ok(fingerPose(b, b.bowls[0], leverLift(b, 0, 2.6)).angle <= 1e-9, 'feutre posé pendant la note');
  assert.ok(fingerPose(b, b.bowls[0], leverLift(b, 0, 4)).angle > 0, 'relevé après');
  // Les coupelles sont derrière l'instrument (il est bas : elles le cacheraient), derrière les vergettes.
  assert.equal(b.row.sign, -1);
  assert.ok(b.row.stations[0].hit[2] < b.tailZ - 0.2 && b.tailZ < -b.options.rLow);
});

test('harmonica de verre : placé dans l\'ensemble, dans les deux styles', () => {
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble({ glass: chord(10, 1), balls: chord(30, 0).map((n) => ({ ...n, midi: n.midi + 20, duration: 0.2 })) }, [], [], { style });
    const g = e.instruments.find((i) => i.kind === 'glass');
    assert.ok(g && g.footprint.halfW * 2 >= g.model.width);
    assert.equal(Boolean(g.model.row), style === 'balls');
  }
});
