// La baleine des Abysses : un grand automate de cuivre riveté, qui passe une fois au-dessus de la machine, et dont l'ombre la balaie.
// Tout est tôle et rivets : gorge à lattes, viroles qui coulissent l'une dans l'autre, nageoires nervurées bordées de laiton, un
// hublot allumé pour œil. Longueur du corps : 1, le nez vers +z ; bâtie en mètres.

import * as THREE from 'three';
import { attribute, cos, float, mix, normalView, positionViewDirection, sin, step, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { mat } from '../../render/materials.js';
import { tube } from '../places/kit.js';
import { assemble, mirrored, profile, rigged, sheet } from './herd.js';

export const LONG = 7.6; // (m)
const TAU = Math.PI * 2;
const [NOSE, STEM] = [0.5, -0.4];
const zAt = (s) => NOSE + (STEM - NOSE) * s;
const TOP = profile([[0, 0.002], [0.03, 0.016], [0.1, 0.03], [0.2, 0.046], [0.32, 0.066], [0.46, 0.074], [0.6, 0.062], [0.74, 0.044], [0.88, 0.028], [1, 0.02]]);
const LOW = profile([[0, -0.012], [0.03, -0.034], [0.1, -0.066], [0.2, -0.094], [0.32, -0.104], [0.46, -0.092], [0.6, -0.066], [0.74, -0.042], [0.88, -0.026], [1, -0.018]]);
const WIDE = profile([[0, 0.006], [0.03, 0.03], [0.1, 0.054], [0.2, 0.076], [0.32, 0.092], [0.46, 0.09], [0.6, 0.068], [0.74, 0.042], [0.88, 0.019], [1, 0.01]]);

const HEAD = 0.4; // jusqu'où va la pièce de tête
const HOOPS = 15;
const PITCH = (1 - HEAD) / HOOPS;
const HINGE = 0.22; // z où commence l'onde

/** Point de la coque : s du nez à la queue, a l'angle (0 : flanc, π/2 : dos), `out` au-dehors. */
function hull(s, a, out = 0) {
  const [t, l, w] = [TOP(s), LOW(s), WIDE(s)];
  const [c, d] = [Math.cos(a), Math.sin(a)];
  return [(w + out) * Math.sign(c) * Math.abs(c) ** 0.92, (t + l) / 2 + ((t - l) / 2 + out) * d, zAt(s)];
}

const stud = new THREE.SphereGeometry(1, 8, 3, 0, TAU, 0, Math.PI / 2);
const Y = new THREE.Vector3(0, 1, 0);
/** Un rivet posé en `p`, tourné vers `n`. */
function rivet(p, n, r, rig) {
  const q = new THREE.Quaternion().setFromUnitVectors(Y, new THREE.Vector3(...n).normalize());
  return rigged(stud.clone().scale(r, r * 0.62, r).applyQuaternion(q).translate(...p), rig);
}
/** Une ceinture de rivets, à pas égal, sur la coque. */
function belt(list, s, out, rig, from, to, r = 0.00135, pitch = 0.0125) {
  const girth = ((TOP(s) - LOW(s)) / 2 + WIDE(s)) * (to - from) * 0.5;
  const n = Math.max(8, Math.round(girth / pitch));
  for (let i = 0; i < n; i++) {
    const a = from + ((i + 0.5) / n) * (to - from);
    list.push(rivet(hull(s, a, out), [Math.cos(a), Math.sin(a), 0], r, rig));
  }
}

// Gréement : [0 coque ou 1 pectorale, 0, z de l'articulation, côté]. Chaque pièce est rigide.
function build() {
  const [copper, brass, glass] = [[], [], []];
  const fixed = [0, 0, HINGE, 0];
  const SEAMS = [0.075, 0.14, 0.205, 0.27, 0.335];
  // La tête : tôles à clin au-dessus de la bouche, lattes de gorge au-dessous.
  const mouth = (s) => -0.1 - s * 1.0; // (hauteur, −1 à 1, de la fente)
  copper.push(sheet(110, 200, (i, j) => {
    const s = i ** 1.25 * (HEAD + 0.01);
    const a = j * TAU - Math.PI / 2;
    const d = Math.sin(a);
    const under = d < mouth(s) || s > 0.23 ? Math.max(0, Math.min(1, (-0.28 - d) / 0.12)) : 0;
    const lath = Math.abs(Math.sin(a * 22)) ** 0.45;
    const slit = Math.exp(-(((d - mouth(s)) / 0.035) ** 2)) * Math.max(0, Math.min(1, (0.225 - s) / 0.02));
    const last = SEAMS.filter((k) => k <= s).pop() ?? 0;
    const lap = (1 - under) * -0.0016 * Math.min(1, (s - last) / 0.012) * (last ? 1 : 0);
    const seal = under ? 0.0034 * (lath - 1) * under * Math.min(1, s / 0.05) : 0;
    const lip = 0.004 * Math.exp(-(((d - mouth(s) + 0.13) / 0.08) ** 2)) * Math.max(0, 1 - s / 0.22);
    return { p: hull(s, a, lap + seal - slit * 0.006 + lip), rig: fixed };
  }, { closed: true }));
  for (const s of SEAMS) belt(brass, s - 0.005, 0.0002, fixed, Math.asin(Math.max(-0.28, mouth(s) + 0.12)), Math.PI - Math.asin(Math.max(-0.28, mouth(s) + 0.12)));
  // Les tubercules du museau : de gros boulons, en trois files.
  for (const [a, n] of [[Math.PI / 2, 5], [1.05, 4], [Math.PI - 1.05, 4]])
    for (let i = 0; i < n; i++) {
      const s = 0.03 + i * 0.022;
      brass.push(rivet(hull(s, a, -0.0004), [Math.cos(a), Math.sin(a), 0.2], 0.0033, fixed));
    }
  // Les évents : deux tuyères de laiton.
  for (const k of [-1, 1]) brass.push(rigged(new THREE.TorusGeometry(0.0048, 0.0018, 10, 24).rotateX(Math.PI / 2).translate(k * 0.0072, TOP(0.225) + 0.0012, zAt(0.225)), fixed));
  // Les viroles.
  for (let i = 0; i < HOOPS; i++) {
    const s0 = HEAD + i * PITCH;
    const rig = [0, 0, Math.min(HINGE, zAt(s0 + PITCH * 0.3)), 0];
    copper.push(sheet(8, 72, (u, v) => {
      const s = Math.min(1.02, s0 - 0.012 + (PITCH + 0.02) * Math.min(1, u * 1.17));
      const out = u > 0.86 ? -0.004 : 0.0004 + 0.0034 * Math.min(1, u * 1.17);
      return { p: hull(s, v * TAU, out), rig };
    }, { closed: true }));
    belt(brass, s0 + PITCH * 0.72, 0.0034, rig, 0, TAU);
  }
  // Pectorale : un tiers du corps ; tôle nervurée, bord d'attaque de laiton à grosses olives.
  const chord = profile([[0, 0.05], [0.12, 0.064], [0.4, 0.056], [0.75, 0.036], [0.93, 0.02], [1, 0.006]]);
  const lead = (u) => [0.066 + 0.27 * u, -0.05 - 0.045 * u, zAt(0.27) + 0.026 - 0.13 * u ** 1.6];
  const oar = [1, 0, HINGE, 1];
  const twin = (list, g) => list.push(g, mirrored(g, 3));
  for (const top of [1, -1])
    twin(copper, sheet(66, 12, (u, v) => {
      const [x, y, z] = lead(u);
      const rib = 0.0011 * Math.max(0, Math.cos(u * TAU * 11)) ** 8;
      const thick = 0.0075 * (1 - u * 0.75) * Math.sin(Math.PI * Math.min(1, v * 0.94 + 0.06)) ** 0.6 + rib * (v < 0.97 ? 1 : 0);
      return { p: [x, y + top * thick, z - chord(u) * v], rig: oar };
    }));
  twin(brass, rigged(tube([0, 0.25, 0.5, 0.75, 1].map(lead), (t) => 0.0052 * (1 - 0.6 * t), { segments: 40, sides: 12 }), oar));
  for (let i = 0; i < 9; i++) {
    const u = 0.12 + i * 0.1;
    twin(brass, rigged(new THREE.SphereGeometry(0.0082 * (1 - 0.5 * u), 16, 10).scale(1.15, 0.85, 1).translate(...lead(u)), oar));
  }
  // La rotule qui la porte.
  twin(brass, rigged(new THREE.SphereGeometry(0.021, 24, 16).scale(0.8, 0.9, 1.3).translate(0.07, -0.05, zAt(0.27)), oar));
  // Caudale : deux lobes nervurés, une échancrure, le bord d'attaque en laiton.
  const stem = [0, 0, STEM + 0.03, 0];
  const lobe = profile([[0, 0.072], [0.2, 0.082], [0.55, 0.062], [0.85, 0.028], [1, 0.005]]);
  const front = (k) => STEM + 0.03 - 0.075 * k ** 1.35;
  for (const top of [1, -1])
    copper.push(sheet(96, 10, (i, v) => {
      const u = i * 2 - 1;
      const k = Math.abs(u);
      const rib = 0.001 * Math.max(0, Math.cos(k * TAU * 7)) ** 8 * (v < 0.97 ? 1 : 0);
      const thick = 0.007 * (1 - k * 0.75) * Math.sin(Math.PI * Math.min(1, v * 0.94 + 0.06)) ** 0.6 + rib;
      return { p: [u * 0.165, 0.001 + top * thick, front(k) - (lobe(k) - 0.028 * Math.exp(-((k / 0.07) ** 2))) * v], rig: stem };
    }));
  twin(brass, rigged(tube([0, 0.25, 0.5, 0.75, 1].map((k) => [0.165 * k, 0.001, front(k)]), (t) => 0.0046 * (1 - 0.6 * t), { segments: 30, sides: 10 }), stem));
  // Dorsale : un aileron bas et crochu, tenu par sa semelle.
  const fin = [0, 0, zAt(HEAD + PITCH * 5.3), 0];
  for (const k of [1, -1])
    copper.push(sheet(16, 8, (u, v) => {
      const s = 0.6 + 0.1 * u;
      const h = 0.036 * Math.sin(Math.PI * Math.min(1, u * 0.88 + 0.12)) ** 1.2;
      return { p: [k * 0.0036 * (1 - v) * Math.sin(Math.PI * u) ** 0.5, TOP(s) + 0.001 + h * v, zAt(s) - 0.03 * v * v], rig: fin };
    }));
  // L'œil : un hublot à collerette boulonnée, une lampe derrière.
  const at = [WIDE(0.215) * 0.93, -0.036, zAt(0.215)];
  const look = new THREE.Vector3(0.93, -0.22, 0.28).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), look);
  const set = (g) => rigged(g.applyQuaternion(q).translate(...at), fixed);
  twin(brass, set(new THREE.TorusGeometry(0.0098, 0.0026, 12, 36)));
  twin(brass, set(new THREE.CylinderGeometry(0.0145, 0.0155, 0.005, 36, 1).rotateX(Math.PI / 2).translate(0, 0, -0.0015)));
  for (let i = 0; i < 8; i++) twin(brass, set(stud.clone().rotateX(Math.PI / 2).scale(0.0013, 0.0013, 0.001).translate(0.0132 * Math.cos((i / 8) * TAU), 0.0132 * Math.sin((i / 8) * TAU), 0.0009)));
  twin(glass, set(new THREE.SphereGeometry(0.0095, 24, 16).scale(1, 1, 0.45).translate(0, 0, 0.001)));
  return [copper, brass, glass].map((list) => assemble(list).scale(LONG, LONG, LONG));
}

