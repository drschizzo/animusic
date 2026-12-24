import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineBalls, gateOpening, trunkDistance, engineLoad, stockAt, stackBalls, airPressure, riserDuty, dutyAt, channelAt } from '../src/models/trunks.js';
import { frameOf } from '../src/models/passes.js';
import { stationBall } from '../src/models/ballistics.js';
import { buildEnsemble } from '../src/core/arranger.js';
import { analyzeSong, deployAt } from '../src/core/sections.js';

const marimba = Array.from({ length: 100 }, (_, i) => ({ midi: 60 + (i % 5), time: 1 + i * 0.4, duration: 0.2, velocity: 0.8, track: 0 }));
const line = (midi0, track, step = 0.8, dur = 0.6) => Array.from({ length: 50 }, (_, i) => ({ midi: midi0 + (i % 6), time: 1 + i * step, duration: dur, velocity: 0.8, track }));
// Accords : trois notes ensemble, pour vérifier que leurs billes se suivent dans le tuyau.
const chords = Array.from({ length: 30 }, (_, i) => [48, 52, 55].map((midi) => ({ midi, time: 2 + i, duration: 0.7, velocity: 0.8, track: 1 }))).flat();
const drums = [36, 38, 42, 45, 49].flatMap((midi, k) => Array.from({ length: 20 }, (_, i) => ({ midi, time: 1 + i * 0.5 + k * 0.1, duration: 0.1, velocity: 0.8, track: 5 })));
const e = buildEnsemble({ balls: marimba, pads: chords, bass: line(36, 2, 0.25, 0.2), keys: line(64, 3, 0.2, 0.15), bells: line(72, 4), drums }, [], [], { style: 'balls' });
const tr = e.trunks;
const o = tr.options;

/** Vrai si le i-ème point d'une ligne est sur une figure (voir skyway.js), de la côte au retour sur la bande. */
const aloft = (l, i) => l.figures.some((f) => i > f.from && i < f.to);

test('réseau : au sol, de la tourelle vers les estrades, en tronçons droits sur une grille', () => {
  assert.ok(tr.lines.length >= 5, `${tr.lines.length} lignes`);
  assert.ok(tr.arrived >= tr.lines.length - 3, 'la plupart des lignes arrivent au pied de leur estrade');
  // Une seule ligne pour toute la batterie.
  assert.ok(tr.lines.filter((l) => l.kit).length <= 1);
  for (const l of tr.lines) {
    const pts = l.maze.points;
    // À plat, à hauteur de bande, sauf sur les ponts en dos d'âne et les voies aériennes.
    for (const p of pts.filter((_, i) => !aloft(l, i))) assert.ok(p[1] > o.beltY - 1e-9 && p[1] < o.beltY + o.bridgeRise + 1e-9, 'tapis à hauteur de bande (ou sur un pont)');
    // L'un des bouts est dans la rangée des départs d'un banc.
    const hub = l.kind === 'feed' ? pts[0] : pts[pts.length - 1];
    assert.ok(tr.banks.some((k) => Math.abs(hub[2] - k.z) < o.cell), 'départ sur la rangée d\'un banc');
    // Tracé propre : des tronçons parallèles ou perpendiculaires au bord de scène, peu de coudes.
    const flat = pts;
    let skew = 0;
    for (let i = 1; i < flat.length; i++) if (!aloft(l, i) && !aloft(l, i - 1) && Math.abs(flat[i][0] - flat[i - 1][0]) > 1e-6 && Math.abs(flat[i][2] - flat[i - 1][2]) > 1e-6) skew += Math.hypot(flat[i][0] - flat[i - 1][0], flat[i][2] - flat[i - 1][2]);
    // De biais seulement dans l'arrondi des coudes (quelques centimètres chacun).
    assert.ok(skew <= 0.16 * (l.turns + 1), `${skew.toFixed(2)} m de biais pour ${l.turns} coudes`);
    assert.ok(l.turns <= 20, `${l.turns} coudes`);
    if (l.arrived) {
      // La ligne plonge au bord de l'estrade de son instrument (n'importe où sur son pourtour),
      // ou de sa batterie s'il est joué de loin.
      const end = l.kind === 'feed' ? pts[pts.length - 1] : pts[0];
      const g = l.zone ?? e.instruments[l.instrument].footprint;
      const [dx, dz] = [end[0] - g.center[0], end[2] - g.center[1]];
      const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
      const out = Math.hypot(Math.max(0, Math.abs(c * dx - s * dz) - g.halfW), Math.max(0, Math.abs(s * dx + c * dz) - g.halfD));
      assert.ok(out < 1, `plongée à ${out.toFixed(2)} m du bord de l'estrade`);
    }
  }
});

