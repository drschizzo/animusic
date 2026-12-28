// Contrôle de la chute finale (models/cascade.js), hors navigateur : durée du calcul, billes enfoncées dans la machine ou
// l'une dans l'autre, billes perdues.
//
//   PRESENTATION=machine node tools/cascade.mjs [fichier.mid]

import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';

globalThis.document ??= {
  createElement: () => ({
    getContext: () => new Proxy({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }, { get: (t, k) => t[k] ?? (() => {}), set: () => true }),
  }),
};
const { setTheme } = await import('../src/core/theme.js');
setTheme(process.env.THEME);
const { parseMidi } = await import('../src/core/midi.js');
const { assignRoles, ensembleSteps, groupParts } = await import('../src/core/arranger.js');
const { exploreSteps } = await import('../src/models/trunks.js');
const { sliced, drain } = await import('../src/core/util.js');
const { mountInstruments } = await import('../src/stage/scene.js');
const { solidTriangles } = await import('../src/stage/solids.js');

const routing = {
  async search(job, candidates, target) {
    let best = null;
    for (const { ti, oi } of candidates.filter((c, k) => c.ti === 0 || k === 0)) {
      const attempt = drain(exploreSteps(job, ti, oi));
      if (attempt.arrived >= target) return attempt;
      if (!best || attempt.score > best.score) best = attempt;
    }
    return best;
  },
};
const file = process.argv[2] ?? 'public/morceaux/01-grieg-roi-de-la-montagne.mid';
const song = parseMidi(readFileSync(file));
const roles = assignRoles(song.tracks);
song.tracks.forEach((t, i) => (t.role = roles[i]));
const ens = await sliced(ensembleSteps(groupParts(song.tracks), song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs })), song.tracks.map((t) => t.program ?? -1), { presentation: process.env.PRESENTATION ?? 'machine', routing, meter: song.meter }), {});
const scene = new THREE.Group();
const mounted = mountInstruments(ens, song.tracks.map(() => new THREE.Color(1, 1, 1)), scene, {});
for (const v of mounted.views) v.update(ens.rosace.last + 7);
mounted.rosaceView.update(ens.rosace.last + 7);
const t0 = performance.now();
const tris = solidTriangles(scene);
console.log('triangles', tris.length / 9, 'relevés en', Math.round(performance.now() - t0), 'ms');
const box = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]];
let tiny = 0;
for (let i = 0; i < tris.length; i += 9) {
  let ext = 0;
  for (let k = 0; k < 3; k++) {
    const [a, b, c] = [tris[i + k], tris[i + 3 + k], tris[i + 6 + k]];
    const [lo, hi] = [Math.min(a, b, c), Math.max(a, b, c)];
    box[0][k] = Math.min(box[0][k], lo);
    box[1][k] = Math.max(box[1][k], hi);
    ext = Math.max(ext, hi - lo);
  }
  if (ext < 0.01) tiny++;
}
console.log('boîte', box.map((v) => v.map((x) => x.toFixed(2))), 'triangles < 1 cm', tiny);
const { rosace: r, tower } = ens;
console.log('rosace', r.R, r.center, r.hub, 'billes', r.seats.length, 'rayons', Math.min(...r.seats.map((s) => s.ball)), Math.max(...r.seats.map((s) => s.ball)), 'machine', tower?.half, tower?.crest, tower?.summit, 'fin', r.last, ens.end);

const { cascadeStart, simulateCascade, sizeAt } = await import('../src/models/cascade.js');
const { roomOf } = await import('../src/stage/scene.js');
const room = roomOf(ens, ens.stageRadius + (ens.air?.options.wallGap ?? 5));
const start = cascadeStart(r, room.homes);
if (room.homes) console.log('pistes sans instrument', new Set(r.seats.map((s) => s.track).filter((k) => !room.homes.has(k))).size, 'plateau', ens.stageRadius, 'mur', room.round);
const t1 = performance.now();
const job = { tris, start, ...room };
const run = simulateCascade(job);
console.log('simulation', Math.round(performance.now() - t1), 'ms ;', (run.track.byteLength / 1e6).toFixed(0), 'Mo ; chocs', run.hits.length / 6);

