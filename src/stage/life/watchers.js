// Ceux qui regardent : par monde, un seul objet du lieu, fait des matières de la machine, qui tourne la tête vers la note. Une lampe
// d'architecte (atelier), un casque de scaphandrier (abysses), un gardien de pierre (temple), un renard plié (papier), une
// caméra de surveillance (néon). Rien de mou : des pièces rigides, articulées là où elles le seraient.
//
// Gréement, rig.x : 0 le socle, 1 la tourelle (lacet), 2 le bras du bas, 3 le bras du haut, 4 la tête. Chaque pièce est modelée
// autour de son articulation.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { attribute, cos, float, mix, normalGeometry, normalize, positionGeometry, positionViewDirection, normalView, sin, smoothstep, step, vec3 } from 'three/tsl';
import { clamp, lerp } from '../../core/util.js';
import { nodes } from '../../render/gpu.js';
import { mat } from '../../render/materials.js';
import { wear } from '../../render/skins.js';
import { foxGeometry, foxSkin } from './fox.js';
import { assemble, rigged } from './herd.js';
import { ball, block, carve, hypot, limb, melt, sculpt } from './sculpt.js';

const { PI } = Math;
const TAU = PI * 2;

/** Chaîne articulée. a : lacet, bras du bas, bras du haut, tête (rad, depuis la verticale) ; b.x : lacet propre de la tête. */
const chain = ([ox, oy, oz], low = 0, high = 0) => (p, n, a, b) => {
  const k = attribute('rig', 'vec4').x;
  const past = (j) => step(j - 0.5, k);
  const lean = mix(mix(mix(float(0), a.y, past(2)), a.z, past(3)), a.w, past(4)).toVar();
  const tip = (v) => vec3(v.x, v.y.mul(cos(lean)).sub(v.z.mul(sin(lean))), v.z.mul(cos(lean)).add(v.y.mul(sin(lean))));
  const spin = (v, r) => vec3(v.x.mul(cos(r)).add(v.z.mul(sin(r))), v.y, v.z.mul(cos(r)).sub(v.x.mul(sin(r))));
  const own = b.x.mul(past(4)).toVar();
  const base = a.x.mul(past(1)).toVar();
  const from = vec3(ox, oy, oz).mul(past(2)).add(vec3(0, cos(a.y), sin(a.y)).mul(past(3).mul(low))).add(vec3(0, cos(a.z), sin(a.z)).mul(past(4).mul(high)));
  return { p: spin(spin(tip(p), own).add(from), base), n: normalize(spin(spin(tip(n), own), base)) };
};

// --- Petites pièces, posées sur l'articulation `k`.
const on = (k, g) => rigged(g, [k, 0, 0, 0]);
const turned = (k, points, sides = 48) => on(k, new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), sides));
const rod = (k, r, a, b, sides = 14) => {
  const [A, B] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(r, r, d.length(), sides).translate(0, d.length() / 2, 0);
  return on(k, g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...a));
};
const ring = (k, r, w, place, sides = 40) => on(k, place(new THREE.TorusGeometry(r, w, 10, sides)));
const cord = (k, points, r, n = 48, sides = 8) => on(k, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), n, r, sides));
/** Axe horizontal (x) : disque chanfreiné, large de `w`, centré en `c`. */
const boss = (k, r, w, c, sides = 28) => {
  const e = Math.min(0.0022, w * 0.25);
  const g = new THREE.LatheGeometry([[1e-4, -w / 2], [r - e, -w / 2], [r, -w / 2 + e], [r, w / 2 - e], [r - e, w / 2], [1e-4, w / 2]].map(([x, y]) => new THREE.Vector2(x, y)), sides).toNonIndexed();
  g.computeVertexNormals();
  return on(k, g.rotateZ(-PI / 2).translate(...c));
};
/** Vis à fente. */
const screw = (k, r, c, face) => {
  const g = new THREE.LatheGeometry([[r, 0], [r, r * 0.3], [r * 0.8, r * 0.62], [1e-4, r * 0.72]].map(([x, y]) => new THREE.Vector2(x, y)), 14);
  return on(k, g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...face).normalize())).translate(...c));
};
const both = (f) => [-1, 1].flatMap(f);

/** Lumière peinte dans la pièce : `make({ at, on, facing })` ; `on` : 0..1, b.y. */
const lit = (herd, key, base, make) => {
  const m = nodes.physical(base);
  return wear(m, `life:${key}|${herd.id}`, () => make({ at: positionGeometry.toVarying('vWatchAt'), on: herd.trait(3).y, facing: positionViewDirection.dot(normalView).abs().clamp(0, 1) }));
};
const lin = (hex) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};
const doubled = (m) => Object.assign(m, { side: THREE.DoubleSide });

