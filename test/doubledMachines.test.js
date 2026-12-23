import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doubling, doubledGroups } from '../src/core/doublings.js';
import { buildWindTower, TOWER } from '../src/models/windTower.js';
import { buildStringTower } from '../src/models/stringTower.js';
import { buildDoubleLaser } from '../src/models/laser.js';
import { stationBall } from '../src/models/ballistics.js';
import { buildEnsemble, groupParts } from '../src/core/arranger.js';

const LINE = [0, 3, 5, 7, 5, 3, 10, 12];
const line = (base, track, { n = 40, late = 0, t0 = 1 } = {}) => Array.from({ length: n }, (_, i) => ({ midi: base + LINE[i % LINE.length], time: t0 + i * 0.6 + late, duration: 0.4, velocity: 0.8, track }));

test('doublures : même instant, même note à l\'octave près', () => {
  assert.deepEqual(doubling(line(60, 0), line(48, 1)), { share: 1, gap: -12 });
  assert.equal(doubling(line(60, 0), line(60, 1, { late: 0.1 })).share, 0, 'un canon n\'est pas une doublure');
  assert.equal(doubling(line(60, 0), line(64, 1)).share, 0, 'des tierces non plus');
});

test('groupes : la partie la plus fournie mène, du grave à l\'aigu ; les autres restent seules', () => {
  const part = (notes, kind = 'winds') => ({ kind, notes, tracks: [notes[0].track] });
  const solo = line(41, 0, { n: 20, t0: 30 }).map((n, i) => ({ ...n, midi: 36 + LINE[i % 8] }));
  const bari = part([...line(36, 0), ...solo]);
  const [alto, trumpet, other, strings] = [part(line(48, 1)), part(line(60, 2)), part(line(61, 3)), part(line(60, 4), 'bowed')];
  const groups = doubledGroups([trumpet, other, bari, strings, alto], (p) => p.kind === 'winds');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].map((g) => g.part), [bari, alto, trumpet]);
  assert.deepEqual(groups[0].map((g) => g.gap), [0, 12, 24]);
  assert.deepEqual(doubledGroups([part(line(60, 0, { n: 8 })), part(line(48, 1, { n: 8 }))]), [], 'trop peu de notes pour en juger');
});

for (const styles of [['reed', 'reed', 'brass', 'brass'], ['reed', 'flute', 'flute']])
  test(`tour ${styles.join(', ')} : colonnes communes, volée simultanée, aucune bille dans une tablette`, () => {
    const voices = styles.map((style, k) => ({ notes: line(36 + 12 * k, k), gap: 12 * k, style }));
    const m = buildWindTower(voices);
    assert.equal(m.tiers.length, styles.length);
    // Une même note : même colonne à tous les étages, frappée au même instant.
    const first = m.row.shots.filter((s) => s.time === 1);
    assert.equal(first.length, styles.length);
    assert.equal(new Set(first.map((s) => s.station.hit[0].toFixed(6))).size, 1);
    for (const s of m.row.shots) assert.equal(m.row.stations[s.index], s.station);
    assert.equal(m.row.shots.length, 40 * styles.length, 'une bille par note');
    // Bille posée dans la cuvette de son étage.
    m.tiers.forEach((t, k) => t.row.stations.forEach((st, i) => assert.ok(Math.abs(st.hit[1] - t.origin[1] - t.pipes[i].key.hit[1]) < 1e-9, `étage ${k}`)));
    // Tablettes : aucune bille ne les touche, aller comme retour.
    const p = [0, 0, 0];
    for (const st of m.row.stations)
      for (let dt = -st.before; dt < 1 + st.after; dt += 1 / 240) {
        if (!stationBall(st, dt, p, 1)) continue;
        for (const [, y, z] of m.places.slice(1)) {
          const dy = Math.max(y + TOWER.shelf.under - p[1], p[1] - (y + 0.14), 0);
          const dz = Math.max(z + TOWER.shelf.back - p[2], p[2] - (z + TOWER.shelf.front), 0);
          assert.ok(Math.hypot(dy, dz) > st.ballRadius, 'bille dans une tablette');
        }
      }
    assert.ok(m.row.stations.every((st) => st.drain.points.at(-1)[1] > 0.14 + 0.05), 'collecteur au-dessus du socle');
    assert.ok(m.row.extent.top > m.crown);
  });

