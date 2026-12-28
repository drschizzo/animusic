// Tranchées vitrées (voir models/trench.js) : un caniveau taillé dans le plancher ou dans le plateau
// d'une estrade, un filet de laiton au bord, deux rampes de lumière au fond et une vitre
// affleurante. La plaque est vraiment découpée : on voit rouler les billes dessous.

import * as THREE from 'three';
import { PIT } from '../models/trunks.js';
import { carve, ditchRects, TRENCH } from '../models/trench.js';

const BASE = 0.03; // sous la bille, jusqu'au fond

/** Tranchées du plancher : lignes, puis échanges qui servent. */
export function floorDitches(trunks) {
  const out = trunks.lines.filter((l) => l.channel?.ditch && l.balls.length).map((l) => l.channel.ditch);
  for (const x of trunks.exchanges ?? []) if (x.balls.length) out.push(...[x.before, x.after].filter(Boolean));
  // Un puits sous les deux tubes de chaque réaction en chaîne : celui qui avale la bille, celui qui la rend.
  for (const m of trunks.chains ?? [])
    for (const q of [m.funnel.at, m.reload[0]]) {
      const [x, , z] = m.toWorld([q[0], 0, q[2]]);
      out.push({ flat: [0, 1].map(() => [x, m.options.ball + BASE - PIT, z]), ball: m.options.ball - 0.022 });
    }
  return out;
}

const rectsOf = (flat, ball) => ditchRects(flat, ball + TRENCH.half, ball + BASE);

/** Quadrilatères accumulés, en attributs. */
class Quads {
  constructor() {
    this.p = [];
    this.n = [];
  }

  add(a, b, c, d, n) {
    // Sens des sommets d'après la normale voulue.
    const [u, v] = [b.map((x, k) => x - a[k]), d.map((x, k) => x - a[k])];
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const ok = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] > 0;
    for (const q of ok ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) {
      this.p.push(...q);
      this.n.push(...n);
    }
  }

  flat(x0, x1, z0, z1, y) {
    this.add([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, 1, 0]);
  }

  get geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((this.p.length / 3) * 2), 2));
    return g;
  }
}

/**
 * Pièces des tranchées dans le plan y = `top` : { cut, liner, light, trim, cover } (géométries), ou null.
 * `rects` : voir ditchRects ; `y` y est mesuré depuis le dessus de la plaque.
 */
export function ditchParts(rects, bounds, top = 0) {
  const cut = carve(rects, bounds);
  if (!cut.rects.length) return null;
  const [liner, light, trim, cover] = Array.from({ length: 4 }, () => new Quads());
  const { xs, zs } = cut;
  for (let k = 0; k < zs.length - 1; k++)
    for (let i = 0; i < xs.length - 1; i++) {
      const here = cut.at(i, k);
      if (!here) continue;
      const [x0, x1, z0, z1] = [xs[i], xs[i + 1], zs[k], zs[k + 1]];
      for (const y of here) liner.flat(x0, x1, z0, z1, top + y);
      cover.flat(x0, x1, z0, z1, top - 0.002);
      const deep = here[here.length - 1];
      for (const [di, dk, a, b, n] of [[-1, 0, [x0, z0], [x0, z1], [1, 0]], [1, 0, [x1, z0], [x1, z1], [-1, 0]], [0, -1, [x0, z0], [x1, z0], [0, 1]], [0, 1, [x0, z1], [x1, z1], [0, -1]]]) {
        const next = cut.at(i + di, k + dk);
        const from = next ? next[next.length - 1] : 0;
        if (from <= deep + 1e-6) continue;
        const N = [n[0], 0, n[1]];
        liner.add([a[0], top + from, a[1]], [b[0], top + from, b[1]], [b[0], top + deep, b[1]], [a[0], top + deep, a[1]], N);
        const strip = (quads, y, w, off) => {
          const at = (p, d) => [p[0] + n[0] * d, y, p[1] + n[1] * d];
          quads.add(at(a, off), at(b, off), at(b, off + w), at(a, off + w), [0, 1, 0]);
        };
        strip(light, top + deep + 0.002, 0.006, 0.004);
        if (!next) strip(trim, top - 0.0005, 0.007, 0);
      }
    }
  return { cut, liner: liner.geometry, light: light.geometry, trim: trim.geometry, cover: cover.geometry };
}

/** Maillages des tranchées ; `M` : { liner, light, brass, glass }. */
export function ditchMeshes(parts, M) {
  const group = new THREE.Group();
  group.name = 'tranchées vitrées';
  for (const [key, material] of [['liner', M.liner], ['light', M.light], ['trim', M.brass], ['cover', M.glass]]) {
    const mesh = new THREE.Mesh(parts[key], material);
    mesh.name = `tranchée (${key})`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    if (key === 'light') mesh.userData.fx = mesh.userData.mergeable = true;
    if (key === 'cover') mesh.renderOrder = 2;
    group.add(mesh);
  }
  return group;
}