// --- La lampe d'architecte : socle à gradins, deux bras équilibrés par des ressorts, abat-jour émaillé.

const [LOW, HIGH] = [0.19, 0.21];
function lamp(herd) {
  const iron = [
    turned(0, [[0, 0], [0.083, 0], [0.086, 0.003], [0.086, 0.011], [0.083, 0.014], [0.064, 0.0155], [0.062, 0.018], [0.062, 0.026], [0.059, 0.029], [0.034, 0.031], [0.032, 0.033], [0.032, 0.037], [0, 0.037]], 72),
    cord(0, [[0, 0.012, -0.07], [0.004, 0.012, -0.1], [0.018, 0.0055, -0.125], [0.03, 0.0045, -0.15], [0.03, -0.004, -0.165], [0.03, -0.02, -0.165]], 0.0036, 40),
    on(4, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, -0.012, 0.0], [0, -0.03, -0.012], [0, -0.02, -0.03], [0, 0.01, -0.024]].map((p) => new THREE.Vector3(...p))), 20, 0.0026, 7)),
  ];
  // Un ressort de traction : spires jointives, une boucle à chaque bout.
  const spring = (k, x, z, y0, y1) => {
    const turns = 26;
    const r = 0.0062;
    class Coil extends THREE.Curve {
      getPoint(t, v = new THREE.Vector3()) {
        const e = Math.min(1, t / 0.04, (1 - t) / 0.04);
        return v.set(x + r * e * Math.cos(t * turns * TAU), lerp(y0, y1, t), z + r * e * Math.sin(t * turns * TAU));
      }
    }
    return on(k, new THREE.TubeGeometry(new Coil(), turns * 9, 0.00105, 4));
  };
  const steel = [
    ...both((s) => [
      rod(2, 0.0034, [s * 0.017, 0, 0], [s * 0.017, LOW, 0]), rod(3, 0.0034, [s * 0.0085, 0, 0], [s * 0.0085, HIGH, 0]),
      rod(2, 0.0022, [s * 0.017, 0.004, -0.016], [s * 0.017, LOW - 0.002, -0.016], 10), // (le second bras du parallélogramme)
      spring(2, s * 0.028, 0.004, 0.012, 0.105),
      rod(2, 0.001, [s * 0.028, 0.105, 0.004], [s * 0.028, 0.15, 0.004], 6),
    ]),
    spring(3, 0, 0.0, 0.03, 0.115), rod(3, 0.001, [0, 0.115, 0], [0, HIGH - 0.012, 0], 6), rod(3, 0.001, [0, 0.0, 0], [0, 0.03, 0], 6),
  ];
  const brass = [
    turned(1, [[0, 0.037], [0.02, 0.037], [0.021, 0.0385], [0.021, 0.046], [0.0185, 0.048], [0.014, 0.0485], [0.014, 0.052], [0, 0.052]], 40),
    ...both((s) => on(1, new RoundedBoxGeometry(0.0035, 0.034, 0.03, 2, 0.0015).translate(s * 0.0225, 0.061, -0.004))),
    boss(2, 0.013, 0.05, [0, 0, 0]), boss(2, 0.0045, 0.05, [0, 0.004, -0.016], 16), boss(2, 0.004, 0.064, [0, 0.012, 0.004], 14), boss(2, 0.0035, 0.062, [0, 0.15, 0.004], 14),
    boss(3, 0.013, 0.044, [0, 0, 0]), boss(3, 0.004, 0.022, [0, 0.03, 0], 14), boss(4, 0.0115, 0.028, [0, 0, 0]),
    ...both((s) => [screw(2, 0.006, [s * 0.025, 0, 0], [s, 0, 0]), screw(3, 0.006, [s * 0.022, 0, 0], [s, 0, 0]), screw(4, 0.006, [s * 0.014, 0, 0], [s, 0, 0]), screw(1, 0.0022, [s * 0.0242, 0.073, -0.012], [s, 0, 0])]),
    turned(4, [[0.0, 0.006], [0.009, 0.006], [0.009, 0.02], [0.0, 0.02]], 24),
    // (Interrupteur à bascule sur le culot, œillet du câble dans la tablette.)
    rod(4, 0.0016, [0, 0.036, -0.018], [0, 0.044, -0.031], 8), on(4, new THREE.SphereGeometry(0.0029, 12, 8).translate(0, 0.0445, -0.0318)),
    ring(0, 0.0062, 0.0022, (g) => g.rotateX(PI / 2).translate(0.03, 0.001, -0.165), 24),
  ];
  // L'abat-jour : culot, épaulement, cône parabolique, bord roulé ; il s'ouvre vers +y.
  const out = [[0, 0.018], [0.0155, 0.018], [0.0185, 0.0205], [0.0195, 0.024], [0.0195, 0.05], [0.0215, 0.053], [0.03, 0.057], [0.038, 0.064], [0.046, 0.076], [0.053, 0.092], [0.0585, 0.11], [0.062, 0.128], [0.0632, 0.1295], [0.0645, 0.1285], [0.0645, 0.1265]];
  const shade = turned(4, out, 72);
  const holes = Array.from({ length: 10 }, (_, i) => {
    const w = (i / 10) * TAU;
    return on(4, new THREE.CylinderGeometry(0.0022, 0.0022, 0.0012, 10).rotateZ(PI / 2).translate(0.0196, 0.045, 0).rotateY(w));
  });
  const inner = turned(4, [[0.012, 0.054], [0.0285, 0.0585], [0.0365, 0.0655], [0.0445, 0.0775], [0.0515, 0.093], [0.057, 0.1105], [0.061, 0.1285]], 64);
  const bulb = turned(4, [[0.011, 0.05], [0.0115, 0.06], [0.0165, 0.07], [0.0225, 0.081], [0.0245, 0.092], [0.0225, 0.103], [0.0165, 0.111], [0.008, 0.115], [0, 0.116]], 36);
  const warm = lin(0xffb765);
  return [
    { name: 'fonte', geometry: assemble([...iron, ...holes]), material: mat.castIron() },
    { name: 'acier', geometry: assemble(steel), material: mat.machined() },
    { name: 'laiton', geometry: assemble(brass), material: mat.brass() },
    { name: 'émail', geometry: assemble([shade]), material: doubled(mat.lacquer(0x861d0a, 0)) },
    {
      name: 'ampoule', cast: false, geometry: assemble([inner, bulb]),
      material: lit(herd, 'lamp', { color: 0xffffff, roughness: 0.45, metalness: 0, side: THREE.DoubleSide }, ({ at, on: k, facing }) => {
        const r = at.xz.length().toVar();
        const glass = step(r, mix(float(0.0115), float(0.0255), smoothstep(0.055, 0.085, at.y)));
        const near = smoothstep(0.135, 0.06, at.y).mul(0.75).add(0.25);
        return { color: mix(lin(0xe9e2d2), lin(0xf4ead8), glass), rough: float(0.45), glow: warm.mul(k).mul(mix(near.mul(1.5), facing.mul(5).add(3), glass)) };
      }),
    },
  ];
}