// Relecture : hauteurs, étalement, repos, billes l'une dans l'autre.
const at = (f, i) => [0, 1, 2].map((k) => run.origin[k] + run.track[(f * run.n + i) * 3 + k] * run.scale[k]);
for (let s = 1; s <= 13; s += 2) {
  const f = Math.min(run.frames - 1, s * run.rate);
  const left = start.at.reduce((c, t) => c + (t > run.from + s), 0);
  const free = [...Array(run.n).keys()].filter((i) => start.at[i] <= run.from + s - 0.1);
  const p = free.map((i) => at(f, i));
  const q = (list, x) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * x)]?.toFixed(1);
  let [deep, count] = [0, 0];
  const cells = new Map();
  const key = (a) => a.map((v) => Math.floor(v / 0.18)).join();
  free.forEach((i, k) => cells.set(key(p[k]), [...(cells.get(key(p[k])) ?? []), k]));
  free.forEach((i, k) => {
    const c = p[k].map((v) => Math.floor(v / 0.18));
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const m of cells.get([c[0] + x, c[1] + y, c[2] + z].join()) ?? []) {
      if (m <= k) continue;
      const over = sizeAt(start, i, run.from + f / run.rate - start.at[i]) + sizeAt(start, free[m], run.from + f / run.rate - start.at[free[m]]) - Math.hypot(...p[k].map((v, d) => v - p[m][d]));
      if (over > 0.004) (count++, (deep = Math.max(deep, over)));
    }
  });
  const f2 = Math.min(run.frames - 1, f + 6);
  const moving = free.filter((i, k) => Math.hypot(...at(f2, i).map((v, d) => v - p[k][d])) > 0.02).length;
  console.log(`+${s} s : ${left} dans la roue, ${moving} en mouvement ; x ${q(p.map((v) => v[0]), 0.05)}…${q(p.map((v) => v[0]), 0.95)}, y ${q(p.map((v) => v[1]), 0.1)} ${q(p.map((v) => v[1]), 0.5)} ${q(p.map((v) => v[1]), 0.9)}, z ${q(p.map((v) => v[2]), 0.05)}…${q(p.map((v) => v[2]), 0.95)} ; au sol ${p.filter((v) => v[1] < 0.12).length} ; paires enfoncées de plus de 4 mm : ${count} (${(deep * 1000).toFixed(0)} mm)`);
}

// Contrôle indépendant contre la machine : rayon de chaque bille et triangle le plus proche, sur un échantillon d'images.
const { sphereTest } = await import('../src/models/cascade.js');
const inside = sphereTest(tris);
let [bad, worst, tested] = [0, 0, 0];
const cases = [];
for (let f = 0; f < run.frames; f += 14)
  for (let i = f % 3; i < run.n; i += 3) {
    if (start.at[i] + 0.12 > run.from + f / run.rate) continue;
    tested++;
    const r = sizeAt(start, i, run.from + f / run.rate - start.at[i]);
    const deep = r - inside(...at(f, i), r);
    if (deep > 0.003) (bad++, cases.push([deep, f / run.rate + run.from - start.at[i], r, f, i, ...at(f, i)]));
    worst = Math.max(worst, deep);
  }
console.log(`contre la machine : ${tested} positions, ${bad} enfoncées de plus de 3 mm, pire ${(worst * 1000).toFixed(1)} mm`);
// Les pires : enfoncement (mm), secondes depuis le départ de la bille, rayon (mm), place.
for (const [deep, age, r, , , ...p] of cases.sort((a, b) => b[0] - a[0]).slice(0, 10)) console.log(`  ${(deep * 1000).toFixed(1)} mm, ${age.toFixed(2)} s après le départ, rayon ${(r * 1000).toFixed(0)}, en ${p.map((v) => v.toFixed(2))}`);
const ages = cases.map((c) => c[1]);
console.log('  dont', ages.filter((a) => a < 0.35).length, 'dans les 0,35 s du départ');

// La bande des tintements ; WAV=fichier.wav pour l'écouter.
const { tinkle, pitchesOf, lastChord } = await import('../src/models/tinkle.js');
const t2 = performance.now();
const pitches = pitchesOf(r.seats, start);
const sound = tinkle({ hits: run.hits, from: run.from, length: (run.frames - 1) / run.rate, pitches, radius: start.grown, half: (room.bounds[1] - room.bounds[0]) / 2 });
const rms = (k) => {
  const part = sound.left.subarray(k * sound.rate, (k + 1) * sound.rate);
  return (10 * Math.log10(part.reduce((m, v) => m + v * v, 1e-9) / part.length)).toFixed(0);
};
console.log(`tintements : accord ${lastChord(r.seats)}, notes ${Math.min(...pitches)}…${Math.max(...pitches)}, mixés en ${Math.round(performance.now() - t2)} ms ; niveau par seconde (dB) ${Array.from({ length: Math.floor(sound.left.length / sound.rate) }, (_, k) => rms(k)).join(' ')}`);
if (process.env.WAV) {
  const n = sound.left.length;
  const wav = Buffer.alloc(44 + n * 4);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(sound.rate, 24); wav.writeUInt32LE(sound.rate * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) (wav.writeInt16LE(Math.round(sound.left[i] * 32767), 44 + i * 4), wav.writeInt16LE(Math.round(sound.right[i] * 32767), 46 + i * 4));
  writeFileSync(process.env.WAV, wav);
}
