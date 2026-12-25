import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { mintBalls } from '../src/models/mint.js';
import { pullAt } from '../src/models/command.js';
import { clearOfPath, fitsTower, scoreOf, towerBalls } from '../src/models/tower.js';
import { spin } from '../src/models/geartrain.js';
import { slideAt } from '../src/models/drawers.js';
import { stringVibration, wheelPress } from '../src/models/strings.js';
import { planPov } from '../src/core/pov.js';
import { clearView, planTowerShots } from '../src/core/towerShots.js';

const scale = (track, low, n, step, at = 1) => Array.from({ length: n }, (_, i) => ({ midi: low + ((i * 5) % 17), time: at + i * step, duration: step * 0.8, velocity: 0.8, track }));
const parts = (extra = []) => [
  { kind: 'drums', notes: Array.from({ length: 60 }, (_, i) => ({ midi: [36, 42, 38, 42, 49, 51][i % 6], time: 1 + i * 0.25, duration: 0.1, velocity: 0.8, track: 0 })) },
  { kind: 'marimba', notes: scale(1, 55, 60, 0.25) },
  { kind: 'plucked', notes: scale(2, 48, 40, 0.4) },
  { kind: 'bells', notes: scale(3, 72, 30, 0.5) },
  { kind: 'winds', notes: scale(4, 60, 30, 0.5) },
  { kind: 'bass', notes: scale(5, 32, 30, 0.5) },
  ...extra,
];
const build = (list, options = {}) => buildEnsemble(list, [], [], { style: 'balls', presentation: 'machine', ...options });
const ensemble = build(parts());
const { tower } = ensemble;

test('machine unique : tous les instruments sont sur le bâti, chacun avec sa voie', () => {
  assert.ok(tower);
  assert.equal(tower.lanes.length, ensemble.instruments.length);
  assert.deepEqual(tower.lanes.map((l) => l.instrument).sort(), ensemble.instruments.map((_, k) => k));
  assert.equal(ensemble.trunks, undefined);
});

test('les instruments s’emboîtent sans se pénétrer', () => {
  const bays = tower.bays.filter((b) => b.boxes);
  for (const a of bays)
    for (const b of bays) {
      if (a === b || a.x1 <= b.x0 || b.x1 <= a.x0) continue;
      // Vus de profil : aucun volume de l'un n'entre dans un volume de l'autre.
      for (const [p, q, h] of a.boxes) for (const [r, s, k] of b.boxes) assert.ok(q <= r + 1e-9 || s <= p + 1e-9 || h <= b.y || k <= a.y);
    }
});

test('un instrument descend devant la goulotte de son voisin', () => {
  const nest = build(parts(['marimba', 'keys', 'glass', 'glass', 'tesla', 'marimba'].map((kind, i) => ({ kind, notes: scale(6 + i, 55 + i, 30, 0.5) })))).tower;
  const columns = nest.columns.filter((c) => c.bays.length > 1);
  assert.ok(columns.some((c) => c.bays.some((b) => c.bays.some((q) => q.y > b.y && q.y < b.y + b.height))));
});

test('deux voies ne se croisent jamais, et aucune ne traverse le bâti', () => {
  const paths = tower.lanes.flatMap((l) => [l.feed, l.back].map((path) => ({ path, tube: l.tube })));
  const near = (a, b) => {
    for (let s = 0; s <= a.path.length; s += 0.05) {
      const p = a.path.pointAt(s);
      if (!clearOfPath(b.path, p, [p[0], p[1], p[2] + 1e-6], a.tube + b.tube)) return p;
    }
    return null;
  };
  paths.forEach((a, i) => paths.slice(i + 1).forEach((b) => assert.equal(near(a, b), null)));
  for (const { path, tube } of paths) for (const b of tower.frame.bars) if (b.look !== 'brace') assert.ok(clearOfPath(path, b.a, b.b, b.r + tube), JSON.stringify(b));
});