// --- Le casque de scaphandrier : cuivre martelé, hublots cerclés de laiton, posé sur sa pèlerine ; une lanterne brûle dedans.

const NECK = 0.165;
function helmet(herd) {
  const R = 0.118;
  // La pèlerine : elle s'évase vers les épaules, plus large que profonde.
  const cape = on(0, new THREE.LatheGeometry([[0.196, 0], [0.2, 0.003], [0.2, 0.009], [0.194, 0.012], [0.184, 0.03], [0.17, 0.056], [0.15, 0.084], [0.124, 0.108], [0.106, 0.124], [0.1, 0.138], [0.1, 0.15]].map(([r, y]) => new THREE.Vector2(r, y)), 80).scale(1, 1, 0.82));
  const dome = Array.from({ length: 34 }, (_, i) => {
    const w = (i / 33) * (PI * 0.5 + 0.92) - 0.92;
    return [R * Math.cos(w) * 1.0, 0.1 + R * 1.09 * Math.sin(w)];
  });
  const shell = turned(4, [[0.099, 0.0], ...dome.filter(([r, y]) => y > 0.012 && r > 0.001), [0, 0.1 + R * 1.09]], 80);
  const spout = (points, r) => cord(4, points, r, 22, 16);
  const copper = [cape, shell, spout([[0.03, 0.15, -0.1], [0.036, 0.152, -0.132], [0.05, 0.13, -0.148], [0.056, 0.096, -0.15]], 0.0125), spout([[-0.03, 0.15, -0.1], [-0.036, 0.152, -0.132], [-0.05, 0.13, -0.148], [-0.056, 0.096, -0.15]], 0.0125)];
  const brass = [
    // Collerettes : la bague d'épaule boulonnée, la bague de cou à baïonnette.
    turned(0, [[0.1, 0.139], [0.117, 0.139], [0.119, 0.141], [0.119, 0.15], [0.117, 0.152], [0.1, 0.152]], 80),
    turned(4, [[0.098, -0.012], [0.113, -0.012], [0.115, -0.01], [0.115, 0.004], [0.113, 0.007], [0.104, 0.009], [0.1, 0.016], [0.098, 0.018]], 80),
  ];
  // Ses quatre brides, serrées par des écrous à oreilles.
  for (let i = 0; i < 12; i++) {
    const w = (i / 12) * TAU + PI / 12;
    const [c, s] = [Math.cos(w), Math.sin(w)];
    const [x, z] = [c * 0.186, s * 0.186 * 0.82];
    const lean = [c * 0.6, 1, s * 0.6];
    brass.push(rod(0, 0.0035, [x, 0.02, z], [x + c * 0.009, 0.044, z + s * 0.009], 10), screw(0, 0.0085, [x, 0.024, z], lean));
    const wing = new THREE.SphereGeometry(1, 12, 8).scale(0.0135, 0.0058, 0.0022).rotateY(-w + 0.5 * Math.sin(i * 7)).translate(x + c * 0.005, 0.0385, z + s * 0.005);
    brass.push(on(0, wing));
  }
  for (let i = 0; i < 8; i++) {
    const w = (i / 8) * TAU + 0.2;
    brass.push(screw(4, 0.0045, [Math.cos(w) * 0.1145, -0.003, Math.sin(w) * 0.1145], [Math.cos(w), 0, Math.sin(w)]));
  }
  // Hublots : de face, sur les côtés (grillagés), au front.
  const glass = [];
  const port = (yaw, pitch, r, bars, out = 0.1165) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, 0, 'YXZ'));
    const put = (g) => on(4, g.applyQuaternion(q).translate(0, 0.1, 0));
    const lathe = (pts, n = 56) => put(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), n).rotateX(PI / 2));
    brass.push(lathe([[r + 0.013, out - 0.03], [r + 0.013, out - 0.004], [r + 0.0125, out], [r + 0.0165, out + 0.001], [r + 0.0165, out + 0.0085], [r + 0.0145, out + 0.0105], [r + 0.003, out + 0.0105], [r, out + 0.008], [r, out - 0.006]]));
    const pane = lathe([[r + 0.001, out - 0.003], [r * 0.75, out + 0.0015], [r * 0.4, out + 0.004], [1e-4, out + 0.005]], 40);
    // (Rang du sommet, du centre au bord : la lueur s'y lit.)
    for (let i = 0; i < pane.attributes.rig.count; i++) pane.attributes.rig.setY(i, [1, 0.75, 0.4, 0][i % 4]);
    glass.push(pane);
    for (let i = 0; i < 8; i++) {
      const w = (i / 8) * TAU + PI / 8;
      const g = new THREE.LatheGeometry([[0.0034, 0], [0.0034, 0.0012], [0.0022, 0.0028], [1e-4, 0.0033]].map(([x, y]) => new THREE.Vector2(x, y)), 10);
      brass.push(put(g.rotateX(PI / 2).translate(Math.cos(w) * (r + 0.0088), Math.sin(w) * (r + 0.0088), out + 0.0104)));
    }
    if (!bars) return;
    for (const e of [-0.36, 0.36]) {
      const l = Math.sqrt(1 - e * e) * (r + 0.006);
      for (const flip of [0, 1]) brass.push(put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-l, e * r, out + 0.009], [-l * 0.8, e * r, out + 0.0195 + flip * 0.004], [0, e * r, out + 0.024 + flip * 0.004], [l * 0.8, e * r, out + 0.0195 + flip * 0.004], [l, e * r, out + 0.009]].map((p) => new THREE.Vector3(...(flip ? [p[1], p[0], p[2]] : p)))), 20, 0.0024, 8)));
    }
  };
  port(0, 0, 0.046, false);
  port(1.42, 0.02, 0.036, true);
  port(-1.42, 0.02, 0.036, true);
  port(0, 0.98, 0.03, true, 0.124);
  // (La charnière et le papillon du hublot de face, les raccords d'air et de téléphone.)
  brass.push(rod(4, 0.0045, [-0.0675, 0.084, 0.115], [-0.0675, 0.116, 0.115], 14), on(4, new RoundedBoxGeometry(0.012, 0.018, 0.007, 2, 0.002).translate(-0.062, 0.1, 0.118)));
  brass.push(rod(4, 0.0042, [0.066, 0.1, 0.107], [0.066, 0.1, 0.134], 12), on(4, new THREE.SphereGeometry(1, 12, 8).scale(0.0035, 0.0125, 0.004).translate(0.066, 0.1, 0.131)));
  for (const s of [-1, 1]) for (const [y, r] of [[0.1, 0.0165], [0.09, 0.0145], [0.08, 0.0165]]) brass.push(on(4, new THREE.CylinderGeometry(r, r, 0.0085, r > 0.015 ? 6 : 24).rotateX(0.08).translate(s * 0.056, y, -0.15)));
  const amber = lin(0xff9a3c);
  return [
    { name: 'cuivre', geometry: assemble(copper), material: doubled(mat.copper()) },
    { name: 'laiton', geometry: assemble(brass), material: mat.brass() },
    {
      name: 'hublots', cast: false, geometry: assemble(glass),
      material: lit(herd, 'helmet', { color: 0x020405, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6 }, ({ at, on: k, facing }) => {
        // La flamme est au centre du casque : elle blanchit le cœur du hublot, le bord reste noir comme l'eau.
        const r = attribute('rig', 'vec4').y.toVarying('vPane').toVar();
        const halo = r.mul(r).mul(-7).exp().mul(1.5).add(r.oneMinus().max(0).mul(0.16));
        const smear = sin(at.x.mul(170)).mul(sin(at.y.mul(143).add(at.z.mul(90)))).mul(0.1).add(0.9);
        return { color: lin(0x030607), rough: float(0.08), glow: amber.mul(halo).mul(facing.mul(0.8).add(0.2)).mul(k).mul(smear).add(lin(0x0a1a1c).mul(0.5)) };
      }),
    },
  ];
}

