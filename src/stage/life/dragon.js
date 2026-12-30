// Le dragon du théâtre de papier : une tête en pliage et quarante anneaux de papier plissé, qui se suivent sur le même chemin.

import * as THREE from 'three';
import { attribute, float, fract, mix, normalView, positionViewDirection, sin, smoothstep, step, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
import { assemble, mirrored, rigged } from './herd.js';

const TAU = Math.PI * 2;
// Couleurs de papier, par rang : rouge, or, crème, bleu canard, blanc, encre.
const HUES = [0xc22a1c, 0xe0a02a, 0xf3e2bd, 0x1f7f86, 0xfaf6ea, 0x1a1416];

/** Chaque pan est plat : ses sommets lui appartiennent. */
const flat = (g, hue, sway = 0) => {
  const f = g.index ? g.toNonIndexed() : g;
  f.computeVertexNormals();
  return rigged(f, typeof hue === 'function' ? hue : [hue, sway, 0, 0]);
};
const sheetOf = (points, hue, sway) => {
  const g = new THREE.BufferGeometry();
  const pos = [];
  for (let i = 1; i + 1 < points.length; i++) pos.push(...points[0], ...points[i], ...points[i + 1]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return flat(g, hue, sway);
};

/** Un anneau, long de 1 (z), large de 1,1 : cinq plis en accordéon, une crête, deux rubans. */
export function ringGeometry() {
  const [folds, sides] = [6, 12];
  const pos = [];
  const rig = [];
  const at = (i, j) => {
    const a = (j / sides) * TAU + (Math.PI / sides);
    const r = (i % 2 ? 0.56 : 0.45) * (i === 0 || i === folds ? 0.95 : 1);
    return [Math.cos(a) * r * 0.92, Math.sin(a) * r, i / folds - 0.5];
  };
  for (let i = 0; i < folds; i++)
    for (let j = 0; j < sides; j++) {
      const low = Math.sin(((j + 0.5) / sides) * TAU + Math.PI / sides) < -0.55;
      const hue = low ? 2 : (i >> 1) % 3 === 2 ? 1 : 0;
      const [a, b, c, d] = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let k = 0; k < 6; k++) rig.push(hue, 0, low ? 0 : 1, 0);
    }
  const tube = new THREE.BufferGeometry();
  tube.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  tube.computeVertexNormals();
  let k = 0;
  const parts = [rigged(tube, () => rig.slice(k * 4, ++k * 4))];
  // La crête : une flamme de papier, pliée en son milieu.
  for (const s of [1, -1]) parts.push(sheetOf([[0, 0.5, 0.5], [s * 0.03, 0.78, 0.12], [0, 1.12, -0.42], [0, 0.5, -0.4]], 3, 0.3), sheetOf([[0, 0.55, 0.3], [s * 0.045, 0.72, 0.1], [0, 0.92, -0.24], [0, 0.55, -0.24]], 1, 0.3));
  return assemble(parts);
}

/** La tête, longue de 1,9, tournée vers +z ; l'encolure est à l'origine. */
export function headGeometry() {
  const parts = [];
  const loft = (rows, hue) => {
    // rows : [z, demi-largeur, bas, haut] ; section à six pans.
    const ring = ([z, w, lo, hi]) => [[w, (lo + hi) / 2, z], [w * 0.62, hi, z], [-w * 0.62, hi, z], [-w, (lo + hi) / 2, z], [-w * 0.62, lo, z], [w * 0.62, lo, z]];
    for (let i = 0; i + 1 < rows.length; i++) {
      const [a, b] = [ring(rows[i]), ring(rows[i + 1])];
      for (let j = 0; j < 6; j++) {
        const n = (j + 1) % 6;
        parts.push(sheetOf([a[j], a[n], b[n], b[j]], typeof hue === 'function' ? hue(i, j) : hue));
      }
    }
    const end = ring(rows.at(-1));
    parts.push(sheetOf(end, typeof hue === 'function' ? hue(rows.length - 2, 1) : hue));
  };
  // Crâne et mufle ; mâchoire ouverte ; langue.
  loft([[-0.25, 0.5, -0.42, 0.5], [0.2, 0.6, -0.2, 0.62], [0.52, 0.5, -0.08, 0.5], [0.8, 0.34, -0.02, 0.28], [1.25, 0.36, -0.02, 0.26], [1.5, 0.27, 0.04, 0.3], [1.58, 0.16, 0.08, 0.22]], (i, j) => (j === 4 ? 2 : i === 3 ? 1 : 0));
  loft([[0.1, 0.42, -0.52, -0.26], [0.6, 0.34, -0.5, -0.34], [1.05, 0.27, -0.6, -0.47], [1.3, 0.16, -0.62, -0.52]], (i, j) => (j === 1 ? 3 : 1));
  parts.push(sheetOf([[0.12, -0.3, 0.4], [0.1, -0.36, 1], [0, -0.28, 1.42], [-0.1, -0.36, 1], [-0.12, -0.3, 0.4]], 0, 0.2));
  const side = [];
  // Naseau, sourcil, œil, corne, crocs, moustache, barbe.
  side.push(flat(new THREE.IcosahedronGeometry(0.13, 0).scale(1, 0.75, 1).translate(0.19, 0.31, 1.42), 1));
  side.push(flat(new THREE.IcosahedronGeometry(0.2, 1).translate(0.44, 0.48, 0.5), 4), flat(new THREE.IcosahedronGeometry(0.095, 1).translate(0.56, 0.5, 0.62), 5));
  side.push(sheetOf([[0.2, 0.62, 0.72], [0.66, 0.74, 0.7], [0.74, 0.98, 0.1], [0.3, 0.72, 0.2]], 3), sheetOf([[0.2, 0.58, 0.72], [0.3, 0.7, 0.2], [0.72, 0.94, 0.1], [0.66, 0.7, 0.7]], 1));
  const horn = (r, points) => flat(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 7, r, 5), 1);
  const taper = (g, z0, z1) => {
    // (La corne s'effile vers l'arrière.)
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = Math.min(1, Math.max(0, (z0 - p.getZ(i)) / (z0 - z1)));
      const c = [0.3 + 0.3 * u, 0.62 + 0.75 * u - 0.15 * u * u];
      p.setX(i, c[0] + (p.getX(i) - c[0]) * (1 - 0.85 * u));
      p.setY(i, c[1] + (p.getY(i) - c[1]) * (1 - 0.85 * u));
    }
    return g;
  };
  side.push(taper(horn(0.09, [[0.3, 0.6, 0.12], [0.42, 0.95, -0.2], [0.52, 1.12, -0.6], [0.6, 1.22, -1]]), 0.12, -1));
  for (const [x, z, h] of [[0.2, 1.38, 0.2], [0.27, 1.12, 0.13], [0.27, 0.9, 0.12]]) side.push(flat(new THREE.ConeGeometry(0.045, h, 4).rotateX(Math.PI).translate(x, 0.02 - h / 2, z), 4));
  for (const [x, z] of [[0.17, 1.12], [0.21, 0.92]]) side.push(flat(new THREE.ConeGeometry(0.04, 0.14, 4).translate(x, -0.42, z), 4));
  side.push(rigged(flat(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0.26, 0.2, 1.4], [0.62, 0.25, 1.5], [0.95, 0.05, 1.05], [1.15, 0.2, 0.4], [1.3, 0.1, -0.2]].map((p) => new THREE.Vector3(...p))), 18, 0.02, 4), 1), (x) => [1, Math.max(0, x - 0.26), 0, 0]));
  // La collerette : des flammes de papier, en trois rangs.
  for (let row = 0; row < 3; row++)
    for (let i = 0; i < 7; i++) {
      const a = -1.15 + (2.5 * i) / 6 + row * 0.1;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const [r0, r1] = [0.45, 0.95 + 0.2 * ((i * 5 + row) % 3) - row * 0.08];
      const z = 0.02 - row * 0.16;
      const w = 0.13;
      side.push(sheetOf([[c * r0 - s * w, s * r0 + c * w, z], [c * r1, s * r1, z - 0.55], [c * r0 + s * w, s * r0 - c * w, z]], [3, 1, 2][row], 0.25));
    }
  for (const g of side) parts.push(g, mirrored(g));
  return assemble(parts);
}

