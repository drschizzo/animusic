import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDrumKit, pieceForNote, hitPulse, PIECES } from '../src/models/drums.js';

// Une note de chaque élément, plus une série rapide de charleston.
const notes = [36, 38, 42, 41, 45, 48, 49, 51, 56].map((midi, i) => ({
  midi,
  time: 1 + i * 0.5,
  velocity: 0.8,
  track: 0,
}));
for (let i = 0; i < 16; i++) notes.push({ midi: 42, time: 6 + i * 0.1, velocity: 0.6, track: 0 });


test('mapping General MIDI', () => {
  assert.equal(pieceForNote(36), 'kick');
  assert.equal(pieceForNote(38), 'snare');
  assert.equal(pieceForNote(46), 'hihat');
  assert.equal(pieceForNote(49), 'crash');
  assert.equal(pieceForNote(80), 'perc');
});

test('un élément par type utilisé, et seulement ceux-là', () => {
  const kit = buildDrumKit(notes);
  assert.deepEqual(kit.pieces.map((p) => p.name).sort(), Object.keys(PIECES).sort());
  const small = buildDrumKit([{ midi: 38, time: 1, velocity: 1, track: 0 }]);
  assert.deepEqual(small.pieces.map((p) => p.name), ['snare']);
});

test('éclat maximal à l\'impact', () => {
  const kit = buildDrumKit(notes);
  const kick = kit.pieces.find((p) => p.name === 'kick');
  assert.equal(hitPulse(kit, kick, 0.5).pulse, 0);
  assert.ok(Math.abs(hitPulse(kit, kick, 1).pulse - 0.8) < 1e-9);
});