// --- Le gardien de pierre : une tête sculptée sur son tambour, les yeux sans pupille.

const STONE = 0.13;
function idol() {
  const drum = (x, y, z) => {
    const r = hypot(x, z);
    let d = Math.max(r - 0.135, Math.abs(y - 0.06) - 0.06);
    d = melt(d, Math.max(r - 0.155, Math.abs(y - 0.018) - 0.018), 0.012);
    d = carve(d, Math.max(Math.abs(r - 0.137) - 0.007, Math.abs(y - 0.094) - 0.005), 0.006);
    // Une frise de créneaux, creusée tout autour.
    const w = ((Math.atan2(z, x) / TAU) * 12 + 12) % 1;
    const key = Math.max(Math.abs(w - 0.5) * 0.07 - 0.0125, Math.abs(y - 0.062) - 0.016);
    return carve(d, Math.max(key, 0.127 - r), 0.004);
  };
  const face = (x0, y, z) => {
    const x = Math.abs(x0);
    let d = block(x, y, z, [0, 0.13, -0.012], [0.112, 0.122, 0.106], 0.07);
    d = melt(d, limb(x, y, z, [0, 0.032, 0.05], [0.05, 0.05, 0.04], 0.04, 0.045), 0.03); // mâchoire
    d = melt(d, block(x, y, z, [0, 0.232, -0.012], [0.127, 0.03, 0.12], 0.016), 0.006); // bandeau
    d = melt(d, block(x, y, z, [0, 0.278, -0.018], [0.104, 0.03, 0.096], 0.03), 0.006); // casque
    d = melt(d, limb(x, y, z, [0, 0.197, 0.098], [0.088, 0.186, 0.07], 0.0135, 0.013), 0.014); // arcade, d'un seul trait
    d = melt(d, limb(x, y, z, [0, 0.19, 0.096], [0, 0.128, 0.114], 0.0135, 0.02), 0.012); // nez droit
    d = melt(d, ball(x, y, z, [0.0235, 0.119, 0.1], [0.019, 0.0135, 0.018]), 0.006);
    d = carve(d, ball(x, y, z, [0.017, 0.1105, 0.115], [0.0062, 0.0042, 0.0085]), 0.003);
    d = melt(d, ball(x, y, z, [0.066, 0.112, 0.066], [0.036, 0.03, 0.026]), 0.024); // pommette
    d = carve(d, ball(x, y, z, [0.052, 0.156, 0.108], [0.034, 0.021, 0.021]), 0.01); // orbite
    // L'œil en amande, bombé, sous sa paupière : pas de pupille, un regard de statue.
    const lid = hypot((x - 0.052) / 0.028, (y - 0.1545 + 0.09 * (x - 0.052)) / 0.0135);
    d = melt(d, ball(x, y, z, [0.052, 0.1545, 0.0785], [0.029, 0.0155, 0.0195]), 0.002);
    d = carve(d, Math.max(Math.abs(lid - 0.8) * 0.0135 - 0.0013, 0.06 - z), 0.0025);
    // Lèvres épaisses, les coins tombants.
    d = melt(d, limb(x, y, z, [0, 0.084, 0.098], [0.043, 0.07, 0.075], 0.0145, 0.009), 0.005);
    d = melt(d, limb(x, y, z, [0, 0.056, 0.095], [0.036, 0.056, 0.074], 0.0145, 0.009), 0.005);
    d = carve(d, limb(x, y, z, [0, 0.0695, 0.116], [0.05, 0.06, 0.088], 0.0036, 0.0028), 0.003);
    // Ornements d'oreille : un disque percé, son pendant.
    d = melt(d, Math.max(hypot(y - 0.13, z - 0.004) - 0.041, Math.abs(x - 0.116) - 0.013), 0.005);
    d = carve(d, Math.max(Math.abs(hypot(y - 0.13, z - 0.004) - 0.029) - 0.0024, 0.121 - x), 0.003);
    d = carve(d, Math.max(hypot(y - 0.13, z - 0.004) - 0.014, 0.119 - x), 0.004);
    d = melt(d, block(x, y, z, [0.114, 0.062, 0.004], [0.01, 0.032, 0.014], 0.005), 0.005);
    // Glyphes du bandeau, et le bandeau lui-même cerné de deux filets.
    const u = ((x + 0.021) % 0.042) - 0.021;
    d = carve(d, Math.max(Math.abs(Math.max(Math.abs(u), Math.abs(y - 0.232)) - 0.0125) - 0.0022, 0.098 - z), 0.0025);
    d = carve(d, Math.max(hypot(u, y - 0.232) - 0.0045, 0.098 - z), 0.0025);
    return d + 0.0007 * Math.sin(x0 * 91 + y * 43) * Math.sin(y * 87 - z * 79);
  };
  // (Une pierre plus sourde que celle des socles : en plein soleil, le visage garde son modelé.)
  const weathered = mat.shell();
  weathered.color.multiplyScalar(0.55);
  return [{ name: 'pierre', geometry: assemble([on(0, sculpt(drum, [-0.17, -0.012, -0.17], [0.17, 0.14, 0.17], 0.0058)), on(4, sculpt(face, [-0.15, -0.03, -0.15], [0.15, 0.32, 0.15], 0.0043))]), material: weathered }];
}

