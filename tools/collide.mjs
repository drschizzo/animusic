// Détecteur d'interpénétrations : construit la scène Three.js hors navigateur (mêmes
// vues que l'application) puis vérifie
//   1. qu'aucune bille ne traverse une pièce solide, sur tout son parcours (vol, rebond
//      vers la gouttière, gouttière, entonnoir, tube de retour) ;
//   2. qu'aucun instrument n'en chevauche un autre (boîtes englobantes de leurs pièces) ;
//   3. que deux billes ne se touchent jamais (marimba et stations de la batterie).
// Chaque morceau est vérifié dans les deux styles : bras et mécanismes, puis billes.
//
//   node tools/collide.mjs [fichier.mid ...]     (sans argument : morceau de démonstration)
//
// PLAN=canyon impose un plan de scène (voir src/core/stagePlans.js).
// PRESENTATION=machine contrôle la machine unique (voir src/models/tower.js), en style « billes ».
// Chaque morceau, dans chaque style, est contrôlé dans son propre processus, plusieurs à la fois.
//
// Code de sortie 1 s'il reste une collision. Les constats sur les robots-caméras, qu'on ne voit
// presque jamais, sont affichés (⚠) sans faire échouer le contrôle.

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

// Les matériaux dessinent leurs textures dans des canvas : un faux canvas suffit ici.
globalThis.document ??= {
  createElement: () => ({
    // Dessin au pinceau (sérigraphie de la console, écrans) : toute autre méthode ne fait rien.
    getContext: () => new Proxy({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }, { get: (t, k) => t[k] ?? (() => {}), set: () => true }),
  }),
};

const { parseMidi, demoSong } = await import('../src/core/midi.js');
const { assignRoles, ensembleSteps, groupParts } = await import('../src/core/arranger.js');
const { exploreSteps } = await import('../src/models/trunks.js');
const { ballPosition, ballScale, activeBallRange } = await import('../src/models/choreography.js');
const { laneBall, laneBalls } = await import('../src/models/kitLane.js');
const { stationBall, polyline } = await import('../src/models/ballistics.js');
const { lowerBound, upperBound, sliced, drain } = await import('../src/core/util.js');
const { mountInstruments } = await import('../src/stage/scene.js');
const { SHEAF_HUB, BRIDGE, REVOLVER, RAMP, RELAY } = await import('../src/models/passes.js');
const { planShots } = await import('../src/core/director.js');
const { planCrew, robotAt } = await import('../src/core/crew.js');
const { towerBalls } = await import('../src/models/tower.js');
const { slideAt } = await import('../src/models/drawers.js');
const { mintBalls } = await import('../src/models/mint.js');

const { BallPool } = await import('../src/views/ballPool.js');
const { mood, TROUPE } = await import('../src/models/creature.js');
const TUMBLER = TROUPE.findIndex((c) => c.name === 'casse-cou');

const CELL = 0.5;
const tmpP = [0, 0, 0];

/** Triangles monde des pièces solides d'un groupe, rangés dans une grille. */
function collectTriangles(root, label, grid, list) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    // `carrier` : cuvette qui porte la bille et bouge avec elle (piston des cors).
    if (!o.isMesh || (o.isInstancedMesh && !o.userData.unfold) || o.userData.fx || o.userData.batched || o.userData.carrier || !o.visible) return;
    // Pièces instanciées solides (touches, marteaux…) : chaque instance compte comme une pièce.
    const matrices = o.isInstancedMesh
      ? Array.from({ length: o.count }, (_, i) => o.getMatrixAt(i, new THREE.Matrix4()).premultiply(o.matrixWorld))
      : [o.matrixWorld];
    for (const matrix of matrices) collectMesh(o, matrix, label, grid, list);
  });
}

function collectMesh(o, matrix, label, grid, list) {
  {
    const g = o.geometry;
    const pos = g.attributes.position;
    const idx = g.index;
    const n = idx ? idx.count : pos.count;
    const name = `${label}/${o.name || g.type}@${fmt(new THREE.Vector3().setFromMatrixPosition(matrix))}`;
    for (let i = 0; i < n; i += 3) {
      const tri = new THREE.Triangle();
      const ids = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k));
      [tri.a, tri.b, tri.c].forEach((v, k) => v.fromBufferAttribute(pos, ids[k]).applyMatrix4(matrix));
      const box = new THREE.Box3().setFromPoints([tri.a, tri.b, tri.c]);
      // Boîte du triangle à plat (rejet rapide dans sphereHit) ; `stamp` : déjà vu par l'appel en cours.
      const entry = { tri, name, mesh: o, min: box.min.toArray(), max: box.max.toArray(), stamp: 0 };
      list.push(entry);
      for (let x = Math.floor(box.min.x / CELL); x <= Math.floor(box.max.x / CELL); x++)
        for (let y = Math.floor(box.min.y / CELL); y <= Math.floor(box.max.y / CELL); y++)
          for (let z = Math.floor(box.min.z / CELL); z <= Math.floor(box.max.z / CELL); z++) {
            const key = cellKey(x, y, z);
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(entry);
          }
    }
  }
}

/** Range dans une grille des triangles déjà relevés. */
function sow(list, grid) {
  for (const e of list) {
    const [a, b] = [e.min, e.max].map((v) => v.map((c) => Math.floor(c / CELL)));
    for (let x = a[0]; x <= b[0]; x++)
      for (let y = a[1]; y <= b[1]; y++)
        for (let z = a[2]; z <= b[2]; z++) {
          const key = cellKey(x, y, z);
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(e);
        }
  }
}

/** Avance un relevé de dz, sur place (deux millions de triangles : pas de copie). */
function shiftRelief(solid, dz) {
  if (!dz) return;
  for (const e of solid.list) {
    for (const v of [e.tri.a, e.tri.b, e.tri.c]) v.z += dz;
    e.min[2] += dz;
    e.max[2] += dz;
  }
  solid.grid.clear();
  sow(solid.list, solid.grid);
  solid.box.min.z += dz;
  solid.box.max.z += dz;
}

const fmt = (v) => `(${v.x.toFixed(1)}, ${v.y.toFixed(1)}, ${v.z.toFixed(1)})`;
const _p = new THREE.Vector3();
const _q = new THREE.Vector3();

/** Clé numérique d'une case de la grille (cases de -512 à 511 sur chaque axe : ±256 m). */
const cellKey = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
let stamp = 0;

/** Triangle le plus profondément pénétré par la sphère (centre c, rayon r), ou null. */
function sphereHit(grid, c, r, skip) {
  let worst = null;
  const call = ++stamp;
  const r2 = r * r;
  for (let x = Math.floor((c.x - r) / CELL); x <= Math.floor((c.x + r) / CELL); x++)
    for (let y = Math.floor((c.y - r) / CELL); y <= Math.floor((c.y + r) / CELL); y++)
      for (let z = Math.floor((c.z - r) / CELL); z <= Math.floor((c.z + r) / CELL); z++) {
        const cell = grid.get(cellKey(x, y, z));
        if (!cell) continue;
        for (const e of cell) {
          if (e.stamp === call) continue;
          e.stamp = call;
          // Rejet rapide : la sphère n'atteint pas la boîte du triangle.
          const dx = Math.max(e.min[0] - c.x, 0, c.x - e.max[0]);
          const dy = Math.max(e.min[1] - c.y, 0, c.y - e.max[1]);
          const dz = Math.max(e.min[2] - c.z, 0, c.z - e.max[2]);
          if (dx * dx + dy * dy + dz * dz >= r2 || skip?.(e)) continue;
          e.tri.closestPointToPoint(c, _q);
          const d = _q.distanceTo(c);
          if (d < r && (!worst || d < worst.d)) worst = { d, e, q: _q.clone() };
        }
      }
  return worst;
}

