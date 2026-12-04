import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solvePass, frameOf, planPasses, batteryDeploy, sheafPlan, SHEAF_HUB, BRIDGE, REVOLVER } from '../src/models/passes.js';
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

// Une guitare au premier gradin, une basse derrière elle : la basse, au fond, est jouée de loin.
const line = (midi0, track, n = 120) => Array.from({ length: n }, (_, i) => ({ midi: midi0 + (i % 7), time: 1 + i * 0.5, duration: 0.3, velocity: 0.8, track }));
const build = (passes = {}) => buildEnsemble({ balls: line(60, 0), plucked: line(55, 1), bass: line(36, 2) }, [], [], { style: 'balls', passes });

test('batterie : la basse du fond est jouée de loin, une note = une bille d\'un seul tube, jamais d\'une buse', () => {
  const e = build();
  const bass = e.instruments.find((i) => i.kind === 'bass');
  assert.equal(bass.footSide, -1, 'la basse est au fond');
  assert.ok(bass.battery !== undefined, 'une batterie joue la basse');
  const battery = e.passes.batteries[bass.battery];
  const row = bass.model.row;
  assert.ok(row.remote, 'plus de rampe ni de buses');
  assert.equal(row.shots.length, 0, 'aucune buse ne tire');
  // Un tube par cible, chacun ne tire que sur la sienne.
  assert.equal(battery.launchers.length, row.stations.length);
  battery.launchers.forEach((ci, i) => {
    const tube = e.passes.cannons[ci];
    assert.ok(tube.shots.every((s) => s.index === i), 'chaque tube vise sa cible');
  });
  const all = battery.launchers.flatMap((ci) => e.passes.cannons[ci].shots);
  assert.equal(new Set(all.map((s) => s.time)).size, all.length, 'une seule bille par note');
  assert.ok(all.length >= 110, `${all.length} notes jouées sur 120`);
  // Aucun tube planté sur la gouttière en arc du marimba (ni ses entonnoirs).
  const tower = e.instruments.find((i) => i.kind === 'balls').model;
  const Rt = tower.radius + tower.options.troughGap;
  for (const ci of battery.launchers) {
    const [x, , z] = e.passes.cannons[ci].pivot;
    if (Math.abs(Math.atan2(x, -z)) < tower.arc / 2 + 0.4) assert.ok(Math.abs(Math.hypot(x, z) - Rt) > 0.5, 'tube sur la gouttière');
  }
  // La guitare du premier rang garde ses buses, sans batterie.
  const guitar = e.instruments.find((i) => i.kind === 'plucked');
  assert.equal(guitar.battery, undefined);
  assert.ok(guitar.model.row.shots.length > 0 && !guitar.model.row.remote);
});

test('batterie : la bille frappe la corde à l\'instant de la note et finit dans son cornet', () => {
  const e = build();
  const bass = e.instruments.find((i) => i.kind === 'bass');
  const f = frameOf(bass);
  const p = [0, 0, 0];
  for (const ci of e.passes.batteries[bass.battery].launchers) {
    const tube = e.passes.cannons[ci];
    for (const shot of tube.shots.slice(0, 3)) {
      const target = bass.model.row.stations[shot.index];
      stationBall(shot.station, 0, p);
      const q = f.toLocal(p);
      assert.ok(Math.abs(Math.hypot(q[0] - target.hit[0], q[2]) - target.hit[2]) < 1e-6);
      assert.ok(Math.abs(q[1] - target.hit[1]) < 1e-6);
      // … et finit dans le cornet dessiné : celui des lobs s'il y en a un (plus près sous la corde).
      stationBall(shot.station, shot.station.flightOut - 1e-6, p);
      close(f.toLocal(p), (target.passHorn ?? target).catch, 1e-4);
      // Elle naît dans le fût du tube.
      stationBall(shot.station, -shot.station.before + 1e-6, p);
      assert.ok(Math.hypot(p[0] - tube.pivot[0], p[1] - tube.pivot[1], p[2] - tube.pivot[2]) < tube.barrel);
    }
  }
});

