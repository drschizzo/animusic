// Les moineaux de la halle : ils nichent dans la charpente et se posent sur la machine. Petites boules de plumes, la tête sans cesse
// en alerte ; ils sautillent, se lissent, et au premier accent partent d'un bond dans un froissement d'ailes.

import * as THREE from 'three';
import { attribute, cos, float, floor, fract, fwidth, max, mix, normalView, positionGeometry, positionViewDirection, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { clamp, lerp, smoothstep as ease } from '../../core/util.js';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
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
    return A.clone().addScaledVector(D, u).addScaledVector(S, wide * k).addScaledVector(N, 0.01 * (1 - k * k) * w);
  };
}

export function sparrowGeometry() {
  const list = [];
  const open = [];
  // Position ailes ouvertes, pour les plumes ; ailleurs, la même qu'au repos.
  const put = (g, spread = null) => {
    list.push(g);
    open.push(spread ?? g.attributes.position.array);
  };
  const both = (g, spread = null) => {
    put(g, spread);
    put(mirrored(g, 3), spread && Float32Array.from(spread, (v, i) => (i % 3 ? v : -v)));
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
  // Le cou : un manchon de plumes du poitrail à la nuque, qui se tord avec la tête. Un moineau n'a pas de cou visible.
  put(sheet(18, 36, (s, j) => {
    const a = j * TAU - Math.PI / 2;
    const [c, d] = [Math.cos(a), Math.sin(a)];
    const [y, z] = [lerp(-0.02, SKULL[1] - 0.01, s), lerp(0.1, SKULL[2] - 0.01, s)];
    const l = Math.hypot(SKULL[1] + 0.01, SKULL[2] - 0.11);
    const [ay, az] = [(SKULL[1] + 0.01) / l, (SKULL[2] - 0.11) / l];
    const r = lerp(0.212, 0.158, s) + 0.026 * Math.sin(s * Math.PI);
    return { p: [r * c * 0.97, y + r * d * az, z - r * d * ay], rig: [10, s, d, c < 0 ? -1 : 1] };
  }, { closed: true }));
  // Bec conique, deux mandibules et leur commissure.
  const bill = (up_) => sheet(10, 18, (s, j) => {
    const a = j * Math.PI + (up_ ? 0 : Math.PI);
    const r = 0.052 * (1 - s) ** 0.8 * (up_ ? 1 : 0.8);
    return { p: [r * Math.cos(a) * 0.82, SKULL[1] - 0.015 + (up_ ? 0.004 : -0.002) + r * Math.sin(a) * 1.05 - 0.018 * s * s, SKULL[2] + 0.172 + (up_ ? 0.125 : 0.112) * s], rig: [2, s, up_ ? 1 : -1, 0] };
  });
  put(bill(true));
  put(bill(false));
  const eye = new THREE.SphereGeometry(0.026, 18, 14).translate(0.142, SKULL[1] + 0.03, SKULL[2] + 0.088);
  both(rigged(eye, [3, 0, 0, 1]));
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
    put(sheet(12, 4, (u, v) => ({ p: f(u, v).toArray(), rig: [5, u, v, 0] })));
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
    wing.push(sheet(12, 4, (u, v) => ({ p: f(u, v).toArray(), rig: [6 + row, u, v, 1] })));
    spread.push(sheet(12, 4, (u, v) => ({ p: o(u, v).toArray(), rig: [0, 0, 0, 0] })));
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
  const total = Float32Array.from(spread.flatMap((g) => Array.from(g.attributes.position.array)));
  both(assemble(wing), total);
  const g = assemble(list);
  const all = new Float32Array(g.attributes.position.count * 3);
  let at = 0;
  for (const o of open) all.set(o, at), (at += o.length);
  g.setAttribute('open', new THREE.BufferAttribute(all, 3));
  return g;
}

/** a : ailes ouvertes 0..1, battement (rad), lacet et site de la tête ; b : assiette du corps (rad), pattes repliées, queue (rad), tirage. */
function perchAndFly(p, n, a, b) {
  const rig = attribute('rig', 'vec4');
  const ajar = attribute('open', 'vec3');
  const wing = step(5.5, rig.x).mul(step(rig.x, 9.5));
  // L'aile : de repliée à ouverte, puis elle bat autour de l'épaule, la main en retard.
  let q = mix(p, ajar, wing.mul(a.x));
  let m = mix(n, vec3(0, 1, 0), wing.mul(a.x));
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
  return { p: q.add(vec3(0, HIP, 0)), n: m };
}

function plumage(herd) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
  return wear(m, `life:sparrow|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vBirdRig');
    const at = positionGeometry.toVarying('vBirdAt');
    const one = herd.trait(3);
    const is = (k) => step(k - 0.5, rig.x).mul(step(rig.x, k + 0.5));
    const [body, head, bill, eye, leg] = [is(0).add(is(9)).add(is(10)).toVar(), is(1).toVar(), is(2), is(3).toVar(), is(4)];
    const vane = step(4.5, rig.x).mul(step(rig.x, 8.5)).toVar();
    // Petites plumes du corps : des tuiles arrondies, molles, dont les barbes s'ouvrent vers la pointe.
    const q = mix(vec2(at.z.mul(-21), at.y.mul(23).add(at.x.abs().mul(13))), vec2(at.z.mul(-30), at.y.mul(26).add(at.x.abs().mul(12))), head).toVar();
    const tile = (k) => {
      const v = q.add(vec2(k, 0));
      const col = floor(v.x);
      const off = fract(col.mul(0.5));
      const y = v.y.add(off).add(sin(col.mul(7.1)).mul(0.13));
      const d = vec2(fract(v.x), fract(y).sub(0.5)).toVar();
      const rim = float(1).sub(d.y.mul(d.y).mul(2.4));
      return { d, rim, on: smoothstep(rim.add(0.16), rim.sub(0.3), d.x.add(sin(d.y.mul(41).add(col.mul(3))).mul(0.06))), id: fract(sin(col.mul(12.99).add(floor(y).mul(78.2))).mul(43758.5)) };
    };
    const [t0, t1] = [tile(0), tile(1)];
    const px = max(fwidth(q.x), fwidth(q.y)).toVar();
    const near = smoothstep(0.75, 0.25, px).mul(body.add(head)).toVar();
    const rise = mix(t1.d.x.mul(0.5), t0.d.x.mul(0.5).add(0.5), t0.on).toVar();
    const luck = mix(t1.id, t0.id, t0.on).toVar();
    const barb = sin(q.y.mul(34).add(q.x.mul(9)).add(luck.mul(20))).mul(smoothstep(0.09, 0.03, px)).toVar();
    // Trois livrées : femelle (0), mâle (1), et un cousin qu'on repère de loin, le rouge-gorge (2).
    const robin = step(1.5, one.w).toVar();
    const cock = step(0.5, one.w).mul(robin.oneMinus()).toVar();
    const ember = vec3(0.68, 0.17, 0.022).mul(luck.mul(0.35).add(0.8));
    const olive = vec3(0.13, 0.1, 0.055);
    // Livrée du mâle : calotte grise, nuque marron, joue blanche, bavette noire ; dos brun strié, ventre gris-beige.
    const h = rig.z;
    const chestnut = vec3(0.2, 0.066, 0.022);
    const buff = vec3(0.4, 0.34, 0.27);
    const grey = vec3(0.17, 0.165, 0.155);
    const streak = smoothstep(0.25, 0.75, sin(at.x.mul(64)).mul(0.5).add(0.5).add(luck.sub(0.5).mul(0.6)));
    const mantle = mix(mix(vec3(0.21, 0.125, 0.06), chestnut, luck.mul(0.7)), vec3(0.018, 0.013, 0.01), streak.mul(smoothstep(0.62, 0.35, rig.y)));
    const upper = mix(mix(mantle, vec3(0.17, 0.14, 0.1), smoothstep(0.55, 0.72, rig.y)), olive, robin);
    const under = mix(buff, vec3(0.52, 0.48, 0.42), smoothstep(-0.4, -0.95, h));
    const bibLow = smoothstep(0.23, 0.12, rig.y.add(at.x.abs().mul(0.35))).mul(smoothstep(0.35, 0, h));
    const neck = is(10).toVar();
    const plain = mix(mix(under, upper, smoothstep(0.12, 0.42, h.add(luck.sub(0.5).mul(0.22)))), vec3(0.012, 0.011, 0.012), bibLow.mul(cock.mul(0.95).mul(neck.oneMinus())));
    // Le cou fond le dos dans la nuque, et la bavette du mâle dans le poitrail.
    const throat = smoothstep(-0.3, -0.62, h).mul(smoothstep(0.2, 0.55, rig.y));
    const collar = mix(mix(mix(buff, vec3(0.5, 0.46, 0.4), smoothstep(0.3, 0.9, rig.y)), mix(mantle, mix(vec3(0.17, 0.12, 0.075), chestnut, cock), smoothstep(0.35, 0.85, rig.y)), smoothstep(0.02, 0.4, h.add(luck.sub(0.5).mul(0.25)))), vec3(0.012, 0.011, 0.012), throat.mul(cock).mul(0.95));
    const breast = smoothstep(0.52, 0.36, rig.y).mul(smoothstep(0.34, 0.12, h)).toVar();
    const coat = mix(mix(plain, collar, neck), mix(mix(plain, ember, breast), mix(ember, olive, smoothstep(0.5, 0.75, h.add(rig.y.mul(0.25)))), neck), robin);
    // (Tête : s de l'avant à l'arrière, h du menton à la calotte.)
    const cap = smoothstep(0.42, 0.56, h.add(luck.sub(0.5).mul(0.1)));
    const nape = smoothstep(0.36, 0.46, rig.y).mul(smoothstep(-0.12, 0.12, h)).mul(smoothstep(0.93, 0.8, h));
    const cheek = mix(vec3(0.62, 0.59, 0.53), vec3(0.42, 0.38, 0.33), smoothstep(0.4, 0.8, rig.y));
    const mask = smoothstep(0.17, 0.08, h.sub(0.24).sub(rig.y.mul(0.1)).abs()).mul(smoothstep(0.42, 0.34, rig.y));
    const bib = smoothstep(-0.38, -0.56, h.add(rig.y.mul(0.2))).mul(smoothstep(0.75, 0.55, rig.y)).add(smoothstep(0.16, 0.1, rig.y)).clamp(0, 1);
    const male = mix(mix(mix(cheek, chestnut, nape), grey, cap), vec3(0.012, 0.011, 0.012), max(mask, bib));
    // Femelle : brun doux, un sourcil clair.
    const brow = smoothstep(0.1, 0.04, h.sub(0.42).abs()).mul(smoothstep(0.25, 0.36, rig.y)).mul(smoothstep(0.75, 0.6, rig.y));
    const hen = mix(mix(buff.mul(0.85), vec3(0.17, 0.12, 0.075), smoothstep(0.05, 0.3, h)), vec3(0.5, 0.42, 0.3), brow);
    // (Rouge-gorge : le front, les joues et la gorge ; calotte olive.)
    const flush = mix(ember, olive, max(smoothstep(0.5, 0.62, h.add(rig.y.mul(0.2))), smoothstep(0.6, 0.75, rig.y)));
    const face = mix(mix(hen, male, cock), flush, robin);
    const soft = coat.mul(body).add(face.mul(head)).mul(luck.sub(0.5).mul(0.3).mul(near).add(1)).mul(rise.mul(0.2).mul(near).add(0.86)).mul(barb.mul(0.07).add(1));
    // Pennes : rachis, barbes obliques, cœur sombre, liseré fauve ; une barre blanche sur les couvertures.
    const [u, v] = [rig.y, rig.z.sub(0.5).mul(2).toVar()];
    const shaft = smoothstep(0.09, 0.03, v.abs()).mul(smoothstep(0.5, 0.2, fwidth(v)));
    const comb = sin(u.mul(170).add(v.abs().mul(46))).mul(smoothstep(1.4, 0.5, fwidth(u.mul(170)))).toVar();
    const edge = smoothstep(0.52, 0.86, max(v.abs(), smoothstep(0.86, 1, u)));
    const dark = mix(vec3(0.045, 0.032, 0.023), mix(vec3(0.1, 0.066, 0.04), chestnut, cock), is(8).mul(0.85));
    const rufous = mix(vec3(0.27, 0.15, 0.07), vec3(0.32, 0.12, 0.045), is(8));
    const bar = is(8).mul(smoothstep(0.84, 0.9, u)).mul(cock);
    const quill = mix(mix(dark, mix(vec3(0.19, 0.13, 0.08), rufous, cock), edge.mul(is(6).mul(0.4).add(0.4))), vec3(0.7, 0.66, 0.58), bar).mul(comb.mul(0.12).add(1)).mul(shaft.mul(-0.45).add(1)).toVar();
    const horn = mix(mix(vec3(0.03, 0.027, 0.028), vec3(0.17, 0.12, 0.07), step(h, 0)), vec3(0.2, 0.14, 0.08), step(one.w, 0.5));
    const shin = mix(vec3(0.27, 0.15, 0.1), vec3(0.04, 0.03, 0.025), smoothstep(0.82, 0.9, rig.y)).mul(sin(at.y.mul(190).add(rig.y.mul(60))).mul(0.12).add(0.95));
    const color = soft.add(quill.mul(vane)).add(horn.mul(bill)).add(shin.mul(leg)).add(vec3(0.006, 0.004, 0.003).mul(eye)).toVar();
    // Duvet : le contour du corps s'éclaire à contre-jour.
    const facing = positionViewDirection.dot(normalView).abs().clamp(0, 1);
    const fuzz = facing.oneMinus().pow(3).mul(body.add(head));
    return {
      color: color.mul(fuzz.mul(0.5).add(1)),
      rough: float(0.86).mul(eye.oneMinus()).sub(bill.mul(0.45)).sub(leg.mul(0.3)).sub(vane.mul(0.22)).add(eye.mul(0.05)).clamp(0.04, 1),
      normal: nodes.embossed(rise.mul(near).mul(0.00038).add(barb.mul(near).mul(0.00008)).add(comb.mul(vane).mul(0.00006)).add(shaft.mul(vane).mul(0.0003))),
      glow: color.mul(vane.mul(0.05).add(0.035)).add(color.mul(fuzz).mul(0.25)),
    };
  });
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
  options: { startle: [0.02, 0.34], tour: [2.1, 4], hop: [1.1, 2], idle: [9, 24], out: [0.7, 1.7], up: [0.5, 1.9], body: 0.2, apart: 0.3, bold: 0.1 },
  dress: (herd) => herd.part(sparrowGeometry(), plumage(herd), { name: 'moineaux' }),
  pose(herd, one, i, s, { clock, dt, heard }) {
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
    const { hush = 0 } = heard; // (la dernière note : tous immobiles, la tête droite, ils écoutent)
    const headYaw = (1 - 0.92 * hush) * lerp(lerp(look, side * 2.1 + 0.15 * Math.sin(clock * 21), preen), 0, air);
    const headPitch = lerp(lerp(tilt + 0.18 * alert, -0.75 + 0.1 * Math.sin(clock * 21), preen), 0.05, air);
    // Il sautille sur place, change de côté.
    const x = clock * (0.23 + 0.14 * r[4]) + r[5] * 5;
    const k = Math.floor(x);
    const hop = air > 0 || (heard.hush ?? 0) > 0.5 ? 0 : clamp((x - k) / 0.055, 0, 1);
    const turnTo = (n) => side * (0.35 + 1.15 * lot(i, n, 5)) * (lot(i, n, 6) < 0.3 ? -1 : 1);
    const rest = lerp(turnTo(k - 1), turnTo(k), ease(hop));
    const speed = Math.hypot(s.vx, s.vz);
    const want = air > 0.05 && speed > 0.05 && s.until > 0.18 ? Math.atan2(s.vx, s.vz) : rest;
    one.yaw ??= want;
    one.yaw += Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw)) * (dt ? 1 - Math.exp(-dt * (air > 0.05 ? 13 : 30)) : 1);
    const climb = clamp(Math.atan2(s.vy, 0.6 + speed), -0.7, 0.9);
    // À l'atterrissage, il se cabre et freine des deux ailes.
    const flare = air * ease(clamp(1 - s.until / 0.5, 0, 1));
    const size = SIZE * (0.92 + 0.16 * r[6]);
    way.set(Math.sin(one.yaw), 0, Math.cos(one.yaw));
    herd.place(i, s.x, s.y + wave + 0.032 * 4 * hop * (1 - hop) - 0.0004, s.z, size, way, air * clamp(-Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw)) * 0.8, -0.7, 0.7), up.set(0, 1, 0));
    const wings = Math.max(burst, 0) * clamp(Math.min(s.since / 0.07, 40), 0, 1) * (air > 0 ? 1 : 0);
    const upright = lerp(0.3 + 0.2 * r[0] + 0.16 * alert - 0.3 * preen, climb * 0.7 + 0.12, air) + flare * 0.65;
    herd.a(i).set(wings, stroke, headYaw, headPitch);
    herd.b(i).set(upright, air, 0.1 * Math.max(0, Math.sin(clock * 1.3 + r[1] * TAU)) ** 8 * 3 - 0.16 * flare + 0.08 * alert, i % 3 === 0 ? 2 : r[3] < 0.6 ? 1 : 0);
  },
};
