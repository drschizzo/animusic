// Les oiseaux automates de la halle : un corps de bois tourné, des plumes de laiton découpées une à une, une clé dans le dos. Leur
// mouvement est celui d'un petit rouage : la tête va d'un point à l'autre par saccades ; au premier accent ils partent d'un bond.

import * as THREE from 'three';
import { attribute, cos, float, mix, sin, smoothstep, step, vec3 } from 'three/tsl';
import { clamp, lerp, smoothstep as ease } from '../../core/util.js';
import { nodes } from '../../render/gpu.js';
import { mat } from '../../render/materials.js';
import { grained } from '../../views/grain.js';
import { tube } from '../places/kit.js';
import { assemble, mirrored, profile, rigged, sheet } from './herd.js';

const TAU = Math.PI * 2;
// Corps : 1, du poitrail au croupion ; posé, il est redressé. Origine sous les pattes.
const SIZE = 0.165; // (m)
const HIP = 0.3; // hauteur du corps au-dessus du perchoir
const NECK = [0, 0.1, 0.25]; // pivot de la tête
const SKULL = [0, 0.165, 0.33]; // son centre
const SHOULDER = [0.17, 0.12, 0.2];

// Pièces (rig.x) : 0 corps, 1 tête, 2 bec, 3 œil, 4 patte, 5 queue, 6 plume d'aile. rig.y, z : place sur la pièce ; w : côté.
const topOf = profile([[0, 0.0], [0.05, 0.12], [0.16, 0.2], [0.32, 0.235], [0.5, 0.215], [0.7, 0.15], [0.88, 0.075], [1, 0.03]]);
const lowOf = profile([[0, -0.02], [0.05, -0.12], [0.16, -0.215], [0.32, -0.245], [0.5, -0.24], [0.7, -0.175], [0.88, -0.08], [1, -0.02]]);
const wideOf = profile([[0, 0.02], [0.05, 0.115], [0.16, 0.19], [0.32, 0.225], [0.5, 0.21], [0.7, 0.145], [0.88, 0.075], [1, 0.03]]);

/** Une plume : son hampe de `a` à `b`, large de `w`, le bout arrondi ; `n` : vers le dehors. */
function feather(a, b, w, out) {
  const A = new THREE.Vector3(...a);
  const D = new THREE.Vector3(...b).sub(A);
  const N = new THREE.Vector3(...out).normalize();
  const S = new THREE.Vector3().crossVectors(D, N).normalize();
  return (u, v) => {
    const k = v * 2 - 1;
    const wide = w * Math.min(1, 0.45 + 2.2 * u) * Math.sqrt(Math.max(0, 1 - Math.max(0, (u - 0.8) / 0.2) ** 2.2));
    return A.clone().addScaledVector(D, u).addScaledVector(S, wide * k).addScaledVector(N, (0.12 * (1 - k * k) + 0.22 * Math.max(0, 1 - Math.abs(k) * 5)) * w);
  };
}