/** Plaque horizontale percée des tranchées : le quadrillage, moins ses cases creusées. */
function pierced(cut, y) {
  const q = new Quads();
  for (let k = 0; k < cut.zs.length - 1; k++) for (let i = 0; i < cut.xs.length - 1; i++) if (!cut.at(i, k)) q.flat(cut.xs[i], cut.xs[i + 1], cut.zs[k], cut.zs[k + 1], y);
  return q;
}

/** Plancher de scène percé (repère : x, z de la scène, y = 0), de rayon `R`. */
export function piercedFloor(ditches, R = 90) {
  const rects = ditches.flatMap((d) => rectsOf(d.flat, d.ball));
  const S = Math.max(8, ...rects.flatMap((r) => [r.x0, r.x1, r.z0, r.z1].map(Math.abs))) + 0.5;
  const bounds = { x0: -S, x1: S, z0: -S, z1: S };
  const parts = ditchParts(rects, bounds);
  if (!parts) return null;
  const { cut } = parts;
  const q = pierced(cut, 0);
  // Autour du carré, jusqu'au bord : une couronne qui partage ses sommets.
  const side = (list) => list.slice(0, -1);
  const ring = [...side(cut.xs).map((x) => [x, -S]), ...side(cut.zs).map((z) => [S, z]), ...side([...cut.xs].reverse()).map((x) => [x, S]), ...side([...cut.zs].reverse()).map((z) => [-S, z])];
  const out = (p) => p.map((v) => (v * R) / Math.hypot(...p));
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const [A, B] = [out(a), out(b)];
    q.add([a[0], 0, a[1]], [b[0], 0, b[1]], [B[0], 0, B[1]], [A[0], 0, A[1]], [0, 1, 0]);
  });
  return { ...parts, floor: q.geometry };
}

/**
 * Taille les tranchées de l'estrade `block` (volume : center, yaw, halfW, halfD, y1) dans tous les dessus
 * horizontaux de `group`, et y pose leurs pièces.
 */
export function cutDeck(group, block, runs, M) {
  const [c, s] = [Math.cos(block.yaw), Math.sin(block.yaw)];
  const local = ([x, y, z]) => [c * (x - block.center[0]) - s * (z - block.center[1]), y - block.y1, s * (x - block.center[0]) + c * (z - block.center[1])];
  const rects = runs.flatMap((r) => rectsOf(r.flat.map(local), r.ball));
  const rim = 0.05;
  const bounds = { x0: -block.halfW + rim, x1: block.halfW - rim, z0: -block.halfD + rim, z1: block.halfD - rim };
  const parts = ditchParts(rects, bounds, 0.002);
  if (!parts) return null;
  const frame = new THREE.Matrix4().makeRotationY(block.yaw).setPosition(block.center[0], block.y1, block.center[1]);
  const toFrame = frame.clone().invert();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.geometry.attributes.uv) return;
    const m = toFrame.clone().multiply(o.matrixWorld);
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const box = o.geometry.boundingBox.clone().applyMatrix4(m);
    // Le plateau et le parquet : leur dessus est au niveau de l'estrade.
    if (Math.abs(box.max.y) > 0.012 || box.max.x - box.min.x < 0.3 || box.max.z - box.min.z < 0.3) return;
    pierceTop(o, m, box, parts.cut.rects);
  });
  const meshes = ditchMeshes(parts, M);
  frame.decompose(meshes.position, meshes.quaternion, meshes.scale);
  return meshes;
}

/** Remplace la face du dessus d'une boîte par la même, percée. `m` : de la pièce au repère de l'estrade. */
function pierceTop(mesh, m, box, rects) {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const P = src.attributes.position;
  const v = new THREE.Vector3();
  const keep = [];
  const flat = new THREE.Box3();
  for (let i = 0; i < P.count; i += 3) {
    const tri = [0, 1, 2].map((k) => v.fromBufferAttribute(P, i + k).applyMatrix4(m).clone());
    if (tri.every((q) => q.y > box.max.y - 1e-4)) tri.forEach((q) => flat.expandByPoint(q));
    else keep.push(i, i + 1, i + 2);
  }
  if (flat.isEmpty()) return;
  const cut = carve(rects, { x0: flat.min.x, x1: flat.max.x, z0: flat.min.z, z1: flat.max.z });
  if (!cut.rects.length) return;
  const q = pierced(cut, box.max.y);
  const g = new THREE.BufferGeometry();
  const back = m.clone().invert();
  const turn = new THREE.Matrix3().getNormalMatrix(back);
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    const from = src.attributes[name];
    const n = q.p.length / 3;
    const out = new Float32Array((keep.length + n) * size);
    keep.forEach((k, i) => { for (let c = 0; c < size; c++) out[i * size + c] = from.getComponent(k, c); });
    for (let i = 0; i < n; i++) {
      if (name === 'uv') out.set([q.p[i * 3], q.p[i * 3 + 2]], (keep.length + i) * 2);
      else {
        v.fromArray(name === 'position' ? q.p : q.n, i * 3);
        if (name === 'position') v.applyMatrix4(back);
        else v.applyMatrix3(turn).normalize();
        v.toArray(out, (keep.length + i) * 3);
      }
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  mesh.geometry = g;
}
