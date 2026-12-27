// Mesure : à quelle distance la caméra du réalisateur passe-t-elle des tuyaux verticaux
// (descentes d'air, cuves, colonnes de verre, monte-billes) ? Un tuyau tout près de
// l'objectif mange l'image.
//
//   node tools/pillars.mjs [fichier.mid] [--seed n]
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseMidi } from '../src/core/midi.js';
import { assignRoles, buildEnsemble, groupParts } from '../src/core/arranger.js';
import { planShots, cameraAt, pillarsOf } from '../src/core/director.js';

const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith('.mid')) ?? 'public/morceaux/01-grieg-roi-de-la-montagne.mid';
const seed = args.includes('--seed') ? Number(args[args.indexOf('--seed') + 1]) : 0;
const buf = readFileSync(file);
const song = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), basename(file));
const assigned = assignRoles(song.tracks);
song.tracks.forEach((tr, i) => (tr.role = assigned[i]));
const ens = buildEnsemble(groupParts(song.tracks), song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs })), song.tracks.map((t) => t.program ?? -1));
const plan = planShots(ens, { seed });
const pillars = pillarsOf(ens);
console.log(`${pillars.length} tuyaux verticaux, ${plan.shots.length} plans`);
// Pour chaque image : distance horizontale au tuyau le plus proche (à hauteur), et la part
// de la largeur d'image qu'occupe le plus gros tuyau visible.
let near = 0, big = 0, frames = 0, worst = { d: Infinity }, worstW = { w: 0 };
const bad = new Map();
for (let t = ens.start; t <= ens.end; t += 1 / 30) {
  frames++;
  const cam = cameraAt(plan, t);
  const [x, y, z] = cam.position;
  const f = cam.target.map((v, k) => v - cam.position[k]);
  const fl = Math.hypot(...f);
  const tanH = Math.tan(((cam.fov ?? 40) * Math.PI) / 360) * (16 / 9);
  let dMin = Infinity, wMax = 0;
  for (const p of pillars) {
    const yy = Math.min(Math.max(y, p.y0), p.y1);
    const d = Math.hypot(p.x - x, yy - y, p.z - z) - p.r;
    dMin = Math.min(dMin, d);
    // Visible ? Profondeur le long de l'axe, largeur apparente.
    const depth = ((p.x - x) * f[0] + (yy - y) * f[1] + (p.z - z) * f[2]) / fl;
    if (depth <= 0.05) continue;
    const lat = Math.hypot(p.x - x - (f[0] / fl) * depth, p.z - z - (f[2] / fl) * depth);
    if (lat - p.r > depth * tanH) continue;
    wMax = Math.max(wMax, p.r / (depth * tanH));
  }
  const i = plan.shots.findIndex((s) => t >= s.start && t < s.end);
  if (dMin < 1.2) { near++; bad.set(i, (bad.get(i) ?? 0) + 1); }
  if (wMax > 0.12) { big++; bad.set(i, (bad.get(i) ?? 0) + 1); }
  if (dMin < worst.d) worst = { d: dMin, t };
  if (wMax > worstW.w) worstW = { w: wMax, t };
}
console.log(`caméra à moins de 1,2 m d'un tuyau : ${(near / 30).toFixed(1)} s ; tuyau > 12 % de l'image : ${(big / 30).toFixed(1)} s (sur ${(frames / 30).toFixed(0)} s)`);
console.log(`plus près : ${worst.d.toFixed(2)} m à ${worst.t?.toFixed(1)} s ; plus gros : ${(worstW.w * 100).toFixed(0)} % à ${worstW.t?.toFixed(1)} s`);
for (const [i, n] of [...bad].sort((a, b) => b[1] - a[1]).slice(0, 12)) { const s = plan.shots[i]; console.log(`  plan ${i} ${s?.type} [${s?.start.toFixed(1)}–${s?.end.toFixed(1)}] sujet ${s?.subject} : ${(n / 30).toFixed(1)} s`); }