export function dressWhale(herd) {
  const [copper, brass, glass] = build();
  // (Sans ombre portée : la sienne est peinte dans la lumière, elle dépasse du cadre d'ombre.)
  herd.part(copper, Object.assign(mat.copper(), { side: THREE.DoubleSide }), { cast: false, name: 'baleine' });
  herd.part(brass, mat.brass(), { cast: false, name: 'rivets de la baleine' });
  const lamp = nodes.physical({ color: 0x050302, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 });
  const facing = positionViewDirection.dot(normalView).clamp(0, 1);
  lamp.emissiveNode = vec3(1, 0.5, 0.14).mul(facing.pow(5).mul(0.85).add(0.03));
  herd.part(glass, lamp, { cast: false, name: 'hublots de la baleine' });
}

/** a : force du coup de queue, phase, pectorales (rad), virage. Chaque virole est rigide et suit l'onde à son articulation. */
export function cruise(rest, n, a) {
  const rig = attribute('rig', 'vec4');
  const oar = step(0.5, rig.x);
  const p = rest.div(LONG);
  // Les pectorales tournent sur leur rotule.
  const w = a.z.mul(0.85).mul(rig.w).mul(oar).toVar();
  const [s, c] = [sin(w), cos(w)];
  const [x, y] = [p.x.sub(rig.w.mul(0.07)), p.y.add(0.05)];
  let q = mix(p, vec3(x.mul(c).sub(y.mul(s)).add(rig.w.mul(0.07)), y.mul(c).add(x.mul(s)).sub(0.05), p.z), oar).toVar();
  let m = mix(n, vec3(n.x.mul(c).sub(n.y.mul(s)), n.y.mul(c).add(n.x.mul(s)), n.z), oar).toVar();
  // L'onde, verticale, part du milieu du corps ; la caudale fouette en dernier.
  const back = float(HINGE).sub(rig.z).max(0).toVar();
  const wave = a.y.sub(back.mul(3.4)).toVar();
  const lift = sin(wave).mul(back.mul(back)).mul(a.x).toVar();
  const slope = sin(wave).mul(back.mul(2)).sub(cos(wave).mul(back.mul(back)).mul(3.4)).mul(a.x).negate().toVar();
  const k = slope.mul(slope).add(1).sqrt().toVar();
  const z = q.z.sub(rig.z);
  const aside = back.mul(back).mul(a.w).sub(z.mul(back).mul(2).mul(a.w));
  q = vec3(q.x.add(aside), q.y.add(z.mul(slope)).div(k).add(lift), rig.z.add(z.sub(q.y.mul(slope)).div(k)));
  m = vec3(m.x, m.y.add(m.z.mul(slope)).div(k), m.z.sub(m.y.mul(slope)).div(k));
  return { p: q.mul(LONG), n: m };
}
