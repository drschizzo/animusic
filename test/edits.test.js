import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMidi } from '../src/core/midi.js';
import { assignRoles, buildEnsemble, groupParts } from '../src/core/arranger.js';
import { captureStage, captureTower, clashes, emptyEdits, footprintsAt, forget, freeSpot, heirs, History, isEmpty, moveBay, openColumn, snap, swapBays } from '../src/core/edits.js';

const load = (name = '05-aquarium') => {
  const b = readFileSync(`public/morceaux/${name}.mid`);
  const s = parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), name);
  assignRoles(s.tracks).forEach((r, i) => (s.tracks[i].role = r));
  return s;
};
const build = (s, options) =>
  buildEnsemble(groupParts(s.tracks), s.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs })), s.tracks.map((t) => t.program ?? -1), { meter: s.meter, ...options });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);

test('scène reprise telle quelle : chacun garde sa place', () => {
  const s = load();
  const a = build(s, { bench: true });
  const b = build(s, { bench: true, edits: { ...emptyEdits(), stage: captureStage(a) } });
  assert.deepEqual(b.instruments.map((i) => i.key), a.instruments.map((i) => i.key));
  a.instruments.forEach((i, k) => {
    near(b.instruments[k].footprint.center[0], i.footprint.center[0]);
    near(b.instruments[k].footprint.center[1], i.footprint.center[1]);
    near(b.instruments[k].riser, i.riser);
  });
  near(a.stageRadius, b.stageRadius);
});

test('instrument déplacé : lui seul bouge ; sans place, il en trouve une libre', () => {
  const s = load();
  const a = build(s, { bench: true });
  const stage = captureStage(a);
  const key = a.instruments[1].key;
  const moved = { ...stage, seats: { ...stage.seats, [key]: [20, 14, 0.5, 2] } };
  const b = build(s, { bench: true, edits: { ...emptyEdits(), stage: moved } });
  const at = (e) => e.instruments.find((i) => i.key === key);
  near(at(b).footprint.center[0], 20);
  near(at(b).riser, 2);
  assert.equal(at(b).footSide, -1);
  assert.ok(b.stageRadius > 20);
  const { [key]: _, ...others } = stage.seats;
  const c = build(s, { bench: true, edits: { ...emptyEdits(), stage: { ...stage, seats: others } } });
  const rects = footprintsAt(c, null);
  assert.deepEqual(clashes(rects.find((r) => r.key === key), rects), []);
});

test('points de passage : la ligne y passe, et le dit quand elle ne peut pas', () => {
  const s = load();
  const a = build(s);
  const line = a.trunks.lines.find((l) => l.arrived && l.maze.length > 5);
  const id = `${a.instruments[line.instrument].key}/${line.kind}`;
  const mid = line.maze.pointAt(line.maze.length / 2);
  // Deux mètres à côté de son tracé, là où le sol est libre.
  const via = [[mid[0] + 1.5, mid[2] + 1.5]];
  const b = build(s, { edits: { ...emptyEdits(), stage: captureStage(a), vias: { [id]: via } } });
  const l = b.trunks.lines.find((q) => `${b.instruments[q.instrument].key}/${q.kind}` === id);
  assert.ok(l.via);
  const d = Math.min(...l.maze.points.map((p) => Math.hypot(p[0] - via[0][0], p[2] - via[0][1])));
  assert.equal(l.missed.length === 0, d < 0.9, `à ${d.toFixed(2)} m, manqué : ${l.missed}`);
});

test('machine unique : composition reprise, échange de deux étages, colonne ouverte', () => {
  const s = load();
  const a = build(s, { presentation: 'machine' });
  const tower = captureTower(a);
  const keys = [...tower.heart, ...tower.left.flat(), ...tower.right.flat()];
  assert.equal(new Set(keys).size, a.instruments.filter((i) => i.kind !== 'drums').length);
  const same = build(s, { presentation: 'machine', edits: { ...emptyEdits(), tower } });
  assert.deepEqual(captureTower(same), tower);
  const [p, q] = [tower.left[0][0], tower.right[0][0]];
  const swapped = build(s, { presentation: 'machine', edits: { ...emptyEdits(), tower: swapBays(tower, p, q) } });
  assert.equal(captureTower(swapped).left[0][0], q);
  assert.equal(captureTower(swapped).right[0][0], p);
  const wide = build(s, { presentation: 'machine', edits: { ...emptyEdits(), tower: openColumn(tower, p, 1) } });
  assert.deepEqual(captureTower(wide).right.at(-1), [p]);
  assert.ok(wide.tower.lanes.every((l) => l.feed.points.flat().every(Number.isFinite)));
});