test('réseau : deux tapis ne se touchent jamais (un pont passe au-dessus), et aucun ne passe sous une estrade', () => {
  const flats = tr.lines.map((l) => l.maze.points);
  // (Les voies aériennes ont leur propre contrôle, plus fin : voir skyway.test.js.)
  const samples = tr.lines.map((l) =>
    Array.from({ length: Math.ceil(l.maze.length / 0.03) + 1 }, (_, k) => Math.min(l.maze.length, k * 0.03))
      .filter((s) => !l.figures.some((f) => s > f.u0 && s < f.u1))
      .map((s) => l.maze.pointAt(s)),
  );
  for (let i = 0; i < samples.length; i++)
    for (let j = i + 1; j < samples.length; j++)
      for (const p of samples[i])
        for (const q of samples[j]) {
          const d = Math.hypot(p[0] - q[0], p[2] - q[2]);
          if (d > 2 * o.radius + 0.01) continue;
          // Au croisement, le bâti du pont passe au-dessus des capots de l'autre ligne.
          assert.ok(Math.abs(p[1] - q[1]) > 0.25, `lignes ${i} et ${j} à ${d.toFixed(3)} m, ${Math.abs(p[1] - q[1]).toFixed(3)} m l'une au-dessus de l'autre`);
        }
  for (const pts of flats)
    for (const p of pts)
      for (const ins of e.instruments) {
        const g = ins.footprint;
        if (!g) continue;
        const [dx, dz] = [p[0] - g.center[0], p[2] - g.center[1]];
        const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
        assert.ok(Math.abs(c * dx - s * dz) > g.halfW || Math.abs(s * dx + c * dz) > g.halfD, `tuyau sous l'estrade de ${ins.kind}`);
      }
});

test('machines : plantées dans l\'estrade, raccordées aux bouts de la rampe et du collecteur', () => {
  for (const l of tr.lines.filter((x) => x.riser && !x.kit)) {
    const ins = e.instruments[l.instrument];
    const f = frameOf(ins);
    const loop = ins.model.row.loop;
    const pts = l.riser.points;
    const [foot, joint] = l.kind === 'feed' ? [pts[0], pts[pts.length - 1]] : [pts[pts.length - 1], pts[0]];
    // Pied au niveau de l'estrade.
    assert.ok(Math.abs(foot[1] - f.toWorld([0, 0, 0])[1]) < 1e-9, 'pied au niveau de l\'estrade');
    // Alimentation : contre le bout de la rampe, sans y entrer ; retour : il sort du bout du collecteur, à travers le coude.
    const row = ins.model.row;
    const end = f.toWorld(l.kind === 'feed' ? loop[loop.length - 1] : [row.backAt, loop[0][1], loop[0][2]]);
    const d = Math.hypot(joint[0] - end[0], joint[1] - end[1], joint[2] - end[2]);
    if (l.kind === 'feed') assert.ok(d > 0.058 && d < 0.1, `raccord à ${d.toFixed(3)} m`);
    else assert.ok(d < 1e-6, `raccord du retour à ${d.toFixed(3)} m`);
    // Dans l'encombrement déclaré de l'instrument.
    const q = f.toLocal(foot);
    assert.ok(Math.abs(q[0]) <= ins.footprint.halfW && Math.abs(q[2]) <= ins.footprint.halfD);
  }
});

/** Billes d'une ligne à l'instant t : [{ ball, p, v, painted, belt }]. */
const at = (l, t) => {
  const out = [];
  lineBalls(tr, l, t, (ball, p, v, painted, belt) => out.push({ ball, p: [...p], v: [...v], painted, belt }));
  return out;
};

