import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCupRow, buildKeyRow } from '../src/models/ballRow.js';
import { stationBall, cupLift, springContact, springDent, SPRING } from '../src/models/ballistics.js';
import { buildKeyboard, keyDepth } from '../src/models/keys.js';
import { buildPipes, pipeState } from '../src/models/pipes.js';
import { buildWinds } from '../src/models/winds.js';
import { buildLaserHarp } from '../src/models/laser.js';
import { STRING_FACE, buildBassStrings } from '../src/models/strings.js';
import { buildEnsemble } from '../src/core/arranger.js';

const close = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} ≉ ${b}`));
const held = (midi0, track, n = 40) => Array.from({ length: n }, (_, i) => ({ midi: midi0 + (i % 6), time: 1 + i * 0.8, duration: 0.6, velocity: 0.8, track }));

test('coupelle : la bille arrive à l\'instant de la note, y reste le temps de la note, puis tombe dans son cornet', () => {
  const notes = [{ start: 1, end: 2, velocity: 1, track: 0 }, { start: 2.1, end: 2.2, velocity: 1, track: 0 }, { start: 2.2, end: 3, velocity: 1, track: 0 }];
  const row = buildCupRow([0, 0.4].map((x) => ({ x, notes })), { y: 1, z: 0.85 }, 0.4);
  const st = row.stations[0];
  // Notes trop rapprochées : pas de bille ; la précédente est éjectée avant l'arrivée de la suivante.
  assert.deepEqual(st.shots.map((s) => s.time), [1, 2.1]);
  assert.ok(st.shots[0].hold <= 2.1 - 1 - row.options.exitMargin + 1e-9);
  const p = [0, 0, 0];
  const hold = st.shots[0].hold;
  stationBall(st, 0, p, hold);
  close(p, [0, 1, 0.85]);
  // Posée : elle ne bouge que verticalement, avec la coupelle, de moins que la course du poussoir.
  for (let dt = 0.01; dt < hold; dt += 0.01) {
    stationBall(st, dt, p, hold);
    assert.ok(Math.abs(p[0]) < 1e-9 && Math.abs(p[2] - 0.85) < 1e-9 && Math.abs(p[1] - 1) <= row.options.cupTravel * 1.3);
    assert.ok(Math.abs(p[1] - 1 - cupLift(st, dt, hold)) < 1e-9);
  }
  // Éjection continue, puis cornet.
  stationBall(st, hold - 1e-4, p, hold);
  const q = [0, 0, 0];
  stationBall(st, hold + 1e-4, q, hold);
  assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.005);
  stationBall(st, hold + st.flightOut - 1e-6, p, hold);
  close(p, st.catch, 1e-4);
  assert.equal(stationBall(st, hold + st.after + 0.01, p, hold), false);
  // Rangée derrière l'instrument : tout est du côté −z.
  const back = buildCupRow([0, 0.4].map((x) => ({ x, notes })), { y: 1, z: -0.95 }, 0.4, { sign: -1 });
  assert.ok(back.stations[0].mouth[2] < -0.95 && back.stations[0].catch[2] < -0.95);
});

test('touches : buses orientées depuis une même rampe, la bille touche la touche à l\'instant de la note', () => {
  const hit = (x) => ({ x, hits: [{ time: 1, velocity: 1, track: 0 }] });
  const white = { y: 2.07, z: -0.28 };
  const black = { y: 2.34, z: -0.28 };
  const row = buildKeyRow([{ targets: [0, 0.118, 0.236].map(hit), y: 0.92, z: 0.25, axis: white }, { targets: [0.059].map(hit), y: 0.9625, z: 0.09, axis: black }], 0.118);
  assert.equal(row.stations.length, 4);
  const p = [0, 0, 0];
  for (const st of row.stations) {
    // La buse part de l'axe de la rampe, dans la direction de la vitesse de sortie.
    const axis = st.hit[2] > 0.1 ? white : black;
    close(st.feed.points[0].slice(1), [axis.y, axis.z]);
    const d = [0, 1, 2].map((c) => st.mouth[c] - st.feed.points[0][c]);
    const cos = (d[1] * st.v0[1] + d[2] * st.v0[2]) / (Math.hypot(...d) * Math.hypot(...st.v0));
    assert.ok(cos > 1 - 1e-9);
    stationBall(st, 0, p);
    assert.ok(Math.abs(p[1] - (st.hit[2] > 0.1 ? 0.92 : 0.9625) - row.ballRadius) < 1e-9);
    assert.ok(st.vOut[2] > 0.5, 'elle repart vers l\'avant');
    assert.ok(st.minGap <= 0.11);
  }
  // Tous les collecteurs à la même hauteur ; celui des noires est en retrait.
  const ends = row.stations.map((st) => st.drain.points[1]);
  for (const e of ends) assert.ok(Math.abs(e[1] - ends[0][1]) < 1e-9);
  // Un collecteur et une rampe de plus que le circuit principal.
  assert.equal(row.pipes.length, 2);
  // La bille d'une noire passe franchement au-dessus du bord avant des blanches (z = 0,36).
  const b = row.stations.find((st) => st.hit[2] < 0.1);
  for (let dt = 0; dt < b.flightOut; dt += 0.005) {
    stationBall(b, dt, p);
    if (p[2] < 0.42) assert.ok(p[1] - row.ballRadius > 0.92 + 0.03, `trop bas à z=${p[2].toFixed(2)}`);
  }
});

test('instruments à billes : clavier, orgue, vents et harpe laser ont leur rangée', () => {
  const keys = buildKeyboard(held(60, 0).map((n, i) => ({ ...n, midi: 60 + (i % 8) })), { press: 0.04 });
  assert.equal(keys.row.kind, 'keys');
  assert.equal(keys.row.stations.length, keys.played.length);
  // La touche est encore relevée quand la bille arrive, enfoncée juste après.
  const k = keys.played[0];
  assert.equal(keyDepth(keys, k, k.hits[0].time), 0);
  assert.ok(keyDepth(keys, k, k.hits[0].time + 0.05) > 0.99);

  const pipes = buildPipes(held(48, 1));
  assert.equal(pipes.row.kind, 'cups');
  // La valve ne s'ouvre plus d'avance : seulement quand la bille est là.
  assert.equal(pipeState(pipes, pipes.pipes[0], pipes.pipes[0].notes[0].start - 0.1).valve, 0);

  // Vents : le circuit est derrière, et les billes se posent toutes à la même hauteur, au-dessus
  // des pavillons et des tuyaux ; de face, rien ne les cache.
  for (const style of ['brass', 'reed', 'flute']) {
    const w = buildWinds(held(60, 2).map((n, i) => ({ ...n, midi: 60 + (i % 9) })), { style });
    assert.equal(w.row.sign, -1);
    for (const [i, st] of w.row.stations.entries()) {
      const p = w.pipes[i];
      assert.deepEqual(st.hit, p.key.hit, style);
      assert.equal(st.hit[1], w.pipes[0].key.hit[1]);
      const top = p.horn ? p.horn.base[1] + p.horn.dir[1] * p.horn.L + p.horn.rb * p.horn.dir[2] : 0.14 + p.length;
      assert.ok(st.hit[1] - w.row.ballRadius > top + 0.04, `${style} : bille cachée par le tuyau ${i}`);
    }
  }
  const laser = buildLaserHarp(held(72, 3));
  assert.ok(laser.row.stations[0].hit[2] > Math.max(...laser.emitters.map((e) => e.position[2])));
});

test('estrades à la mesure des rangées, passes vers les coupelles', () => {
  const marimba = Array.from({ length: 100 }, (_, i) => ({ midi: 60 + (i % 5), time: 1 + i * 0.4, duration: 0.2, velocity: 0.8, track: 0 }));
  const e = buildEnsemble({ balls: marimba, pads: held(48, 1), winds: held(60, 2), keys: held(64, 3), laser: held(72, 4) });
  for (const inst of e.instruments) {
    if (inst.kind === 'balls') continue;
    const row = inst.model.row;
    assert.ok(row, inst.kind);
    assert.ok(row.extent.maxZ <= inst.footprint.halfD, `${inst.kind} : rangée hors de l'estrade`);
    assert.ok(inst.riser + row.extent.top <= inst.footprint.top + 1e-9, `${inst.kind} : rangée plus haute que l'encombrement déclaré`);
  }
  // Une note = une bille : celle de la rampe ou celle d'un canon, et la coupelle s'enfonce dans les deux cas.
  // (avec des notes assez espacées pour un vol)
  const sparse = (midi0, track) => Array.from({ length: 12 }, (_, i) => ({ midi: midi0 + (i % 4), time: 1 + i * 1.5, duration: 1, velocity: 0.8, track }));
  const far = buildEnsemble({ pads: sparse(48, 1), winds: sparse(60, 2), keys: sparse(64, 3), laser: sparse(72, 4) });
  const toCups = far.passes.cannons.filter((c) => far.instruments[c.receiver].model.row.kind === 'cups');
  assert.ok(toCups.length >= 1, 'au moins un canon vise des coupelles');
  assert.ok(!far.passes.cannons.some((c) => far.instruments[c.receiver].kind === 'keys'), 'le clavier ne reçoit pas de passes');
  for (const c of toCups) {
    const row = far.instruments[c.receiver].model.row;
    const own = new Set(row.shots.map((s) => `${s.index}:${s.time}`));
    for (const s of c.shots) {
      assert.ok(!own.has(`${s.index}:${s.time}`));
      const kept = row.stations[s.index].shots.find((h) => h.time === s.time);
      assert.ok(kept?.pass, 'la coupelle garde la frappe');
      assert.equal(s.hold, kept.hold);
    }
  }
});