/** Le même choix de tracé que l'application (core/trunkPool.js), sans ses fils : on contrôle ce qui s'affiche. */
const appRouting = {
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

async function check(name, song, style) {
  const roles = assignRoles(song.tracks);
  song.tracks.forEach((t, i) => (t.role = roles[i]));
  const parts = groupParts(song.tracks);
  const controls = song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs }));
  const ens = await sliced(ensembleSteps(parts, controls, song.tracks.map((t) => t.program ?? -1), { style, plan: process.env.PLAN ?? null, presentation: process.env.PRESENTATION ?? 'orchestra', meter: song.meter, passes: { trunkOptions: { pool: appRouting }, ...(process.env.KINDS ? { kinds: process.env.KINDS.split(',') } : {}) } }));
  const colors = song.tracks.map(() => new THREE.Color(1, 1, 1));
  const scene = new THREE.Group();
  const mounted = mountInstruments(ens, colors, scene, { freeze: !process.env.NO_FREEZE });
  const views = ens.instruments.map((inst, k) => {
    const view = mounted.views[k];
    view.update(-100); // pose de repos
    return { inst, lift: mounted.lifts[k], view };
  });

  const problems = [];
  const warnings = []; // robots-caméras : signalés, non bloquants

  // 1. Billes contre pièces solides (canons exclus : la bille en sort).
  const balls = views.find((v) => v.inst.kind === 'balls');
  if (balls) {
    const grid = new Map();
    const list = [];
    for (const v of views) collectTriangles(v.lift, v.inst.kind, grid, list);
    if (mounted.trunkView) collectTriangles(mounted.trunkView.group, 'réseau', grid, list);
    const barrels = new Set();
    for (const part of balls.view.launcherParts) part.barrel.traverse((o) => barrels.add(o));
    const ch = balls.inst.model;
    const r0 = ch.options.ballRadius;
    const hits = new Map();
    const c = new THREE.Vector3();
    const tmp = [0, 0, 0];
    for (const b of ch.balls) {
      for (let t = b.launch; t <= b.end; t += 1 / 120) {
        const s = ballScale(b, t);
        if (s <= 0.05) continue;
        ballPosition(ch, b, t, tmp);
        c.set(...tmp);
        const near = t - b.launch < 0.25; // sortie du fût
        // Le chargeur est la destination : la bille y entre par son col.
        const home = b.path && t >= b.path.t0 && b.end - t < 0.3;
        const hit = sphereHit(grid, c, r0 * s * 0.97, (e) => barrels.has(e.mesh) || (near && e.name.includes('balls/')) || (home && e.name.includes('chargeur')));
        if (!hit) continue;
        const phase = t < b.impact ? 'vol' : b.path && t >= b.path.t0 ? 'retour' : 'saut vers la gouttière';
        const key = `${hit.e.name} [${phase}]`;
        const h = hits.get(key) ?? { count: 0, depth: 0, at: fmt(c) + " → " + fmt(hit.q), t };
        h.count++;
        h.depth = Math.max(h.depth, r0 * s - hit.d);
        hits.set(key, h);
      }
    }
    for (const [key, h] of hits) problems.push(`bille ↔ ${key} : ${h.count} échantillons, pénétration ${(h.depth * 100).toFixed(1)} cm, ex. t=${h.t.toFixed(2)} ${h.at}`);
  }

  // 1 bis. Billes des stations (batterie, carillon, cordes) contre toutes les pièces
  // solides, tuyaux et cornets compris : la bille y circule dans l'axe, sans toucher la paroi.
  const sources = views.flatMap((v) => {
    const m = v.inst.model;
    const matrix = (v.view.group ?? v.view.content).matrixWorld; // l'instrument est posé sur son estrade
    if (v.inst.kind === 'drums' && m.player === 'balls')
      return [{ name: 'batterie', matrix, shots: m.shots, before: m.before, after: m.after, stations: m.pieces.map((p) => [p.name, p.station]), under: true, lanes: m.lanes }];
    // Rangée jouée de loin (remoteRow) : ses buses ne tirent plus, leurs trajectoires ne sont suivies par aucune bille.
    if (m.row) return [{ name: `${v.inst.kind}#${views.indexOf(v)}`, matrix, shots: m.row.shots, before: m.row.before, after: m.row.after, stations: m.row.remote ? [] : m.row.stations.map((st, i) => [`${v.inst.kind} n° ${i + 1}`, st]) }];
    return [];
  });
  // Passes : billes tirées d'un instrument vers un autre, en coordonnées de la scène.
  for (const c of ens.passes?.cannons ?? []) {
    const used = [...new Set(c.shots.map((s) => s.station))];
    const from = c.sender === null ? 'champ' : ens.instruments[c.sender].kind;
    sources.push({
      name: `passe ${from} → ${ens.instruments[c.receiver].kind}`,
      matrix: new THREE.Matrix4(),
      shots: c.shots,
      before: c.before,
      after: c.after,
      stations: used.map((st) => [`passe ${from} → ${ens.instruments[c.receiver].kind} n° ${c.stations.indexOf(st) + 1}`, st]),
      skip: (e) => mounted.passView.barrels.has(e.mesh),
    });
  }
  if (sources.length) {
    const grid = new Map();
    collectTriangles(scene, 'scène', grid, []);
    const c = new THREE.Vector3();
    const tmp = [0, 0, 0];
    for (const source of sources)
      for (const [label, st] of source.stations) {
        // Toutes les billes d'une station suivent la même trajectoire : une seule suffit.
        const r0 = st.ballRadius;
        const hits = new Map();
        for (let dt = -st.before; dt < st.after; dt += 1 / 960) {
          if (!stationBall(st, dt, tmp)) continue;
          // Cuvettes au ras du plancher (grosse caisse, bloc) : la bille y passe sous l'estrade, par le puits noir.
          if (source.under && st.well && dt >= st.flightOut) continue;
          c.set(...tmp).applyMatrix4(source.matrix);
          const hit = sphereHit(grid, c, r0 * 0.97, source.skip);
          if (!hit) continue;
          const phase = dt < -st.flightIn ? 'dans le tuyau' : dt < 0 ? 'vol' : dt < st.flightOut ? 'rebond' : 'dans le cornet';
          const key = `${hit.e.name} [${phase}]`;
          const h = hits.get(key) ?? { depth: 0, at: fmt(c), dt };
          h.depth = Math.max(h.depth, r0 - hit.d);
          hits.set(key, h);
        }
        // Membres des billotes (creatureSkin.js) : le corps fait face à la caméra, donc les mains sont
        // essayées tout autour, à trois hauteurs ; la houppe et les pieds, à la verticale.
        const p2 = new THREE.Vector3();
        const probe = { _mood: {}, stationMood: BallPool.prototype.stationMood, stationDeform: BallPool.prototype.stationDeform, _hit: {} };
        const face = {};
        for (let dt = -st.flightIn - 0.1; dt < st.flightOut; dt += 1 / 240) {
          if (!stationBall(st, dt, tmp)) continue;
          const at = probe.stationMood({ time: 0, track: 0 }, st, dt, 0, probe.stationDeform(st, dt, 0), tmp);
          // Le casse-cou se retourne : coiffure et membres passent alors tout autour du corps.
          const flipped = Math.sin(mood(face, 1, 0, { ...at, who: TUMBLER }).flip / 2) > 0.05;
          const upside = face.tuft;
          mood(face, 1, 0, { ...at, who: 0 });
          c.set(...tmp).applyMatrix4(source.matrix);
          const test = (x, y, z, r, what) => {
            const hit = sphereHit(grid, p2.set(c.x + x * r0, c.y + y * r0, c.z + z * r0), r * r0, source.skip);
            if (!hit) return;
            const key = `${what} ↔ ${hit.e.name}`;
            const h = hits.get(key) ?? { depth: 0, at: fmt(c), dt };
            h.depth = Math.max(h.depth, r * r0 - hit.d);
            hits.set(key, h);
          };
          const out = (k) => 0.5 + 0.5 * k;
          // Rien à portée de bras : inutile d'essayer chaque main.
          if ((face.limbs <= 0.1 && face.tuft <= 0.1) || !sphereHit(grid, c, 1.9 * r0, source.skip)) continue;
          if (face.limbs > 0.1)
            for (let i = 0; i < 12; i++) {
              const [x, z] = [Math.cos((i * Math.PI) / 6), Math.sin((i * Math.PI) / 6)];
              for (const y of [-0.67, -0.13, 0.35, 0.85]) if (1.6 * out(face.limbs) > 1) test(1.52 * x * out(face.limbs), y * out(face.limbs), 1.52 * z * out(face.limbs), 0.13, 'main');
            }
          if (face.tuft > 0.1 && 1.4 * out(face.tuft) > 1) {
            test(0, 1.4 * out(face.tuft), 0, 0.06, 'coiffure');
            // Couettes, bonnet, hélice : plus larges, autour du sommet.
            for (let i = 0; i < 8; i++) test(0.72 * Math.cos((i * Math.PI) / 4) * out(face.tuft), 1.08 * out(face.tuft), 0.72 * Math.sin((i * Math.PI) / 4) * out(face.tuft), 0.14, 'coiffure');
          }
          if (flipped)
            for (const [k, reach, r, what] of [[upside, 1.36, 0.1, 'coiffure en salto'], [face.limbs, 1.6, 0.13, 'main en salto']])
              if (k > 0.1 && (reach + r) * out(k) > 1)
                for (let i = 0; i < 26; i++) {
                  // Directions réparties sur la sphère (spirale de Fibonacci).
                  const y = 1 - (2 * i + 1) / 26;
                  const w = Math.sqrt(1 - y * y) * reach * out(k);
                  test(w * Math.cos(i * 2.39996), y * reach * out(k), w * Math.sin(i * 2.39996), r, what);
                }
        }
        for (const [key, h] of hits) problems.push(`bille de ${label} ↔ ${key} : pénétration ${(h.depth * 100).toFixed(1)} cm, ex. ${h.dt.toFixed(3)} s après la frappe ${h.at}`);
      }
    // Collerette de la batterie : du bec de chaque cornet jusqu'à la bouche du sommier.
    for (const source of sources)
      for (const lane of source.lanes ?? [])
        for (const tap of lane.taps) {
          const found = new Map();
          const end = (lane.path.length - 0.24 - tap.s) / lane.options.speed;
          for (let dt = 0; dt < end; dt += 1 / 480) {
            if (!laneBall(lane, { out: 0, s: tap.s }, dt, tmp)) continue;
            c.set(...tmp).applyMatrix4(source.matrix);
            const hit = sphereHit(grid, c, tap.piece.station.ballRadius * 0.97, source.skip);
            if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${fmt(c)}, ${dt.toFixed(2)} s après le bec`);
          }
          for (const [key, at] of found) problems.push(`bille de la collerette (${tap.piece.name}) ↔ ${key}, ex. ${at}`);
        }
  }

  // 1 ter. Billes entre elles, à chaque 1/240 s du morceau.
  let gather = null;
  {
    const ch = balls?.inst.model;
    const active = [];
    const tmp = [0, 0, 0];
    const lifted = new THREE.Vector3();
    let touching = 0;
    let worst = null;
    // Billes en jeu à l'instant t : [x, y, z, rayon, source].
    gather = (t) => {
      active.length = 0;
      if (ch) {
        const [s, e] = activeBallRange(ch, t);
        for (let i = s; i < e; i++) {
          if (ballScale(ch.balls[i], t) <= 0) continue;
          ballPosition(ch, ch.balls[i], t, tmp);
          active.push([tmp[0], tmp[1], tmp[2], ch.options.ballRadius, 'marimba']);
        }
      }
      sources.forEach((source) => {
        const s = lowerBound(source.shots, t - source.after, (x) => x.time);
        const e = upperBound(source.shots, t + source.before, (x) => x.time);
        for (let i = s; i < e; i++) {
          const shot = source.shots[i];
          if (!stationBall(shot.station, t - shot.time, tmp, shot.hold ?? 0)) continue;
          lifted.set(...tmp).applyMatrix4(source.matrix);
          active.push([lifted.x, lifted.y, lifted.z, shot.station.ballRadius, source.name]);
        }
        for (const lane of source.lanes ?? [])
          laneBalls(lane, t, (p) => {
            lifted.set(...p).applyMatrix4(source.matrix);
            active.push([lifted.x, lifted.y, lifted.z, lane.taps[0].piece.station.ballRadius, `${source.name} (collerette)`]);
          });
      });
      return active;
    };
    for (let t = ens.start - 1; t < ens.end + 1; t += 1 / 240) {
      gather(t);
      // Les billes de marimba (en tête de liste) qui se suivent dans la gouttière ne sont pas
      // l'objet de ce contrôle : une paire en compte au moins une autre.
      const marimba = active.findIndex((x) => x[4] !== 'marimba');
      const m = marimba < 0 ? active.length : marimba;
      for (let i = 0; i < active.length; i++) {
        const a = active[i];
        for (let j = Math.max(i + 1, m); j < active.length; j++) {
          const b = active[j];
          const dx = a[0] - b[0];
          const dy = a[1] - b[1];
          const dz = a[2] - b[2];
          const rr = a[3] + b[3];
          if (dx * dx + dy * dy + dz * dz >= rr * rr) continue;
          const d = Math.hypot(dx, dy, dz) - rr;
          touching++;
          if (!worst || d < worst.d) worst = { d, t, who: `${a[4]} ↔ ${b[4]}` };
        }
      }
    }
    if (touching) problems.push(`billes qui se touchent : ${touching} échantillons, pire ${worst.who} à t=${worst.t.toFixed(2)} (${(-worst.d * 100).toFixed(1)} cm)`);
  }

  // 1 quater. Robots-caméras (crew.js) : aucune bille ne touche un mât, un bras ou une tête.
  if (!ens.tower) {
    const plan = planShots(ens);
    const crew = planCrew(ens, plan);
    for (const i of crew.issues) warnings.push(`robots-caméras : ${i.t.toFixed(1)} s, ${i.what}`);
    const o = crew.options;
    const hits = new Map();
    const segDist = (p, a, b) => {
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1)));
      return Math.hypot(p[0] - a[0] - u * ab[0], p[1] - a[1] - u * ab[1], p[2] - a[2] - u * ab[2]);
    };
    for (let t = ens.start - 1; t < ens.end + 1; t += 1 / 120) {
      const balls = gather(t);
      if (!balls.length) continue;
      for (let k = 0; k < crew.robots.length; k++) {
        const p = robotAt(crew, k, t);
        const elbow = [p.trolleyX, p.elbowY, p.bridgeZ];
        const parts = [
          ['mât', elbow, [p.trolleyX, crew.robots[k].mastTop, p.bridgeZ], o.mastR],
          ['bras', elbow, [p.head[0], p.elbowY, p.head[2]], o.armR + 0.04],
          ['tête', [p.head[0], p.elbowY, p.head[2]], p.head, o.headR],
        ];
        for (const b of balls)
          for (const [part, a, c, r] of parts) {
            const d = segDist(b, a, c) - r - b[3];
            if (d >= 0) continue;
            const key = `robot ${k} ${part} ↔ ${b[4]}`;
            const h = hits.get(key) ?? { n: 0, depth: 0, t };
            h.n++;
            h.depth = Math.max(h.depth, -d);
            hits.set(key, h);
          }
      }
    }
    for (const [key, h] of hits) warnings.push(`${key} : ${h.n} échantillons, pénétration ${(h.depth * 100).toFixed(1)} cm, ex. t=${h.t.toFixed(2)}`);
  }

  // 2. Instruments entre eux : une surface de l'un passe-t-elle par une surface de
  // l'autre ? (points semés tous les 5 cm sur les triangles de l'un, distance à l'autre.)
  let inTower = null;
  const solids = views.map((v) => {
    const grid = new Map();
    const list = [];
    collectTriangles(v.lift, v.inst.kind, grid, list);
    const box = new THREE.Box3();
    for (const e of list) box.expandByPoint(e.tri.a).expandByPoint(e.tri.b).expandByPoint(e.tri.c);
    return { grid, list, box };
  });
  const p = new THREE.Vector3();
  // 1 ter. Billes dans les machines d'alimentation et de retour (élévateurs, rails, roues) :
  // le long de tout leur tracé, contre les pièces de leur instrument (la vis qui les pousse exceptée).
  if (ens.trunks) {
    for (const l of ens.trunks.lines) {
      if (!l.riser) continue;
      const k = l.instrument;
      const r = l.ballRadius * 0.95;
      const found = new Map();
      // Les bouts sont exclus : la bille sort du sol (ou du raccord du collecteur) et entre dans la rampe (ou dans le sol).
      for (let s = 0.15; s <= l.riser.length - 0.15; s += 0.01) {
        l.riser.pointAt(s, tmpP);
        p.set(...tmpP);
        const hit = sphereHit(solids[k].grid, p, r, (e) => e.name.includes('/vis@'));
        if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${fmt(p)}, s = ${s.toFixed(2)} / ${l.riser.length.toFixed(2)}`);
      }
      for (const [name, at] of found) problems.push(`bille ${l.kind} de ${views[k].inst.kind}#${k} ↔ ${name}, ex. ${at}`);
    }
  }
  // Machine unique (models/tower.js) : chaque bille, tout le long de sa voie, contre toute la scène ; puis les
  // tubes, le bâti et les planchers contre les instruments.
  if (ens.tower) {
    const { lanes, frame } = ens.tower;
    // Toute la scène : les instruments (leurs triangles, partagés avec leurs relevés) et tout le reste.
    const whole = (grid) => {
      const lifts = views.map((v) => [v.lift, v.lift.parent]);
      for (const [lift] of lifts) lift.removeFromParent();
      collectTriangles(scene, 'scène', grid, []);
      for (const [lift, parent] of lifts) parent.add(lift);
      for (const s of solids) sow(s.list, grid);
      return grid;
    };
    const grid = whole(new Map());
    const every = solids.map((x) => x.grid);
    const walk = (points, r, grids, label, skip = null, step = 0.012) => {
      const found = new Map();
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step));
        for (let q = 0; q < n; q++) {
          p.set(...a.map((v, c) => v + ((b[c] - v) * q) / n));
          for (const g of grids) {
            const hit = sphereHit(g, p, r, skip);
            if (!hit) continue;
            const f = found.get(hit.e.name) ?? { depth: 0 };
            if (r - hit.d > Math.max(f.depth, 0.001)) found.set(hit.e.name, { depth: r - hit.d, at: fmt(p) });
          }
        }
      }
      for (const [name, f] of found) problems.push(`${label} ↔ ${name} : ${(f.depth * 100).toFixed(1)} cm, ex. ${f.at}`);
    };
    // Les billes d'une même voie entre elles : elles se suivent dans les godets, les goulottes, derrière les trappes.
    for (const l of lanes) {
      let worst = { d: 0 };
      let count = 0;
      for (let t = ens.start - 1; t < ens.end + 1; t += 1 / 30) {
        const at = [];
        towerBalls(ens.tower, l, t, (b, q) => at.push([...q]));
        at.sort((a, b) => a[1] - b[1]);
        for (let i = 0; i < at.length; i++)
          for (let j = i + 1; j < at.length && at[j][1] - at[i][1] < 2 * l.ballRadius; j++) {
            const d = 2 * l.ballRadius - Math.hypot(...at[i].map((v, c) => v - at[j][c]));
            if (d > 0.002) count++;
            if (d > worst.d) worst = { d, t, at: at[i].map((v) => v.toFixed(2)) };
          }
      }
      if (count) problems.push(`billes de la voie ${ens.instruments[l.instrument].kind}#${l.instrument} : ${count} contacts, pire ${(worst.d * 100).toFixed(1)} cm à t=${worst.t.toFixed(2)} (${worst.at})`);
    }
    // (Sans les bouts, où un tuyau se raccorde à l'instrument.)
    const cropped = (points, d) => {
      const path = polyline(points);
      const out = [];
      for (let s = d; s <= path.length - d; s += 0.02) out.push(path.pointAt(s));
      return out;
    };
    const spans = (d, z) => {
      const out = [];
      let from = d.x0;
      for (const [x, wz, r] of [...d.wells].sort((a, b) => a[0] - b[0])) if (Math.abs(wz - z) < r + 0.09) out.push([from, x - r - 0.04]), (from = x + r + 0.04);
      return [...out, [from, d.x1]].filter(([a, b]) => b > a);
    };
    const still = grid;
    const own = (e) => e.name.includes('/tiroir'); // (ce qui avance avec l'étage, monté sur ses propres voies)
    inTower = (solids, note = '') => {
    const every = solids.map((x) => x.grid);
    if (note) still.clear(), whole(still);
    const grid = still;
    for (const l of lanes) {
      const who = `${ens.instruments[l.instrument].kind}#${l.instrument}${note}`;
      const slide = note && ens.tower.drawers.slides.get(l.instrument);
      const dz = slide ? slideAt(ens.tower, l.instrument, 0) : 0;
      for (const [way, path] of [['aller', l.feed], ['retour', l.back]]) {
        // (Aux deux bouts, elle sort de la cuve et entre dans l'instrument, par des brides.)
        const inner = [];
        const leg = slide && (way === 'aller' ? slide.feed : slide.back);
        const follow = (q, s) => {
          if (!leg) return q;
          const w = Math.max(0, Math.min(1, (s - path.cum[leg.from]) / (path.cum[leg.to] - path.cum[leg.from])));
          return [q[0], q[1], q[2] + dz * (way === 'aller' ? w : 1 - w)];
        };
        for (let s = 0.12; s <= path.length - 0.12; s += 0.012) inner.push(follow(path.pointAt(s), s));
        walk(inner, l.ballRadius * 0.95, [grid], `bille ${way} de ${who}`);
        for (const piece of path.pieces) if (piece.look === 'glass') walk(cropped(piece.points.map((q) => follow(q, path.cum[path.points.indexOf(q)])), 0.13), l.tube, every, `tube ${way} de ${who}`, own, 0.03);
      }
    }
    };
    inTower(solids);
    // Les billes que frappe le cylindre (models/mint.js) : tout leur chemin, à chaque hauteur, contre toute la scène ;
    // puis entre elles.
    const { mint, drum } = ens.tower;
    for (const x of new Set(mint.births.map((b) => b.x))) {
      // (Sans la naissance, au contact de sa note, ni le contact du verre où elle roule : rayon × 0,95.)
      const road = mint.table.filter((q, i) => i * mint.dt > 0.06 && i % 2 === 0).map(([z, y]) => [x, y + drum.y, z + drum.z]);
      walk(ens.tower.sorter ? road.filter((p) => p[1] > ens.tower.sorter.y + 0.02) : road, mint.radius * 0.95, [grid], 'bille frappée par le cylindre');
    }
    // … puis, renvoyées par leur palette (models/sorter.js), jusqu'à leur entonnoir.
    if (ens.tower.sorter) {
      const { y, z, missed } = ens.tower.sorter;
      const seen = new Set();
      for (const b of mint.births) {
        const key = b.route && `${b.x.toFixed(3)} ${b.route.lane.instrument} ${b.route.span.toFixed(2)}`;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const arc = [];
        for (let u = 0.06; u <= b.route.span; u += 0.02) arc.push([b.x + b.route.vx * u, y + b.route.vy * u - 4.905 * u * u, z + b.route.vz * u]);
        walk(arc, mint.radius * 0.95, [grid], 'bille triée', null, 0.03);
      }
      if (missed > (mint.births.length + missed) * 0.15) problems.push(`trieur : ${missed} billes sur ${mint.births.length} sans vol libre`);
    }
    let touch = 0;
    for (let t = ens.start; t < ens.end + 1; t += 1 / 30) {
      const at = [];
      mintBalls(ens.tower, t, (b, q) => at.push([...q]));
      for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) touch = Math.max(touch, 2 * mint.radius - Math.hypot(...at[i].map((v, c) => v - at[j][c])));
    }
    if (touch > 0.002) problems.push(`billes frappées par le cylindre entre elles : ${(touch * 100).toFixed(1)} cm`);
    // Les passages d'un instrument à son voisin (models/duo.js) : billes et tubes, loin de leurs deux raccords.
    for (const { from, to, path } of ens.tower.duos) {
      const who = `${ens.instruments[from.instrument].kind}#${from.instrument} → ${ens.instruments[to.instrument].kind}#${to.instrument}`;
      const inner = [];
      for (let s = 0.3; s <= path.length - 0.3; s += 0.012) inner.push(path.pointAt(s));
      walk(inner, from.ballRadius * 0.95, [grid], `bille en duo ${who}`);
      walk(inner, from.tube, every, `tube en duo ${who}`, own, 0.03);
    }
    const fixed = (every, note = '') => {
    // Les tringles de commande (models/command.js), contre les instruments.
    for (const c of ens.tower.command) walk(c.points, 0.012, every, `tringle de ${ens.instruments[c.instrument].kind}#${c.instrument}${note}`, own, 0.02);
    for (const b of frame.bars) if (!note || !ens.tower.drawers.slides.has(b.bay?.instrument)) walk(cropped([b.a, b.b], b.r * 1.3), b.r * 1.3, every, `bâti (${b.look})${note}`, own, 0.02);
    // Planches : des files de billes d'essai dans leur épaisseur.
    for (const b of frame.boards) {
      const r = Math.min(...b.size) / 2;
      if (b.gusset) b.size = [b.size[0], 0.05, b.size[2]]; // (effilé : seul son dessus est plein sur toute la longueur)
      const long = b.size.indexOf(Math.max(...b.size));
      const [u, v] = [0, 1, 2].filter((k) => k !== long);
      const files = (k) => {
        const n = Math.max(1, Math.ceil(b.size[k] / (2.5 * r)));
        return Array.from({ length: n }, (_, i) => b.c[k] + (n === 1 ? 0 : (b.size[k] - 2 * r) * (i / (n - 1) - 0.5)));
      };
      for (const p of files(u))
        for (const q of files(v)) {
          const [m, n] = [[...b.c], [...b.c]];
          for (const e of [m, n]) (e[u] = p), (e[v] = q);
          m[long] -= b.size[long] / 2 - r;
          n[long] += b.size[long] / 2 - r;
          walk([m, n], r * 0.95, every, `planche ${b.gusset ? 'console' : b.rib ? 'montant' : ''} (${b.c.map((x) => x.toFixed(1))} ; ${b.size.map((x) => x.toFixed(2))})${note}`, own, 0.03);
        }
    }
    for (const d of frame.decks)
      for (let z = d.z0 + 0.05; z < d.z1; z += 0.1)
        // (Le plancher s'ouvre sous les puits du kit ; un socle peut y être encastré de 4 cm.)
        for (const [x0, x1] of spans(d, z)) walk([[x0, d.y - 0.055, z], [x1, d.y - 0.055, z]], 0.034, every, `plancher de ${ens.instruments[d.instrument].kind}#${d.instrument}${note}`, own, 0.05);
    };
    fixed(solids.map((x) => x.grid));
    const roads = inTower;
    inTower = (moved, note) => (roads(moved, note), fixed(moved.map((x) => x.grid), note));
  }
  // 2 bis. Réseau de tuyaux contre chaque instrument, dans les deux sens.
  if (mounted.trunkView) {
    const grid = new Map();
    const list = [];
    // Les rigoles vitrées rejoignent leur estrade ou leur réserve : contrôlées à part, ci-dessous.
    const chans = mounted.trunkView.channels;
    chans?.traverse((o) => ((o.userData.wasVisible = o.visible), (o.visible = false)));
    collectTriangles(mounted.trunkView.group, 'réseau', grid, list);
    chans?.traverse((o) => (o.visible = o.userData.wasVisible));
    // Voies aériennes (models/skyway.js) : la bille, tout le long, contre le réseau (taquets exceptés),
    // chaque instrument et le reste de la machine.
    for (const [n, l] of ens.trunks.lines.entries())
      for (const f of l.figures ?? []) {
        const r = l.ballRadius * 0.95;
        const found = new Map();
        for (let i = 1; i < f.world.length; i++) {
          const [a, b] = [f.world[i - 1], f.world[i]];
          const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.012));
          for (let q = 0; q < steps; q++) {
            p.set(...a.map((v, c) => v + ((b[c] - v) * q) / steps));
            for (const g of [grid, ...solids.map((x) => x.grid)]) {
              const hit = sphereHit(g, p, r, (e) => /taquets|culbuteurs|toile/.test(e.name));
              if (hit && !found.has(hit.e.name)) found.set(hit.e.name, fmt(p));
            }
          }
        }
        for (const [name, at] of found) problems.push(`voie ${f.style} de la ligne ${n} ↔ ${name}, ex. ${at}`);
      }
    // Échanges entre instruments (models/exchange.js) : du mortier au pied de la vasque.
    for (const x of ens.trunks.exchanges ?? []) {
      const found = new Map();
      for (let i = 6; i < x.points.length; i++) {
        p.set(...x.points[i]);
        for (const g of [grid, ...solids.map((q) => q.grid)]) {
          const hit = sphereHit(g, p, x.ball * 0.93, (e) => /taquets|culbuteurs|toile|aiguille/.test(e.name));
          if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${fmt(p)}, pas ${i} / ${x.fly} / ${x.swirl}${x.rail ? ` ${x.rail.track.pieces.find((q) => i > q.from && i <= q.to)?.fig ?? 'voie'}, à ${x.rail.track.points[i]?.map((v) => v.toFixed(2))}` : ''}`);
        }
      }
      for (const [name, at] of found) problems.push(`échange ${x.from.instrument} → ${x.to.instrument} ↔ ${name}, ex. ${at}`);
    }
    // Réactions en chaîne (models/chain.js) : la bille, de la bascule au gong puis au plancher.
    for (const [n, m] of (ens.chains ?? []).entries()) {
      const found = new Map();
      const [q, v, lean] = [[0, 0, 0], [0, 0, 0], []];
      for (let t = m.times.launch + 0.03; t < 1.2; t += 0.004) {
        if (!m.ball(t, q, v, m.tip(t, m.lean(t, lean)[m.dominoes.length - 1])) || q[1] < 0.1) continue;
        p.set(...m.toWorld(q));
        for (const g of [grid, ...solids.map((x) => x.grid)]) {
          const hit = sphereHit(g, p, m.options.ball * 0.9, (e) => /taquets|culbuteurs|toile/.test(e.name));
          if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${fmt(p)}, t = ${t.toFixed(2)}`);
        }
      }
      for (const [name, at] of found) problems.push(`chaîne ${n} ↔ ${name}, ex. ${at}`);
    }
    // Rigoles : l'axe du tube, au rayon du verre, du capot de son tapis jusqu'à 25 cm de son
    // raccord : la face réelle de l'estrade où elle entre (à couvert ensuite), ou la réserve
    // qu'elle surplombe.
    for (const l of ens.trunks.lines) {
      const ch = l.channel;
      if (!ch) continue;
      const R = l.ballRadius + 0.012;
      const pts = l.kind === 'feed' ? ch.points : [...ch.points].reverse(); // depuis le tapis
      const samples = [];
      let s0 = 0;
      for (let i = 1; i < pts.length; i++) {
        const L = Math.hypot(...[0, 1, 2].map((m) => pts[i][m] - pts[i - 1][m]));
        for (let f = 0; f < L; f += 0.02) samples.push([s0 + f, [0, 1, 2].map((m) => pts[i - 1][m] + ((pts[i][m] - pts[i - 1][m]) * f) / L)]);
        s0 += L;
      }
      const entry = samples.find(([, q]) => mounted.trunkView.inEstrade(q))?.[0] ?? s0;
      const found = new Map();
      for (const [fromTip, q] of samples) {
        if (fromTip < 0.05 || fromTip > entry - 0.25) continue;
        p.set(...q);
        const who = `rigole ${l.kind} de ${views[l.instrument].inst.kind}#${l.instrument}`;
        // Contre le reste du réseau (tapis, capots, boîtes de renvoi), passé le capot de son tapis.
        if (fromTip > 0.25) {
          const hit = sphereHit(grid, p, R);
          if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${who} ↔ ${hit.e.name}, ex. ${fmt(p)}, à ${fromTip.toFixed(2)} m du tapis`);
        }
        views.forEach((v, k) => {
          if (!solids[k].box.containsPoint(p) && solids[k].box.distanceToPoint(p) > R) return;
          const hit = sphereHit(solids[k].grid, p, R);
          if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${who} ↔ ${hit.e.name}, ex. ${fmt(p)}, à ${(entry - fromTip).toFixed(2)} m du raccord`);
        });
      }
      for (const at of found.values()) problems.push(at);
    }
    const box = new THREE.Box3();
    for (const e of list) box.expandByPoint(e.tri.a).expandByPoint(e.tri.b).expandByPoint(e.tri.c);
    const net = { grid, list, box };
    const probe = (A, B, label) => {
      const zone = B.box.clone().expandByScalar(0.02);
      const found = new Map();
      for (const e of A.list) {
        const { a: v0, b: v1, c: v2 } = e.tri;
        if (!zone.intersectsBox(new THREE.Box3().setFromPoints([v0, v1, v2]))) continue;
        const L = Math.max(v0.distanceTo(v1), v1.distanceTo(v2), v2.distanceTo(v0));
        const n = Math.min(40, Math.max(1, Math.ceil(L / 0.05)));
        for (let i = 0; i <= n; i++)
          for (let j = 0; j <= n - i; j++) {
            p.set(0, 0, 0).addScaledVector(v0, i / n).addScaledVector(v1, j / n).addScaledVector(v2, (n - i - j) / n);
            if (!zone.containsPoint(p)) continue;
            const hit = sphereHit(B.grid, p, 0.008);
            if (hit && !found.has(hit.e.name)) found.set(hit.e.name, `${e.name} ↔ ${hit.e.name}, ex. ${fmt(p)}`);
          }
      }
      for (const at of found.values()) problems.push(`${label} : ${at}`);
    };
    views.forEach((v, k) => {
      const before = problems.length;
      probe(net, solids[k], `réseau ↔ ${v.inst.kind}#${k}`);
      if (problems.length === before) probe(solids[k], net, `${v.inst.kind}#${k} ↔ réseau`);
    });
    // Coulisses posées sur le plateau, contre le réseau et contre chaque instrument.
    const props = scene.children.find((c) => c.name === 'coulisses');
    if (props) {
      const grid2 = new Map();
      const list2 = [];
      collectTriangles(props, 'coulisses', grid2, list2);
      const box2 = new THREE.Box3();
      for (const e of list2) box2.expandByPoint(e.tri.a).expandByPoint(e.tri.b).expandByPoint(e.tri.c);
      const set = { grid: grid2, list: list2, box: box2 };
      probe(set, net, 'coulisses ↔ réseau');
      views.forEach((v, k) => probe(set, solids[k], `coulisses ↔ ${v.inst.kind}#${k}`));
    }
  }
  // 2 ter. Tubes des batteries (dressés) contre chaque instrument : tige et rotule de chaque tube
  // (ou mât, nœud et tiges de sa gerbe), points tous les 5 cm sur l'axe, rayon de la pièce.
  if (mounted.passView) {
    for (const bv of mounted.passView.batteries) {
      bv.group.position.y = 0;
      const probes = []; // [x, y, z, rayon, nom]
      const onSheaf = new Set();
      for (const sh of bv.b.sheaves ?? []) {
        sh.launchers.forEach((i) => onSheaf.add(i));
        for (let y = 0.1; y <= sh.hubY; y += 0.05) probes.push([sh.foot[0], y, sh.foot[1], SHEAF_HUB.mast, 'mât']);
        probes.push([sh.foot[0], sh.hubY + SHEAF_HUB.height / 2, sh.foot[1], SHEAF_HUB.radius, 'nœud']);
        for (const pts of sh.stems)
          for (let k = 1; k < pts.length; k++) for (let f = 0; f < 1; f += 0.25) probes.push([0, 1, 2].map((m) => pts[k - 1][m] + (pts[k][m] - pts[k - 1][m]) * f).concat(SHEAF_HUB.stem, 'tige'));
      }
      // Passerelle : colonne, poutre, et la tige de chaque tube jusqu'à sa rotule.
      const br = bv.b.bridge;
      if (br) {
        for (let y = 0.1; y <= br.y; y += 0.05) probes.push([br.column[0], y, br.column[1], BRIDGE.columnR, 'colonne']);
        const [[ax, az], [bx, bz]] = br.ends;
        for (let f = 0; f <= 1; f += 0.02) for (const y of [br.y, br.y + br.depth]) probes.push([ax + (bx - ax) * f, y, az + (bz - az) * f, BRIDGE.halfD + 0.03, 'poutre']);
      }
      // Tremplin : ascenseur, mât, poteaux, poutre, quille et fils des pistes.
      const rp = bv.b.ramp;
      if (rp) {
        const seg = (a, b, r, what, step = 0.05) => {
          const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          for (let f = 0; f <= L; f += step) probes.push([0, 1, 2].map((m) => a[m] + ((b[m] - a[m]) * f) / Math.max(L, 1e-9)).concat(r, what));
        };
        const line = (pts, r, what) => pts.slice(1).forEach((b, i) => seg(pts[i], b, r, what));
        line(rp.lift, rp.ballRadius + 0.02, 'ascenseur');
        for (const pair of [rp.mast, rp.endPost, rp.beam]) seg(...pair, 0.045, 'charpente');
        line(rp.keel, 0.03, 'quille');
        for (const q of rp.posts) seg([q[0], 0.1, q[2]], q, 0.04, 'poteau');
        for (const [a, b] of rp.struts) seg(a, b, 0.015, 'jambe de force');
        for (const w of rp.wires) line(w, RAMP.wire, 'fil');
      }
      // Relais : potence, bras, jambe de force, moyeu, rayons, tiges et palettes de chaque lustre.
      for (const c of bv.b.relay?.chandeliers ?? []) {
        const seg = (a, b, r, what, step = 0.04) => {
          const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          for (let f = 0; f <= L; f += step) probes.push([0, 1, 2].map((m) => a[m] + ((b[m] - a[m]) * f) / Math.max(L, 1e-9)).concat(r, what));
        };
        seg(c.gallows, c.armTop, 0.065, 'potence');
        seg(c.armTop, c.hubTop, 0.035, 'bras');
        seg(...c.brace, 0.018, 'jambe de force');
        seg(c.hub, c.hubTop, RELAY.hubR, 'moyeu');
        for (const pd of c.paddles) {
          seg(c.hub, pd.spoke, 0.012, 'rayon');
          seg(pd.spoke, pd.plate.hook, 0.008, 'tige');
          probes.push([...pd.plate.center, RELAY.paddle, 'palette']);
        }
      }
      for (const tv of bv.tubes) {
        // Tourelle : socle, et la tête (fourche, berceau, barillet) dans une boule autour de la rotule.
        if (tv.c.revolver) {
          const [px, py, pz] = tv.c.pivot;
          for (let y = 0.1; y <= py - REVOLVER.look.yoke; y += 0.05) probes.push([px, y, pz, 0.17, 'socle']);
          probes.push([px, py, pz, 0.32, 'tête de tourelle']);
          continue;
        }
        if (br) {
          const [px, py, pz] = tv.c.pivot;
          const h = Math.hypot(tv.c.restDir[0], tv.c.restDir[2]) || 1;
          const [ex, ez] = [px - (tv.c.restDir[0] / h) * BRIDGE.back, pz - (tv.c.restDir[2] / h) * BRIDGE.back];
          for (let y = py; y <= br.y; y += 0.05) probes.push([ex, y, ez, 0.02, 'tige']);
          probes.push([px, py, pz, tv.c.ballRadius + 0.04, 'rotule']);
          continue;
        }
        if (onSheaf.has(tv.c.mount)) continue;
        const [px, py, pz] = tv.c.pivot;
        for (let y = 0.1; y <= py; y += 0.05) probes.push([px, y, pz, tv.c.ballRadius + 0.02, 'tige']);
      }
      const hitBy = new Set();
      for (const [x, y, z, r, what] of probes) {
        p.set(x, y, z);
        views.forEach((v, k) => {
          if (hitBy.has(k) || !solids[k].box.containsPoint(p)) return;
          const hit = sphereHit(solids[k].grid, p, r);
          if (hit) {
            hitBy.add(k);
            problems.push(`batterie (${what}) ↔ ${v.inst.kind}#${k} : ${hit.e.name}, ex. ${fmt(p)}`);
          }
        });
      }
    }
  }
  const pairs = (solids, note = '') => {
  for (let a = 0; a < views.length; a++)
    for (let b = 0; b < views.length; b++) {
      if (a === b) continue;
      const A = solids[a];
      const B = solids[b];
      const zone = B.box.clone().expandByScalar(0.02);
      const found = new Map();
      for (const e of A.list) {
        const { a: v0, b: v1, c: v2 } = e.tri;
        if (!zone.intersectsBox(new THREE.Box3().setFromPoints([v0, v1, v2]))) continue;
        const L = Math.max(v0.distanceTo(v1), v1.distanceTo(v2), v2.distanceTo(v0));
        const n = Math.min(40, Math.max(1, Math.ceil(L / 0.05)));
        for (let i = 0; i <= n; i++)
          for (let j = 0; j <= n - i; j++) {
            const k = n - i - j;
            p.set(0, 0, 0).addScaledVector(v0, i / n).addScaledVector(v1, j / n).addScaledVector(v2, k / n);
            if (!zone.containsPoint(p)) continue;
            const hit = sphereHit(B.grid, p, 0.008);
            if (!hit) continue;
            const key = `${e.name} ↔ ${hit.e.name}`;
            // (Deux étages qui se passent des billes, models/duo.js : leurs tubes se rejoignent.)
            if (/\/tiroir/.test(e.name) && /\/tiroir/.test(hit.e.name) && ens.tower.duos.some((d) => [a, b].includes(d.from.instrument) && [a, b].includes(d.to.instrument))) continue;
            if (!found.has(key)) found.set(key, fmt(p));
          }
      }
      if (b > a || !problems.some((x) => x.startsWith(`${views[b].inst.kind}#${b}`)))
        for (const [key, at] of found) problems.push(`${views[a].inst.kind}#${a} ↔ ${views[b].inst.kind}#${b}${note} : ${key}, ex. ${at}`);
    }
  };
  pairs(solids);
  // La machine ouverte (models/drawers.js), à mi-course et à fond : ses étages entre eux, puis contre le bâti et les
  // voies, dont les tubes s'allongent.
  const { drawers } = ens.tower ?? {};
  if (drawers) {
    for (const held of [0.5, 1]) {
      drawers.held = held;
      views.forEach((v, k) => (v.lift.position.z = slideAt(ens.tower, k, 0)));
      solids.forEach((s, k) => (shiftRelief(s, views[k].lift.position.z - (s.out ?? 0)), (s.out = views[k].lift.position.z)));
      pairs(solids, ` (ouverte à ${held * 100} %)`);
      inTower(solids, ` (ouverte à ${held * 100} %)`);
    }
    delete drawers.held;
    for (const v of views) v.lift.position.z = 0;
    for (const s of solids) shiftRelief(s, -(s.out ?? 0));
    scene.updateMatrixWorld(true);
  }

  // (Les tubes et vérins des étages, montés sur leur élévateur, ne sont pas l'instrument.)
  for (const v of views) for (const o of [...v.lift.children]) if (o.name.startsWith('tiroir')) v.lift.remove(o);
  // 3. Encombrement déclaré (footprint, utilisé par le réalisateur) ≥ encombrement réel,
  // pièces mobiles comprises : vérifié au repos et à 40 instants répartis sur le morceau.
  const over = views.map(() => ({ w: 0, d: 0, h: 0 }));
  const measure = () =>
    views.forEach((v, k) => {
      const f = v.inst.footprint;
      if (!f) return;
      const c = Math.cos(f.yaw);
      const sn = Math.sin(f.yaw);
      v.lift.updateMatrixWorld(true);
      v.lift.traverse((o) => {
        if (!o.isMesh || (o.isInstancedMesh && !o.userData.unfold) || o.userData.fx || o.userData.pass || o.userData.batched || !o.visible) return;
        const pos = o.geometry.attributes.position;
        const matrices = o.isInstancedMesh ? Array.from({ length: o.count }, (_, i) => o.getMatrixAt(i, new THREE.Matrix4()).premultiply(o.matrixWorld)) : [o.matrixWorld];
        for (const matrix of matrices)
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
          const dx = p.x - f.center[0];
          const dz = p.z - f.center[1];
          // Repère de l'instrument : x le long de sa largeur, z vers le public.
          const lx = c * dx - sn * dz;
          const lz = sn * dx + c * dz;
          over[k].w = Math.max(over[k].w, Math.abs(lx) - f.halfW);
          over[k].d = Math.max(over[k].d, Math.abs(lz) - f.halfD);
          // Le parcours de retour, derrière l'instrument, déclare sa propre emprise, plus haute (`ride`).
          const r = f.ride;
          const [rx, rz] = r ? [p.x - r.center[0], p.z - r.center[1]] : [0, 0];
          const inRide = r && Math.abs(c * rx - sn * rz) < r.halfW && Math.abs(sn * rx + c * rz) < r.halfD;
          over[k].h = Math.max(over[k].h, p.y - (inRide ? Math.max(f.top, r.top) : f.top));
        }
      });
    });
  measure();
  for (let i = 0; i < 40; i++) {
    const t = ens.start + ((i + 0.5) / 40) * (ens.end - ens.start);
    for (const v of views) v.view.update(t);
    measure();
  }
  views.forEach((v, k) => {
    const e = over[k];
    if (e.w > 0.02 || e.d > 0.02 || e.h > 0.02)
      problems.push(`${v.inst.kind} dépasse son encombrement déclaré : largeur +${e.w.toFixed(2)}, profondeur +${e.d.toFixed(2)}, hauteur +${e.h.toFixed(2)} m`);
  });

  console.log(`\n== ${name} [${style === 'balls' ? 'billes' : 'bras'}] : ${ens.instruments.map((i) => i.kind).join(', ')}`);
  if (!problems.length) console.log('  aucune interpénétration');
  for (const p of problems) console.log(`  ✗ ${p}`);
  for (const w of warnings) console.log(`  ⚠ ${w}`);
  return problems.length;
}

