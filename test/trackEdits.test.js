import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMidi } from '../src/core/midi.js';
import { TempoMap } from '../src/core/tempo.js';
import { writeMidi } from '../src/core/midiExport.js';
import { assignRoles, buildEnsemble, groupParts } from '../src/core/arranger.js';
import { addTrack, castInstrument, duplicateTracks, extractNotes, giveInstrument, middlePitch, packTracks, pinTracks, removeTracks, sameStage, setNotes, transposeNotes, unpackTracks, withOrigin } from '../src/core/trackEdits.js';

const read = (p) => {
  const b = readFileSync(p);
  return parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'x');
};
const load = () => {
  const s = read('public/morceaux/05-aquarium.mid');
  assignRoles(s.tracks).forEach((r, i) => (s.tracks[i].role = r));
  s.tracks = withOrigin(s.tracks);
  return s;
};

test('carte des tempos : aller et retour, y compris dans un ralenti', () => {
  const s = load();
  const map = new TempoMap(s.timing);
  for (const ticks of [0, 1000, 52500, 53400, 54630, 57000]) assert.ok(Math.abs(map.toTicks(map.toSeconds(ticks)) - ticks) < 1e-6);
  const beats = map.beats(0, 20);
  assert.equal(beats[0].bar, 1);
  assert.equal(beats.filter((b) => b.bar)[1].bar, 2);
  assert.ok(Math.abs(map.snap(0.41, 1) - 0.8) < 1e-9);
});

test('export MIDI : relu, le morceau est le même', () => {
  const s = load();
  const bytes = writeMidi(s);
  const r = parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 'y');
  assert.equal(r.tracks.length, s.tracks.length);
  assert.equal(r.timing.tempos.length, s.timing.tempos.length);
  s.tracks.forEach((t, i) => {
    assert.equal(r.tracks[i].notes.length, t.notes.length);
    assert.equal(r.tracks[i].program, t.program);
    t.notes.forEach((n, k) => assert.ok(Math.abs(r.tracks[i].notes[k].time - n.time) < 0.005));
    assert.equal(r.tracks[i].ccs.length, t.ccs.length);
  });
});

test('pistes : ajouter, doubler, extraire, retirer sans déranger les rangs', () => {
  const s = load();
  const i = s.tracks.findIndex((t) => t.role !== 'drums' && t.notes.length > 50);
  const n = groupParts(s.tracks).length;
  const d = duplicateTracks(s.tracks, [i]);
  assert.equal(groupParts(d.tracks).length, n + 1);
  const m = middlePitch(s.tracks[i].notes);
  const x = extractNotes(s.tracks, i, (q) => q.midi >= m);
  assert.equal(x.tracks[i].notes.length + x.tracks[x.index].notes.length, s.tracks[i].notes.length);
  assert.ok(Math.min(...x.tracks[x.index].notes.map((q) => q.midi)) >= m);
  assert.equal(extractNotes(s.tracks, i, () => true), null);
  const gone = removeTracks(x.tracks, [i]);
  assert.equal(gone.length, x.tracks.length);
  assert.ok(!groupParts(gone).some((p) => p.tracks.includes(i)));
  assert.equal(groupParts(addTrack(s.tracks).tracks).length, n, 'une piste vide n’a pas encore d’instrument');
  const shared = giveInstrument(d.tracks, [i, d.added[0]], 'kalimba');
  assert.deepEqual(groupParts(shared).find((p) => p.kind === 'kalimba').tracks, [i, d.added[0]]);
  assert.ok(sameStage(s.tracks, s.tracks.map((t) => ({ ...t, name: 'z', gain: 0.5 }))));
  assert.ok(!sameStage(s.tracks, gone));
  assert.deepEqual(transposeNotes([{ midi: 105 }, { midi: 60 }], 7).map((q) => q.midi), [100, 67]);
});