// --- La caméra de surveillance : platine vissée, rotule motorisée, caisson et casquette, couronne de diodes autour de l'objectif.

/** Peinture époxy blanche d'un caisson resté des années dehors : coulures sous les vis, poussière de ville sur le dessus. */
const paint = (herd) =>
  wear(nodes.physical({ color: 0xffffff, roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.3 }), `life:paint|${herd.id}`, () => {
    const at = positionGeometry.toVarying('vWatchAt');
    const n = normalGeometry.toVarying('vWatchN');
    const g = sin(at.x.mul(190).add(at.z.mul(77))).mul(sin(at.z.mul(143).sub(at.x.mul(61)))).toVar();
    const run = smoothstep(0.35, 0.95, sin(at.z.mul(260).add(at.x.mul(210)).add(g.mul(1.5))).mul(0.5).add(0.5)).mul(smoothstep(0.5, 0.1, n.y.abs())).mul(smoothstep(-0.05, 0.05, at.y));
    const dust = smoothstep(0.4, 0.95, n.y).mul(g.mul(0.2).add(0.7));
    const color = mix(mix(lin(0x96999b), lin(0x4b4640), run.mul(0.5)), lin(0x6d6a66), dust.mul(0.45));
    return { color, rough: g.mul(0.05).add(0.42).add(dust.mul(0.25)) };
  });