/** Morceau de démonstration, plus une frappe de chaque élément de batterie : toutes les stations sont contrôlées. */
function fullKitDemo() {
  const song = demoSong();
  const drums = song.tracks.find((t) => t.percussion);
  const proto = drums.notes[0];
  [36, 38, 42, 41, 45, 48, 49, 51, 56].forEach((midi, i) => drums.notes.push({ ...proto, midi, time: 2 + i * 0.37 }));
  drums.notes.sort((a, b) => a.time - b.time);
  return song;
}

const loadSong = (file) => {
  if (!file) return ['démo', fullKitDemo()];
  const buf = readFileSync(file);
  return [basename(file), parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), basename(file))];
};

const args = process.argv.slice(2);
if (args[0] === '--job') {
  // Un seul contrôle (morceau, style), lancé par le processus principal ci-dessous.
  const [, file, style] = args;
  const [name, song] = loadSong(file || null);
  process.exitCode = (await check(name, song, style)) ? 1 : 0;
} else {
  // Chaque (morceau, style) dans son propre processus, plusieurs à la fois ; les rapports
  // s'affichent dans l'ordre de la ligne de commande.
  const files = args.length ? args : [''];
  const jobs = files.flatMap((file) => (process.env.STYLE ? [process.env.STYLE] : ['arms', 'balls']).map((style) => [file, style]));
  const width = Math.max(1, Math.min(jobs.length, availableParallelism() - 1));
  const outputs = jobs.map(() => null);
  let next = 0;
  let shown = 0;
  let failed = 0;
  const flush = () => {
    while (shown < jobs.length && outputs[shown] !== null) process.stdout.write(outputs[shown++]);
  };
  const run = () =>
    new Promise((done) => {
      const k = next++;
      if (k >= jobs.length) return done();
      const child = spawn(process.execPath, ['--max-old-space-size=8192', fileURLToPath(import.meta.url), '--job', ...jobs[k]], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.on('close', (code) => {
        if (code) failed++;
        outputs[k] = out;
        flush();
        run().then(done);
      });
    });
  await Promise.all(Array.from({ length: width }, run));
  process.exitCode = failed ? 1 : 0;
}