test('billes : une par tir, brutes au départ, peintes après la cabine, lâchées une à une par la porte', () => {
  for (const l of tr.lines) {
    const ins = e.instruments[l.instrument];
    const battery = ins.battery !== undefined ? e.passes.batteries[ins.battery] : null;
    const count = l.kit ? ins.model.shots.length : battery ? battery.launchers.reduce((a, i) => a + e.passes.cannons[i].shots.length, 0) : ins.model.row.shots.length;
    assert.equal(l.balls.length, count);
    const gap = (2 * l.ballRadius) / o.speed;
    for (let i = 1; i < l.balls.length; i++) assert.ok(l.balls[i].time - l.balls[i - 1].time >= gap, 'billes qui se touchent');
    // (Celles qu'échangent les instruments ont leur propre parcours : voir exchange.test.js.)
    const b = l.balls.find((x) => !x.from && !x.to);
    const find = (t) => at(l, t).find((x) => x.ball === b);
    const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (l.kind === 'feed') {
      // Tombée du distributeur, encore brute ; peinte une fois la cabine passée.
      const born = find(b.born + 0.01);
      assert.ok(born && born.belt && !born.painted);
      // Posée sur la bande : son centre est à un rayon (de bille brute) au-dessus.
      assert.ok(near(born.p, l.maze.pointAt(0)) < o.rawScale * l.ballRadius + 0.01);
      assert.ok(find(b.born + (l.paintAt + 0.05) / o.speed).painted);
      // Elle attend contre la porte, immobile, puis la porte s'ouvre et la lâche.
      const waiting = find(b.gate - 0.01);
      assert.ok(near(waiting.p, l.maze.pointAt(l.gateAt)) < l.ballRadius + 1e-6);
      assert.equal(Math.hypot(...waiting.v), 0);
      assert.ok(gateOpening(l, b.gate) > 0.9 && gateOpening(l, b.gate - 0.3) < 0.1);
      // Passé le haut de sa colonne, elle roule dans le tuyau de verre de la rampe jusqu'à son tir.
      const inRamp = find(b.time + 0.05);
      assert.equal(!!inRamp, b.time + 0.05 < (b.fired ?? b.time), 'dans la rampe jusqu\'à son tir');
      if (inRamp) assert.ok(near(inRamp.p, find(b.time - 1e-9).p) < 0.2, 'sans saut');
      if (b.fired) assert.equal(find(b.fired + 0.01), undefined, 'puis son instrument la prend');
      if (l.riser) {
        // Dans la rigole vitrée (ou sous le sol, sans rigole), puis dans le réservoir (s'il y en a un) jusqu'à sa montée.
        if (l.channel) {
          const c = find(b.enter - l.channel.total + l.channel.span / 2);
          const q = [0, 0, 0];
          channelAt(l.channel, l.channel.span / 2, q, [0, 0, 0]);
          assert.ok(c && !c.belt && near(c.p, q) < 1e-9, 'dans la rigole');
        } else assert.equal(find(b.enter - o.hidden / 2), undefined, 'sous le sol');
        if (l.reservoir && b.leave - b.enter > 0.1) {
          const w = find((b.enter + b.leave) / 2);
          assert.ok(w && !w.belt && Math.hypot(w.p[0] - l.reservoir.at[0], w.p[2] - l.reservoir.at[2]) < 1e-6, 'dans le réservoir');
          assert.ok(w.p[1] > l.reservoir.at[1] && w.p[1] < l.reservoir.at[1] + l.reservoir.height, 'dans la colonne');
        }
        const up = find(b.time - l.riserSpan / 2);
        assert.ok(up && !up.belt && trunkDistance(tr, up.p) < 0.06, 'dans sa colonne');
        assert.ok(near(find(b.time - 1e-9).p, l.riser.pointAt(l.riser.length)) < 1e-3, 'arrivée au bout de la rampe');
      }
    } else {
      // Avant sa colonne, elle roule dans le collecteur de verre, depuis le cornet qui l'a reçue.
      assert.equal(!!find(b.time - 0.05), (b.span ?? 0) >= 0.05, 'dans le collecteur');
      assert.equal(find(b.time - (b.span ?? 0) - 0.01), undefined);
      assert.ok(find(b.time + l.riserSpan / 2));
      if (l.channel) assert.ok(find(b.time + l.riserSpan + l.channel.cover + l.channel.span / 2), 'dans la rigole');
      else if (l.riser) assert.equal(find(b.time + l.riserSpan + l.hidden / 2), undefined, 'sous le sol');
      const back = find(b.time + l.riserSpan + (l.hidden ?? o.hidden) + l.mazeSpan / 2);
      assert.ok(back && back.belt && back.painted);
    }
  }
});

