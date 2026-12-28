import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { planShots, cameraAt, pillarsOf, pipesOf, pipeDistance, DIRECTOR_DEFAULTS } from '../src/core/director.js';
import { ballPosition } from '../src/models/choreography.js';

// Billes pendant 0-20 s, puis un solo de batterie 20-30 s.
const balls = Array.from({ length: 80 }, (_, i) => ({ midi: 60 + (i % 12), time: i * 0.25, duration: 0.2, velocity: 0.8, track: 0 }));
const drums = Array.from({ length: 80 }, (_, i) => ({ midi: [36, 38, 42][i % 3], time: 20 + i * 0.125, duration: 0.1, velocity: 0.8, track: 1 }));
const ensemble = buildEnsemble({ balls, drums });

test('les plans couvrent tout le morceau sans trou', () => {
  const { shots } = planShots(ensemble);
  assert.ok(shots[0].start <= ensemble.start);
  assert.ok(shots[shots.length - 1].end >= ensemble.end);
  for (let i = 1; i < shots.length; i++) assert.equal(shots[i].start, shots[i - 1].end);
});

test('le solo de batterie est filmé', () => {
  const { shots } = planShots(ensemble);
  const drumsIndex = ensemble.instruments.findIndex((i) => i.kind === 'drums');
  // Plans qui couvrent le solo (le plan d'entrée de la batterie commence avant).
  assert.ok(shots.filter((s) => s.end > 20.5 && s.start < 31).some((s) => s.subject === drumsIndex));
  const solo = shots.filter((s) => s.start >= 20 && s.end <= 31);
  // Pendant le solo, on ne filme jamais les billes (silencieuses).
  const ballsIndex = ensemble.instruments.findIndex((i) => i.kind === 'balls');
  assert.ok(solo.every((s) => s.subject !== ballsIndex));
});

test('la caméra se déplace sans à-coup, sauf aux coupes franches', () => {
  const plan = planShots(ensemble);
  const cuts = plan.shots.filter((s) => s.cut).map((s) => s.start);
  let prev = cameraAt(plan, ensemble.start);
  for (let t = ensemble.start; t < ensemble.end; t += 0.01) {
    const p = cameraAt(plan, t);
    const d = Math.hypot(...p.position.map((v, k) => v - prev.position[k]));
    const atCut = cuts.some((c) => c > t - 0.0101 && c <= t + 1e-9);
    assert.ok(atCut || d < 0.25, `saut de ${d.toFixed(3)} m à t=${t.toFixed(2)}`);
    assert.ok(p.focus > 0 && Number.isFinite(p.focus));
    prev = p;
  }
});

test('les coupes franches tombent sur des temps forts', () => {
  const plan = planShots(ensemble);
  const kick = ensemble.instruments.find((i) => i.kind === 'drums').model.pieces.flatMap((p) => p.hits.map((h) => h.time));
  for (const s of plan.shots.filter((x) => x.cut)) assert.ok(kick.some((k) => Math.abs(k - s.start) < 1e-9) || balls.some((n) => Math.abs(n.time - s.start) < 1e-9));
});

test('une poursuite garde la bille dans le champ', () => {
  // Phrase rapide : rebonds en chaîne, donc des billes à suivre.
  const many = Array.from({ length: 200 }, (_, i) => ({ midi: 60 + ((i * 5) % 12), time: i * 0.35, duration: 0.2, velocity: 0.8, track: 0 }));
  const ens = buildEnsemble({ balls: many });
  const plan = planShots(ens, { followChance: 1 });
  const follows = plan.shots.filter((s) => s.type === 'follow');
  assert.ok(follows.length > 0);
  for (const s of follows) {
    for (let t = s.start + options(plan).blend; t < s.end; t += 0.05) {
      const cam = cameraAt(plan, t);
      const b = plan.balls.balls[s.ball];
      if (t > b.lastImpact) break;
      const p = ballPosition(plan.balls, b, t);
      // Angle entre l'axe de visée et la direction de la bille : moins de ~25°.
      const v = cam.target.map((x, k) => x - cam.position[k]);
      const w = p.map((x, k) => x - cam.position[k]);
      const cos = v.reduce((a, x, k) => a + x * w[k], 0) / (Math.hypot(...v) * Math.hypot(...w));
      assert.ok(cos > Math.cos((25 * Math.PI) / 180), `bille hors champ à t=${t.toFixed(2)}`);
    }
  }
});
const options = (plan) => plan.options;