const HEAD = 0.235;
function camera(herd) {
  const [w, h, l] = [0.039, 0.036, 0.098];
  const box = (k, sx, sy, sz, r, c) => on(k, new RoundedBoxGeometry(sx, sy, sz, 4, r).translate(...c));
  const shell = [
    box(4, w * 2, h * 2, l * 2 - 0.02, 0.01, [0, 0, 0.004]),
    // La casquette : tôle pliée qui dépasse à l'avant.
    box(4, w * 2 + 0.012, 0.0035, l * 2 + 0.03, 0.0016, [0, h + 0.008, 0.018]), ...both((s) => box(4, 0.0035, 0.022, l * 2 + 0.03, 0.0016, [s * (w + 0.0045), h - 0.001, 0.018])),
    turned(1, [[0, 0.128], [0.03, 0.128], [0.032, 0.13], [0.032, 0.166], [0.03, 0.169], [0, 0.169]], 44),
    ...both((s) => box(1, 0.007, 0.082, 0.03, 0.003, [s * (w + 0.0125), 0.2, 0])), box(1, w * 2 + 0.032, 0.007, 0.03, 0.003, [0, 0.171, 0]),
  ];
  const dark = [
    turned(0, [[0, 0], [0.066, 0], [0.068, 0.002], [0.068, 0.009], [0.066, 0.011], [0.026, 0.013], [0.022, 0.017], [0.0185, 0.03], [0.0185, 0.108], [0.024, 0.114], [0.027, 0.117], [0.027, 0.126], [0, 0.126]], 52),
    box(4, w * 2 - 0.005, h * 2 - 0.005, 0.014, 0.006, [0, 0, l - 0.002]),
    turned(4, [[0.0295, 0], [0.0295, 0.009], [0.028, 0.0105], [0.0245, 0.0105], [0.0225, 0.0085], [0.0225, 0.004], [0.0195, 0.0035], [0.0195, 0.0055], [0.0175, 0.006], [0.0165, 0.003]], 56).rotateX(PI / 2).translate(0, 0, l + 0.004),
    // Le câble, du presse-étoupe à la rotule : il garde du mou.
    cord(4, [[0, -0.012, -l + 0.008], [0, -0.013, -l - 0.022], [0, -0.034, -l - 0.034], [0.0, -0.06, -l + 0.004], [0, -0.066, -0.05]], 0.0042, 40, 10),
    ...both((s) => [boss(4, 0.0145, 0.006, [s * (w + 0.019), 0, 0], 8)]),
  ];
  const steel = [
    ...Array.from({ length: 4 }, (_, i) => screw(0, 0.0055, [Math.cos((i + 0.5) * PI / 2) * 0.05, 0.0105, Math.sin((i + 0.5) * PI / 2) * 0.05], [0, 1, 0])),
    ...both((s) => [screw(4, 0.0058, [s * (w + 0.022), 0, 0], [s, 0, 0]), screw(1, 0.0032, [s * (w + 0.016), 0.226, 0], [s, 0, 0]), screw(4, 0.0026, [s * (w - 0.009), h - 0.009, l + 0.0048], [0, 0, 1]), screw(4, 0.0026, [s * (w - 0.009), -h + 0.009, l + 0.0048], [0, 0, 1])]),
    turned(4, [[0, 0], [0.0095, 0], [0.0095, 0.007], [0.0072, 0.009], [0.0072, 0.016], [0, 0.016]], 8).rotateX(-PI / 2).translate(0, -0.012, -l + 0.014),
  ];
  const lens = turned(4, [[0.0178, 0], [0.014, 0.0026], [0.008, 0.0047], [0, 0.0055]], 48).rotateX(PI / 2).translate(0, 0, l + 0.0055);
  const diodes = Array.from({ length: 14 }, (_, i) => on(4, new THREE.SphereGeometry(0.0021, 10, 7).translate(Math.cos((i / 14) * TAU) * 0.0262, Math.sin((i / 14) * TAU) * 0.0262, l + 0.0142)));
  const tally = on(4, new THREE.SphereGeometry(0.0028, 12, 8).translate(0.027, 0.0215, l + 0.0052));
  return [
    { name: 'caisson', geometry: assemble(shell), material: paint(herd) },
    { name: 'fonte', geometry: assemble(dark), material: mat.plastic() },
    { name: 'visserie', geometry: assemble(steel), material: mat.machined() },
    {
      name: 'optique', cast: false, geometry: assemble([lens, ...diodes, tally]),
      material: lit(herd, 'camera', { color: 0x020203, roughness: 0.05, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2 }, ({ at, on: k, facing }) => {
        const r = at.xy.length().toVar();
        const glass = step(r, 0.0195).toVar();
        const red = step(0.0305, r);
        // Traitement antireflet : pourpre au centre, vert au bord ; au fond, l'iris.
        const coat = mix(lin(0x3a1a8c), lin(0x0c6a5a), smoothstep(0.004, 0.016, r)).mul(facing.oneMinus().mul(0.8).add(0.12)).mul(smoothstep(0.003, 0.0055, r));
        const rings = smoothstep(0.0009, 0.0002, r.sub(0.0098).abs()).mul(0.12);
        return { color: vec3(0.004), rough: float(0.05), glow: coat.add(rings).mul(glass).add(lin(0xff2a3c).mul(mix(k.mul(2.6).add(0.25), float(5).mul(k.mul(0.7).add(0.3)), red)).mul(glass.oneMinus())) };
      }),
    },
  ];
}

