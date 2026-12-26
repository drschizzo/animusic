// Banc d'essai : passe des fichiers MIDI dans toute la chaîne (lecture, arrangement,
// chorégraphie, plans caméra) puis simule 60 images/s sur tout le morceau en appelant
// les mêmes fonctions de pose que les vues. Vérifie l'absence de NaN et mesure les temps.
//
//   node tools/bench.mjs fichier1.mid [fichier2.mid ...]

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseMidi } from '../src/core/midi.js';
import { assignRoles, buildEnsemble, groupParts } from '../src/core/arranger.js';
import { planShots, cameraAt } from '../src/core/director.js';
import { INSTRUMENTS } from '../src/core/instruments.js';
import { analyzeSong, deployAt, sectionAt } from '../src/core/sections.js';

const finite = (...vals) => vals.flat(Infinity).every((v) => typeof v !== 'number' || Number.isFinite(v));

function frame(ens, plan, t, song) {
  let bad = 0;
  const check = (...v) => {
    if (!finite(...v)) bad++;
  };
  for (const inst of ens.instruments) check(INSTRUMENTS[inst.kind].probe(inst.model, t));
  const cam = cameraAt(plan, t);
  check(cam.position, cam.target);
  ens.instruments.forEach((_, k) => check(deployAt(song, k, t)));
  check(sectionAt(song, t).energy);
  return bad;
}

for (const file of process.argv.slice(2)) {
  const buf = readFileSync(file);
  let t0 = performance.now();
  const song = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), basename(file));
  const parseMs = performance.now() - t0;

  const assigned = assignRoles(song.tracks);
  const roles = song.tracks.map((tr, ti) => {
    tr.role = assigned[ti];
    return `${tr.name}[${tr.program}]→${tr.role}(${tr.notes.length})`;
  });
  const parts = groupParts(song.tracks);
  const controls = song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs }));

  t0 = performance.now();
  const ens = buildEnsemble(parts, controls, song.tracks.map((t) => t.program ?? -1), { bench: true });
  const buildMs = performance.now() - t0;
  t0 = performance.now();
  const plan = planShots(ens);
  const planMs = performance.now() - t0;
  const structure = analyzeSong(ens);

  let bad = 0;
  let worst = 0;
  let frames = 0;
  t0 = performance.now();
  for (let t = ens.start; t <= ens.end; t += 1 / 60) {
    const f0 = performance.now();
    bad += frame(ens, plan, t, structure);
    worst = Math.max(worst, performance.now() - f0);
    frames++;
  }
  const avg = (performance.now() - t0) / Math.max(1, frames);

  const kinds = ens.instruments.map((i) => `${i.kind}: ${i.onsets.length} notes, ${INSTRUMENTS[i.kind].summary(i.model)}`);

  console.log(`\n== ${basename(file)} (${(ens.end - ens.start).toFixed(0)} s)`);
  console.log(`  pistes : ${roles.join(' | ')}`);
  console.log(`  instruments : ${kinds.join(' ; ') || 'aucun'}`);
  console.log(`  ${plan.shots.length} plans caméra · sections : ${structure.sections.map((s) => s.start.toFixed(0)).join(", ")} s`);
  console.log(
    `  lecture ${parseMs.toFixed(1)} ms · arrangement ${buildMs.toFixed(1)} ms · plans ${planMs.toFixed(1)} ms · ` +
      `pose/image moy ${avg.toFixed(3)} ms, pire ${worst.toFixed(2)} ms · valeurs invalides : ${bad}`,
  );
}