test('plan déterministe', () => {
  assert.deepEqual(planShots(ensemble), planShots(ensemble));
});

// Orchestre : une mélodie aiguë (vents), des accords tenus (orgue), une basse, une
// batterie, et un clavier qui répond à la mélodie entre ses phrases.
const { full: orchestra, trio } = (() => {
  const melody = [];
  const answer = [];
  for (let bar = 0; bar < 12; bar++) {
    const t0 = bar * 4;
    const phrase = bar % 2 === 0 ? melody : answer;
    const base = bar % 2 === 0 ? 76 : 69;
    for (let i = 0; i < 6; i++) phrase.push({ midi: base + [0, 2, 4, 7, 4, 2][i], time: t0 + i * 0.5, duration: 0.45, velocity: 0.85, track: bar % 2 === 0 ? 0 : 4 });
  }
  const pads = Array.from({ length: 12 }, (_, b) => [48, 55, 64].map((m) => ({ midi: m, time: b * 4, duration: 3.9, velocity: 0.5, track: 1 }))).flat();
  const bass = Array.from({ length: 96 }, (_, i) => ({ midi: 36 + (i % 4 === 3 ? 7 : 0), time: i * 0.5, duration: 0.4, velocity: 0.7, track: 2 }));
  const drums = Array.from({ length: 192 }, (_, i) => ({ midi: [36, 42, 38, 42][i % 4], time: i * 0.25, duration: 0.1, velocity: 0.7, track: 3 }));
  return { full: buildEnsemble({ winds: melody, pads, bass, drums, keys: answer }), trio: buildEnsemble({ winds: melody, bass, keys: answer }) };
})();

test('le réalisateur suit la mélodie plutôt que la densité', () => {
  // (Sur vingt prises : dans une seule, cinquante secondes de musique ne font que huit plans, et un plan de plus change tout.)
  const time = new Map();
  for (let seed = 0; seed < 20; seed++)
    for (const s of planShots(orchestra, { seed }).shots) {
      const kinds = [s.subject, s.partner].filter((k) => k >= 0).map((k) => orchestra.instruments[k].kind);
      for (const kind of kinds) time.set(kind, (time.get(kind) ?? 0) + (s.end - s.start) / kinds.length / 20);
    }
  const melodic = (time.get('winds') ?? 0) + (time.get('keys') ?? 0);
  // La batterie joue 4 fois plus de notes que les vents, mais on écoute la mélodie.
  assert.ok(melodic > (time.get('drums') ?? 0) * 2, JSON.stringify([...time]));
  assert.ok(melodic > (time.get('pads') ?? 0) * 2 && melodic > (time.get('bass') ?? 0) * 1.5, JSON.stringify([...time]));
});

test('deux instruments qui se répondent sont cadrés ensemble', () => {
  // Sur plusieurs prises : le tirage décide du moment, pas de l'existence des dialogues.
  // (En trio, le clavier et les vents sont assez proches pour tenir dans un même plan.)
  const duos = Array.from({ length: 12 }, (_, seed) => seed).flatMap((seed) => planShots(trio, { duoChance: 1, seed }).shots.filter((s) => s.type === 'duo'));
  assert.ok(duos.length > 0);
  const kinds = (s) => [s.subject, s.partner].map((k) => trio.instruments[k].kind).sort().join('+');
  assert.ok(duos.every((s) => kinds(s) === 'keys+winds'), duos.map(kinds).join(', '));
});

