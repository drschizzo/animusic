// Détecteur d'objets flottants : construit la scène hors navigateur (mêmes vues que
// l'application, sans fusion) et cherche les pièces que rien ne porte.
//
// Chaque maillage solide est découpé en îlots (sommets soudés) ; deux îlots se tiennent s'ils
// passent à moins de GAP l'un de l'autre. Tout ce qui n'est relié, de proche en proche, ni au
// plancher ni à la machinerie des cintres est flottant.
//
//   ONLY=laser : ne détaille que ces groupes-là.
//   PRESENTATION=machine contrôle la machine unique.
//   node tools/float.mjs [fichier.mid ...]     (sans argument : morceau de démonstration du site)
//   DETAIL=1 : pièces du premier groupe de chaque
//   sorte (repère de l'instrument) et pièces portées les plus proches, avec leur distance.
//
// Les billes ne tiennent à rien, par nature : leurs maillages portent userData.pool et sont écartés.
//
// Code de sortie 1 s'il reste une pièce flottante. Chaque morceau a son propre processus.

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

globalThis.document ??= {
  createElement: () => ({
    getContext: () => new Proxy({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }, { get: (t, k) => t[k] ?? (() => {}), set: () => true }),
  }),
};

const GAP = 0.012; // jeu toléré entre deux pièces qui se portent (m)
const FLOOR = 0.03; // une pièce qui descend sous cette hauteur est posée au sol

/** Îlots d'un maillage (triangles reliés par des sommets confondus) : neuf coordonnées par triangle. */
function islands(mesh, matrix) {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  const weld = new Map();
  const id = new Int32Array(pos.count);
  const points = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    const key = `${Math.round(p.x * 5000)},${Math.round(p.y * 5000)},${Math.round(p.z * 5000)}`;
    let k = weld.get(key);
    if (k === undefined) weld.set(key, (k = i));
    p.toArray(points, i * 3);
    id[i] = k;
  }
  const parent = Int32Array.from({ length: pos.count }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const at = (i) => id[idx ? idx.getX(i) : i];
  for (let i = 0; i < n; i += 3) {
    parent[find(at(i + 1))] = find(at(i));
    parent[find(at(i + 2))] = find(at(i));
  }
  const groups = new Map();
  for (let i = 0; i < n; i += 3) {
    const root = find(at(i));
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  }
  return [...groups.values()].map((list) => {
    const out = new Float32Array(list.length * 9);
    list.forEach((i, j) => {
      for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) out[j * 9 + k * 3 + c] = points[at(i + k) * 3 + c];
    });
    return out;
  });
}

/** Hiérarchie de boîtes sur les triangles d'une pièce : { box: [6], left, right } ou { box, tris: [indices] }. */
function hierarchy(T) {
  const build = (list) => {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const i of list)
      for (let k = 0; k < 9; k++) {
        const c = k % 3;
        box[c] = Math.min(box[c], T[i + k]);
        box[c + 3] = Math.max(box[c + 3], T[i + k]);
      }
    if (list.length <= 4) return { box, tris: list };
    const axis = [0, 1, 2].sort((p, q) => box[q + 3] - box[q] - (box[p + 3] - box[p]))[0];
    list.sort((i, j) => T[i + axis] + T[i + 3 + axis] + T[i + 6 + axis] - T[j + axis] - T[j + 3 + axis] - T[j + 6 + axis]);
    const half = list.length >> 1;
    return { box, left: build(list.slice(0, half)), right: build(list.slice(half)) };
  };
  return build(Array.from({ length: T.length / 9 }, (_, i) => i * 9));
}

const apart = (a, b) => a[0] - GAP > b[3] || b[0] - GAP > a[3] || a[1] - GAP > b[4] || b[1] - GAP > a[4] || a[2] - GAP > b[5] || b[2] - GAP > a[5];