test('cordes : trois formes (harpe, éventail, lyre), même frappe de face à la même hauteur', async () => {
  const { buildBassStrings, STRING_FORMS } = await import('../src/models/strings.js');
  const notes = Array.from({ length: 60 }, (_, i) => ({ midi: 40 + (i % 9), time: i * 0.3, duration: 0.2, velocity: 0.8, track: 0 }));
  for (const form of STRING_FORMS) {
    const m = buildBassStrings(notes, { form });
    assert.equal(m.form, form);
    const y = m.row.stations[0].hit[1];
    m.row.stations.forEach((st, i) => {
      const s = m.strings[i];
      assert.ok(Math.abs(st.hit[0] - s.x) < 1e-9, 'la buse vise sa corde');
      assert.ok(Math.abs(st.hit[1] - y) < 1e-9, 'même hauteur de frappe');
      // La corde passe par le point de frappe.
      const [[bx, by], [tx, ty]] = s.ends;
      assert.ok(by < y && ty > y);
      const xAt = bx + ((tx - bx) * (y - by)) / (ty - by);
      assert.ok(Math.abs(xAt - s.x) < 1e-6, `${form} : corde hors de son point de frappe`);
    });
    const xs = m.strings.map((s) => s.x);
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1], 'de gauche à droite');
    if (form === 'fan') {
      const tops = m.strings.map((s) => s.ends[1][0]);
      assert.ok(Math.max(...tops) - Math.min(...tops) < 0.6 * (Math.max(...xs) - Math.min(...xs)), 'têtes resserrées');
    }
    if (form === 'lyre') {
      const mid = m.strings.reduce((a, s) => (s.length > a.length ? s : a));
      assert.ok(Math.abs(mid.x) <= m.spacing + 1e-9, 'la plus longue au milieu');
    }
  }
});