/** a : houle des franges (force, phase) */
export function flutter(p, n, a) {
  const rig = attribute('rig', 'vec4');
  const wave = sin(a.y.add(p.z.mul(4)).add(p.y.mul(3)));
  return { p: p.add(vec3(wave.mul(rig.y).mul(a.x), wave.mul(rig.y).mul(a.x).mul(0.5), 0)), n };
}

export function dragonSkin(herd) {
  const m = nodes.standard({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  return wear(m, `life:dragon|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vDragonRig');
    const at = attribute('position', 'vec3').toVarying('vDragonAt');
    const one = herd.trait(3);
    const hue = HUES.reduce((sum, hex, i) => {
      const c = new THREE.Color(hex);
      return sum.add(vec3(c.r, c.g, c.b).mul(step(i - 0.5, rig.x).mul(step(rig.x, i + 0.5))));
    }, vec3(0));
    // Écailles imprimées à l'or sur les flancs.
    const angle = at.y.atan(at.x).mul(5.1).toVar();
    const row = at.z.mul(6).toVar();
    const shift = fract(row.floor().mul(0.5));
    const cell = fract(angle.add(shift)).sub(0.5);
    const scale = smoothstep(0.1, 0.03, vec3(cell, fract(row).sub(0.15), 0).length().sub(0.42).abs()).mul(rig.z);
    const gold = new THREE.Color(HUES[1]);
    const fibre = sin(at.x.mul(91).add(at.z.mul(57))).mul(sin(at.y.mul(83).sub(at.z.mul(39))));
    const color = mix(hue, vec3(gold.r, gold.g, gold.b), scale.mul(0.8)).mul(fibre.mul(0.05).add(1)).mul(one.x.mul(0.25).add(0.85)).toVar();
    const through = positionViewDirection.dot(normalView).abs().oneMinus().mul(0.12).add(0.26);
    return { color, rough: float(0.92), glow: color.mul(through) };
  });
}