const TA = new THREE.Triangle();
const TB = new THREE.Triangle();
const Q = new THREE.Vector3();
const ray = new THREE.Ray();
/** Distance au carré entre deux segments. */
function segments(p1, q1, p2, q2) {
  const d1 = [q1.x - p1.x, q1.y - p1.y, q1.z - p1.z];
  const d2 = [q2.x - p2.x, q2.y - p2.y, q2.z - p2.z];
  const r = [p1.x - p2.x, p1.y - p2.y, p1.z - p2.z];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const a = dot(d1, d1) || 1e-12;
  const e = dot(d2, d2) || 1e-12;
  const f = dot(d2, r);
  const c = dot(d1, r);
  const b = dot(d1, d2);
  const den = a * e - b * b;
  const clamp = (x) => Math.max(0, Math.min(1, x));
  let s = den > 1e-12 ? clamp((b * f - c * e) / den) : 0;
  const t = clamp((b * s + f) / e);
  s = clamp((b * t - c) / a);
  return [0, 1, 2].reduce((sum, k) => sum + (r[k] + d1[k] * s - d2[k] * t) ** 2, 0);
}
/** Deux triangles passent-ils à moins de GAP l'un de l'autre (ou se coupent-ils) ? */
function close(A, i, B, j) {
  TA.a.fromArray(A, i), TA.b.fromArray(A, i + 3), TA.c.fromArray(A, i + 6);
  TB.a.fromArray(B, j), TB.b.fromArray(B, j + 3), TB.c.fromArray(B, j + 6);
  const near = (T, p) => T.closestPointToPoint(p, Q).distanceToSquared(p) < GAP * GAP;
  if (near(TA, TB.a) || near(TA, TB.b) || near(TA, TB.c) || near(TB, TA.a) || near(TB, TA.b) || near(TB, TA.c)) return true;
  const ea = [[TA.a, TA.b], [TA.b, TA.c], [TA.c, TA.a]];
  const eb = [[TB.a, TB.b], [TB.b, TB.c], [TB.c, TB.a]];
  for (const [p, q] of ea) for (const [r, s] of eb) if (segments(p, q, r, s) < GAP * GAP) return true;
  const through = (edges, T) =>
    edges.some(([p, q]) => {
      ray.origin.copy(p);
      const len = ray.direction.subVectors(q, p).length();
      ray.direction.divideScalar(len || 1);
      return ray.intersectTriangle(T.a, T.b, T.c, false, Q) && Q.distanceTo(p) <= len;
    });
  return through(ea, TB) || through(eb, TA);
}
function touching(A, na, B, nb) {
  if (apart(na.box, nb.box)) return false;
  if (na.tris && nb.tris) return na.tris.some((i) => nb.tris.some((j) => close(A, i, B, j)));
  const size = (n) => n.box[3] - n.box[0] + n.box[4] - n.box[1] + n.box[5] - n.box[2];
  if (nb.tris || (!na.tris && size(na) >= size(nb))) return touching(A, na.left, B, nb) || touching(A, na.right, B, nb);
  return touching(A, na, B, nb.left) || touching(A, na, B, nb.right);
}

/** Pièces d'un groupe flottant et leurs voisines portées, dans le repère de l'instrument. */
function detail(list, box, held, roots) {
  const inv = (roots.get(list[0].owner)?.matrixWorld ?? new THREE.Matrix4()).clone().invert();
  const f = (v) => v.toArray().map((x) => x.toFixed(3)).join(', ');
  const where = (p) => {
    const b = p.box.clone().applyMatrix4(inv);
    return `[${f(b.min)}] → [${f(b.max)}]`;
  };
  for (const p of list.slice(0, 12)) console.log(`      · ${p.name} ${where(p)}`);
  if (list.length > 12) console.log(`      · … ${list.length} pièces`);
  const v = new THREE.Vector3();
  const near = [];
  const reach = box.clone().expandByScalar(0.25);
  for (const h of held) {
    if (!h.box.intersectsBox(reach)) continue;
    let best = Infinity;
    const probe = (A, B) => {
      for (let i = 0; i < B.length; i += 9) {
        TA.a.fromArray(B, i), TA.b.fromArray(B, i + 3), TA.c.fromArray(B, i + 6);
        for (let k = 0; k < A.length; k += 3) best = Math.min(best, TA.closestPointToPoint(v.fromArray(A, k), Q).distanceTo(v));
      }
    };
    for (const p of list) if (p.tris.length * h.tris.length < 4e7) probe(p.tris, h.tris), probe(h.tris, p.tris);
    near.push([best, h]);
  }
  near.sort((a, b) => a[0] - b[0]);
  for (const [d, h] of near.slice(0, 4)) console.log(`      ↔ ${(d * 100).toFixed(1)} cm : ${h.owner} ${h.name} ${where(h)}`);
}