test('chaque note a sa bille : elle entre dans l’instrument avant sa frappe, sans en toucher une autre en route', () => {
  for (const l of tower.lanes) {
    const ins = ensemble.instruments[l.instrument];
    const shots = l.kit ? ins.model.shots : ins.model.row.shots;
    assert.equal(l.feeding.length, shots.length);
    assert.equal(l.returning.length, shots.length);
    for (const b of l.feeding) assert.ok(b.time <= (b.fired ?? b.strike) + 1e-9);
    for (const b of l.returning) assert.ok(b.time >= b.strike);
    // Sur la voie, l'écart entre deux billes qui se suivent ne descend pas sous leur diamètre.
    for (const [list, path] of [[l.feeding, l.feed], [l.returning, l.back]])
      for (let i = 1; i < list.length; i++) assert.ok((list[i].time - list[i - 1].time) * path.slowest >= 2 * l.ballRadius - 1e-9);
  }
});

test('une bille avance sans jamais sauter', () => {
  for (const lane of tower.lanes) {
    const last = new Map();
    for (let t = 2; t < 6; t += 1 / 60) {
      towerBalls(tower, lane, t, (b, p) => {
        const q = last.get(b);
        // (Au plus vite, une chute de la batterie ou un tube soufflé : une dizaine de m/s.)
        if (q && t - q.t < 0.02) assert.ok(Math.hypot(p[0] - q.p[0], p[1] - q.p[1], p[2] - q.p[2]) < 0.2);
        last.set(b, { t, p: [...p] });
      });
    }
  }
});

test('la caméra a toujours un plan, et des nombres finis', () => {
  const plan = planTowerShots(ensemble);
  for (let t = -8; t < ensemble.end + 8; t += 0.25) for (const v of [...plan.poseAt(t, 16 / 9).position, ...plan.poseAt(t, 16 / 9).target]) assert.ok(Number.isFinite(v));
  plan.shots.slice(1).forEach((s, i) => assert.equal(s.start, plan.shots[i].end));
});

test('pas de tournée de bille dans la machine unique : la caméra « Bille » le dit, sans panne', () => {
  assert.equal(planPov(ensemble), null);
});

test('les cordes frottées y sont une vielle à roue : une rangée comme les autres, dont la roue tient la note', () => {
  const bowed = build(parts([{ kind: 'bowed', notes: scale(6, 60, 20, 0.6) }]));
  const ins = bowed.instruments.find((i) => i.kind === 'bowed');
  assert.ok(bowed.tower && ins.model.row && Number.isFinite(bowed.start) && Number.isFinite(bowed.end));
  for (const s of ins.model.strings)
    for (const h of s.hits) {
      assert.ok(wheelPress(s, h.time + h.duration * 0.6) > 0.99);
      assert.ok(stringVibration(ins.model, s, h.time + h.duration * 0.95).amp > 0.5);
    }
  // L'orchestre garde son manège d'archets.
  assert.ok(buildEnsemble([{ kind: 'bowed', notes: scale(0, 60, 20, 0.6) }], [], [], { style: 'balls' }).instruments[0].model.bows);
});

test('au-delà de ce qu’elle peut porter, le morceau reste en orchestre', () => {
  assert.ok(!fitsTower(Array.from({ length: 30 }, () => ({ kind: 'keys', model: { row: {} } }))));
});

test('chaque bille monte à son cran, et n’en partage aucun', () => {
  for (const l of tower.lanes) {
    const tau = tower.options.pitch / (tower.options.lift * l.pace);
    for (let i = 0; i < l.feeding.length; i++) {
      const k = (l.feeding[i].time - l.feed.span) / tau;
      if (l.feeding[i].duo) continue; // (venue du voisin, voir duo.js)
      assert.ok(Math.abs(k - Math.round(k)) < 1e-6);
      if (i && !l.feeding[i - 1].duo) assert.ok(l.feeding[i].time - l.feeding[i - 1].time > tau - 1e-6);
    }
  }
});

test('deux roues qui engrènent ont la même vitesse à la denture, en sens contraires', () => {
  const list = tower.gears.filter((g) => g.kind !== 'flywheel');
  let pairs = 0;
  list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
    const far = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
    if (far > 1e-6) return void assert.ok(a.train === b.train || far > 0.1); // deux trains ne se touchent pas
    pairs++;
    assert.equal(a.train, b.train);
    assert.ok(Math.abs(a.omega * a.r + b.omega * b.r) < 1e-9);
  }));
  assert.ok(pairs >= 4);
});