test('claviers : piano à queue (cornets) ou piano droit (gouttière commune, un trou par touche)', async () => {
  const { buildKeyboard, KEY_FORMS } = await import('../src/models/keys.js');
  const { stationBall } = await import('../src/models/ballistics.js');
  const notes = Array.from({ length: 80 }, (_, i) => ({ midi: 60 + (i % 13), time: i * 0.25, duration: 0.2, velocity: 0.8, track: 0 }));
  assert.deepEqual(KEY_FORMS, ['grand', 'upright']);
  const grand = buildKeyboard(notes, { form: 'grand' });
  const upright = buildKeyboard(notes, { form: 'upright' });
  assert.equal(grand.row.catchStyle, 'horns');
  assert.equal(upright.row.catchStyle, 'trough');
  const y = upright.row.stations[0].catch[1];
  const p = [0, 0, 0];
  for (const st of upright.row.stations) {
    assert.ok(Math.abs(st.catch[1] - y) < 1e-9, 'toutes les arrivées à la même hauteur (un seul bac)');
    // Puis droit vers le bas, par le trou, et disparue avant le fond du bac.
    const [a, b] = st.drain.points;
    assert.ok(Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9 && b[1] < a[1]);
    const last = st.after - 1e-6;
    assert.ok(stationBall(st, last, p));
    assert.ok(p[1] - st.ballRadius >= y - upright.row.troughDepth - 1e-6, 'disparue au fond du bac');
  }
});

