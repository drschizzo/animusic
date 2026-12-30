// Le renard de papier : des feuilles pliées en volumes francs, comme un patron de cartonnage. Assis, tourné vers +z, haut de 1
// environ, les pieds en y = 0. Gréement : [0, 1 pour la tête, rang le long de la queue, 0].

import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { attribute, float, floor, fract, fwidth, min, mix, normalView, positionViewDirection, sin, smoothstep, step, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
import { assemble, rigged } from './herd.js';

const [RUST, WHITE, BLACK, INNER] = [0, 1, 2, 3];
const lin = (hex) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};
const V = (p) => new THREE.Vector3(...p);

/** Volume plié : l'enveloppe des points ; `sheet(centre, normale)` : la feuille de chaque pan. */
function solid(points, sheet, rig = [0, 0, 0, 0]) {
  const g = rigged(new ConvexGeometry(points.map(V)), rig);
  g.userData.sheet = typeof sheet === 'function' ? sheet : () => sheet;
  return g;
}
const flip = (list) => list.map(([x, y, z]) => [-x, y, z]);
const pair = (points, sheet, rig) => [points, flip(points)].map((p) => solid(p, sheet, rig));
const even = (list) => list.flatMap(([x, y, z]) => (x ? [[x, y, z], [-x, y, z]] : [[x, y, z]]));