test('la caméra ne traverse jamais un instrument', () => {
  for (const ens of [orchestra, ensemble]) {
    const plan = planShots(ens);
    for (let t = ens.start; t < ens.end; t += 0.05) {
      const { position: [x, y, z] } = cameraAt(plan, t);
      for (const ins of ens.instruments) {
        const f = ins.footprint;
        if (!f) continue;
        const dx = x - f.center[0];
        const dz = z - f.center[1];
        const lx = Math.cos(f.yaw) * dx - Math.sin(f.yaw) * dz;
        const lz = Math.sin(f.yaw) * dx + Math.cos(f.yaw) * dz;
        const inside = Math.abs(lx) < f.halfW && Math.abs(lz) < f.halfD && y < f.top + 0.3;
        assert.ok(!inside, `caméra dans ${ins.kind} à t=${t.toFixed(2)} (${[x, y, z].map((v) => v.toFixed(2))})`);
      }
      // Ni dans la tourelle, ni sous l'arc de lames.
      const r = Math.hypot(x, z);
      assert.ok(r > 2.4 || y > 1.9, `caméra dans la tourelle à t=${t.toFixed(2)}`);
    }
  }
});

test('la caméra ne traverse pas la scène en volant : glissement vers un cadrage voisin, coupe sinon', () => {
  for (const ens of [orchestra, ensemble]) {
    const plan = planShots(ens);
    const dt = 1 / 30;
    let prev = null;
    for (let t = ens.start; t < ens.end; t += dt) {
      const cam = cameraAt(plan, t);
      const d = cam.target.map((v, k) => v - cam.position[k]);
      const l = Math.hypot(...d);
      const aim = d.map((v) => v / l);
      const cut = plan.shots.some((s) => s.cut && s.start > t - dt - 1e-9 && s.start <= t + 1e-9);
      if (prev && !cut) {
        const speed = Math.hypot(...cam.position.map((v, k) => v - prev.position[k])) / dt;
        const turn = Math.acos(Math.min(1, aim[0] * prev.aim[0] + aim[1] * prev.aim[1] + aim[2] * prev.aim[2])) / dt;
        assert.ok(speed < 9, `caméra à ${speed.toFixed(1)} m/s à t=${t.toFixed(2)}`);
        assert.ok(turn < 1.6, `panoramique à ${((turn * 180) / Math.PI).toFixed(0)} °/s à t=${t.toFixed(2)}`);
      }
      prev = { position: cam.position, aim };
    }
    // Un plan qui ne coupe pas glisse vers un cadrage proche, en un temps borné.
    for (const s of plan.shots.filter((x) => !x.cut && x.blend)) assert.ok(s.blend <= options(plan).blendMax && s.blend <= (s.end - s.start) * 0.45 + 1e-9);
  }
});

test('l\'écran se partage entre tous les instruments qui jouent', () => {
  // Mélodie, basse et batterie jouent d'un bout à l'autre, deux minutes durant.
  const n = 240;
  const tune = Array.from({ length: n }, (_, i) => ({ midi: 72 + [0, 2, 4, 7, 9, 7, 4, 2][i % 8], time: i * 0.5, duration: 0.4, velocity: 0.85, track: 0 }));
  const low = Array.from({ length: n }, (_, i) => ({ midi: 36 + (i % 4 === 3 ? 7 : 0), time: i * 0.5, duration: 0.4, velocity: 0.7, track: 1 }));
  const kit = Array.from({ length: n * 2 }, (_, i) => ({ midi: [36, 42, 38, 42][i % 4], time: i * 0.25, duration: 0.1, velocity: 0.7, track: 2 }));
  const chords = Array.from({ length: 30 }, (_, b) => [48, 55, 64].map((m) => ({ midi: m, time: b * 4, duration: 3.9, velocity: 0.5, track: 3 }))).flat();
  const ens = buildEnsemble({ marimba: tune, bass: low, drums: kit, pads: chords });
  const plan = planShots(ens);
  const time = ens.instruments.map(() => 0);
  let framed = 0;
  let run = 0;
  let last = -9;
  for (const s of plan.shots) {
    if (s.subject < 0) continue;
    time[s.subject] += s.end - s.start;
    framed += s.end - s.start;
    run = s.subject === last ? run + 1 : 1;
    last = s.subject;
    assert.ok(run <= options(plan).maxRepeat, 'trop de plans d\'affilée sur le même instrument');
  }
  ens.instruments.forEach((ins, k) => {
    const share = time[k] / framed;
    // La mélodie est ce qu'on entend d'abord ; des accords posés toutes les quatre secondes ont moins à montrer.
    assert.ok(share >= (ins.kind === 'pads' ? 0.04 : 0.1), `${ins.kind} : ${(share * 100).toFixed(0)} % de l'écran`);
    assert.ok(share <= 0.6, `${ins.kind} : ${(share * 100).toFixed(0)} % de l'écran`);
  });
});