async function check(name, song) {
  const { assignRoles, buildEnsemble, groupParts } = await import('../src/core/arranger.js');
  const { mountInstruments } = await import('../src/stage/scene.js');
  // (La machine roule des billes nues, comme dans l'application.)
  if (process.env.PRESENTATION === 'machine') (await import('../src/views/creatureSkin.js')).creatures.on = false;
  const { riggingFor } = await import('../src/core/rigging.js');
  const { spreadOf } = await import('../src/core/util.js');
  const roles = assignRoles(song.tracks);
  song.tracks.forEach((t, i) => (t.role = roles[i]));
  const ens = buildEnsemble(groupParts(song.tracks), song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod })), song.tracks.map((t) => t.program ?? -1), { presentation: process.env.PRESENTATION ?? 'orchestra', meter: song.meter });
  // (La machine tient toute au sol : ni cintres ni grille au-dessus d'elle.)
  const layout = ens.tower ? { grilY: 1e3 } : riggingFor({ R: ens.radius, stage: Math.max(ens.radius + 6.2, ens.stageRadius), spread: spreadOf(ens), airTop: ens.air ? ens.air.headerY + ens.air.options.headerR : 0, wallGap: ens.air?.options.wallGap ?? 5, crown: ens.rosace ? ens.rosace.center[1] + ens.rosace.R : 0 });
  const scene = new THREE.Group();
  const mounted = mountInstruments(ens, song.tracks.map(() => new THREE.Color(1, 1, 1)), scene, { freeze: false, ceiling: layout.grilY });
  const rest = ens.start + 0.35 * (ens.end - ens.start);
  for (const v of [...mounted.views, mounted.passView, mounted.trunkView, mounted.airView, mounted.towerView]) v?.update(rest);
  scene.updateMatrixWorld(true);

  const pieces = []; // { name, owner, box, tris }
  const add = (o, matrix, owner) => {
    for (const tris of islands(o, matrix))
      pieces.push({ name: `${o.name || o.geometry.type} [${o.material?.userData?.recipe ?? o.material?.type}]`, owner, box: new THREE.Box3().setFromArray(tris), tris });
  };
  const visible = (o) => {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  const ownerOf = new Map();
  const roots = new Map(); // instrument → repère local (celui de sa vue)
  mounted.lifts.forEach((l, k) => l.traverse((o) => ownerOf.set(o, `${ens.instruments[k].kind}#${k}`)));
  mounted.views.forEach((v, k) => v.group && roots.set(`${ens.instruments[k].kind}#${k}`, v.group));
  mounted.trunkView?.group.traverse((o) => ownerOf.set(o, 'réseau'));
  mounted.airView?.group.traverse((o) => ownerOf.set(o, 'air'));
  mounted.towerView?.group.traverse((o) => ownerOf.set(o, 'machine'));
  for (const b of mounted.passView?.batteries ?? []) for (const r of [b.hatch, b.group]) r?.traverse((o) => ownerOf.set(o, 'batterie'));
  scene.traverse((o) => {
    if (!o.isMesh || o.userData.fx || o.userData.batched || !visible(o)) return;
    const owner = ownerOf.get(o) ?? 'plateau';
    if (o.userData.pool) return; // billes : en vol, en tuyau ou posées
    if (o.isInstancedMesh) {
      const m = new THREE.Matrix4();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        if (Math.abs(m.determinant()) < 1e-12) continue;
        add(o, m.clone().premultiply(o.matrixWorld), owner);
      }
    } else add(o, o.matrixWorld, owner);
  });

  // Un pied de colonne (luthier.js, harpColumn) tenu de côté passe pour porté : il lui faut quelque chose dessous.
  const SOLE = ['x', 'y', 'z'];
  for (const p of pieces) {
    const d = SOLE.map((k) => p.box.max[k] - p.box.min[k]);
    if (!/RoundedBox.*wood/.test(p.name) || Math.abs(d[1] - 0.05) > 0.002 || Math.abs(d[0] - d[2]) > 0.002) continue;
    const share = (q, k) => Math.min(p.box.max[k], q.box.max[k]) - Math.max(p.box.min[k], q.box.min[k]);
    const held = pieces.some((q) => q !== p && q.box.max.y > p.box.min.y - 0.004 && q.box.min.y < p.box.min.y - 0.01 && share(q, 'x') > d[0] * 0.3 && share(q, 'z') > d[2] * 0.3 && !/Torus|Cylinder/.test(q.name));
    if (!held) console.log(`  ✗ pied dans le vide : ${p.owner} en (${SOLE.map((k) => p.box.min[k].toFixed(2)).join(', ')})`);
  }

  // Paires de boîtes voisines (balayage le long de x), puis contact réel des triangles ; deux
  // pièces déjà reliées par d'autres n'ont pas à être comparées.
  const parent = Int32Array.from(pieces, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const order = pieces.map((_, i) => i).sort((i, j) => pieces[i].box.min.x - pieces[j].box.min.x);
  let active = [];
  for (const i of order) {
    const a = pieces[i];
    active = active.filter((j) => pieces[j].box.max.x + GAP >= a.box.min.x);
    for (const j of active) {
      const b = pieces[j];
      if (find(i) === find(j)) continue;
      if (touching(a.tris, (a.tree ??= hierarchy(a.tris)), b.tris, (b.tree ??= hierarchy(b.tris)))) parent[find(j)] = find(i);
    }
    active.push(i);
  }
  const held = new Set();
  pieces.forEach((p, k) => {
    if (p.box.min.y < FLOOR || p.box.max.y > layout.grilY - 0.25) held.add(find(k));
  });
  const loose = new Map();
  pieces.forEach((p, k) => {
    const root = find(k);
    if (held.has(root)) return;
    if (!loose.has(root)) loose.set(root, { list: [], box: new THREE.Box3() });
    const g = loose.get(root);
    g.list.push(p);
    g.box.union(p.box);
  });
  console.log(`\n== ${name} : ${pieces.length} pièces, ${loose.size} groupes flottants`);
  const seen = new Map();
  for (const { list, box } of loose.values()) {
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    const sig = `${list[0].owner} : ${[...new Set(list.map((p) => p.name))].slice(0, 3).join(' + ')}`;
    const at = `(${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)}) ${s.toArray().map((v) => v.toFixed(2)).join('×')}`;
    if (!seen.has(sig)) seen.set(sig, { n: 0, at, list, box });
    seen.get(sig).n++;
  }
  for (const [sig, { n, at, list, box }] of seen) {
    console.log(`  ✗ ${n} × ${sig}, ex. ${at}`);
    if (process.env.DETAIL && sig.includes(process.env.ONLY ?? '')) detail(list, box, pieces.filter((_, k) => held.has(find(k))), roots);
  }
  return loose.size;
}

const args = process.argv.slice(2);
if (args[0] === '--job') {
  const [, file] = args;
  const { parseMidi } = await import('../src/core/midi.js');
  const buf = readFileSync(file);
  const song = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), basename(file));
  process.exitCode = (await check(basename(file), song)) ? 1 : 0;
} else {
  const files = args.length ? args : [fileURLToPath(new URL('../public/morceaux/01-grieg-roi-de-la-montagne.mid', import.meta.url))];
  let next = 0;
  let failed = 0;
  const run = async () => {
    while (next < files.length) {
      const file = files[next++];
      await new Promise((done) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--job', file], { stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.on('close', (code) => {
          if (code) failed++;
          process.stdout.write(out);
          done();
        });
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, files.length, availableParallelism() - 2) }, run));
  process.exitCode = failed ? 1 : 0;
}