/** Trois matières : bois, laiton, verre. */
function pieces() {
  const kit = { wood: [[], [], []], brass: [[], [], []], glass: [[], [], []] };
  let [list, open, faces] = kit.wood;
  // Position ailes ouvertes, pour les plumes ; ailleurs, la même qu'au repos.
  const put = (g, spread = null, turned = null) => {
    list.push(g);
    open.push(spread ?? g.attributes.position.array);
    faces.push(turned ?? g.attributes.normal.array);
  };
  const both = (g, spread = null, turned = null) => {
    const flip = (list) => list && Float32Array.from(list, (v, i) => (i % 3 ? v : -v));
    put(g, spread, turned);
    put(mirrored(g, 3), flip(spread), flip(turned));
  };
  put(sheet(40, 36, (s, j) => {
    const a = j * TAU - Math.PI / 2;
    const [t, l, w] = [topOf(s), lowOf(s), wideOf(s)];
    const [c, d] = [Math.cos(a), Math.sin(a)];
    return { p: [w * c, (t + l) / 2 + ((t - l) / 2) * d, 0.42 - 0.95 * s], rig: [0, s, d, c < 0 ? -1 : 1] };
  }, { closed: true }));
  // Tête ronde, front plat, joues ; elle déborde sur le cou.
  put(sheet(34, 32, (s, j) => {
    const a = j * TAU - Math.PI / 2;
    const th = s * Math.PI;
    const r = 0.182 * Math.sin(th) ** 0.92 * (1 + 0.05 * Math.cos(th));
    const [c, d] = [Math.cos(a), Math.sin(a)];
    const crown = d > 0 ? 0.94 : 1.02;
    const cheek = 1 + 0.05 * Math.exp(-(((s - 0.52) / 0.16) ** 2)) * Math.max(0, -d + 0.4);
    return { p: [NECK[0] + r * c * 0.93 * cheek, SKULL[1] + r * d * crown, SKULL[2] + 0.2 * Math.cos(th)], rig: [1, s, d, c < 0 ? -1 : 1] };
  }, { closed: true }));
  [list, open, faces] = kit.brass;
  // Le cou : un soufflet de laiton, qui se tord avec la tête.
  put(sheet(48, 40, (s, j) => {
    const a = j * TAU - Math.PI / 2;
    const [c, d] = [Math.cos(a), Math.sin(a)];
    const [y, z] = [lerp(-0.02, SKULL[1] - 0.01, s), lerp(0.1, SKULL[2] - 0.01, s)];
    const l = Math.hypot(SKULL[1] + 0.01, SKULL[2] - 0.11);
    const [ay, az] = [(SKULL[1] + 0.01) / l, (SKULL[2] - 0.11) / l];
    const r = lerp(0.172, 0.142, s) + 0.012 * Math.sin(s * TAU * 5);
    return { p: [r * c * 0.97, y + r * d * az, z - r * d * ay], rig: [10, s, d, c < 0 ? -1 : 1] };
  }, { closed: true }));
  // La clé du ressort, plantée dans le dos : une tige, deux ailettes ajourées.
  const key = [
    rigged(new THREE.CylinderGeometry(0.018, 0.022, 0.03, 18).translate(0, 0.212, -0.04), [0, 0, 0, 0]),
    rigged(new THREE.CylinderGeometry(0.011, 0.011, 0.1, 12).translate(0, 0.265, -0.04), [0, 0, 0, 0]),
    ...[-1, 1].map((k) => rigged(new THREE.TorusGeometry(0.036, 0.0095, 10, 26).scale(1, 0.85, 0.7).rotateY(0.5).translate(k * 0.038 * Math.cos(0.5), 0.325, -0.04 - k * 0.038 * Math.sin(0.5)), [0, 0, 0, 0])),
  ];
  key.forEach((g) => put(g));
  // Bec conique, deux mandibules et leur commissure.
  const bill = (up_) => sheet(10, 18, (s, j) => {
    const a = j * Math.PI + (up_ ? 0 : Math.PI);
    const r = 0.052 * (1 - s) ** 0.8 * (up_ ? 1 : 0.8);
    return { p: [r * Math.cos(a) * 0.82, SKULL[1] - 0.015 + (up_ ? 0.004 : -0.002) + r * Math.sin(a) * 1.05 - 0.018 * s * s, SKULL[2] + 0.172 + (up_ ? 0.125 : 0.112) * s], rig: [2, s, up_ ? 1 : -1, 0] };
  });
  put(bill(true));
  put(bill(false));
  const look = new THREE.Vector3(0.86, 0.16, 0.48).normalize();
  const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), look);
  const socket = [0.146, SKULL[1] + 0.028, SKULL[2] + 0.075];
  both(rigged(new THREE.TorusGeometry(0.029, 0.0075, 10, 26).applyQuaternion(facing).translate(...socket), [3, 0, 0, 1]));
  [list, open, faces] = kit.glass;
  both(rigged(new THREE.SphereGeometry(0.028, 18, 14).scale(1, 1, 0.6).applyQuaternion(facing).translate(...socket), [3, 0, 0, 1]));
  [list, open, faces] = kit.brass;
  // Pattes : cuisse emplumée, tarse, trois doigts devant et un derrière, chacun sa griffe.
  const foot = (x, z) => {
    const g = [rigged(tube([[x * 0.95, -0.17, z + 0.02], [x, -0.225, z - 0.045]], (t) => 0.052 - 0.034 * t, { segments: 8, sides: 12 }), [0, 0.45, -0.7, 1])];
    g.push(rigged(tube([[x, -0.21, z - 0.045], [x * 1.02, -HIP + 0.02, z + 0.02]], () => 0.0125, { segments: 10, sides: 8 }), [4, 0, 0, 1]));
    for (const [a, l] of [[-0.45, 0.095], [0, 0.115], [0.45, 0.095], [Math.PI, 0.08]]) {
      const [dx, dz] = [Math.sin(a), Math.cos(a)];
      g.push(rigged(tube([[x * 1.02, -HIP + 0.018, z + 0.02], [x * 1.02 + dx * l * 0.5, -HIP + 0.014, z + 0.02 + dz * l * 0.5], [x * 1.02 + dx * l, -HIP + 0.009, z + 0.02 + dz * l], [x * 1.02 + dx * l * 1.24, -HIP + 0.003, z + 0.02 + dz * l * 1.24]], (t) => 0.0108 * (1 - 0.72 * Math.max(0, t - 0.66) * 2.6), { segments: 14, sides: 8 }), (px, py, pz) => [4, Math.hypot(px - x * 1.02, pz - z - 0.02) / (l * 1.24), 0, 1]));
    }
    return assemble(g);
  };
  both(foot(0.085, 0.02));
  // Queue : dix rectrices en éventail étroit.
  for (let i = 0; i < 10; i++) {
    const k = (i - 4.5) / 4.5;
    const f = feather([k * 0.045, 0.0 - Math.abs(k) * 0.008 + (i % 2) * 0.004, -0.44], [k * 0.1, -0.045 - Math.abs(k) * 0.012, -0.93 + Math.abs(k) * 0.03], 0.034, [0, 1, 0]);
    put(sheet(8, 6, (u, v) => ({ p: f(u, v).toArray(), rig: [5, u, v, 0] })));
  }
  // Aile : trois rangs de plumes. Repliées, elles se glissent les unes sous les autres le long du flanc ; ouvertes, en éventail.
  const wing = [];
  const spread = [];
  const quill = (row, k, n) => {
    const t = k / (n - 1);
    const out = row ? [0.93, 0.52, 0] : [0.96, 0.3, 0]; // (en tuiles : le bord bas couvre la suivante)
    // Au repos : pointe vers la queue, étagées du dos au flanc.
    let [ra, rb, w, oa, ob] = [];
    if (row === 0) {
      // Rémiges : primaires (t vers 1) jusqu'à la pointe, secondaires vers le corps.
      ra = [0.222 - 0.02 * t, 0.075 - 0.05 * t, 0.1 - 0.06 * t];
      rb = [0.15 - 0.075 * t, 0.055 - 0.085 * t, -0.3 - 0.3 * t];
      w = 0.034;
      const prim = clamp((t - 0.45) / 0.55, 0, 1);
      const arm = Math.min(1, t / 0.45);
      oa = [0.17 + 0.42 * arm + 0.2 * prim, 0.12, 0.16 + 0.05 * arm - 0.02 * prim];
      const a = lerp(0.06, 1.32, prim ** 1.05);
      const l = lerp(0.46, 0.66, Math.sin(Math.min(1, prim * 1.25) * Math.PI * 0.5));
      ob = [oa[0] + Math.sin(a) * l, 0.12, oa[2] - Math.cos(a) * l];
      w = 0.045;
    } else if (row === 1) {
      ra = [0.236 - 0.008 * t, 0.12 - 0.13 * t, 0.2 - 0.02 * t];
      rb = [0.224 - 0.022 * t, 0.075 - 0.125 * t, -0.03 - 0.1 * Math.sin(t * 2.6) - 0.012 * (k % 3)];
      w = 0.044;
      oa = [0.16 + 0.6 * t, 0.129, 0.21 + 0.03 * Math.sin(t * 3)];
      const a = lerp(0.05, 0.95, t ** 1.5);
      ob = [oa[0] + Math.sin(a) * 0.27, 0.129, oa[2] - Math.cos(a) * 0.27];
    } else {
      ra = [0.225 - 0.01 * t, 0.15 - 0.17 * t, 0.29 - 0.03 * t];
      rb = [0.244 - 0.012 * t, 0.105 - 0.145 * t, 0.12 - 0.07 * Math.sin(t * 2.7) - 0.01 * (k % 3)];
      w = 0.046;
      oa = [0.13 + 0.62 * t, 0.137, 0.25 + 0.03 * Math.sin(t * 3)];
      const a = lerp(0.05, 0.8, t);
      ob = [oa[0] + Math.sin(a) * 0.15, 0.137, oa[2] - Math.cos(a) * 0.15];
    }
    const lift = row * 0.004 - (row ? 0 : 0.002 * (k % 2));
    const f = feather(ra.map((v, i) => v + (i === 0 ? lift : 0)), rb.map((v, i) => v + (i === 0 ? lift : 0)), w * (row ? 1 : 0.9), out);
    const o = feather(oa, ob, w * 1.28, [0, 1, 0]);
    wing.push(sheet(8, 6, (u, v) => ({ p: f(u, v).toArray(), rig: [6 + row, u, v, 1] })));
    spread.push(sheet(8, 6, (u, v) => ({ p: o(u, v).toArray(), rig: [0, 0, 0, 0] })));
  };
  for (let k = 0; k < 17; k++) quill(0, k, 17);
  for (let k = 0; k < 11; k++) quill(1, k, 11);
  for (let k = 0; k < 9; k++) quill(2, k, 9);
  // L'épaule et le bras : un fuseau de petites plumes, qui s'allonge quand l'aile s'ouvre.
  const arm = (a, b, c, r) => tube([a, b, c], (t) => r * (1 - 0.55 * t) * Math.sin(Math.min(1, t * 6 + 0.25) * Math.PI * 0.5), { segments: 16, sides: 12 });
  const shut = rigged(arm([0.13, 0.14, 0.3], [0.205, 0.1, 0.25], [0.215, 0.02, 0.1], 0.05), (x, y, z) => [9, 0.3 + (0.3 - z) * 0.5, 0.7, 1]);
  const wide = arm([0.1, 0.12, 0.24], [0.45, 0.14, 0.27], [0.8, 0.125, 0.2], 0.05);
  wide.setIndex(shut.index.clone());
  wing.push(shut);
  spread.push(wide);
  const all = (name) => Float32Array.from(spread.flatMap((g) => Array.from(g.attributes[name].array)));
  both(assemble(wing), all('position'), all('normal'));
  return Object.fromEntries(Object.entries(kit).map(([name, [parts, wide, sides]]) => {
    const g = assemble(parts);
    for (const [key, arrays] of [['open', wide], ['openNormal', sides]]) {
      const all = new Float32Array(g.attributes.position.count * 3);
      let at = 0;
      for (const o of arrays) all.set(o, at), (at += o.length);
      g.setAttribute(key, new THREE.BufferAttribute(all, 3));
    }
    // (En vraie grandeur : les matières se lisent en mètres.)
    g.scale(SIZE, SIZE, SIZE);
    return [name, g];
  }));
}