export function foxGeometry() {
  const head = [0, 1, 0, 0];
  // La tête : front plat, joues en pointe, long museau ; sous la ligne joue–truffe, la feuille blanche.
  const skull = solid(even([[0.066, 0.86, 0.045], [0, 0.87, -0.02], [0.1, 0.83, -0.03], [0.07, 0.73, -0.075], [0, 0.63, -0.04], [0.178, 0.695, 0.075], [0.052, 0.81, 0.155], [0.017, 0.688, 0.372], [0.012, 0.665, 0.368], [0.06, 0.632, 0.09], [0, 0.625, 0.14]]), (c, n) => (n.y < 0.12 && c.z > 0.05 ? WHITE : RUST), head);
  const parts = [
    // Le corps : dos en arête, flancs, plastron.
    solid(even([[0.155, 0, -0.24], [0.185, 0, -0.02], [0.1, 0, 0.12], [0.185, 0.17, -0.16], [0.15, 0.27, 0.0], [0.075, 0.62, 0.005], [0.062, 0.6, 0.105], [0.088, 0.38, 0.135], [0, 0.63, -0.045], [0, 0.44, -0.17], [0, 0.2, -0.285]]), RUST),
    solid(even([[0.052, 0.625, 0.112], [0.074, 0.4, 0.146], [0, 0.42, 0.176], [0, 0.2, 0.15], [0.045, 0.22, 0.13], [0, 0.6, 0.128]]), WHITE),
    // Cuisses, pattes, chaussettes.
    ...pair([[0.1, 0, -0.16], [0.225, 0, -0.1], [0.215, 0, 0.13], [0.125, 0, 0.16], [0.24, 0.12, -0.04], [0.2, 0.23, -0.07], [0.12, 0.26, -0.05], [0.2, 0.08, 0.12], [0.13, 0.07, 0.15]], RUST),
    ...pair([[0.03, 0.12, 0.185], [0.086, 0.12, 0.178], [0.03, 0.12, 0.115], [0.092, 0.12, 0.11], [0.034, 0.4, 0.145], [0.1, 0.36, 0.115], [0.08, 0.36, 0.04]], RUST),
    ...pair([[0.027, 0, 0.225], [0.088, 0, 0.215], [0.027, 0, 0.11], [0.092, 0, 0.108], [0.027, 0.035, 0.228], [0.088, 0.035, 0.216], [0.03, 0.12, 0.1855], [0.086, 0.12, 0.1785], [0.03, 0.12, 0.1145], [0.092, 0.12, 0.1095]], BLACK),
    skull,
    solid(even([[0.019, 0.694, 0.366], [0, 0.7, 0.36], [0.013, 0.672, 0.384], [0, 0.664, 0.376], [0, 0.69, 0.388], [0.012, 0.68, 0.36]]), BLACK, head),
    // Oreilles : le pavillon sombre dans sa bordure, la pointe noire.
    ...pair([[0.036, 0.845, 0.055], [0.122, 0.8, 0.035], [0.075, 0.83, -0.035], [0.075, 0.965, 0.014], [0.127, 0.955, 0.012], [0.1, 0.96, -0.004]], RUST, head),
    ...pair([[0.0748, 0.965, 0.0145], [0.1272, 0.955, 0.0125], [0.1, 0.96, -0.0045], [0.118, 1.05, 0.0]], BLACK, head),
    ...pair([[0.054, 0.85, 0.0515], [0.11, 0.822, 0.0385], [0.105, 0.94, 0.0215], [0.054, 0.85, 0.046], [0.11, 0.822, 0.033], [0.105, 0.94, 0.0145]], INNER, head),
  ];
  // Les yeux : deux losanges collés sur le pan du museau.
  const face = skull.attributes.position;
  let best = null;
  for (let i = 0; i < face.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(face, i + k));
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // (Le pan où tombe le point visé, vu de face.)
    const p = new THREE.Vector3(0.068, 0.768, 0);
    const z = a.z - ((p.x - a.x) * n.x + (p.y - a.y) * n.y) / n.z;
    if (n.z > 0.05 && (!best || z < best.z)) best = { n, z, p: new THREE.Vector3(p.x, p.y, z) };
  }
  const across = new THREE.Vector3(1, -0.42, 0).projectOnPlane(best.n).normalize();
  const over = best.n.clone().cross(across);
  const put = (u, v, h) => best.p.clone().addScaledVector(across, u).addScaledVector(over, v).addScaledVector(best.n, h).toArray();
  const lens = [[-0.027, 0], [-0.004, 0.0125], [0.026, 0.003], [0.004, -0.012]].flatMap(([u, v]) => [put(u, v, 0.0025), put(u, v, -0.003)]);
  parts.push(...pair(lens, BLACK, head));
  // La queue : six pans, qui s'enroule autour des pattes ; le bout blanc.
  const curve = new THREE.CatmullRomCurve3([[0, 0.1, -0.25], [0.15, 0.085, -0.31], [0.29, 0.085, -0.16], [0.315, 0.09, 0.05], [0.24, 0.09, 0.22], [0.09, 0.075, 0.31]].map(V));
  const n = 9;
  const girth = (t) => 0.026 + 0.066 * Math.sin(Math.PI * Math.min(1, t * 0.93 + 0.02)) ** 0.8;
  const hoop = (i) => {
    const t = i / n;
    const [c, d] = [curve.getPointAt(t), curve.getTangentAt(t)];
    const right = new THREE.Vector3(d.z, 0, -d.x).normalize();
    const r = i === n ? 0.004 : girth(t);
    return Array.from({ length: 6 }, (_, k) => {
      const w = ((k + 0.5) / 6) * Math.PI * 2;
      const q = c.clone().addScaledVector(right, r * Math.cos(w));
      q.y = Math.max(0.002, q.y + r * Math.sin(w) * 0.92);
      return q;
    });
  };
  const flat = [];
  const rank = [];
  for (let i = 0; i < n; i++) {
    const [a, b] = [hoop(i), hoop(i + 1)];
    for (let k = 0; k < 6; k++) {
      const m = (k + 1) % 6;
      for (const [q, t] of [[a[k], i], [a[m], i], [b[k], i + 1], [a[m], i], [b[m], i + 1], [b[k], i + 1]]) flat.push(q.x, q.y, q.z), rank.push(t / n);
    }
  }
  const brush = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
  brush.computeVertexNormals();
  let at = 0;
  rigged(brush, () => [0, 0, rank[at++], 0]);
  brush.userData.sheet = (c, _, i) => (rank[i] + rank[i + 2] > 1.5 ? WHITE : RUST);
  parts.push(brush);
  return creased(parts);
}

