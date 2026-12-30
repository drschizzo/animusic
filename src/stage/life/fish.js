// Poissons articulés, comme en montaient les orfèvres : une tête de laiton, dix anneaux d'écailles qui coulissent l'un dans l'autre,
// des nageoires en lames de cuivre, un œil de verre. Aucune pièce ne plie : c'est la chaîne des anneaux qui nage.

import * as THREE from 'three';
import { attribute, cos, float, mix, sin, step, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { mat } from '../../render/materials.js';
import { assemble, mirrored, profile, rigged, sheet } from './herd.js';

const TAU = Math.PI * 2;
export const LENGTH = 0.17; // (m) du museau au pédoncule ; les gestes sont écrits pour un corps de 1
const [SNOUT, STEM] = [0.5, -0.32];
const zAt = (s) => SNOUT + (STEM - SNOUT) * s;

const TOP = profile([[0, 0.004], [0.03, 0.03], [0.09, 0.07], [0.18, 0.112], [0.3, 0.146], [0.44, 0.152], [0.6, 0.128], [0.78, 0.078], [0.92, 0.05], [1, 0.044]]);
const LOW = profile([[0, -0.02], [0.03, -0.042], [0.09, -0.07], [0.18, -0.104], [0.3, -0.136], [0.44, -0.144], [0.6, -0.116], [0.78, -0.066], [0.92, -0.045], [1, -0.04]]);
const WIDE = profile([[0, 0.014], [0.03, 0.03], [0.09, 0.052], [0.18, 0.074], [0.3, 0.09], [0.44, 0.087], [0.6, 0.069], [0.78, 0.041], [0.92, 0.026], [1, 0.02]]);
const NAPE = 0.27; // où finit la tête
const RINGS = 10;
const PITCH = (1 - NAPE) / RINGS;

/** Point du corps : s du museau à la queue, a l'angle (0 : flanc droit, π/2 : dos), `out` au-dehors. */
function skin(s, a, out = 0) {
  const [t, l, w] = [TOP(s), LOW(s), WIDE(s)];
  const [c, d] = [Math.cos(a), Math.sin(a)];
  return [(w + out) * Math.sign(c) * Math.abs(c) ** 0.88, (t + l) / 2 + ((t - l) / 2 + out) * Math.sign(d) * Math.abs(d) ** 0.95, zAt(s)];
}

// Gréement, par sommet : [0 pièce de la chaîne ou 1 pectorale, z de son articulation, 0, côté].
/** Lame bombée des deux côtés, de `a` à `b`, large de `w`, épaisse de `e` ; `flat` : normale au plat. */
function blade(a, b, w, e, flat, rig, tip = 0.35) {
  const [A, B, N] = [new THREE.Vector3(...a), new THREE.Vector3(...b), new THREE.Vector3(...flat).normalize()];
  const D = B.clone().sub(A);
  const S = new THREE.Vector3().crossVectors(D, N).normalize();
  return sheet(6, 8, (u, v) => {
    const g = v * TAU;
    const wide = w * (0.55 + 0.45 * Math.sin(Math.min(1, u * 1.5) * Math.PI * 0.5)) * Math.sqrt(Math.max(0, 1 - Math.max(0, (u - 1 + tip) / tip) ** 2));
    return { p: A.clone().addScaledVector(D, u).addScaledVector(S, wide * Math.cos(g)).addScaledVector(N, e * (1 - 0.6 * u) * Math.sin(g)).toArray(), rig };
  }, { closed: true });
}

function build() {
  const [brass, copper, glass] = [[], [], []];
  const fixed = [0, 0.36, 0, 0];
  // La tête, d'une pièce ; l'ouïe est une plaque rapportée, la bouche un trait.
  brass.push(sheet(16, 34, (u, v) => {
    const s = u ** 1.3 * (NAPE + 0.012);
    const a = v * TAU - Math.PI / 2;
    const lip = Math.exp(-(((Math.sin(a) + 0.2 + s * 5) / 0.11) ** 2)) * Math.max(0, 1 - s / 0.075) * 0.007;
    return { p: skin(s, a, -lip), rig: fixed };
  }, { closed: true }));
  const gill = sheet(12, 14, (u, v) => {
    const h = (v * 2 - 1) * 1.02;
    const s = 0.165 + (0.135 + 0.028 * (1 - h * h)) * u;
    const rim = Math.min(1, 6 * Math.min(u + 0.02, 1.0001 - u, v + 0.01, 1.01 - v));
    return { p: skin(s, h, 0.0015 + 0.0065 * Math.sqrt(Math.max(0, rim)) * (0.55 + 0.45 * u)), rig: fixed };
  });
  brass.push(gill, mirrored(gill, 3));
  // Les anneaux : bord d'attaque glissé sous le précédent, bord de fuite festonné, chaque écaille bombée.
  for (let i = 0; i < RINGS; i++) {
    const s0 = NAPE + i * PITCH;
    const pivot = zAt(s0 + PITCH * 0.2);
    const n = Math.round(18 - i * 0.8);
    const around = n * 3;
    const rig = [0, pivot, 0, 0];
    const list = i % 3 === 1 ? copper : brass;
    list.push(sheet(5, around, (u, v) => {
      const a = v * TAU - Math.PI / 2;
      const scale = Math.abs(Math.sin(a * n * 0.5 + (i % 2) * Math.PI * 0.5));
      const back = Math.min(1, u * 1.25);
      const s = Math.min(1.02, s0 - 0.008 + (PITCH + 0.012 + 0.016 * scale ** 0.7) * back);
      // (u > 0,8 : la tranche, repliée vers le dedans.)
      const out = u > 0.81 ? -0.006 : 0.0015 + 0.0075 * back + 0.0035 * scale * back;
      return { p: skin(s, a, out), rig };
    }, { closed: true }));
    // L'axe qui le tient au suivant, riveté sur chaque flanc.
    const pin = rigged(new THREE.SphereGeometry(0.0062, 8, 6).scale(0.6, 1, 1).translate(WIDE(s0 + PITCH * 0.35) + 0.0085, (TOP(s0) + LOW(s0)) / 2, zAt(s0 + PITCH * 0.35)), rig);
    list.push(pin, mirrored(pin, 3));
    // Dorsale et anale : une lame par anneau, couchée vers l'arrière.
    if (i < 8) {
      const h = [0.125, 0.15, 0.115, 0.1, 0.095, 0.105, 0.1, 0.07][i];
      for (const k of [0.12, 0.62]) {
        const s = s0 + PITCH * k;
        copper.push(blade([0, TOP(s) - 0.008, zAt(s)], [0, TOP(s) + h * 0.8, zAt(s) - h * 0.72], 0.0205, 0.0032, [1, 0, 0], rig));
      }
    }
    if (i > 3 && i < 8) {
      const h = [0.1, 0.11, 0.085, 0.06][i - 4];
      for (const k of [0.12, 0.62]) {
        const s = s0 + PITCH * k;
        copper.push(blade([0, LOW(s) + 0.008, zAt(s)], [0, LOW(s) - h * 0.78, zAt(s) - h * 0.8], 0.0205, 0.0032, [1, 0, 0], rig));
      }
    }
  }
  // La queue en lyre : onze lames en éventail sur un moyeu.
  const stem = [0, STEM + 0.01, 0, 0];
  for (let i = 0; i < 11; i++) {
    const k = (i - 5) / 5;
    const long = 0.15 + 0.2 * Math.abs(k) ** 2;
    const fan = k * 0.72;
    copper.push(blade([(i % 2) * 0.003 - 0.0015, k * 0.026, STEM + 0.012], [(i % 2) * 0.003 - 0.0015, k * 0.03 + long * Math.sin(fan), STEM - long * Math.cos(fan)], 0.0235, 0.0034, [1, 0, 0], stem));
  }
  brass.push(rigged(new THREE.SphereGeometry(1, 16, 12).scale(0.02, 0.046, 0.03).translate(0, 0, STEM + 0.004), stem));
  // Pectorales (elles rament) et pelviennes.
  for (let i = 0; i < 5; i++) {
    const k = (i - 2) / 2;
    const fan = k * 0.6 - 0.14;
    const long = 0.18 * (1 - 0.16 * k * k);
    const [x, z] = [WIDE(0.31) + 0.012 + i * 0.0012, zAt(0.31)];
    const g = blade([x, -0.034 + k * 0.012, z], [x + 0.014, -0.034 + k * 0.02 + long * Math.sin(fan), z - long * Math.cos(fan)], 0.0215, 0.0028, [1, 0, 0], [1, 0.36, 0, 1]);
    copper.push(g, mirrored(g, 3));
  }
  for (let i = 0; i < 3; i++) {
    const fan = 0.5 + 0.26 * i;
    const g = blade([0.026, LOW(0.33) + 0.014, zAt(0.33) - 0.012 * i], [0.06, LOW(0.33) - 0.13 * Math.sin(fan), zAt(0.33) - 0.13 * Math.cos(fan)], 0.018, 0.0028, [1, 0.3, 0], [0, zAt(NAPE + PITCH * 0.2), 0, 1]);
    copper.push(g, mirrored(g, 3));
  }
  // L'œil : un cabochon de verre noir serti dans sa bague.
  const [es, er] = [0.13, 0.027];
  const look = new THREE.Vector3(0.95, 0.12, 0.28).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), look);
  const at = [WIDE(es) - 0.0045, 0.034, zAt(es)];
  const bezel = rigged(new THREE.TorusGeometry(er, 0.0062, 8, 24).applyQuaternion(q).translate(...at), fixed);
  const bead = rigged(new THREE.SphereGeometry(er, 18, 12).scale(1, 1, 0.55).applyQuaternion(q).translate(...at), fixed);
  brass.push(bezel, mirrored(bezel, 3));
  glass.push(bead, mirrored(bead, 3));
  return [brass, copper, glass].map((list) => assemble(list).scale(LENGTH, LENGTH, LENGTH));
}