function dress(herd) {
  const { wood, brass, glass } = pieces();
  // (Le corps et la tête sont pris dans le même billot, le fil couché du bec à la queue.)
  wood.userData.carved = true;
  herd.part(grained(wood, true), Object.assign(mat.wood(0x9c6c3e), { side: THREE.DoubleSide }), { name: 'oiseaux' });
  herd.part(brass, Object.assign(mat.brass(), { side: THREE.DoubleSide }), { name: 'plumes de laiton' });
  herd.part(glass, nodes.physical({ color: 0x040303, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02 }), { cast: false, name: 'yeux de verre' });
}

/** a : ailes ouvertes 0..1, battement (rad), lacet et site de la tête ; b : assiette du corps (rad), pattes repliées, queue (rad), tirage. */
function perchAndFly(rest, n, a, b) {
  const p = rest.div(SIZE);
  const rig = attribute('rig', 'vec4');
  const ajar = attribute('open', 'vec3');
  const wing = step(5.5, rig.x).mul(step(rig.x, 9.5));
  // L'aile : de repliée à ouverte, puis elle bat autour de l'épaule, la main en retard.
  let q = mix(p, ajar, wing.mul(a.x));
  let m = mix(n, attribute('openNormal', 'vec3'), wing.mul(a.x)).normalize();
  const reach = q.x.abs().sub(SHOULDER[0]).max(0);
  const w = a.y.mul(reach.mul(0.45).add(0.8)).mul(wing).mul(a.x).mul(rig.w).toVar();
  const [s, c] = [sin(w), cos(w)];
  const hx = rig.w.mul(SHOULDER[0]);
  const [dx, dy] = [q.x.sub(hx), q.y.sub(SHOULDER[1])];
  q = mix(q, vec3(hx.add(dx.mul(c)).sub(dy.mul(s)), dy.mul(c).add(dx.mul(s)).add(SHOULDER[1]), q.z), wing);
  m = mix(m, vec3(m.x.mul(c).sub(m.y.mul(s)), m.y.mul(c).add(m.x.mul(s)), m.z), wing);
  // La queue hoche.
  const tail = step(4.5, rig.x).mul(step(rig.x, 5.5));
  const back = float(-0.42).sub(q.z).max(0);
  q = q.add(vec3(0, back.mul(b.z), 0).mul(tail));
  // Le corps se redresse autour des hanches, pattes exceptées ; en vol, elles se plient dans les plumes.
  const legs = step(3.5, rig.x).mul(step(rig.x, 4.5)).toVar();
  const [sb, cb] = [sin(b.x), cos(b.x)];
  const rise = (v, o) => vec3(v.x, v.y.sub(o).mul(cb).add(v.z.mul(sb)).add(o), v.z.mul(cb).sub(v.y.sub(o).mul(sb)));
  q = mix(rise(q, -0.12), mix(q, vec3(q.x, q.y.mul(0.35).sub(0.1), q.z.sub(0.12)), b.y), legs);
  m = mix(rise(m, 0), m, legs);
  // La tête tourne par à-coups, et reste d'aplomb quand le corps se penche.
  const head = step(0.5, rig.x).mul(step(rig.x, 3.5)).add(step(9.5, rig.x).mul(smoothstep(0.1, 0.95, rig.y))).toVar(); // (le cou suit à mesure)
  const nk = [float(0), float(NECK[1]).add(0.12).mul(cb).add(float(NECK[2]).mul(sb)).sub(0.12), float(NECK[2]).mul(cb).sub(float(NECK[1]).add(0.12).mul(sb))];
  const swivel = (v, pivot) => {
    const [y, z] = [v.y.sub(pivot[1]), v.z.sub(pivot[2])];
    const e = a.w.sub(b.x.mul(0.85)).mul(head);
    const [se, ce] = [sin(e), cos(e)];
    const [y1, z1] = [y.mul(ce).add(z.mul(se)), z.mul(ce).sub(y.mul(se))];
    const [sy, cy] = [sin(a.z.mul(head)), cos(a.z.mul(head))];
    return vec3(v.x.mul(cy).add(z1.mul(sy)), y1.add(pivot[1]), z1.mul(cy).sub(v.x.mul(sy)).add(pivot[2]));
  };
  const none = [float(0), float(0), float(0)];
  q = swivel(q, nk);
  m = swivel(m, none);
  return { p: q.add(vec3(0, HIP, 0)).mul(SIZE), n: m };
}