test('instruments mêlés : harpe-carillon (cloches dans l\'aigu, même frappe), vents mêlés', async () => {
  const { buildBassStrings } = await import('../src/models/strings.js');
  const { buildWinds } = await import('../src/models/winds.js');
  // Deux pistes de timbres différents, l'une dans le grave, l'autre dans l'aigu.
  const notes = Array.from({ length: 60 }, (_, i) => ({ midi: 40 + (i % 10), time: i * 0.3, duration: 0.2, velocity: 0.8, track: i % 10 < 6 ? 0 : 1 }));
  const { trackSplit } = await import('../src/core/arranger.js');
  const hybrid = trackSplit(notes, [33, 14]);
  assert.deepEqual(hybrid, { cut: 46 });
  // Un seul son, ou deux pistes du même timbre : pas d'instrument mêlé.
  assert.equal(trackSplit(notes.map((n) => ({ ...n, track: 0 })), [33]), null);
  assert.equal(trackSplit(notes, [33, 33]), null);
  const m = buildBassStrings(notes, { form: 'harp', hybrid });
  const bells = m.strings.filter((s) => s.type === 'bell');
  assert.ok(bells.length >= 2 && bells.length < m.strings.length, 'des cordes et des cloches');
  assert.ok(m.strings.findIndex((s) => s.type === 'bell') > m.strings.findLastIndex((s) => s.type !== 'bell'), 'les cloches dans l\'aigu');
  for (const s of bells) {
    const st = m.row.stations[m.strings.indexOf(s)];
    // Face avant de la cloche dans le plan de celle des cordes : la bille la touche à sa place.
    assert.ok(Math.abs(s.bell.z + s.bell.radius - STRING_FACE) < 1e-9);
    assert.ok(st.hit[1] < s.bell.top && st.hit[1] > s.bell.bottom, 'frappée sur le tube');
    assert.ok(s.bell.bottom > m.options.bottom, 'au-dessus du chevalet bas');
    assert.ok(s.bell.hang > s.bell.top, 'suspendue au joug');
  }
  assert.ok(bells.every((s) => s.midi >= 46) && m.strings.every((s) => s.type === 'bell' || s.midi < 46), 'la coupure suit les pistes');
  // Lyre : la coupure suit les hauteurs, pas la place dans la rangée.
  const lyre = buildBassStrings(notes, { form: 'lyre', hybrid });
  assert.ok(lyre.strings.every((s) => (s.type === 'bell') === (s.midi >= 46)));
  assert.ok(!buildBassStrings(notes, { form: 'fan', hybrid }).strings.some((s) => s.type === 'bell'), 'pas pour l\'éventail');
  const w = buildWinds(notes, { style: 'brass', hybrid });
  assert.deepEqual([...new Set(w.pipes.map((p) => p.style))], ['brass', 'reed']);
});

