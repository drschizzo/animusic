// Morphos bleus : quatre ailes tendues sur leurs nervures, le dessus d'un bleu de métal qui vire avec l'angle, le dessous brun
// à ocelles. Posés, ils ouvrent et referment lentement les ailes ; surpris, ils partent en zigzag, éclairs bleus et bruns.

import * as THREE from 'three';
import { attribute, cos, faceDirection, float, floor, fract, fwidth, max, mix, normalView, positionGeometry, positionViewDirection, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { clamp, lerp, smoothstep as ease } from '../../core/util.js';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
import { tube } from '../places/kit.js';
import { assemble, mirrored, profile, rigged, sheet } from './herd.js';

const TAU = Math.PI * 2;
const SPAN = 0.155; // (m) une aile : l'unité du modèle
const FOOT = 0.115; // hauteur du corps au-dessus de ses pattes, en ailes
const ROOT = { fore: [0.035, 0.045], hind: [0.03, -0.06] };
// Contours (x vers le bout, z vers la tête), du bord d'attaque au bord interne.
const FORE = [[0.12, 0.16], [0.3, 0.32], [0.55, 0.47], [0.8, 0.56], [0.97, 0.55], [1, 0.45], [0.95, 0.28], [0.89, 0.12], [0.82, -0.02], [0.72, -0.13], [0.5, -0.12], [0.22, -0.06], [0.05, -0.02]];
const HIND = [[0.12, 0.05], [0.42, 0.07], [0.66, 0.0], [0.78, -0.14], [0.8, -0.3], [0.75, -0.46], [0.64, -0.6], [0.5, -0.69], [0.35, -0.73], [0.2, -0.68], [0.1, -0.5], [0.05, -0.28]];
const VEINS = { fore: 10, hind: 9 };

const outline = (pts) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
const curves = { fore: outline(FORE), hind: outline(HIND) };
const wingAt = (name, u, q) => {
  const [rx, rz] = ROOT[name];
  const c = curves[name].getPoint(u);
  // Bord festonné, d'une nervure à l'autre.
  const s = q * (1 - 0.014 * (1 + Math.cos(u * VEINS[name] * TAU + Math.PI)) * smooth3(0.3, 0.45, u));
  return [rx + (c.x - rx) * s, rz + (c.z - rz) * s];
};
const smooth3 = (a, b, x) => ease(clamp((x - a) / (b - a), 0, 1));

// Gréement : [pièce, u, q, côté] ; 0 corps, 1 aile avant, 2 aile arrière, 3 pattes, 4 antennes, 5 œil.
export function morphoGeometry() {
  const wing = (name, part) =>
    sheet(42, 14, (u, q) => {
      const [x, z] = wingAt(name, u, q);
      // Gaufrée par ses nervures, un peu bombée.
      const y = 0.035 * q * (1 - q) + 0.006 * q * Math.cos(u * VEINS[name] * TAU) + (part === 2 ? -0.008 : 0.004);
      return { p: [x, y, z], rig: [part, u, q, 1] };
    });
  const thick = profile([[0, 0.012], [0.05, 0.04], [0.11, 0.043], [0.15, 0.03], [0.2, 0.05], [0.32, 0.064], [0.43, 0.052], [0.48, 0.035], [0.58, 0.043], [0.78, 0.034], [0.94, 0.018], [1, 0.004]]);
  const body = sheet(46, 18, (s, j) => {
    const a = j * TAU - Math.PI / 2;
    // Anneaux de l'abdomen.
    const ring = s > 0.5 ? 1 + 0.06 * Math.abs(Math.sin((s - 0.5) * 7 * TAU)) : 1;
    const r = thick(s) * ring;
    return { p: [r * Math.cos(a) * 0.94, r * Math.sin(a) + 0.01 - 0.06 * Math.max(0, s - 0.45) ** 1.5, 0.21 - 0.68 * s], rig: [0, s, Math.sin(a), 0] };
  }, { closed: true });
  const list = [body];
  const pair = (g) => list.push(g, mirrored(g, 3));
  pair(wing('fore', 1));
  pair(wing('hind', 2));
  pair(rigged(new THREE.SphereGeometry(0.024, 16, 12).scale(0.8, 1, 1).translate(0.031, 0.018, 0.162), [5, 0, 0, 1]));
  const antenna = tube([[0.012, 0.04, 0.18], [0.09, 0.14, 0.36], [0.18, 0.19, 0.56]], (s) => 0.0042 + 0.009 * smooth3(0.86, 0.95, s), { segments: 22, sides: 6 });
  pair(rigged(antenna, (x, y, z) => [4, (z - 0.18) / 0.38, 0, 1]));
  // Quatre pattes visibles, à genou et tarse ; la paire avant, atrophiée, se perd dans la fourrure.
  for (const [z, reach, fore] of [[0.05, 0.13, 0.07], [-0.03, 0.14, -0.09]]) {
    const leg = tube([[0.02, -0.03, z], [reach * 0.75, -0.005, z + fore * 0.5], [reach, -0.075, z + fore], [reach * 1.12, -FOOT + 0.004, z + fore * 1.3], [reach * 1.35, -FOOT + 0.004, z + fore * 1.8]], (s) => 0.0062 * (1 - 0.55 * s), { segments: 20, sides: 6 });
    pair(rigged(leg, [3, 0, 0, 1]));
  }
  return assemble(list);
}

/** a : aile avant, aile arrière (rad, 0 à plat), souplesse, pattes repliées 0..1 ; b : antennes, teinte, abdomen, tirage. */
export function flutter(p, n, a, b) {
  const rig = attribute('rig', 'vec4');
  const isWing = step(0.5, rig.x).mul(step(rig.x, 2.5));
  const angle = mix(a.x, a.y, step(1.5, rig.x)).sub(a.z.mul(rig.z.mul(rig.z))).mul(isWing);
  const [s, c] = [sin(angle).mul(rig.w).toVar(), cos(angle).toVar()];
  const hx = rig.w.mul(0.03).mul(isWing);
  const x = p.x.sub(hx);
  let q = vec3(hx.add(x.mul(c).sub(p.y.mul(s))), p.y.mul(c).add(x.mul(s)), p.z);
  const m = vec3(n.x.mul(c).sub(n.y.mul(s)), n.y.mul(c).add(n.x.mul(s)), n.z);
  // En vol, les pattes se rangent sous le corps.
  const leg = step(2.5, rig.x).mul(step(rig.x, 3.5)).mul(a.w);
  q = mix(q, vec3(q.x.mul(0.3), q.y.mul(0.35).sub(0.03), q.z.mul(0.8).sub(0.05)), leg);
  const feel = step(3.5, rig.x).mul(step(rig.x, 4.5)).mul(rig.y.mul(rig.y));
  q = q.add(vec3(0, feel.mul(b.x).mul(0.08), 0));
  const tail = step(rig.x, 0.5).mul(smoothstep(0.45, 1, rig.y));
  q = q.add(vec3(0, tail.mul(tail).mul(b.z).mul(0.09), 0));
  return { p: q, n: m };
}

const EYES = [['fore', 0.52, 0.74, 0.044], ['fore', 0.64, 0.72, 0.052], ['fore', 0.45, 0.78, 0.03], ['hind', 0.34, 0.68, 0.062], ['hind', 0.5, 0.68, 0.046], ['hind', 0.61, 0.7, 0.052], ['hind', 0.72, 0.7, 0.036]];

function wingSkin(herd) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.5, metalness: 0, side: THREE.DoubleSide });
  return wear(m, `life:morpho|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vMorphoRig');
    const at = positionGeometry.toVarying('vMorphoAt');
    const one = herd.trait(3);
    const wing = step(0.5, rig.x).mul(step(rig.x, 2.5)).toVar();
    const hind = step(1.5, rig.x).mul(wing).toVar();
    const flat = vec2(at.x.abs(), at.z).toVar();
    // Le dessus est la face dont la normale montait au repos ; le côté gauche est un miroir.
    const over = step(0, faceDirection.mul(OVER)).toVar();
    const n = mix(float(VEINS.fore), float(VEINS.hind), hind);
    const row = rig.y.mul(n).toVar();
    const [u, q] = [rig.y, rig.z];
    // Nervures : elles partent de la cellule, close vers le milieu de l'aile.
    const px = fwidth(row).toVar();
    const rib = fract(row).sub(0.5).abs().oneMinus().sub(0.5).abs();
    const cell = smoothstep(0.02, 0.006, q.sub(mix(float(0.5), float(0.44), hind)).add(sin(u.mul(9)).mul(0.025)).abs()).mul(smoothstep(0.18, 0.24, u)).mul(smoothstep(0.86, 0.8, u));
    const vein = max(smoothstep(px.mul(0.8).add(0.035), px.mul(0.3).add(0.01), rib.div(q.max(0.2)).mul(0.8)).mul(smoothstep(0.42, 0.5, q)), cell).toVar();
    // Écailles : rangs fins en travers de l'aile, chacune son éclat.
    const grid = flat.mul(vec2(170, 170)).toVar();
    const id = floor(vec2(grid.x.add(floor(grid.y).mul(0.5)), grid.y));
    const luck = fract(sin(id.x.mul(127.1).add(id.y.mul(311.7))).mul(43758.5)).toVar();
    const fine = smoothstep(1.2, 0.35, max(fwidth(grid.x), fwidth(grid.y))).toVar();
    // Dessus : bleu de structure. Il vient du relief des écailles, pas d'un pigment : de face, azur ; en biais, il vire à
    // l'outremer puis au violet, et s'éteint.
    const facing = positionViewDirection.dot(normalView).abs().clamp(0, 1).toVar();
    const blue = mix(mix(vec3(0.05, 0.015, 0.42), vec3(0.006, 0.1, 0.92), smoothstep(0.08, 0.5, facing)), vec3(0.02, 0.36, 1), smoothstep(0.5, 1, facing)).mul(luck.sub(0.5).mul(0.5).mul(fine).add(1)).mul(one.y.mul(0.25).add(0.88));
    const wide = mix(mix(float(0.84), float(0.66), smoothstep(0.55, 0.3, u)), float(0.86), hind);
    const rim = smoothstep(wide.sub(0.05), wide.add(0.03), q.add(luck.sub(0.5).mul(0.05).mul(fine)).add(rib.mul(-0.05))).toVar();
    const costa = smoothstep(0.17, 0.1, u).mul(hind.oneMinus());
    const root = smoothstep(0.2, 0.06, q).mul(0.7);
    const black = max(max(rim, costa), max(vein.mul(0.6), root)).clamp(0, 1).toVar();
    const inner = smoothstep(0.2, 0.08, u.oneMinus()).mul(hind); // (bord interne gris, contre l'abdomen)
    const spot = vec2(fract(row.add(0.5)).sub(0.5), q.sub(0.93).mul(4)).length();
    const pearl = smoothstep(0.14, 0.09, spot).mul(smoothstep(0.24, 0.3, u)).mul(smoothstep(0.8, 0.72, u));
    const top = mix(mix(mix(blue, vec3(0.006, 0.006, 0.009), black), vec3(0.09, 0.08, 0.085), inner), vec3(0.75, 0.78, 0.8), pearl);
    // Dessous : bruns, filets crème ondulés, ocelles cerclés d'or.
    const wave = q.add(sin(row.mul(TAU)).mul(0.012));
    const band = smoothstep(0.022, 0.012, wave.sub(0.9).abs()).add(smoothstep(0.012, 0.005, wave.sub(0.955).abs())).add(smoothstep(0.02, 0.01, wave.sub(0.36).abs()).mul(0.8)).add(smoothstep(0.03, 0.012, wave.sub(0.55).abs()).mul(0.45)).clamp(0, 1);
    let under = mix(mix(vec3(0.075, 0.038, 0.018), vec3(0.16, 0.088, 0.04), q.mul(luck.mul(0.3).mul(fine).add(0.7))), vec3(0.42, 0.33, 0.2), band.mul(0.8)).mul(vein.mul(0.45).oneMinus());
    for (const [name, eu, eq, r] of EYES) {
      const [ex, ez] = wingAt(name, eu, eq);
      const d = flat.sub(vec2(ex, ez)).length().div(r);
      const here = name === 'hind' ? hind : hind.oneMinus();
      const ring = mix(mix(mix(vec3(0.6, 0.62, 0.68), vec3(0.008), smoothstep(0.12, 0.2, d)), vec3(0.12, 0.03, 0.012), smoothstep(0.34, 0.42, d)), mix(vec3(0.62, 0.4, 0.07), vec3(0.02, 0.012, 0.008), smoothstep(0.8, 0.88, d)), smoothstep(0.6, 0.68, d));
      under = mix(under, ring, smoothstep(1, 0.95, d).mul(here));
    }
    const wingColor = mix(under, top, over);
    // Corps : fourrure brune, reflets fauves ; pattes et antennes noires, massue rousse ; œil facetté.
    const fur = fract(sin(floor(at.x.mul(330)).mul(91.7).add(floor(at.z.mul(70)).mul(47.3)).add(floor(at.y.mul(330)).mul(13.1))).mul(43758.5));
    const coat = mix(vec3(0.02, 0.013, 0.01), vec3(0.09, 0.052, 0.03), fur.mul(0.45).add(0.1).add(at.y.mul(3))).max(0.004);
    const thin = step(2.5, rig.x).toVar();
    const club = step(3.5, rig.x).mul(step(rig.x, 4.5)).mul(smoothstep(0.86, 0.95, rig.y));
    const eye = step(4.5, rig.x);
    const bodyColor = mix(mix(coat, vec3(0.018, 0.013, 0.011), thin), mix(vec3(0.2, 0.07, 0.02), vec3(0.05, 0.022, 0.012), eye), max(club, eye));
    const color = mix(bodyColor, wingColor, wing).toVar();
    const shine = over.mul(black.oneMinus()).mul(inner.oneMinus()).mul(wing).toVar();
    return {
      color,
      metal: shine.mul(0.55),
      rough: mix(mix(float(0.85), float(0.22), eye), mix(float(0.8), luck.mul(0.16).add(0.36), shine), wing),
      normal: nodes.embossed(vein.mul(smoothstep(0.12, 0.03, px)).mul(0.0003).add(luck.mul(fine).mul(0.00012)).mul(wing).add(fur.mul(wing.oneMinus()).mul(thin.oneMinus()).mul(smoothstep(0.004, 0.001, fwidth(at.z))).mul(0.0004))),
      // Le jour traverse l'aile ; le bleu garde un éclat propre, comme s'il gardait la lumière.
      glow: color.mul(mix(float(0.05), mix(float(0.2), float(0.34), shine), wing)),
    };
  });
}
/** Sens de la face du dessus (l'ordre des sommets de `sheet`). */
const OVER = 1;

const way = new THREE.Vector3();
const up = new THREE.Vector3();

export const MORPHO = {
  count: 38,
  seed: 41,
  bend: flutter,
  options: { tour: [3.2, 6.4], hop: [2.2, 4.4], idle: [5, 15], out: [0.5, 1.2], up: [0.5, 1.7], body: 0.15, each: 7 },
  bond: 'wave',
  room: 0.1, // (m) air libre autour des ailes, quand il est posé
  dress: (herd) => herd.part(morphoGeometry(), wingSkin(herd), { name: 'morphos' }),
  pose(herd, one, i, s, { bond, clock, dt, heard, perch }) {
    const { r } = one;
    const { air } = s;
    // Vol papillonnant : il tressaute à chaque coup d'aile et ne va jamais droit.
    const rate = s.scared && s.since < 1 ? 10.5 : 7.4 + 1.6 * r[0];
    one.beat = ((one.beat ?? r[1]) + rate * dt * (0.15 + 0.85 * air)) % 1000;
    const ph = one.beat * TAU;
    const glide = air * ease(clamp(Math.sin(clock * 1.7 + r[2] * TAU) * 2 - 0.9, 0, 1)) * (s.scared && s.since < 1 ? 0 : 1);
    const stroke = 0.28 + (1 - glide) * 0.95 * Math.sin(ph);
    const zig = air * 0.075;
    const x = s.x + zig * Math.sin(clock * 6.1 + r[3] * TAU) + zig * 0.6 * Math.sin(clock * 10.7 + r[4] * TAU);
    const y = s.y + zig * Math.sin(clock * 7.3 + r[5] * TAU) - air * 0.022 * Math.sin(ph);
    const z = s.z + zig * 0.7 * Math.sin(clock * 5.3 + r[6] * TAU);
    // Posé : les ailes dressées, brunes ; de loin en loin elles s'ouvrent, et c'est un éclair bleu ; la battue du morceau les fait frémir ; juste avant l'envol, elles s'écartent.
    const slow = 0.5 + 0.5 * Math.sin(clock * (0.55 + 0.5 * r[0]) + r[1] * TAU);
    // (La dernière note : toutes les ailes s'ouvrent ensemble, et ne bougent plus.)
    const open = lerp(Math.max(ease(clamp(slow * 3.4 - 2.35, 0, 1)), 0.4 * (heard.stir?.beat ?? 0), bond.call), 1, heard.hush ?? 0);
    const still = lerp(1.38, 0.16 + 0.25 * r[2], open);
    const wing = lerp(still, stroke, air);
    const { out } = perch[s.perch];
    const rest = Math.atan2(out[0], out[1]) + (r[7] < 0.5 ? -1 : 1) * (0.5 + 1.1 * r[4]);
    const speed = Math.hypot(s.vx, s.vz);
    const want = air > 0.25 && speed > 0.05 ? Math.atan2(s.vx, s.vz) + 0.5 * Math.sin(clock * 5 + r[2] * 9) : rest;
    one.yaw ??= want;
    one.yaw += Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw)) * (dt ? 1 - Math.exp(-dt * 7) : 1);
    const pitch = lerp(0.12 + 0.2 * r[5], 0.38, air);
    way.set(Math.sin(one.yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(one.yaw) * Math.cos(pitch));
    const size = SPAN * (0.86 + 0.28 * r[3]);
    // (Les pattes touchent le bois : le corps est à leur hauteur, cambré.)
    herd.place(i, x, y + size * FOOT * 1.04, z, size, way, air * 0.25 * Math.sin(clock * 3.1 + r[0] * 9), up.set(0, 1, 0));
    herd.a(i).set(wing, lerp(still - 0.03, wing * 0.86 - 0.05, air), air * 0.45 * Math.cos(ph) * (1 - glide), air);
    herd.b(i).set(Math.sin(clock * 2.3 + r[6] * 9) * 0.5, r[2], Math.sin(clock * 0.9 + r[1] * 9) * 0.4 + 0.2, r[4]);
  },
};