const soft = (x) => Math.tanh(x);
/** Un regard porté par la seule tête. */
const turnHead = (reach, nod, light = 0) => (a, b, { t, yaw, rise, awake, wide }) => {
  a.set(soft(yaw / reach) * reach * awake, 0, 0, lerp(0.1, clamp(-rise * 0.6, -nod, nod), awake));
  b.set(0, Math.max(light, awake) * (1 + 0.5 * wide) * (0.94 + 0.06 * Math.sin(t * 11) * Math.sin(t * 7.3)), 0, 0);
};

/** Le renard : la tête tourne sur le cou, qui se vrille ; la queue balance du bout. */
const [PX, PY, PZ] = [0, 0.62, 0.05];
function foxBend(p, n, a) {
  const rig = attribute('rig', 'vec4');
  const w = rig.y;
  const [y, x] = [a.x.mul(w), a.y.mul(w)];
  const turn = (v) => {
    const r = vec3(v.x, v.y.mul(cos(x)).sub(v.z.mul(sin(x))), v.z.mul(cos(x)).add(v.y.mul(sin(x))));
    return vec3(r.x.mul(cos(y)).add(r.z.mul(sin(y))), r.y, r.z.mul(cos(y)).sub(r.x.mul(sin(y))));
  };
  const far = rig.z.mul(rig.z).toVar();
  const swing = a.z.sub(rig.z.mul(2.6)).toVar();
  const lift = vec3(sin(swing).mul(0.021), sin(swing.mul(0.83)).add(1).mul(0.03), cos(swing).mul(0.012)).mul(far);
  return { p: turn(p.sub(vec3(PX, PY, PZ))).add(vec3(PX, PY, PZ)).add(lift), n: normalize(turn(n)) };
}