test('file d\'attente : sur un tapis, deux billes ne se chevauchent jamais', () => {
  for (const l of tr.lines) {
    const end = Math.min(l.balls[l.balls.length - 1].time, 15);
    for (let t = 0; t < end; t += 0.037) {
      const on = at(l, t).filter((x) => x.belt);
      for (let i = 1; i < on.length; i++) {
        const d = Math.hypot(...on[i].p.map((v, c) => v - on[i - 1].p[c]));
        assert.ok(d >= 2 * l.ballRadius - 1e-6, `${l.kind} à t=${t.toFixed(2)} : ${d.toFixed(3)} m`);
      }
    }
  }
});

test('passes au large des colonnes ; tous les instruments en place dès le début', () => {
  // (Les batteries elles-mêmes sont vérifiées dans passes.test.js ; ici, s'il y en a, leurs lobs.)
  const p = [0, 0, 0];
  for (const c of e.passes.cannons)
    for (const st of new Set(c.shots.map((s) => s.station)))
      for (let dt = -st.flightIn + 0.02; dt < 0; dt += 0.02) {
        stationBall(st, dt, p);
        assert.ok(trunkDistance(tr, p) >= 0.25, `passe à ${trunkDistance(tr, p).toFixed(2)} m d'une colonne`);
      }
  // La basse n'entre qu'à 60 s : sans réseau elle sortirait du sol à ce moment-là.
  const late = line(36, 2).map((n) => ({ ...n, time: n.time + 60 }));
  const withNet = buildEnsemble({ balls: marimba, bass: late }, [], [], { style: 'balls' });
  const song = analyzeSong(withNet);
  withNet.instruments.forEach((_, k) => assert.equal(deployAt(song, k, withNet.start), 1));
  const without = buildEnsemble({ balls: marimba, bass: late });
  assert.equal(without.trunks, undefined, 'pas de réseau hors du style « billes »');
  assert.equal(deployAt(analyzeSong(without), without.instruments.findIndex((i) => i.kind === 'bass'), without.start), 0);
});

test('salles des machines : un banc de chaque côté du marimba, hors de l\'arc de lames, chacun sa machine', () => {
  assert.equal(tr.banks.length, 2);
  const R = e.instruments.find((i) => i.kind === 'balls').model.radius;
  assert.deepEqual(tr.banks.map((k) => Math.sign(k.x)), [-1, 1]);
  for (const k of tr.banks) assert.ok(Math.abs(k.x) > R + o.bankGap, `banc en x = ${k.x.toFixed(2)}`);
  assert.equal(tr.engines.length, 2);
  // Chaque ligne part du banc de son côté de la scène (à une répartition près au milieu).
  for (const l of tr.lines) if (Math.abs(l.foot[0]) > 6) assert.equal(Math.sign((l.kind === 'feed' ? l.maze.pointAt(0) : l.maze.pointAt(l.maze.length))[0]), Math.sign(l.foot[0]));
});

test('salle des machines : un arbre devant la rangée des départs, que les tapis ne traversent pas', () => {
  for (const en of tr.engines) {
    assert.ok(['steam', 'motor'].includes(en.kind));
    assert.ok(en.z > en.z0 && en.z - en.z0 < 0.3, 'entre la rangée des départs et la tourelle');
    for (const l of tr.lines)
      for (const p of l.maze.points) {
        assert.ok(!(p[0] > en.xa - 0.1 && p[0] < en.xb + 0.1 && p[2] > en.z0 + 0.1 && p[2] < en.z + 0.2), `tapis sous l'arbre en ${p[0].toFixed(2)}, ${p[2].toFixed(2)}`);
        // Ni sous la machine à vapeur agrandie.
        if (en.box) assert.ok(!(p[0] > en.box.x0 && p[0] < en.box.x1 && p[2] > en.box.z0 + 0.3 && p[2] < en.box.z1), `tapis sous la machine en ${p[0].toFixed(2)}, ${p[2].toFixed(2)}`);
      }
  }
  // Le régulateur sent la charge : nulle avant la première bille lâchée, forte juste après une rafale.
  const gates = tr.gates;
  assert.equal(engineLoad(tr, gates[0] - 0.01), 0);
  assert.ok(engineLoad(tr, gates[5] + 0.01) > 1);
});