test('machine fusionnée : sections de familles différentes sur une seule rangée', async () => {
  const { buildStringMix } = await import('../src/models/strings.js');
  const notes = (lo, n, track) => Array.from({ length: n * 3 }, (_, i) => ({ midi: lo + (i % n), time: 1 + i * 0.5, duration: 0.3, velocity: 0.8, track }));
  const m = buildStringMix(
    [
      { family: 'bass', notes: notes(36, 6, 0) },
      { family: 'plucked', notes: notes(60, 8, 1) },
      { family: 'bells', notes: notes(76, 5, 2) },
    ],
    { kind: 'bass' },
  );
  assert.equal(m.mixed, true);
  assert.deepEqual(m.sections.map((s) => s.family), ['bass', 'plucked', 'bells']);
  assert.equal(m.strings.length, 19);
  // Sections dans l'ordre, sans recouvrement, du grave à l'aigu.
  for (let i = 1; i < m.sections.length; i++) assert.ok(m.sections[i].x0 >= m.sections[i - 1].x1);
  for (let i = 1; i < m.strings.length; i++) assert.ok(m.strings[i].x > m.strings[i - 1].x && m.strings[i].midi > m.strings[i - 1].midi);
  assert.equal(m.strings.filter((s) => s.bell).length, 5);
  // Une station par cible, et chaque note jouée par une bille.
  assert.equal(m.row.stations.length, 19);
  assert.equal(m.row.stations.reduce((a, s) => a + s.shots.length, 0), 57);
});

test('cordes : une ou deux cordes seulement → forme harpe (pas d éventail ni de lyre)', async () => {
  const { buildBassStrings } = await import('../src/models/strings.js');
  const one = [{ midi: 40, time: 1, duration: 0.3, velocity: 0.8, track: 0 }];
  for (const form of ['fan', 'lyre']) assert.equal(buildBassStrings(one, { form }).form, 'harp');
});

test('machine fusionnée : une section couchée, frappée chacune à sa hauteur depuis la rampe commune', async () => {
  const { buildStringMix } = await import('../src/models/strings.js');
  const notes = (lo, n, track) => Array.from({ length: n * 3 }, (_, i) => ({ midi: lo + (i % n), time: 1 + i * 0.5, duration: 0.3, velocity: 0.8, track }));
  const m = buildStringMix([{ family: 'bass', notes: notes(36, 6, 0) }, { family: 'plucked', notes: notes(60, 10, 1) }], { kind: 'bass', orient: ['upright', 'flat'] });
  assert.deepEqual(m.sections.map((s) => s.orient), ['upright', 'flat']);
  const flat = m.row.stations.filter((st) => st.target.flat);
  assert.equal(flat.length, 10);
  // Cordes horizontales empilées, la plus grave en bas ; chaque bille frappe la sienne.
  for (const st of flat) {
    const [[, ya], [, yb]] = st.target.ends;
    assert.equal(ya, yb);
    assert.ok(Math.abs(st.hit[1] - st.target.hitY) < 1e-9);
  }
  for (let i = 1; i < flat.length; i++) assert.ok(flat[i].hit[1] - flat[i - 1].hit[1] > 0.07);
  // Toutes les buses partent de la rampe, tous les cornets versent au collecteur.
  const ref = m.row.stations[0];
  for (const st of m.row.stations) {
    assert.ok(Math.hypot(st.feed.points[0][1] - ref.feed.points[0][1], st.feed.points[0][2] - ref.feed.points[0][2]) < 1e-9);
    const end = (s) => s.drain.points[s.drain.points.length - 1];
    assert.ok(Math.hypot(end(st)[1] - end(ref)[1], end(st)[2] - end(ref)[2]) < 1e-9);
  }
});