test('ensemble : vents doublés sur une seule machine, avec toutes leurs pistes, jamais jouée de loin', () => {
  const role = (r, program, notes) => ({ role: r, program, notes });
  const tracks = [role('balls', 12, line(60, 0)), role('winds', 67, line(36, 1)), role('winds', 65, line(48, 2)), role('winds', 59, line(60, 3)), role('winds', 73, line(61, 4, { late: 0.3 }))];
  const programs = tracks.map((t) => t.program);
  const parts = groupParts(tracks);
  const e = buildEnsemble(parts, [], programs, { style: 'balls' });
  const winds = e.instruments.filter((i) => i.kind === 'winds');
  assert.equal(winds.length, 2);
  const tower = winds.find((i) => i.model.tiers);
  assert.deepEqual([...tower.tracks].sort(), [1, 2, 3]);
  assert.ok(!tower.model.row.remote);
  assert.ok(tower.riser + tower.model.row.extent.top <= tower.footprint.top + 1e-9);
  assert.equal(parts.length, 5, 'les parties de l\'appelant ne bougent pas');
  assert.equal(buildEnsemble(parts, [], programs).instruments.filter((i) => i.model.tiers).length, 0, 'seulement en style billes');
});

/** Une volée : autant de billes que de voix, à la même colonne et au même instant. */
const together = (m, n) => {
  const first = m.row.shots.filter((s) => s.time === 1);
  assert.equal(first.length, n);
  assert.equal(new Set(first.map((s) => s.station.hit[0].toFixed(6))).size, 1);
  for (const s of m.row.shots) assert.equal(m.row.stations[s.index], s.station);
};

test('cordes en gradins : la basse devant et en bas, la rampe du haut derrière ses cordes', () => {
  const m = buildStringTower([{ notes: line(48, 0), gap: 0, kind: 'plucked' }, { notes: line(48, 1), gap: 0, kind: 'bass' }]);
  together(m, 2);
  assert.equal(m.tiers[1].style, 'plucked');
  const [[, y0, z0], [, y1, z1]] = m.places;
  assert.ok(y1 > y0 && z1 < z0);
  const upper = m.row.stations.filter((st) => st.tier === 1);
  for (const st of upper) {
    assert.ok(st.feed.points[0][2] + m.row.options.pipeRadius < z0 - 0.1, 'rampe derrière les chevilles');
    assert.ok(st.feed.points[0][1] > m.tiers[0].strikeY + 0.5, '… et au-dessus des étouffoirs');
  }
  m.tiers.forEach((t) => t.row.stations.forEach((st, i) => assert.ok(Math.abs(st.hit[1] - t.origin[1] - t.strikeY) < 1e-9 && st.hit[0] === t.strings[i].x)));
  assert.ok(Math.abs(m.row.extent.frontZ + m.row.extent.minZ) < 1e-6, 'centrée sur son estrade');
});

test('harpe laser à deux rangs : deux rayons par note doublée, un seul cristal entre les rangs', () => {
  const m = buildDoubleLaser([{ notes: line(48, 0), gap: -12 }, { notes: line(60, 1), gap: 0 }]);
  together(m, 2);
  for (const e of m.emitters) assert.ok(e.rank * (e.position[2] - m.focus[2]) > 0.2);
  for (const [i, st] of m.row.stations.entries()) {
    assert.equal(st.hit[0], m.emitters[i].position[0], 'chaque coupelle dans la colonne de son émetteur');
    assert.ok(m.emitters[i].rank * (st.hit[2] - m.emitters[i].position[2]) > 0, 'et du côté extérieur');
  }
});

test('une piste quitte sa partie pour rejoindre l\'instrument qu\'elle double ; l\'autre reste', () => {
  const other = line(31, 2, { late: 0.3 });
  const tracks = [{ role: 'balls', program: 12, notes: line(60, 0) }, { role: 'bass', program: 38, notes: line(48, 1) }, { role: 'bass', program: 38, notes: other }, { role: 'plucked', program: 105, notes: line(48, 3) }];
  const e = buildEnsemble(groupParts(tracks), [], tracks.map((t) => t.program), { style: 'balls' });
  const tower = e.instruments.find((i) => i.voices);
  assert.equal(tower.kind, 'plucked');
  assert.deepEqual([...tower.tracks].sort(), [1, 3]);
  assert.equal(tower.voices.length, 2);
  assert.deepEqual(e.instruments.find((i) => i.kind === 'bass').tracks, [2]);
});