export function dressFish(herd) {
  const [brass, copper, glass] = build();
  herd.part(brass, Object.assign(mat.brass(), { side: THREE.DoubleSide }), { name: 'poissons' });
  herd.part(copper, Object.assign(mat.copper(), { side: THREE.DoubleSide }), { name: 'écailles et nageoires' });
  herd.part(glass, nodes.physical({ color: 0x060303, roughness: 0.05, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02 }), { cast: false, name: 'yeux de verre' });
}

/** La nage. a : ampleur (part de la longueur), phase, virage (rad, le corps en arc), pectorales (rad). Chaque anneau est rigide. */
export function swim(p, n, a) {
  const rig = attribute('rig', 'vec4');
  const oar = step(0.5, rig.x);
  let q = p.div(LENGTH);
  let m = n;
  // Pectorales : elles rament autour de leur attache.
  const swing = a.w.sub(cos(a.y.mul(0.5)).mul(0.1)).mul(oar);
  const s = sin(swing).mul(rig.w);
  const c = cos(swing);
  const [hx, hz] = [float(WIDE(0.31) + 0.012).mul(rig.w), float(zAt(0.31))];
  const [dx, dz] = [q.x.sub(hx), q.z.sub(hz)];
  q = mix(q, vec3(hx.add(dx.mul(c).sub(dz.mul(s))), q.y, hz.add(dz.mul(c).add(dx.mul(s)))), oar);
  m = mix(m, vec3(m.x.mul(c).sub(m.z.mul(s)), m.y, m.z.mul(c).add(m.x.mul(s))), oar);
  // L'onde part de derrière la tête et grandit vers la queue ; le virage courbe toute la chaîne. Lue à l'articulation de la pièce.
  const back = float(0.36).sub(rig.y).max(0).toVar();
  const wave = a.y.sub(back.mul(6.2)).toVar();
  const grow = back.mul(back).mul(1.05).add(back.mul(0.12)).toVar();
  const side = sin(wave).mul(grow).mul(a.x).add(back.mul(back).mul(a.z)).sub(cos(a.y).mul(a.x).mul(0.035));
  const slope = sin(wave).mul(back.mul(2.1).add(0.12)).sub(cos(wave).mul(grow).mul(6.2)).mul(a.x).add(back.mul(a.z).mul(2)).negate();
  const k = slope.mul(slope).add(1).sqrt().toVar();
  const [x, z] = [q.x, q.z.sub(rig.y)];
  q = vec3(x.add(z.mul(slope)).div(k).add(side), q.y, rig.y.add(z.sub(x.mul(slope)).div(k)));
  m = vec3(m.x.add(m.z.mul(slope)).div(k), m.y, m.z.sub(m.x.mul(slope)).div(k));
  return { p: q.mul(LENGTH), n: m };
}