test('aucune planche du châssis n’a de taille invalide', () => {
  for (const b of tower.frame.boards) assert.ok([...b.c, ...b.size].every(Number.isFinite) && Math.min(...b.size) > 0, JSON.stringify(b));
});

test('partition du cylindre : chaque note y est, au bon moment, du grave à l’aigu, sans en couvrir une autre', () => {
  const { pins } = tower.score;
  const note = (n, track) => pins.find((p) => p.track === track && Math.abs(p.on - n.time) < 1e-9);
  const low = note({ time: 1 }, 5); // basse, midi 32
  const high = note({ time: 1 }, 3); // cloches, midi 72
  assert.ok(low && high && low.x < high.x);
  const drum = { half: 2, r: 0.9, turn: 11 };
  const n = (midi, time, duration, track) => ({ midi, time, duration, track });
  // Unisson de deux voix, note longue, et une note répétée par la même voix.
  const { pins: q } = scoreOf(drum, [{ kind: 'keys', notes: [n(60, 1, 2, 0), n(60, 1.5, 2, 1), n(64, 1, 1, 0), n(64, 1.4, 1, 0)] }]);
  for (const a of q) for (const b of q) if (a !== b) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1e-9 || a.time + a.len <= b.time + 1e-9 || b.time + b.len <= a.time + 1e-9);
  assert.equal(new Set(q.map((p) => `${p.track} ${p.on} ${p.x}`)).size, 4);
});

test('un étage se voit : la caméra choisit d’où ses voisins le cachent le moins', () => {
  for (const b of tower.bays) assert.ok(clearView(tower, [b], 1).hidden < 0.65);
});

test('le cylindre frappe une bille par note lue, à l’instant où on l’entend', () => {
  const { mint, score, drum } = tower;
  const heard = new Set(score.attacks.map((n) => n.time));
  assert.ok(mint.births.length > 0 && mint.births.length <= score.attacks.length);
  for (const b of mint.births) assert.ok(heard.has(b.time));
  // Elle ne rentre jamais dans le cylindre, et finit dans la cuve.
  for (const p of mint.table) assert.ok(Math.hypot(...p) >= drum.r + mint.radius);
  const [z, y] = mint.table[mint.table.length - 1];
  assert.ok(y + drum.y < tower.vat.top && z + drum.z < tower.vat.z1 && z + drum.z > tower.zl);
});

test('les billes frappées avancent sans saut et ne se touchent pas', () => {
  const { mint } = tower;
  mint.table.slice(1).forEach((p, i) => assert.ok(Math.hypot(p[0] - mint.table[i][0], p[1] - mint.table[i][1]) < 0.06));
  for (let t = 0; t < 12; t += 1 / 30) {
    const at = [];
    mintBalls(tower, t, (b, p) => at.push([...p]));
    for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(...at[i].map((v, k) => v - at[j][k])) > 2 * mint.radius - 0.002);
  }
});

test('une bille qui a joué revient en acier : la voie le dit', () => {
  const lane = tower.lanes[0];
  const seen = { before: 0, after: 0 };
  for (let t = 0; t < 12; t += 0.1)
    towerBalls(tower, lane, t, (b, p, v, played) => {
      if (played) assert.ok(t >= b.strike - 1e-9);
      else assert.ok(t <= (b.fired ?? b.strike) + 1e-9);
      seen[played ? 'after' : 'before']++;
    });
  assert.ok(seen.before && seen.after);
});

test('le réalisateur montre chaque instrument à son entrée, et surtout ceux qui jouent', () => {
  const late = build(parts([{ kind: 'laser', notes: scale(5, 70, 40, 0.3, 14) }]));
  const { shots } = planTowerShots(late);
  const k = late.instruments.findIndex((i) => i.kind === 'laser');
  const shot = shots.find((s) => s.start <= 14.05 && s.end > 14.05);
  assert.ok(shot.subjects?.includes(k), 'l’entrée tardive est à l’image dès sa première note');
  assert.ok(shot.start <= 14 && shot.end >= 15.5);
  const seen = new Set(shots.flatMap((s) => s.subjects ?? []));
  // (Six entrées à la fois dans un morceau de quinze secondes : il peut en manquer une.)
  assert.ok(seen.size >= late.instruments.length - 1);
  const time = (of) => shots.filter(of).reduce((sum, s) => sum + s.end - s.start, 0);
  assert.ok(time((s) => s.type === 'bay') > time((s) => ['heart', 'mint', 'ride'].includes(s.type)));
});