const way = new THREE.Vector3();
const up = new THREE.Vector3();
/** Un tirage par tranche de temps : la vie d'un oiseau posé est faite d'arrêts et de saccades. */
const lot = (i, k, n) => {
  const s = Math.sin(i * 127.1 + k * 311.7 + n * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
const jerk = (i, clock, pace, n, quick = 0.09) => {
  const x = clock * pace + lot(i, 0, n) * 9;
  const k = Math.floor(x);
  return lerp(lot(i, k - 1, n), lot(i, k, n), ease(clamp((x - k) / (quick * pace), 0, 1)));
};

export const SPARROW = {
  count: 26,
  seed: 53,
  bend: perchAndFly,
  options: { startle: [0.02, 0.34], tour: [2.1, 4], hop: [1.1, 2], idle: [9, 24], out: [0.7, 1.7], up: [0.5, 1.9], body: 0.2, apart: 0.38, bold: 0.1 },
  bond: 'birds',
  reach: 0.12, // (m) du perchoir au bout de la queue, à peu près
  dress,
  pose(herd, one, i, s, { bond, clock, dt, heard, perch }) {
    const { r } = one;
    const { air } = s;
    // Vol de moineau : une rafale de battements, puis les ailes fermées une fraction de seconde — il ondule.
    const burst = air * (s.since < 0.7 || s.until < 0.55 ? 1 : ease(clamp(Math.sin(clock * 8.5 + r[0] * TAU) * 2.2 + 1.3, 0, 1)));
    one.beat = ((one.beat ?? r[1]) + dt * 13.5) % 1000;
    const ph = one.beat * TAU;
    const stroke = (s.until < 0.55 ? 0.35 : 0.1) + 0.95 * Math.sin(ph);
    const wave = air * 0.05 * Math.sin(clock * 8.5 + r[0] * TAU - 1.2);
    // Posé : la tête va d'un point à l'autre par saccades ; tous se figent, tendus, à la battue forte ; parfois il se lisse.
    const alert = clamp((heard.stir?.beat ?? 0) * 1.3, 0, 1);
    const preen = ease(clamp((jerk(i, clock, 0.17, 7, 0.3) - 0.8) * 9, 0, 1)) * (1 - alert);
    const look = (jerk(i, clock, 1.5 + r[2], 1) - 0.5) * 2.1;
    const tilt = (jerk(i, clock, 1.1 + r[3] * 0.7, 2) - 0.5) * 0.75;
    const side = r[7] < 0.5 ? -1 : 1;
    // Ce qu'il regarde : la bille qui frappe près de lui, ou celui qui l'appelle (core/bonds.js).
    const seeing = bond.look * (1 - air);
    const [ex, ey, ez] = [bond.eye[0] - s.x, bond.eye[1] - s.y - 0.1, bond.eye[2] - s.z];
    const toward = Math.atan2(ex, ez);
    const wrap = (v) => Math.atan2(Math.sin(v), Math.cos(v));
    const { hush = 0 } = heard; // (la dernière note : tous immobiles, la tête droite, ils écoutent)
    const headYaw = (1 - 0.92 * hush) * lerp(lerp(look, side * 2.1 + 0.15 * Math.sin(clock * 21), preen), 0, air) * (1 - seeing) + seeing * clamp(wrap(toward - (one.yaw ?? toward)), -1.9, 1.9);
    const calm = lerp(lerp(tilt + 0.18 * alert, -0.75 + 0.1 * Math.sin(clock * 21), preen), 0.05, air);
    const headPitch = lerp(calm, clamp(Math.atan2(ey, Math.hypot(ex, ez)), -0.7, 0.9), seeing) + 0.4 * bond.call;
    // Il sautille sur place, change de côté.
    const x = clock * (0.23 + 0.14 * r[4]) + r[5] * 5;
    const k = Math.floor(x);
    const hop = air > 0 || (heard.hush ?? 0) > 0.5 ? 0 : clamp((x - k) / 0.055, 0, 1);
    const turnTo = (n) => side * (0.35 + 1.15 * lot(i, n, 5)) * (lot(i, n, 6) < 0.3 ? -1 : 1);
    const { out } = perch[s.perch]; // (il regarde vers le vide, de trois quarts)
    const own = Math.atan2(out[0], out[1]) + lerp(turnTo(k - 1), turnTo(k), ease(hop));
    const rest = own + 0.6 * seeing * wrap(toward - own); // (le corps suit à demi)
    const speed = Math.hypot(s.vx, s.vz);
    const want = air > 0.05 && speed > 0.05 && s.until > 0.18 ? Math.atan2(s.vx, s.vz) : rest;
    one.yaw ??= want;
    one.yaw += Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw)) * (dt ? 1 - Math.exp(-dt * (air > 0.05 ? 13 : 30)) : 1);
    const climb = clamp(Math.atan2(s.vy, 0.6 + speed), -0.7, 0.9);
    // À l'atterrissage, il se cabre et freine des deux ailes.
    const flare = air * ease(clamp(1 - s.until / 0.5, 0, 1));
    const size = 0.92 + 0.16 * r[6];
    way.set(Math.sin(one.yaw), 0, Math.cos(one.yaw));
    herd.place(i, s.x, s.y + wave + 0.032 * 4 * hop * (1 - hop) - 0.0004, s.z, size, way, air * clamp(-Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw)) * 0.8, -0.7, 0.7), up.set(0, 1, 0));
    const wings = Math.max(burst, 0) * clamp(Math.min(s.since / 0.07, 40), 0, 1) * (air > 0 ? 1 : 0);
    const upright = lerp(0.3 + 0.2 * r[0] + 0.16 * alert - 0.3 * preen * (1 - seeing) + 0.3 * bond.call, climb * 0.7 + 0.12, air) + flare * 0.65;
    herd.a(i).set(wings, stroke, headYaw, headPitch);
    herd.b(i).set(upright, air, 0.1 * Math.max(0, Math.sin(clock * 1.3 + r[1] * TAU)) ** 8 * 3 - 0.16 * flare + 0.08 * alert - 0.3 * bond.call, 0);
  },
};