test('calibreuse : une bille brute est trop grosse, elle sort de la meule à sa taille', () => {
  for (const l of tr.lines.filter((x) => x.kind === 'feed')) {
    const b = l.balls[0];
    const seen = [];
    for (const dt of [0.01, (l.grindAt + 0.03) / o.speed]) lineBalls(tr, l, b.born + dt, (ball, p, v, paint, belt, scale) => ball === b && seen.push(scale));
    assert.deepEqual(seen, [o.rawScale, 1]);
  }
});

test('recyclage : décapée dans le bac, la bille remonte jusqu\'à la réserve du distributeur voisin, qui ne manque jamais', () => {
  const backs = tr.lines.filter((l) => l.recycle);
  assert.ok(backs.length >= 3, `${backs.length} bacs`);
  for (const back of backs) {
    const feed = back.pair;
    assert.equal(feed.pair, back);
    assert.equal(feed.instrument, back.instrument);
    const b = back.balls.find((x) => !x.to);
    const t0 = b.time + back.riserSpan + back.hidden + back.mazeSpan;
    const at = (u) => {
      let out = null;
      lineBalls(tr, back, t0 + u, (ball, p, v, paint) => ball === b && (out = { p: [...p], paint }));
      return out;
    };
    assert.equal(at(0.05).paint, 1, 'encore peinte en tombant dans le bac');
    assert.equal(at(back.decap[1] + 0.01).paint, 0, 'décapée au fond du bac');
    const top = at(back.recycleSpan - 0.01);
    assert.ok(Math.abs(top.p[0] - feed.maze.pointAt(0)[0]) < 0.01 && top.p[1] > o.stackTop - 0.05, 'au-dessus de la colonne de réserve');
    assert.equal(at(back.recycleSpan + 0.01), null, 'entrée dans la réserve');
    // Réserve : jamais vide quand le distributeur sert une bille, pile bornée par la colonne.
    for (const t of feed.stock.departures) assert.ok(stockAt(feed, t - 1e-6) >= 1);
    let n = 0;
    stackBalls(tr, feed, feed.balls[0].born + 0.5, () => n++);
    assert.ok(n >= 1 && n <= feed.stock.slots);
  }
});

test('réservoir d\'air : chaque tir de la tourelle fait baisser la pression, qui remonte ensuite', () => {
  const s = tr.shotTimes;
  assert.ok(s.length > 10);
  assert.equal(airPressure(tr, s[0] - 0.01), 1);
  const after = airPressure(tr, s[s.length - 1] + 0.01);
  assert.ok(after < 1 && airPressure(tr, s[s.length - 1] + 10) === 1);
});

test('réservoir : jamais plus de billes que la colonne n\'en tient, montées dans l\'ordre d\'arrivée', () => {
  const lines = tr.lines.filter((l) => l.reservoir);
  assert.ok(lines.length >= 1, `${lines.length} réservoirs`);
  for (const l of lines) {
    const balls = l.balls;
    for (let i = 1; i < balls.length; i++) {
      assert.ok(balls[i].enter >= balls[i - 1].enter, 'entrées dans l\'ordre');
      assert.ok(balls[i].enter <= balls[i].leave + 1e-9, 'entrée avant la montée');
    }
    for (let t = balls[0].enter; t < balls[balls.length - 1].leave; t += 0.05) {
      const inside = balls.filter((b) => b.enter <= t && t < b.leave).length;
      assert.ok(inside <= l.reservoir.capacity, `${inside} billes pour ${l.reservoir.capacity} places`);
    }
  }
});

test('machines des rangées : elles tournent pendant qu\'une bille y passe, et seulement alors', () => {
  const lines = tr.lines.filter((l) => l.riser && l.balls.length);
  assert.ok(lines.length >= 2);
  for (const l of lines) {
    const duty = riserDuty(l);
    for (const b of l.balls) {
      const [a, z] = l.kind === 'feed' ? [b.time - l.riserSpan, b.time] : [b.time, b.time + l.riserSpan];
      const mid = (a + z) / 2;
      assert.ok(dutyAt(duty, mid + 0.01) > dutyAt(duty, mid - 0.01), 'en marche pendant le passage');
    }
    // Entre deux intervalles de marche, à l'arrêt.
    for (let i = 1; i < duty.spans.length; i++) {
      const [, end] = duty.spans[i - 1];
      const [start] = duty.spans[i];
      if (start - end > 0.02) assert.ok(Math.abs(dutyAt(duty, start - 0.005) - dutyAt(duty, end + 0.005)) < 1e-9, 'arrêtée entre deux billes');
    }
  }
});