test('la caméra ne file pas : jamais plus de 65° par seconde à l’intérieur d’un plan', () => {
  const plan = planTowerShots(ensemble);
  const dt = 1 / 30;
  const aim = (t) => {
    const { position: p, target: q } = plan.poseAt(t, 16 / 9);
    const d = q.map((v, k) => v - p[k]);
    return d.map((v) => v / Math.hypot(...d));
  };
  for (const s of plan.shots)
    for (let t = s.start; t < s.end - dt * 1.5; t += dt) {
      const [a, b] = [aim(t), aim(t + dt)];
      assert.ok(Math.hypot(...a.map((v, k) => v - b[k])) / dt < (65 * Math.PI) / 180);
    }
});

test('chaque instrument est commandé par sa tringle : l’impulsion part du cylindre et arrive quand la trappe s’ouvre', () => {
  assert.equal(tower.command.length, tower.lanes.filter((l) => !l.kit).length);
  for (const c of tower.command) {
    const lane = tower.lanes.find((l) => l.instrument === c.instrument);
    assert.equal(c.times.length, lane.feeding.length);
    for (const b of lane.feeding.filter((q) => q.fired)) {
      assert.ok(c.times.some(([a, e]) => a < e && Math.abs(e - b.fired) < 1e-9 && e < b.strike));
      assert.ok(pullAt(c, c.path.length, b.fired) > 0.95);
    }
    // Aucune ne coupe une voie.
    for (const l of tower.lanes) for (const path of [l.feed, l.back]) c.points.slice(1).forEach((p, i) => assert.ok(clearOfPath(path, c.points[i], p, l.tube)));
  }
});

test('les élévateurs voisins diffèrent, et aucun ne ralentit la bille', () => {
  for (const side of [-1, 1]) {
    const kinds = tower.lanes.filter((l) => l.side === side).map((l) => l.chain.kind);
    kinds.slice(1).forEach((k, i) => assert.notEqual(k, kinds[i]));
  }
  assert.ok(new Set(tower.lanes.map((l) => l.chain.kind)).size >= 4);
});

test('l’échappement avance d’un cran à chaque temps, et se repose entre deux', () => {
  const meter = Array.from({ length: 80 }, (_, i) => ({ time: i * 0.6, bar: i % 4 === 0 }));
  const { escape, crown, clock, gears, turn, bar } = build(parts(), { meter }).tower;
  assert.equal(bar, 2.4);
  for (let i = 2; i < 60; i++) {
    const t = i * 0.6;
    assert.ok(Math.abs(escape.count(t + 0.2) - i) < 1e-9 && Math.abs(escape.count(t + 0.59) - i) < 1e-9);
    assert.ok(Math.abs(escape.swing(t)) < 1e-6); // le balancier passe au point mort sur le temps
    assert.ok(escape.side(t + 0.2) * escape.side(t + 0.8) < 0);
    // Une demi-dent par temps.
    assert.ok(Math.abs(crown.omega * (clock(t + 0.8) - clock(t + 0.2)) - crown.pitch / 2) < 1e-9);
  }
  assert.ok(Math.abs(gears[0].omega * turn - 2 * Math.PI) < 1e-9);
});

test('le trieur : chaque bille frappée retombe dans l’entonnoir de son instrument, sans en toucher une autre', () => {
  const { sorter, mint } = tower;
  assert.ok(sorter && mint.births.length > 100 && sorter.missed < mint.births.length * 0.05);
  for (const b of mint.births) {
    const lane = tower.lanes.find((l) => ensemble.instruments[l.instrument].tracks.includes(b.track));
    const T = b.route.span;
    assert.equal(b.route.lane, lane);
    assert.ok(Math.abs(b.x + b.route.vx * T - lane.chain.x) < 1e-9);
    assert.ok(Math.abs(sorter.y + b.route.vy * T - 4.905 * T * T - sorter.floor) < 1e-9);
    assert.ok(Math.hypot(b.route.vx, b.route.vy) < sorter.speed); // un rebond n'ajoute pas de vitesse
  }
});