test('de rares inserts sur les machines, les instruments restent les vedettes', () => {
  const D = 180;
  const seq = (m0, track, step, dur, from = 0, to = D) =>
    Array.from({ length: Math.floor((to - from) / step) }, (_, i) => ({ midi: m0 + ((i * 5) % 12), time: from + i * step, duration: dur, velocity: 0.7 + 0.3 * (i % 4 === 0), track }));
  const e = buildEnsemble(
    { balls: seq(60, 0, 0.4, 0.2), bass: seq(36, 1, 0.5, 0.3), keys: seq(64, 2, 0.3, 0.2, 20, 160), bells: seq(72, 3, 0.8, 0.5, 40), pads: seq(48, 4, 2, 1.8) },
  );
  const { shots } = planShots(e);
  const inserts = shots.filter((s) => s.type === 'machine');
  assert.ok(inserts.length >= 1, 'au moins un insert sur un morceau de trois minutes');
  const total = shots[shots.length - 1].end - shots[0].start;
  // Parcours des rangées (filmés à travers leur instrument) et voies aériennes du réseau : le
  // spectacle des billes a droit à un peu plus de place que les machines du sol.
  const share = (list) => list.reduce((a, s) => a + s.end - s.start, 0) / total;
  const rides = inserts.filter((s) => ['ride', 'skyway', 'exchange', 'chain'].includes(s.machine));
  assert.ok(share(inserts.filter((s) => !rides.includes(s))) < 0.06, 'machines du sol : moins de 6 % du temps d\'écran');
  assert.ok(share(inserts) < 0.22, `en tout, moins de 22 % du temps d'écran (${(100 * share(inserts)).toFixed(0)} %)`);
  assert.ok(rides.length >= 1, 'au moins un parcours de rangée est montré');
  for (const s of inserts) {
    assert.ok(s.end - s.start <= (s.journey ? 7.2 : 4.1), `insert de ${(s.end - s.start).toFixed(1)} s`);
    assert.ok(s.cut, 'on coupe vers l\'insert');
    const next = shots[shots.indexOf(s) + 1];
    if (next) assert.ok(next.type !== 'machine' && next.cut, 'puis on coupe vers un instrument');
  }
  for (let i = 1; i < inserts.length; i++) assert.ok(inserts[i].start - inserts[i - 1].start >= 18, 'des inserts espacés');
});

test('le réalisateur privilégie la piste la plus forte, sans s’y fixer', () => {
  // Deux voix identiques pendant 90 s, l'une à plein volume (CC7 = 127), l'autre à 50.
  const line = (track) => Array.from({ length: 360 }, (_, i) => ({ midi: 64 + (i % 7), time: i * 0.25, duration: 0.2, velocity: 0.8, track }));
  const controls = [{ ccs: [{ time: 0, number: 7, value: 127 }] }, { ccs: [{ time: 0, number: 7, value: 50 }] }];
  const make = (loudKind) => {
    const parts = loudKind === 'keys' ? { keys: line(0), winds: line(1) } : { winds: line(0), keys: line(1) };
    const ens = buildEnsemble(parts, controls);
    const shots = planShots(ens).shots.filter((s) => s.subject >= 0 && s.partner === undefined && !s.entry);
    const time = (kind) => shots.filter((s) => ens.instruments[s.subject].kind === kind).reduce((a, s) => a + s.end - s.start, 0);
    return [time(loudKind), time(loudKind === 'keys' ? 'winds' : 'keys')];
  };
  for (const kind of ['keys', 'winds']) {
    const [loud, quiet] = make(kind);
    assert.ok(loud > quiet * 1.5, `${kind} fort : ${loud.toFixed(0)} s contre ${quiet.toFixed(0)} s`);
    assert.ok(quiet > 0, 'la piste discrète est montrée quand même');
  }
});

