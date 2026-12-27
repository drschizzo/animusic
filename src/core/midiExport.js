// Écrit le morceau retouché dans un fichier MIDI : tempos et mesures d'origine, notes, contrôleurs.
import * as midiPkg from '@tonejs/midi';
import { TempoMap } from './tempo.js';

const Midi = midiPkg.Midi ?? midiPkg.default?.Midi;

/**
 * @param song { name, tracks, timing } (voir parseMidi) ; les pistes supprimées ou masquées n'y sont pas
 * @returns Uint8Array
 */
export function writeMidi(song) {
  const midi = new Midi();
  const map = new TempoMap(song.timing);
  midi.header.fromJSON({
    name: song.name ?? '',
    ppq: map.ppq,
    tempos: map.tempos.map(({ ticks, bpm }) => ({ ticks, bpm })),
    timeSignatures: map.signatures.map(({ ticks, timeSignature }) => ({ ticks, timeSignature })),
    keySignatures: song.timing?.keySignatures ?? [],
    meta: [],
  });
  const melodic = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  let used = 0;
  const channels = new Map();
  for (const t of song.tracks) {
    if (t.gone || t.role === 'off' || !t.notes.length) continue;
    const track = midi.addTrack();
    track.name = t.name ?? '';
    if (t.percussion) track.channel = 9;
    else {
      // Quinze canaux mélodiques : au-delà, les pistes de même timbre partagent le leur.
      if (used >= melodic.length && channels.has(t.program)) track.channel = channels.get(t.program);
      else track.channel = melodic[used++ % melodic.length];
      channels.set(t.program, track.channel);
    }
    track.instrument.number = t.program ?? 0;
    for (const n of t.notes) {
      const ticks = Math.max(0, Math.round(map.toTicks(n.time)));
      const end = Math.max(ticks + 1, Math.round(map.toTicks(n.time + n.duration)));
      track.addNote({ midi: n.midi, ticks, durationTicks: end - ticks, velocity: Math.min(1, Math.max(1 / 127, n.velocity * Math.min(1, t.gain ?? 1))) });
    }
    for (const e of t.ccs ?? []) track.addCC({ number: e.number, ticks: Math.max(0, Math.round(map.toTicks(e.time))), value: e.value / 127 });
    for (const e of t.bends ?? []) track.addPitchBend({ ticks: Math.max(0, Math.round(map.toTicks(e.time))), value: e.value });
  }
  return midi.toArray();
}