test('batterie : tubes alignés sur leurs cibles, au sol hors des estrades, lobs qui passent au-dessus du premier rang', () => {
  const e = build();
  const { batteries, cannons } = e.passes;
  for (const b of batteries) {
    const recv = e.instruments[b.receiver];
    const f = frameOf(recv);
    const tubes = b.launchers.map((i) => cannons[i]);
    tubes.forEach((tube, i) => {
      // Dans l'axe de sa cible, devant l'instrument.
      const q = f.toLocal([tube.pivot[0], 0, tube.pivot[2]]);
      assert.ok(Math.abs(q[0] - recv.model.row.stations[i].hit[0]) < 1e-6, 'dans l\'axe de sa cible');
      assert.ok(q[2] > 0, 'devant l\'instrument');
      for (const ins of e.instruments) {
        const g = ins.footprint;
        if (!g) continue;
        const [dx, dz] = [tube.pivot[0] - g.center[0], tube.pivot[2] - g.center[1]];
        const [co, si] = [Math.cos(g.yaw), Math.sin(g.yaw)];
        assert.ok(Math.abs(co * dx - si * dz) > g.halfW || Math.abs(si * dx + co * dz) > g.halfD, `tube sur l\'estrade de ${ins.kind}`);
      }
      for (const s of tube.shots) assert.ok(s.station.flightIn >= 0.45);
    });
    // Le réseau ne passe pas sous la batterie ; la ligne d'alimentation de l'instrument y aboutit.
    for (const tube of tubes) assert.ok(!e.trunks.occupied(tube.pivot[0], tube.pivot[2], 0.05), 'tapis sous un tube');
    const feed = e.trunks.lines.find((l) => l.instrument === b.receiver && l.kind === 'feed');
    assert.ok(feed && feed.zone, 'alimentation vers la batterie');
    // Elle sort du sol avec son instrument.
    for (const tube of tubes) for (const l of tube.launches) assert.equal(batteryDeploy(b, l.time - 0.3), 1);
  }
});

test('pas de batterie hors du style « billes », ni pour un instrument du premier rang seul', () => {
  assert.equal(buildEnsemble({ balls: line(60, 0), bass: line(36, 2) }).passes, undefined, 'pas de passes hors du style « billes »');
  const alone = buildEnsemble({ balls: line(60, 0), bass: line(36, 2) }, [], [], { style: 'balls' });
  assert.equal(alone.passes.batteries.length, 0);
  assert.equal(typeof planPasses, 'function');
});

test('batterie : les lobs arrivent plongeants (vers 50°), pas à plat', () => {
  const e = build();
  const bass = e.instruments.find((i) => i.kind === 'bass');
  for (const ci of e.passes.batteries[bass.battery].launchers) {
    const st = e.passes.cannons[ci].shots[0]?.station;
    if (!st) continue;
    const slope = Math.atan2(-st.vIn[1], Math.hypot(st.vIn[0], st.vIn[2]));
    assert.ok(slope > 0.8, `arrivée à ${((slope * 180) / Math.PI).toFixed(0)}°`);
  }
});

test('gerbes : chaque tube sur une gerbe de 3 à 5, tiges sans contact, du nœud droit sous la rotule', () => {
  for (const n of [1, 2, 7, 15, 52]) {
    const plan = sheafPlan(Array.from({ length: n }, (_, i) => i * 0.17), 3);
    assert.deepEqual(plan.flatMap((s) => s.members), Array.from({ length: n }, (_, i) => i));
    if (n >= 3) assert.ok(plan.every((s) => s.members.length >= 3 && s.members.length <= 5), `${n} : ${plan.map((s) => s.members.length)}`);
  }
  const e = build({ kinds: ['sheaf'] });
  const battery = e.passes.batteries[e.instruments.find((i) => i.kind === 'bass').battery];
  assert.equal(battery.kind, 'sheaf');
  assert.deepEqual(battery.sheaves.flatMap((s) => s.launchers).sort((a, b) => a - b), [...battery.launchers].sort((a, b) => a - b));
  for (const sh of battery.sheaves) {
    sh.stems.forEach((pts, j) => {
      const pivot = e.passes.cannons[sh.launchers[j]].pivot;
      close(pts[pts.length - 1], [pivot[0], pivot[1] - 0.07, pivot[2]], 1e-9);
      assert.ok(Math.hypot(pts[0][0] - sh.foot[0], pts[0][2] - sh.foot[1]) < SHEAF_HUB.radius - SHEAF_HUB.stem, 'départ sur le nœud');
      assert.ok(sh.hubY + SHEAF_HUB.height < pivot[1] - 0.3, 'nœud sous les rotules');
    });
    for (let a = 0; a < sh.stems.length; a++)
      for (let b = a + 1; b < sh.stems.length; b++)
        for (const p of sh.stems[a]) for (const q of sh.stems[b]) assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 2 * SHEAF_HUB.stem + 0.01, 'tiges en contact');
  }
});

