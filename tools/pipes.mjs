// Mesure : quelle part de l'image les conduites horizontales du réseau d'air (branches
// au-dessus de la scène, collecteur, compresseurs, cuves) mangent-elles dans les plans du
// réalisateur ? Une conduite tout près de l'objectif barre l'image.
//
//   node tools/pipes.mjs [fichier.mid] [--seed n]
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseMidi } from '../src/core/midi.js';
import { assignRoles, buildEnsemble, groupParts } from '../src/core/arranger.js';
import { planShots, cameraAt, pipesOf } from '../src/core/director.js';

const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith('.mid')) ?? 'public/morceaux/01-grieg-roi-de-la-montagne.mid';
const seed = args.includes('--seed') ? Number(args[args.indexOf('--seed') + 1]) : 0;
const buf = readFileSync(file);
const song = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), basename(file));
const assigned = assignRoles(song.tracks);
song.tracks.forEach((tr, i) => (tr.role = assigned[i]));
const ens = buildEnsemble(groupParts(song.tracks), song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs })), song.tracks.map((t) => t.program ?? -1));
const plan = planShots(ens, { seed });
const pipes = pipesOf(ens);

/** Plus grosse épaisseur apparente (part de la hauteur d'image) d'une conduite visible. */
export function biggest(cam, pipes, aspect = 16 / 9) {
  const p = cam.position;
  const f = cam.target.map((v, k) => v - p[k]);
  const fl = Math.hypot(...f);
  const fw = f.map((v) => v / fl);
  const right = [-fw[2], 0, fw[0]].map((v) => v / (Math.hypot(fw[0], fw[2]) || 1));
  const up = [right[1] * fw[2] - right[2] * fw[1], right[2] * fw[0] - right[0] * fw[2], right[0] * fw[1] - right[1] * fw[0]];
  const tv = Math.tan(((cam.fov ?? 40) * Math.PI) / 360);
  let best = 0;
  for (const o of pipes) {
    const L = Math.hypot(...o.b.map((v, k) => v - o.a[k]));
    const n = Math.max(2, Math.ceil(L / 0.1));
    for (let i = 0; i <= n; i++) {
      const q = o.a.map((v, k) => v + ((o.b[k] - v) * i) / n);
      const d = q.map((v, k) => v - p[k]);
      const depth = d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2];
      if (depth < 0.05) continue;
      const sx = (d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) / (depth * tv * aspect);
      const sy = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / (depth * tv);
      const m = o.r / (depth * tv); // demi-épaisseur en part de demi-hauteur
      if (Math.abs(sx) > 1 + m || Math.abs(sy) > 1 + m) continue;
      best = Math.max(best, Math.min(1, m)); // 2r / (2 tan · depth)
    }
  }
  return best;
}

let big = 0, frames = 0, worst = { w: 0 };
const bad = new Map();
for (let t = ens.start; t <= ens.end; t += 1 / 30) {
  frames++;
  const w = biggest(cameraAt(plan, t), pipes);
  if (w > 0.15) { big++; const i = plan.shots.findIndex((s) => t < s.end); bad.set(i, (bad.get(i) ?? 0) + 1); }
  if (w > worst.w) worst = { w, t };
}
console.log(`${pipes.length} conduites, ${plan.shots.length} plans ; conduite > 15 % de l'image : ${(big / 30).toFixed(1)} s sur ${(frames / 30).toFixed(0)} s ; pire : ${(worst.w * 100).toFixed(0)} % à ${worst.t?.toFixed(1)} s`);
for (const [i, n] of [...bad].sort((a, b) => b[1] - a[1]).slice(0, 10)) { const s = plan.shots[i]; console.log(`  plan ${i} ${s?.type} [${s?.start.toFixed(1)}–${s?.end.toFixed(1)}] sujet ${s?.subject} : ${(n / 30).toFixed(1)} s`); }