test('machine fusionnée : cloches couchées, ou éventail à côté d une harpe', async () => {
  const { buildStringMix } = await import('../src/models/strings.js');
  const notes = (lo, n, track) => Array.from({ length: n * 3 }, (_, i) => ({ midi: lo + (i % n), time: 1 + i * 0.5, duration: 0.3, velocity: 0.8, track }));
  const bells = buildStringMix([{ family: 'bass', notes: notes(36, 6, 0) }, { family: 'bells', notes: notes(72, 8, 1) }], { kind: 'bass', orient: ['upright', 'flat'] });
  const lying = bells.strings.filter((s) => s.bell?.flat);
  assert.equal(lying.length, 8);
  for (const s of lying) {
    const st = bells.row.stations[bells.strings.indexOf(s)];
    assert.ok(Math.abs(st.hit[1] - s.bell.y) < 1e-9, 'frappée sur son tube');
    assert.ok(st.hit[0] > s.bell.x0 && st.hit[0] < s.bell.x1);
    assert.ok(Math.abs(s.bell.z + s.bell.radius - STRING_FACE) < 1e-9, 'face avant dans le plan de frappe');
  }
  // Les plus graves sont les plus longues, et deux tubes voisins ne se touchent pas.
  for (let i = 1; i < lying.length; i++) {
    assert.ok(lying[i].bell.x1 - lying[i].bell.x0 < lying[i - 1].bell.x1 - lying[i - 1].bell.x0);
    assert.ok(lying[i].bell.y - lying[i - 1].bell.y > lying[i].bell.radius + lying[i - 1].bell.radius);
  }
  const fan = buildStringMix([{ family: 'bass', notes: notes(36, 6, 0) }, { family: 'plucked', notes: notes(60, 10, 1) }], { kind: 'bass', orient: ['upright', 'fan'] });
  const fanned = fan.strings.filter((s) => s.fan);
  assert.equal(fanned.length, 10);
  const len = (s) => Math.hypot(s.ends[1][0] - s.ends[0][0], s.ends[1][1] - s.ends[0][1]);
  for (let i = 1; i < fanned.length; i++) assert.ok(len(fanned[i]) < len(fanned[i - 1]), 'la corde la plus grave est la plus longue');
  // Chaque bille frappe sa corde : le point de frappe est sur la corde.
  for (const s of fanned) {
    const st = fan.row.stations[fan.strings.indexOf(s)];
    const [[ax, ay], [bx, by]] = s.ends;
    const t = (st.hit[1] - ay) / (by - ay);
    assert.ok(Math.abs(ax + t * (bx - ax) - st.hit[0]) < 1e-6);
  }
});

test('cordes : la longueur réelle suit la note, quelle que soit la forme', async () => {
  const { buildBassStrings } = await import('../src/models/strings.js');
  const notes = Array.from({ length: 24 }, (_, i) => ({ midi: 40 + (i % 12) * 2, time: 1 + i * 0.5, duration: 0.3, velocity: 0.8, track: 0 }));
  for (const form of ['harp', 'fan', 'lyre']) {
    const m = buildBassStrings(notes, { form });
    const by = [...m.strings].sort((a, b) => a.midi - b.midi);
    const L = by.map((s) => Math.hypot(s.ends[1][0] - s.ends[0][0], s.ends[1][1] - s.ends[0][1]));
    for (let i = 1; i < L.length; i++) assert.ok(L[i] < L[i - 1], `${form} : corde ${i}`);
  }
});