test('un solo est repéré et le soliste filmé pendant son solo', () => {
  // Piano en accords et sax en ligne calme pendant 110 s ; de 30 à 55 s, le sax part en solo :
  // notes rapides et plus fortes, le piano se fait discret.
  const keys = [];
  for (let t = 0; t < 110; t += 1) for (const midi of [60, 64, 67]) keys.push({ midi, time: t, duration: 0.9, velocity: t >= 30 && t < 55 ? 0.35 : 0.7, track: 0 });
  const winds = [];
  for (let t = 0; t < 110; ) {
    const solo = t >= 30 && t < 55;
    winds.push({ midi: 67 + Math.round(5 * Math.sin(t)), time: t, duration: solo ? 0.2 : 0.9, velocity: solo ? 0.95 : 0.6, track: 1 });
    t += solo ? 0.25 : 1;
  }
  const ens = buildEnsemble({ keys, winds });
  const sax = ens.instruments.findIndex((i) => i.kind === 'winds');
  const plan = planShots(ens);
  assert.equal(plan.solos.length, 1);
  const [so] = plan.solos;
  assert.equal(so.k, sax);
  assert.ok(Math.abs(so.start - 30) < 2 && Math.abs(so.end - 55) < 2.5, `solo ${so.start}–${so.end}`);
  // Pendant le solo, la caméra est surtout sur le soliste, sans s'y enfermer (contrechamps permis).
  let on = 0;
  for (const s of plan.shots) {
    const d = Math.min(so.end, s.end) - Math.max(so.start, s.start);
    if (d > 0 && s.subject === sax) on += d;
  }
  assert.ok(on > 0.6 * (so.end - so.start), `soliste filmé ${on.toFixed(1)} s sur ${(so.end - so.start).toFixed(1)}`);
  // Les plans successifs sur le soliste changent d'axe ou de grosseur : pas de saut à l'image.
  for (const s of plan.shots.slice(1)) {
    if (!s.cut || s.subject !== sax) continue;
    const [a, b] = [cameraAt(plan, s.start - 0.02), cameraAt(plan, s.start + 0.02)];
    const va = a.position.map((v, k) => v - a.target[k]);
    const vb = b.position.map((v, k) => v - b.target[k]);
    const same = Math.hypot(...a.target.map((v, k) => v - b.target[k])) < 1.5;
    const cos = va.reduce((x, v, k) => x + v * vb[k], 0) / Math.hypot(...va) / Math.hypot(...vb);
    const size = (p, v) => Math.hypot(...v) * Math.tan((p.fov * Math.PI) / 360);
    const ratio = size(b, vb) / size(a, va);
    assert.ok(!(same && cos > Math.cos(Math.PI / 6) && ratio > 0.75 && ratio < 1.33), `saut à ${s.start.toFixed(1)} s`);
  }
});

test('la caméra ne se colle jamais à un tuyau vertical (descentes d\'air, colonnes)', () => {
  const line = (base, track, n = 60, step = 0.3) => Array.from({ length: n }, (_, i) => ({ midi: base + (i % 7), time: i * step, duration: 0.25, velocity: 0.8, track }));
  const e = buildEnsemble({ balls: line(60, 0), plucked: line(55, 1), bass: line(36, 2), keys: line(64, 3, 60, 0.4) });
  const pillars = pillarsOf(e);
  assert.ok(pillars.length > 3, 'tuyaux recensés');
  const plan = planShots(e);
  let worst = Infinity;
  for (let t = e.start; t <= e.end; t += 1 / 15) {
    const [x, y, z] = cameraAt(plan, t).position;
    for (const p of pillars) {
      const dy = y < p.y0 ? p.y0 - y : y > p.y1 ? y - p.y1 : 0;
      worst = Math.min(worst, Math.hypot(Math.max(0, Math.hypot(x - p.x, z - p.z) - p.r), dy));
    }
  }
  assert.ok(worst > DIRECTOR_DEFAULTS.pillarGap - 0.05, `objectif à ${worst.toFixed(2)} m d'un tuyau`);
});