test('nouvel instrument : en plus, à la place, ou sur une piste vide', () => {
  const s = load();
  const list = s.tracks.map((t, i) => i).filter((i) => s.tracks[i].role !== 'drums' && s.tracks[i].notes.length).slice(0, 2);
  const n = s.tracks.length;
  const plays = (tracks) => groupParts(tracks).find((p) => p.kind === 'kalimba')?.tracks;
  const both = castInstrument(s.tracks, { role: 'kalimba', list, program: 108, name: 'Kalimba' });
  assert.deepEqual(plays(both.tracks), [n, n + 1]);
  assert.ok(list.every((i) => both.tracks[i] === s.tracks[i]), 'ceux qui jouaient continuent');
  assert.equal(both.tracks[both.index].program, 108);
  const taken = castInstrument(s.tracks, { role: 'kalimba', list, both: false });
  assert.deepEqual(plays(taken.tracks), list);
  assert.equal(taken.tracks.length, n);
  assert.equal(taken.tracks[list[0]].program, s.tracks[list[0]].program, 'le son de la piste est gardé');
  const empty = castInstrument(s.tracks, { role: 'kalimba', program: 108 });
  assert.equal(plays(empty.tracks), undefined);
  assert.deepEqual(plays(setNotes(empty.tracks, empty.index, [{ midi: 60, time: 0, duration: 1, velocity: 0.8 }])), [n]);
});

test('sauvegarde : seul ce qui change est gardé, et tout revient', () => {
  const s = load();
  const i = s.tracks.findIndex((t) => t.notes.length > 50);
  const { tracks } = duplicateTracks(setNotes(s.tracks, i, s.tracks[i].notes.slice(0, 7)), [0]);
  const packed = JSON.parse(JSON.stringify(packTracks(tracks, s.tracks)));
  assert.equal(packed.filter((t) => t.notes).length, i === 0 ? 2 : 1);
  const back = unpackTracks(packed, s.tracks);
  assert.equal(back.length, tracks.length);
  back.forEach((t, k) => {
    assert.equal(t.notes.length, tracks[k].notes.length);
    assert.equal(t.role, tracks[k].role);
    assert.equal(t.apart, tracks[k].apart);
    assert.equal(t.ccs, tracks[k].ccs);
  });
  assert.equal(unpackTracks([{}], s.tracks), s.tracks);
});

test('retoucher une piste ne regroupe pas les autres instruments', () => {
  for (const [file, presentation] of [['05-aquarium', 'machine'], ['05-aquarium', 'orchestra'], ['12-danse-des-mirlitons', 'machine'], ['02-fee-dragee', 'machine']]) {
    const s = read(`public/morceaux/${file}.mid`);
    assignRoles(s.tracks).forEach((r, i) => (s.tracks[i].role = r));
    const tracks = withOrigin(s.tracks);
    const scene = (list) => {
      const own = list.some((t) => t.apart) ? { maxParts: 24 } : {};
      return buildEnsemble(groupParts(list, own), list.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs })), list.map((t) => t.program ?? -1), { meter: s.meter, presentation, bench: presentation !== 'machine' });
    };
    const names = (e) => e.instruments.map((i) => `${i.key} ${i.kind}`).sort();
    const before = scene(tracks);
    assert.deepEqual(names(scene(pinTracks(tracks, before.instruments))), names(before), `${file} : figer ne change rien`);
    const ins = before.instruments.find((i) => i.kind !== 'drums' && i.tracks.length === 1 && !i.voices && new Set(tracks[i.tracks[0]].notes.map((n) => n.midi)).size > 4);
    const [i] = ins.tracks;
    const cut = extractNotes(tracks, i, (n) => n.midi >= middlePitch(tracks[i].notes));
    const after = scene(pinTracks(giveInstrument(cut.tracks, [cut.index], ins.kind), before.instruments));
    assert.deepEqual(names(after), [...names(before), `${cut.index} ${ins.kind}`].sort(), `${file} : un de plus, les autres intacts`);
  }
});

test('export MIDI : au-delà de quinze pistes, celles qui partagent un canal ont les mêmes réglages', () => {
  const note = [{ midi: 60, time: 0, duration: 1, velocity: 0.5 }];
  const cc = (value) => [{ time: 0, number: 7, value }];
  const volumes = [...Array(14).fill(0).map((_, i) => 40 + i), 90, 90, 90, 40];
  const tracks = volumes.map((v, i) => ({ name: `p${i}`, program: 48, percussion: false, notes: note, ccs: cc(v), bends: [] }));
  const bytes = writeMidi({ ...load(), tracks });
  const back = parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 'x');
  assert.deepEqual(back.tracks.map((t) => t.ccs.find((e) => e.number === 7).value), volumes);
});