/** Par sommet : distance (m) aux trois plis de sa facette (loin quand deux triangles sont dans le même plan), puis sa feuille et son ton. */
function creased(parts) {
  const folds = [];
  let serial = 0;
  for (const g of parts) {
    const p = g.attributes.position;
    const v = (i) => new THREE.Vector3().fromBufferAttribute(p, i);
    const key = (q) => [q.x, q.y, q.z].map((c) => Math.round(c * 2e4)).join();
    const sides = new Map();
    const faces = Array.from({ length: p.count / 3 }, (_, f) => {
      const c = [0, 1, 2].map((k) => v(f * 3 + k));
      const normal = c[1].clone().sub(c[0]).cross(c[2].clone().sub(c[0]));
      const area = normal.length();
      normal.normalize();
      for (let k = 0; k < 3; k++) {
        const e = [key(c[(k + 1) % 3]), key(c[(k + 2) % 3])].sort().join('/');
        sides.set(e, [...(sides.get(e) ?? []), f]);
      }
      return { c, normal, area };
    });
    faces.forEach(({ c, normal, area }, f) => {
      const mid = c[0].clone().add(c[1]).add(c[2]).divideScalar(3);
      const luck = Math.abs(Math.sin(++serial * 127.1) * 43758.5) % 1;
      const w = g.userData.sheet(mid, normal, f * 3) + 0.05 + luck * 0.9;
      const tall = [0, 1, 2].map((k) => {
        const [a, b] = [c[(k + 1) % 3], c[(k + 2) % 3]];
        const two = sides.get([key(a), key(b)].sort().join('/'));
        return [area / a.distanceTo(b), two.length !== 2 || faces[two[0]].normal.dot(faces[two[1]].normal) < 0.995];
      });
      for (let i = 0; i < 3; i++) folds.push(...tall.map(([h, bent], k) => (bent ? 0 : 9) + (i === k ? h : 0)), w);
    });
  }
  const g = assemble(parts);
  g.setAttribute('fold', new THREE.Float32BufferAttribute(folds, 4));
  return g;
}

export function foxSkin(herd) {
  const m = nodes.standard({ color: 0xffffff, roughness: 0.93, metalness: 0, side: THREE.DoubleSide });
  return wear(m, `life:fox|${herd.id}`, () => {
    const at = attribute('position', 'vec3').toVarying('vFoxAt');
    const fold = attribute('fold', 'vec4').toVarying('vFoxFold');
    const facing = positionViewDirection.dot(normalView).abs().clamp(0, 1);
    const sheet = floor(fold.w);
    const luck = fract(fold.w);
    const hue = mix(mix(mix(lin(0xd4501c), lin(0xf3ecdc), step(0.5, sheet)), lin(0x2a2226), step(1.5, sheet)), lin(0x5e2a20), step(2.5, sheet));
    // Fibres du papier ; sur l'arête du pli, l'encre s'est frottée et l'âme claire affleure.
    const fibre = sin(at.x.mul(410).add(at.y.mul(230))).mul(sin(at.z.mul(370).sub(at.y.mul(190)))).toVar();
    const mottle = sin(at.x.mul(61).add(at.y.mul(37))).mul(sin(at.z.mul(53).sub(at.y.mul(71)))).toVar();
    const near = min(fold.x, min(fold.y, fold.z)).toVar();
    const px = fwidth(near).toVar();
    const crease = smoothstep(px.add(0.0026), 0.0004, near.add(fibre.mul(0.0006))).mul(mottle.mul(0.45).add(0.5)).mul(smoothstep(0.016, 0.003, px)).toVar();
    const paper = mix(hue, mix(lin(0xf0dcc4), lin(0xc9baa6), step(0.5, sheet)), crease.mul(0.4));
    const color = paper.mul(luck.mul(0.07).add(0.95)).mul(fibre.mul(0.05).add(mottle.mul(0.035)).add(1)).toVar();
    return { color, rough: float(0.93), normal: nodes.embossed(fibre.mul(0.00022).mul(herd.trait(0).w)), glow: color.mul(facing.oneMinus().mul(0.08).add(0.1)) };
  });
}