test('passerelle : les tubes pendent sous la poutre, au-dessus de tout, la colonne seule au sol', () => {
  const e = build({ kinds: ['bridge'] });
  const bass = e.instruments.find((i) => i.kind === 'bass');
  const battery = e.passes.batteries[bass.battery];
  assert.equal(battery.kind, 'bridge');
  const { y, ends, column } = battery.bridge;
  const [[ax, az], [bx, bz]] = ends;
  const L = Math.hypot(bx - ax, bz - az);
  for (const ci of battery.launchers) {
    const c = e.passes.cannons[ci];
    assert.ok(c.pivot[1] < y - 0.3 && c.pivot[1] > y - 0.12 - BRIDGE.drop[1] - 0.35, 'tube sous la poutre');
    // La tige pend derrière la rotule, sous la poutre (à sa verticale).
    const h = Math.hypot(c.restDir[0], c.restDir[2]);
    const ex = c.pivot[0] - (c.restDir[0] / h) * BRIDGE.back;
    const ez = c.pivot[2] - (c.restDir[2] / h) * BRIDGE.back;
    const along = ((ex - ax) * (bx - ax) + (ez - az) * (bz - az)) / L;
    const across = Math.abs((ex - ax) * (bz - az) - (ez - az) * (bx - ax)) / L;
    assert.ok(along > 0 && along < L && across < 1e-6, 'tige sous la poutre');
    assert.ok(c.restDir[1] < 0.95, 'fût jamais à la verticale');
  }
  assert.deepEqual(battery.blocks.map((b) => b.center), [column]);
  // Les notes passent toutes, d'une seule bille.
  const all = battery.launchers.flatMap((ci) => e.passes.cannons[ci].shots);
  assert.ok(all.length >= 110, `${all.length} notes jouées sur 120`);
  // Les conduites d'air passent au-dessus de la poutre.
  assert.ok(e.air.yTop > y + BRIDGE.depth, `branches à ${e.air.yTop}`);
});

test('barillet : une tourelle vise chaque note de son groupe depuis sa rotule, une bille à la fois', () => {
  const e = build({ kinds: ['revolver'] });
  const bass = e.instruments.find((i) => i.kind === 'bass');
  const battery = e.passes.batteries[bass.battery];
  assert.equal(battery.kind, 'revolver');
  const row = bass.model.row;
  const turrets = battery.launchers.map((ci) => e.passes.cannons[ci]);
  assert.ok(turrets.length < row.stations.length, 'moins de tourelles que de cibles');
  const covered = turrets.flatMap((c) => c.stations.map((st, i) => (st ? i : -1)).filter((i) => i >= 0));
  assert.deepEqual(covered.sort((a, b) => a - b), row.stations.map((_, i) => i));
  for (const c of turrets) {
    for (const st of c.stations.filter(Boolean)) close(st.mouth, c.pivot.map((v, m) => v + st.dir[m] * REVOLVER.barrel), 1e-9);
    // Visée calée quand la bille paraît dans le fût ; une seule à la fois dans le fût.
    c.launches.forEach((l, j) => {
      const shot = c.shots[j];
      assert.ok(Math.abs(l.time - (shot.time - shot.station.before)) < 1e-9);
      if (j) assert.ok(l.time >= c.launches[j - 1].time, 'tirs dans l\'ordre');
    });
  }
  const all = turrets.flatMap((c) => c.shots);
  assert.ok(all.length >= 110, `${all.length} notes jouées sur 120`);
});