test('une bille qui joue deux instruments arrive chez le second à temps pour sa note, et n’est jamais en double', () => {
  const kinds = ['marimba', 'plucked', 'bells', 'winds', 'bass', 'glass', 'plucked', 'winds', 'marimba', 'bells'];
  const e = build(parts(kinds.map((kind, i) => ({ kind, notes: scale(6 + i, 50 + 2 * i, 60, 0.3 + 0.02 * i, 1 + i * 0.03) }))));
  const { duos } = e.tower;
  assert.ok(duos.length > 0);
  for (const { from, to, path } of duos) {
    const shared = to.feeding.filter((b) => b.duo);
    assert.ok(shared.length >= 4);
    for (const b of shared) {
      const one = b.duo.from;
      assert.equal(one.duo.to, b);
      assert.ok(from.returning.includes(one) && one.strike < b.strike);
      assert.ok(Math.abs(one.time + path.span - b.time) < 1e-9); // aucun arrêt en route
      assert.ok(b.time + b.run.length / to.run <= b.fired + 1e-6);
      // Au même instant, elle n'est comptée que dans une voie.
      const t = b.time - path.span / 2;
      const seen = [];
      for (const l of [from, to]) towerBalls(e.tower, l, t, (q) => (q === one || q === b) && seen.push(q));
      assert.deepEqual(seen, [b]);
    }
  }
});

test('au refrain, les étages sortent à temps, et les billes ne quittent jamais leur voie', () => {
  // Doux, fort, doux : la machine s'ouvre sur le passage fort.
  const kinds = ['marimba', 'plucked', 'bells', 'winds', 'bass', 'glass'];
  const notes = (i) => {
    const list = scale(8 + i, 50 + 2 * i, 180, 0.25, 1 + i * 0.03);
    list.forEach((n) => (n.velocity = n.time > 16 && n.time < 32 ? 1 : 0.2));
    return list;
  };
  const e = build(parts(kinds.map((kind, i) => ({ kind, notes: notes(i) }))));
  const { tower: T } = e;
  assert.ok(T.drawers, 'aucun étage ne sort');
  const { slides, spans } = T.drawers;
  for (const [k, s] of slides) {
    assert.ok(s.travel >= 0.25 && s.travel <= 0.9 + 1e-9);
    for (const [a, b] of spans) for (const t of [a, (a + b) / 2, b]) assert.ok(Math.abs(slideAt(T, k, t) - s.travel) < 1e-6);
    assert.equal(slideAt(T, k, spans[0][0] - 4), 0);
    // Le tronçon télescopique est assez long pour garder son recouvrement.
    for (const leg of [s.feed, s.back]) assert.ok(leg.length >= s.travel + 0.1);
  }
  // D'une image à l'autre, aucune bille ne saute.
  for (const [, s] of slides) {
    const last = new Map();
    for (let t = spans[0][0] - 3; t < spans[0][0] + 1; t += 1 / 60) {
      towerBalls(T, s.lane, t, (b, p, v, played) => {
        const key = `${b.strike} ${b.time} ${played}`;
        const q = last.get(key);
        if (q && t - q.t < 0.02) assert.ok(Math.hypot(p[0] - q.p[0], p[1] - q.p[1], p[2] - q.p[2]) < 0.2, `saut à ${t}`);
        last.set(key, { t, p: [...p] });
      });
    }
  }
});

test('un train d’engrenages suit son instrument : départ doux, silence, arrêt', () => {
  const { turn, level } = spin([1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]);
  assert.equal(level(0.9), 0);
  assert.ok(level(2.5) > 0.7 && level(9) < 0.02);
  let before = 0;
  for (let t = 0.5; t < 10; t += 1 / 60) {
    const v = (turn(t + 1 / 60) - turn(t)) * 60;
    assert.ok(v >= -1e-9 && Math.abs(v - before) < 0.03, `à-coup à ${t}`); // jamais de saut de vitesse
    before = v;
  }
  for (const c of tower.trains) assert.ok(tower.lanes.some((l) => l.instrument === c.instrument));
});