/** Par monde : `tall`, `wide` (m, l'air qu'il lui faut), `eye` (m, hauteur du regard), sa chaîne, ses pièces, sa pose. */
export const CAST = {
  atelier: {
    name: 'lampe', tall: 0.52, wide: 0.15, eye: 0.36, bend: chain([0, 0.064, 0], LOW, HIGH), parts: lamp,
    pose(a, b, { t, yaw, rise, awake, wide, seed }) {
      // En éveil elle se dresse et tend le cou ; surprise, elle a un recul ; au repos, elle s'affaisse et baisse la lumière.
      const breath = 0.02 * Math.sin(t * 0.9 + seed);
      const whole = soft(yaw / 1.5) * 1.5;
      a.set(whole * 0.7 * awake, lerp(-0.62, -0.42, awake) - 0.16 * wide + breath, lerp(1.02, 0.62, awake) - 0.3 * wide - breath, lerp(2.72, clamp(PI / 2 - rise, 0.9, 2.5), awake) - 0.2 * wide);
      b.set(clamp(yaw - whole * 0.7, -0.8, 0.8) * awake, lerp(0.05, 1, awake) + 0.25 * wide, 0, 0);
    },
  },
  abysses: { name: 'casque', tall: 0.42, wide: 0.17, eye: 0.27, bend: chain([0, NECK, 0]), parts: helmet, pose: turnHead(1.1, 0.12, 0.12) },
  temple: { name: 'gardien', tall: 0.47, wide: 0.15, eye: 0.28, bend: chain([0, STONE - 0.008, 0]), parts: idol, pose: turnHead(1.2, 0.001) },
  papier: {
    name: 'renard', tall: 0.56, wide: 0.17, scale: 0.56, eye: 0.42, bend: foxBend, parts: (herd) => [{ name: 'plié', geometry: foxGeometry(), material: foxSkin(herd) }],
    pose(a, b, { t, yaw, rise, awake }) {
      a.set(clamp(yaw, -1.05, 1.05) * awake, lerp(0.3, clamp(-rise * 0.8, -0.45, 0.45), awake), t * (0.9 + 0.5 * awake), 0);
    },
  },
  neon: { name: 'caméra', tall: 0.33, wide: 0.15, eye: HEAD, bend: chain([0, HEAD, 0]), parts: camera, pose: turnHead(1.5, 0.5, 0.15) },
};
