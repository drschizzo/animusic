import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeMidi } from 'midi-file';
import { parseMidi } from '../src/core/midi.js';

const parse = (tracks) => parseMidi(new Uint8Array(writeMidi({ header: { format: 1, numTracks: tracks.length, ticksPerBeat: 480 }, tracks: tracks.map((t) => [...t, { deltaTime: 0, type: 'endOfTrack' }]) })).buffer);
const cc = (deltaTime, channel, controllerType, value) => ({ deltaTime, type: 'controller', channel, controllerType, value });
const program = (channel, programNumber) => ({ deltaTime: 0, type: 'programChange', channel, programNumber });
const note = (channel, noteNumber) => [
  { deltaTime: 0, type: 'noteOn', channel, noteNumber, velocity: 80 },
  { deltaTime: 480, type: 'noteOff', channel, noteNumber, velocity: 0 },
];
const volumes = (t) => t.ccs.filter((e) => e.number === 7).map((e) => e.value);

test('le volume vaut pour tout le canal, même quand l’instrument change', () => {
  // Doux en cordes, fort en pizzicato, puis retour aux cordes : elles doivent rester fortes.
  const { tracks } = parse([[program(0, 48), cc(0, 0, 7, 40), ...note(0, 60), program(0, 45), cc(0, 0, 7, 110), ...note(0, 62), program(0, 48), ...note(0, 64)]]);
  assert.deepEqual(tracks.map((t) => t.program), [48, 45]);
  for (const t of tracks) assert.deepEqual(volumes(t), [40, 110]);
});

test('un volume envoyé avant le choix de l’instrument, ou par une piste sans note, n’est pas perdu', () => {
  const { tracks } = parse([[cc(0, 1, 7, 50)], [cc(0, 0, 7, 70), program(0, 48), ...note(0, 60)], [program(1, 40), ...note(1, 72)]]);
  assert.deepEqual(tracks.map((t) => [t.program, ...volumes(t)]), [[48, 70], [40, 50]]);
});