test('machine unique : obstacle, hauteur du saut et points de passage d’une voie', () => {
  const s = load();
  const a = build(s, { presentation: 'machine' });
  const lane = a.tower.lanes.filter((l) => a.instruments[l.instrument].kind !== 'drums' && a.tower.columns[l.column]?.ring >= 0).sort((p, q) => q.feed.points[0][1] - p.feed.points[0][1])[0];
  const key = a.instruments[lane.instrument].key;
  const spots = {};
  for (const run of ['lacets', 'ricochets', 'chutes', 'toboggan']) {
    const b = build(s, { presentation: 'machine', edits: { ...emptyEdits(), lanes: { [key]: { run } } } });
    const l = b.tower.lanes.find((q) => b.instruments[q.instrument].key === key);
    assert.ok(l.feed.points.flat().every(Number.isFinite), run);
    spots[run] = l.feed.points.length + l.feed.length;
  }
  assert.ok(new Set(Object.values(spots)).size > 1, 'les obstacles se ressemblent');
  const c = a.tower.columns[lane.column];
  const y = lane.feed.points.map((p) => p[1]);
  const via = [[lane.side * (c.shaft0 + 0.9), (Math.max(...y) + a.instruments[lane.instrument].riser) / 2]];
  const b = build(s, { presentation: 'machine', edits: { ...emptyEdits(), lanes: { [key]: { via } } } });
  const l = b.tower.lanes.find((q) => b.instruments[q.instrument].key === key);
  assert.ok(Math.min(...l.feed.points.map((p) => Math.hypot(p[0] - via[0][0], p[1] - via[0][1]))) < 0.3);
});

test('outils de placement', () => {
  const r = (key, x, z, yaw = 0) => ({ key, center: [x, z], yaw, halfW: 2, halfD: 1 });
  const others = [r('a', 0, 0), r('b', 6, 0)];
  assert.deepEqual(clashes(r('c', 1, 0), others), ['a']);
  const spot = freeSpot(r('c', 0, 0), others);
  assert.deepEqual(clashes(spot, others), []);
  const s = snap(r('c', 0.2, 3.1, 0.02), others);
  near(s.center[0], 0);
  assert.equal(s.yaw, 0);
  assert.ok(s.guides.length);
  assert.equal(heirs(['1+2'], ['2']).get('2'), '1+2');
  assert.equal(heirs(['1+2'], ['2', '1+2']).get('2'), undefined);
  // Une piste qui prend son propre instrument laisse la place au reste du groupe.
  assert.deepEqual([...heirs(['4+5+6'], ['4', '5+6'])], [['5+6', '4+5+6']]);
  const e = { ...emptyEdits(), vias: { '1/feed': [[0, 0]], '2/feed': [[1, 1]] } };
  assert.deepEqual(Object.keys(forget(e, '1').vias), ['2/feed']);
  assert.ok(isEmpty(emptyEdits()) && !isEmpty(e));
  assert.deepEqual(moveBay({ heart: ['h'], left: [['a']], right: [['b']] }, 'a', 'b'), { heart: ['h'], left: [], right: [['b', 'a']] });
});

test('historique : annuler, rétablir, gestes regroupés', () => {
  const h = new History(0);
  h.push(1, { now: 0 });
  h.push(2, { tag: 'x', now: 1000 });
  h.push(3, { tag: 'x', now: 1200 });
  assert.equal(h.undo(), 1);
  assert.equal(h.undo(), 0);
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), 1);
  assert.equal(h.redo(), 3);
});

test('orchestre : un instrument élargi par ses nouvelles notes s’écarte, sans chevaucher personne', () => {
  const s = load();
  const scene = (tracks, edits) => build({ ...s, tracks }, { bench: true, edits });
  const before = scene(s.tracks);
  const stage = captureStage(before);
  const i = s.tracks.findIndex((t) => t.role === 'winds');
  const more = Array.from({ length: 30 }, (_, k) => ({ midi: 45 + k, time: 130 + k * 0.3, duration: 0.2, velocity: 0.7 }));
  const after = scene(s.tracks.map((t, k) => (k === i ? { ...t, notes: [...t.notes, ...more] } : t)), { ...emptyEdits(), stage });
  const wide = after.instruments.find((q) => q.tracks.includes(i));
  const rects = footprintsAt(after, captureStage(after));
  const mine = rects.find((r) => r.key === wide.key);
  assert.ok(wide.footprint.halfW > before.instruments.find((q) => q.key === wide.key).footprint.halfW + 0.3);
  assert.deepEqual(clashes(mine, rects, 0), []);
  for (const q of after.instruments) if (q.key !== wide.key) assert.ok(Math.hypot(q.footprint.center[0] - stage.seats[q.key][0], q.footprint.center[1] - stage.seats[q.key][1]) < 0.01, `${q.key} n’a pas bougé`);
});
