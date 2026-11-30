import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solvePass, frameOf, planPasses, batteryDeploy } from '../src/models/passes.js';
import { ballistic, bounce, stationBall } from '../src/models/ballistics.js';
import { buildEnsemble } from '../src/core/arranger.js';

const close = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} ≉ ${b}`));

test('passe : la parabole part du canon, le rebond suit la loi de réflexion et retombe dans le cornet', () => {
  for (const pivot of [[1.2, -1.5, 5], [-2, -0.5, 4], [0, 0.5, 7]]) {
    const s = solvePass({ pivot, axis: [0, 0], y: 2, rho: 0.1, caught: [0, 1.25, 0.47], restitution: 0.55, barrel: 0.6 });
    assert.ok(s, `pas de solution depuis ${pivot}`);
    // Bouche au bout du fût, dans l'axe de la vitesse de sortie.
    close(s.mouth, [0, 1, 2].map((c) => pivot[c] + s.dir[c] * 0.6));
    close(ballistic(s.mouth, s.v0, s.flightIn), s.hit);
    // Impact sur le cylindre, normale radiale.
    assert.ok(Math.abs(Math.hypot(s.hit[0], s.hit[2]) - 0.1) < 1e-9);
    close(bounce(s.vIn, s.normal, 0.55), s.vOut);
    close(ballistic(s.hit, s.vOut, s.flightOut), [0, 1.25, 0.47]);
  }
});

test('repère d\'un instrument : aller-retour local ↔ scène', () => {
  const f = frameOf({ model: { origin: [3, 0, -8], yaw: 0.4 }, riser: 1.35 });
  close(f.toLocal(f.toWorld([0.5, 2, 1.5])), [0.5, 2, 1.5]);
  assert.ok(Math.abs(f.toWorld([0, 0, 0])[1] - 1.353) < 1e-9);
});

// Une guitare au premier gradin, une basse derrière elle : la guitare peut passer des billes à la basse.
const line = (midi0, track, n = 120) => Array.from({ length: n }, (_, i) => ({ midi: midi0 + (i % 7), time: 1 + i * 0.5, duration: 0.3, velocity: 0.8, track }));
const build = (passes = {}) => buildEnsemble({ balls: line(60, 0), plucked: line(55, 1), bass: line(36, 2) }, [], [], { style: 'balls', passes });

test('échanges : des notes de la basse sont servies par le canon, chacune par une seule bille', () => {
  const e = build();
  const bass = e.instruments.find((i) => i.kind === 'bass');
  const cannon = e.passes.cannons.find((c) => e.instruments[c.receiver] === bass && !c.field);
  assert.ok(cannon, 'un canon vise la basse');
  assert.ok(cannon.shots.length >= 5, `${cannon.shots.length} passes`);
  // Une note = une bille : passe (d'un canon voisin ou du champ) ou buse habituelle, jamais deux.
  const row = bass.model.row;
  const all = e.passes.cannons.filter((c) => e.instruments[c.receiver] === bass).flatMap((c) => c.shots);
  const times = [...row.shots, ...all].map((s) => s.time);
  assert.equal(new Set(times).size, times.length, 'une seule bille par note');
  assert.equal(row.shots.length + all.length, 120);
  assert.equal(row.stations.reduce((a, st) => a + st.shots.length, 0), row.shots.length);
  // Le canon a le temps de viser, et ne tire que pendant les fenêtres d'échange.
  for (let i = 1; i < cannon.launches.length; i++) assert.ok(cannon.launches[i].time - cannon.launches[i - 1].time >= e.passes.options.cannonGap - 1e-9);
  for (const s of cannon.shots) assert.ok(e.passes.windows.some(([a, b]) => s.time >= a && s.time < b));
});

test('échanges : la bille de passe frappe la corde à l\'instant de la note et finit dans son cornet', () => {
  const e = build();
  const cannon = e.passes.cannons.find((c) => !c.field);
  const recv = e.instruments[cannon.receiver];
  const f = frameOf(recv);
  const p = [0, 0, 0];
  for (const shot of cannon.shots.slice(0, 20)) {
    const target = recv.model.row.stations[shot.index];
    stationBall(shot.station, 0, p);
    const q = f.toLocal(p);
    // Sur le pourtour de la corde, à la hauteur de frappe habituelle.
    assert.ok(Math.abs(Math.hypot(q[0] - target.hit[0], q[2]) - target.hit[2]) < 1e-6);
    assert.ok(Math.abs(q[1] - target.hit[1]) < 1e-6);
    stationBall(shot.station, shot.station.flightOut - 1e-6, p);
    close(f.toLocal(p), target.catch, 1e-4);
    // Elle naît dans le fût du canon.
    stationBall(shot.station, -shot.station.before + 1e-6, p);
    assert.ok(Math.hypot(p[0] - cannon.pivot[0], p[1] - cannon.pivot[1], p[2] - cannon.pivot[2]) < cannon.barrel);
  }
});

test('échanges : aucune bille de passe ne touche une bille de la rangée', () => {
  const e = build();
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  for (const cannon of e.passes.cannons) {
    const recv = e.instruments[cannon.receiver];
    const f = frameOf(recv);
    const row = recv.model.row;
    for (const shot of cannon.shots)
      for (let dt = -shot.station.before; dt < shot.station.after; dt += 1 / 240) {
        stationBall(shot.station, dt, p);
        for (const other of row.shots) {
          if (Math.abs(other.time - shot.time) > 3 || !stationBall(other.station, shot.time + dt - other.time, q)) continue;
          const w = f.toWorld(q);
          assert.ok(Math.hypot(p[0] - w[0], p[1] - w[1], p[2] - w[2]) >= 2 * row.ballRadius, `contact à t=${(shot.time + dt).toFixed(2)}`);
        }
      }
  }
});

test('pas de canon central : seuls les instruments voisins se passent des billes', () => {
  assert.equal(buildEnsemble({ balls: line(60, 0), bass: line(36, 2) }).passes, undefined, 'pas de passes hors du style « billes »');
  // Sans voisin bien placé, la basse garde ses propres buses : la tourelle du marimba ne tire pas pour elle.
  const alone = buildEnsemble({ balls: line(60, 0), bass: line(36, 2) }, [], [], { style: 'balls' });
  assert.equal(alone.passes.cannons.filter((c) => !c.field).length, 0);
  const e = build();
  const marimba = e.instruments.findIndex((i) => i.kind === 'balls');
  assert.ok(e.passes.cannons.every((c) => c.sender !== marimba));
  assert.equal(typeof planPasses, 'function');
});

test('champ de lanceurs : plantés au sol hors des estrades, de longs lobs seulement dans ses sections', () => {
  const e = build();
  const field = e.passes.cannons.filter((c) => c.field);
  assert.ok(field.length >= 1, 'au moins un lanceur au sol');
  for (const c of field) {
    assert.equal(c.sender, null);
    assert.equal(c.baseY, 0);
    // Pas sur une estrade, ni sur un tuyau du réseau.
    for (const ins of e.instruments) {
      const g = ins.footprint;
      if (!g) continue;
      const [dx, dz] = [c.pivot[0] - g.center[0], c.pivot[2] - g.center[1]];
      const [co, si] = [Math.cos(g.yaw), Math.sin(g.yaw)];
      assert.ok(Math.abs(co * dx - si * dz) > g.halfW || Math.abs(si * dx + co * dz) > g.halfD, `lanceur sur l'estrade de ${ins.kind}`);
    }
    assert.ok(!e.trunks.occupied(c.pivot[0], c.pivot[2], 0.2), 'lanceur sur un tuyau');
    for (const s of c.shots) {
      assert.ok(e.passes.fieldWindows.some(([a, b]) => s.time >= a && s.time < b), 'tir hors des sections du champ');
      assert.ok(s.station.flightIn >= 0.45, `lob de ${s.station.flightIn.toFixed(2)} s`);
    }
    for (let i = 1; i < c.launches.length; i++) assert.ok(c.launches[i].time - c.launches[i - 1].time >= e.passes.options.cannonGap - 1e-9);
  }
  // Deux lanceurs ne se marchent pas dessus.
  for (let i = 0; i < field.length; i++)
    for (let j = i + 1; j < field.length; j++) assert.ok(Math.hypot(field[i].pivot[0] - field[j].pivot[0], field[i].pivot[2] - field[j].pivot[2]) >= e.passes.options.fieldSpacing - 1e-9);
  // Sans champ, les mêmes notes restent aux buses et aux canons voisins.
  const off = build({ field: false });
  assert.equal(off.passes.cannons.filter((c) => c.field).length, 0);
});

test('batteries du champ : une forêt serrée, dressée à chaque tir, rentrée sous le plancher sinon', () => {
  const e = build();
  const { batteries, cannons, options: o } = e.passes;
  assert.ok(batteries.length >= 1, 'au moins une batterie');
  for (const b of batteries) {
    const tubes = b.launchers.map((i) => cannons[i]);
    assert.ok(tubes.every((c) => c && c.field && c.receiver === b.receiver), 'des tubes du champ, tous vers la même rangée');
    for (const c of tubes) assert.ok(Math.hypot(c.pivot[0] - b.center[0], c.pivot[2] - b.center[1]) <= b.radius);
    for (const c of tubes) for (const l of c.launches) assert.equal(batteryDeploy(b, l.time - o.aimWindow, o), 1, 'batterie dressée avant de viser');
    // Avant sa première sortie, elle est sous le plancher.
    assert.equal(batteryDeploy(b, b.spans[0][0] - o.fieldRise - 0.1, o), 0);
    assert.ok(b.link && b.link.length === 2, 'un rail vers l\'estrade de l\'instrument joué');
  }
});