test('la caméra ne se colle jamais à une conduite horizontale (branches d\'air au-dessus de la scène)', () => {
  // Un travelling haut passait à 0,9 m d'une branche : elle barrait toute l'image.
  const line = (base, track, n = 60, step = 0.3) => Array.from({ length: n }, (_, i) => ({ midi: base + (i % 7), time: i * step, duration: 0.25, velocity: 0.8, track }));
  const e = buildEnsemble({ balls: line(60, 0), plucked: line(55, 1), bass: line(36, 2), keys: line(64, 3, 60, 0.4), winds: line(70, 4, 50, 0.45) });
  const pipes = pipesOf(e);
  assert.ok(pipes.length > 3, 'conduites recensées');
  for (const seed of [0, 1, 2]) {
    const plan = planShots(e, { seed });
    let worst = Infinity;
    let last = null;
    for (let t = e.start; t <= e.end; t += 1 / 30) {
      const p = cameraAt(plan, t).position;
      for (const o of pipes) worst = Math.min(worst, pipeDistance(o, p));
      // Sans saut d'un côté à l'autre d'une conduite (hors coupe franche).
      const cut = plan.shots.some((s) => s.cut && Math.abs(t - s.start) < 0.05);
      if (last && !cut) assert.ok(Math.abs(p[1] - last[1]) < 0.5, `saut vertical à ${t.toFixed(2)} s (prise ${seed})`);
      last = p;
    }
    assert.ok(worst > 0.9 * DIRECTOR_DEFAULTS.pillarGap, `objectif à ${worst.toFixed(2)} m d'une conduite (prise ${seed})`);
  }
});

test('un instrument qui joue pour la première fois est à l\'image', () => {
  // Billes seules, puis les vents entrent à 15 s, la basse à 27 s, les cordes pincées à 33 s.
  const balls = Array.from({ length: 160 }, (_, i) => ({ midi: 60 + (i % 12), time: i * 0.3, duration: 0.2, velocity: 0.8, track: 0 }));
  const winds = Array.from({ length: 40 }, (_, i) => ({ midi: 72 + (i % 5), time: 15 + i * 0.8, duration: 0.6, velocity: 0.7, track: 1 }));
  const bass = Array.from({ length: 40 }, (_, i) => ({ midi: 36 + (i % 4), time: 27 + i * 0.5, duration: 0.4, velocity: 0.7, track: 2 }));
  const plucked = Array.from({ length: 30 }, (_, i) => ({ midi: 64 + (i % 7), time: 33 + i * 0.4, duration: 0.3, velocity: 0.7, track: 3 }));
  const ens = buildEnsemble({ balls, winds, bass, plucked });
  for (const seed of [0, 1, 2, 3]) {
    const { shots } = planShots(ens, { seed });
    ens.instruments.forEach((ins, k) => {
      const f = ins.onsets[0];
      if (f < 1) return;
      const s = shots.find((x) => x.start <= f && x.end > f);
      assert.ok(s.subject === k || s.partner === k, `${ins.kind} entre à ${f} s sur un plan ${s.type} (prise ${seed})`);
      assert.ok(s.end >= f + 1, `le plan sur ${ins.kind} tient après sa première note`);
    });
  }
});

test('on suit des billes jusqu\'à leur note, et chaque instrument se montre en entier', () => {
  const D = 150;
  const seq = (m0, track, step, dur) => Array.from({ length: Math.floor(D / step) }, (_, i) => ({ midi: m0 + ((i * 5) % 12), time: i * step, duration: dur, velocity: 0.8, track }));
  const e = buildEnsemble({ balls: seq(60, 0, 0.8, 0.4), bass: seq(36, 1, 1.5, 1), plucked: seq(64, 2, 1.2, 0.5), keys: seq(67, 3, 0.6, 0.3) });
  const plan = planShots(e);
  const flights = plan.shots.filter((s) => s.type === 'flight');
  assert.ok(flights.length >= 2, `${flights.length} vols`);
  for (const s of flights) {
    assert.ok(s.start <= s.journey.t0, 'le plan s\'ouvre avant le départ');
    assert.ok(s.end >= s.strike + 1, 'on reste après la note');
    assert.ok(e.instruments[s.subject].onsets.some((t) => Math.abs(t - s.strike) < 0.03), 'c\'est une note du morceau');
  }
  const framed = plan.shots.filter((s) => s.subject >= 0 && s.type !== 'flight');
  const time = (l) => l.reduce((a, s) => a + s.end - s.start, 0);
  assert.ok(time(framed.filter((s) => s.whole)) > 0.3 * time(framed), 'des plans entiers');
  assert.ok(time(plan.shots.filter((s) => s.type === 'detail')) < 0.18 * D, 'peu de très gros plans');
});