test('cordes debout : frappées vers 40 % de leur longueur, pieds en biais sur la table d\'harmonie', async () => {
  const { buildBassStrings, buildStringMix, STRIKE_AT } = await import('../src/models/strings.js');
  const notes = (base, n, track = 0) => Array.from({ length: n }, (_, i) => ({ midi: base + i * 2, time: i * 0.5, duration: 0.3, velocity: 0.8, track }));
  const models = [
    buildBassStrings(notes(36, 10), { form: 'harp' }),
    buildBassStrings(notes(50, 12), { form: 'lyre', lenLow: 2.1, lenHigh: 0.9, spacing: 0.24, bottom: 0.55 }),
    buildStringMix([{ family: 'bass', notes: notes(36, 8) }, { family: 'plucked', notes: notes(55, 8, 1) }], { orient: ['upright', 'upright'] }),
  ];
  for (const m of models) {
    const y = m.row.stations[0].hit[1];
    for (const s of m.strings.filter((x) => x.span !== undefined && x.type !== 'bell')) {
      const [[, y0], [, y1]] = s.ends;
      assert.ok(y0 >= m.options.bottom - 1e-9, 'au-dessus du chevalet bas');
      const at = (y - y0) / (y1 - y0);
      assert.ok(Math.abs(at - STRIKE_AT) < 0.02, `frappée à ${(at * 100).toFixed(0)} % de sa longueur`);
    }
  }
});

test('étouffoir : levé juste avant la frappe, retombé après la fin de la note, levé entre deux notes liées', async () => {
  const { damperLift, DAMPER } = await import('../src/models/strings.js');
  const s = { hits: [{ time: 1, duration: 0.5 }, { time: 1.55, duration: 0.3 }, { time: 4, duration: 0.02 }] };
  assert.equal(damperLift(s, 0.5), 0);
  assert.equal(damperLift(s, 1 - DAMPER.lead - 0.01), 0);
  assert.equal(damperLift(s, 1), 1, 'levé à la frappe');
  assert.equal(damperLift(s, 1.52), 1, 'reste levé entre deux notes qui se suivent');
  assert.equal(damperLift(s, 1.85 + DAMPER.move + 0.01), 0, 'retombé après la note');
  assert.equal(damperLift(s, 4 + DAMPER.minUp * 0.5), 1, 'une note brève le lève quand même');
});

test('cordes : la bille touche la corde, la plie, remonte et retombe dans son cornet, sans gêner la suivante', () => {
  const notes = [0, 1, 1.15, 1.45, 3].map((time) => ({ midi: 48, time: time + 1, duration: 0.2, velocity: 0.8, track: 0 }));
  const model = buildBassStrings([...notes, { midi: 52, time: 9, duration: 0.2, velocity: 0.8, track: 0 }]);
  const st = model.row.stations[0];
  assert.equal(st.shots.length, notes.length);
  assert.equal(st.shots[0].hold, SPRING.holds[0]);
  const [p, q] = [[0, 0, 0], [0, 0, 0]];
  stationBall(st, 0, p, st.shots[0].hold);
  assert.ok(Math.abs(p[2] - st.ballRadius - STRING_FACE) < 1e-9, 'contact exact à l’instant de la note');
  assert.ok(springDent(st, 0.02, st.shots[0].hold).depth > 0.01, 'la corde plie');
  const c = springContact(st, st.shots[0].hold);
  stationBall(st, c, p, st.shots[0].hold);
  stationBall(st, c + 0.05, q, st.shots[0].hold);
  assert.ok(q[1] > p[1] + 0.02, 'elle remonte');
  for (const { hold } of st.shots) {
    stationBall(st, hold + st.flightOut - 1e-7, p, hold);
    close(p, st.catch, 1e-4);
  }
  for (let t = 0; t < 5; t += 1 / 240) {
    const alive = st.shots.map((s) => (stationBall(st, t - s.time, p, s.hold) ? [...p] : null)).filter(Boolean);
    for (let i = 1; i < alive.length; i++) assert.ok(Math.hypot(...alive[i].map((v, k) => v - alive[i - 1][k])) > 2 * st.ballRadius, `billes en contact à ${t}`);
  }
});
