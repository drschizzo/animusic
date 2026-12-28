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
  const written = song.tracks.filter((t) => !t.gone && t.role !== 'off' && t.notes.length);
  const channelOf = shareChannels(written.filter((t) => !t.percussion));
  for (const t of written) {
    const track = midi.addTrack();
    track.name = t.name ?? '';
    track.channel = t.percussion ? 9 : channelOf.get(t);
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

/**
 * Canal de chaque piste mélodique. Un fichier MIDI n'en a que quinze, et volume, pédale et bends valent pour tout
 * le canal : quand ils manquent, les pistes de même timbre et de mêmes réglages partagent d'abord le leur.
 */
function shareChannels(tracks) {
  const melodic = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  const settings = (t) => JSON.stringify([t.program ?? 0, t.ccs ?? [], t.bends ?? []]);
  const out = new Map();
  const taken = new Map(); // réglages → canal
  const sounds = new Map(); // timbre → canal
  tracks.forEach((t, i) => {
    const key = tracks.length > melodic.length ? settings(t) : i;
    // Encore trop de réglages différents : à défaut, le canal d'une piste de même timbre.
    if (!taken.has(key)) taken.set(key, taken.size >= melodic.length && sounds.has(t.program) ? sounds.get(t.program) : melodic[taken.size % melodic.length]);
    out.set(t, taken.get(key));
    sounds.set(t.program, taken.get(key));
  });
  return out;
}
