import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solvePass, frameOf, planPasses } from '../src/models/passes.js';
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
  const cannon = e.passes.cannons.find((c) => e.instruments[c.receiver] === bass);
  assert.ok(cannon, 'un canon vise la basse');
  assert.ok(cannon.shots.length >= 5, `${cannon.shots.length} passes`);
  // Une note = une bille : passe ou buse habituelle, jamais les deux.
  const row = bass.model.row;
  const own = new Set(row.shots.map((s) => s.time));
  for (const s of cannon.shots) assert.ok(!own.has(s.time));
  assert.equal(row.shots.length + cannon.shots.length, 120);
  assert.equal(row.stations.reduce((a, st) => a + st.shots.length, 0), row.shots.length);
  // Le canon a le temps de viser, et ne tire que pendant les fenêtres d'échange.
  for (let i = 1; i < cannon.launches.length; i++) assert.ok(cannon.launches[i].time - cannon.launches[i - 1].time >= e.passes.options.cannonGap - 1e-9);
  for (const s of cannon.shots) assert.ok(e.passes.windows.some(([a, b]) => s.time >= a && s.time < b));
});

test('échanges : la bille de passe frappe la corde à l\'instant de la note et finit dans son cornet', () => {
  const e = build();
  const cannon = e.passes.cannons[0];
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

// Marimba continu, basse par phrases séparées de silences : le morceau a plusieurs sections.
const phrases = [1, 33, 65].flatMap((t0) => Array.from({ length: 40 }, (_, i) => ({ midi: 36 + (i % 7), time: t0 + i * 0.5, duration: 0.3, velocity: 0.8, track: 2 })));
const marimba = Array.from({ length: 340 }, (_, i) => ({ midi: 60 + (i % 7), time: 1 + i * 0.25, duration: 0.2, velocity: 0.8, track: 0 }));

test('le canon central donne le départ : une bille par instrument au début de chaque section, rien entre', () => {
  assert.equal(buildEnsemble({ balls: marimba, bass: phrases }).passes, undefined, 'pas de passes hors du style « billes »');
  const e = buildEnsemble({ balls: marimba, bass: phrases }, [], [], { style: 'balls' });
  const { cues, options } = e.passes;
  assert.ok(cues.length >= 2, `${cues.length} débuts de section`);
  const cannon = e.passes.cannons.find((c) => c.mount === 'hub');
  assert.ok(cannon, 'le canon central tire');
  assert.equal(e.instruments[cannon.sender].kind, 'balls');
  close(cannon.pivot, [0, options.hubHeight, 0]);
  assert.ok(cannon.shots.length >= 1);
  // Chaque bille sert la première note de la basse après un début de section, une seule par section.
  const notes = phrases.map((n) => n.time);
  for (const shot of cannon.shots) {
    const cue = cues.find((c) => shot.time >= c - 0.1 && shot.time < c + options.cueWindow);
    assert.ok(cue !== undefined, `passe hors d'un départ à ${shot.time}`);
    assert.ok(!notes.some((t) => t >= cue - 0.1 && t < shot.time - 1e-6), 'la première note de la section');
  }
  assert.ok(cannon.shots.length <= cues.length);
  // Long lob : plus d'une seconde de vol, bien au-dessus des billes du marimba.
  const st = cannon.shots[0].station;
  assert.ok(st.flightIn > 1 && st.flightIn <= options.hubMaxFlight);
  // Mât haut : la rotule domine les estrades, ses lobs passent au-dessus de toute la scène.
  assert.ok(cannon.pivot[1] > 4);
  // Les tirs du mât sont triés et espacés, même s'il sert plusieurs instruments.
  for (const c of e.passes.cannons.filter((x) => x.mount === 'hub')) for (let i = 1; i < c.launches.length; i++) assert.ok(c.launches[i].time - c.launches[i - 1].time >= options.cannonGap - 1e-9);
  assert.equal(typeof planPasses, 'function');
});
