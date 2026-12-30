// Le temple perdu : une cour dallée au pied d'une pyramide que la forêt démolit. Murs de blocs gravés,
// portail au disque d'or, piliers aux visages, troncs aux grands contreforts, lianes, fougères ; dans
// la brume verte passent des rayons, du pollen, des feuilles et quelques papillons.

import * as THREE from 'three';
import { dFdx, dFdy, dot, float, floor, fract, fwidth, max, mix, positionViewDirection, positionWorld, pow, sin, smoothstep, texture, vec2, vec3, vec4, vertexColor, normalWorldGeometry } from 'three/tsl';
import { mat } from '../../render/materials.js';
import { concrete, leaves } from '../../render/bakery.js';
import { ashlar, bark as barkMap, lay, litter, moss, onGround } from '../../render/reliefs.js';
import { carvedStone, cavity, wear } from '../../render/skins.js';
import { nodes } from '../../render/gpu.js';
import { Place, boulder, carried, dice, flock, fuse, limp, noise, paint, shafts, shower, smooth, sway, terrain, time, tube } from './kit.js';

const { bumped, embossed } = nodes;

/** Sol vivant du sous-bois : mousse en coussins et feuilles mortes, là où elles s'amassent. `mask` : part de mousse. */
const forest = (mask, drift) => {
  const m = onGround(moss(), { scale: 1.5 });
  const l = onGround(litter(), { scale: 1.1, turn: true });
  const leaf = smoothstep(0.5, 0.56, drift.add(l.h.sub(0.4).mul(0.35))).toVar();
  const green = mix(mix(vec3(0.01, 0.018, 0.004), vec3(0.05, 0.088, 0.012), m.b), vec3(0.17, 0.235, 0.032), m.a.mul(m.a));
  const dry = mix(mix(vec3(0.13, 0.055, 0.016), vec3(0.3, 0.17, 0.05), l.c), vec3(0.1, 0.075, 0.035), smoothstep(0.7, 0.9, l.c)).mul(l.a.mul(1.1).add(0.25));
  const soil = mix(vec3(0.014, 0.009, 0.005), vec3(0.06, 0.04, 0.022), l.a);
  const dead = mix(soil, dry, l.b);
  return {
    color: mix(green.mul(cavity(m.ao, 0.75)), dead.mul(cavity(l.ao, 0.8)), leaf),
    dh: mix(m.dh, l.dh, leaf),
    ao: mix(m.ao, l.ao, leaf),
    rough: mix(float(1), float(0.62), leaf.mul(l.b)),
    on: max(mask, leaf.mul(smoothstep(0.48, 0.6, drift))).toVar(),
  };
};

/** Dalles disjointes, usées au milieu, ébréchées au bord ; mousse dans les joints, feuilles par plaques. */
function flagstones() {
  return wear(nodes.standard({ color: 0xffffff, roughness: 0.92, metalness: 0 }), 'place:flags', () => {
    const p = positionWorld.xz;
    const mid = texture(concrete(), p.div(4.3).add(0.17)).toVar();
    const broad = texture(concrete(), p.div(15.7).add(0.4)).toVar();
    const a = onGround(ashlar(), { scale: 0.85 });
    const b = onGround(ashlar(), { scale: 2.3, turn: true, shift: 0.3 });
    const q = p.div(vec2(1.7, 1.2)).add(mid.rb.sub(0.5).mul(0.09));
    const row = floor(q.y);
    const s = vec2(q.x.add(fract(row.mul(0.5)).mul(0.92)), q.y).toVar();
    const cell = floor(s).toVar();
    const h = (k) => fract(sin(dot(cell, vec2(127.1, 311.7)).add(k)).mul(43758.5453));
    const f = fract(s).sub(0.5).toVar();
    const px = max(fwidth(s.x), fwidth(s.y));
    const gap = float(0.5).sub(max(f.x.abs(), f.y.abs())).add(a.h.sub(0.5).mul(0.035)).toVar();
    const joint = smoothstep(px.mul(0.6).add(0.05), 0.018, gap).toVar();
    const lip = smoothstep(0.13, 0.03, gap);
    const stone = mix(vec3(0.17, 0.165, 0.145), vec3(0.4, 0.335, 0.215), a.a.mul(0.75).add(b.a.mul(0.35))).mul(h(0).mul(0.42).add(0.72)).mul(a.b.mul(-0.5).add(1)).mul(smoothstep(0.5, 0.75, mid.r.mul(0.6).add(b.c.mul(0.4))).mul(-0.4).add(1)).mul(lip.mul(0.14).add(1));
    const damp = joint.mul(0.75).add(smoothstep(0.52, 0.66, broad.a.mul(0.6).add(mid.r.mul(0.45)))).toVar();
    const g = forest(smoothstep(0.42, 0.55, damp), broad.r.mul(0.55).add(mid.a.mul(0.35)).add(joint.mul(0.09)));
    // (Chaque dalle s'est affaissée à sa façon.)
    const seat = f.x.mul(h(3).sub(0.5)).add(f.y.mul(h(7).sub(0.5))).mul(0.035).sub(joint.mul(0.02));
    const ao = a.ao.mul(joint.mul(-0.6).add(1));
    // Il a plu : l'eau reste dans les dalles affaissées et les joints, le grès mouillé s'assombrit autour.
    const low = broad.r.mul(0.5).add(mid.b.mul(0.3)).add(h(5).mul(0.2)).add(joint.mul(0.12)).sub(a.h.sub(0.5).mul(0.14)).toVar();
    const wet = smoothstep(0.4, 0.54, low).mul(g.on.oneMinus()).toVar();
    const pool = smoothstep(0.555, 0.585, low).mul(g.on.oneMinus()).toVar();
    return {
      color: mix(stone.mul(cavity(ao, 0.7)), g.color, g.on).mul(wet.mul(-0.5).add(1)).mul(pool.mul(-0.35).add(1)).mul(nodes.seated(p, broad.a)),
      rough: mix(mix(a.b.mul(0.1).add(0.8), g.rough, g.on).sub(wet.mul(0.34)), float(0.04), pool),
      normal: mix(bumped(mix(a.dh.add(b.dh.mul(0.8)), g.dh, g.on), embossed(seat)), bumped(vec2(0)), pool.mul(0.96)).normalize(),
      ao: mix(mix(ao, g.ao, g.on), float(1), pool.mul(0.6)),
    };
  });
}

/** Sous-bois : terre, mousse et feuilles mortes, sans rien de taillé. */
function undergrowth() {
  return wear(nodes.standard({ color: 0xffffff, roughness: 1, metalness: 0 }), 'place:undergrowth', () => {
    const p = positionWorld.xz;
    const near = texture(concrete(), p.div(2.9)).toVar();
    const broad = texture(concrete(), p.div(9.1).add(0.3)).toVar();
    const g = forest(float(1), broad.a.mul(0.6).add(near.a.mul(0.42)));
    return { color: g.color.mul(broad.r.mul(0.5).add(0.7)), rough: g.rough, dh: g.dh, ao: g.ao };
  });
}

/** Écorce : plaques et crevasses le long du tronc, lichen pâle, mousse au nord et au pied. */
function bark() {
  return wear(nodes.standard({ color: 0xffffff, roughness: 0.95, metalness: 0 }), 'place:bark', () => {
    const p = positionWorld;
    const round = vec2(p.x.add(p.z.mul(0.8)), p.y).toVar();
    const [gx, gy] = [dFdx(round), dFdy(round)];
    const a = lay(barkMap(), round, gx, gy, { scale: 0.9 });
    const m = lay(moss(), round, gx, gy, { scale: 1.6 });
    const mid = texture(concrete(), vec2(round.x.div(3.3), p.y.div(3.1))).toVar();
    const damp = mid.a.add(normalWorldGeometry.y.mul(0.5)).add(smoothstep(7, 0, p.y).mul(0.16)).add(m.b.sub(0.5).mul(0.3)).add(a.h.sub(0.5).mul(0.12));
    const on = smoothstep(0.54, 0.62, damp).toVar();
    const wood = mix(vec3(0.045, 0.028, 0.016), vec3(0.24, 0.175, 0.115), a.a).mul(a.b.mul(-0.75).add(1));
    const green = mix(mix(vec3(0.01, 0.018, 0.004), vec3(0.05, 0.085, 0.012), m.b), vec3(0.16, 0.22, 0.032), m.a.mul(m.a));
    return {
      color: mix(mix(wood, vec3(0.27, 0.3, 0.22), a.c.mul(0.5)).mul(cavity(a.ao, 0.7)), green.mul(cavity(m.ao, 0.7)), on),
      rough: float(0.95),
      dh: mix(a.dh, m.dh.add(a.dh.mul(0.5)), on),
      ao: a.ao.mul(mix(float(1), m.ao, on)),
    };
  });
}

/** Feuillage : la couleur du sommet ; à contre-jour, la lumière passe au travers. */
function foliage(day, sun, gain = 1) {
  const m = nodes.physical({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
  const c = vertexColor().rgb.mul(vec3(0.74, 0.82, 0.6));
  // Nervure pâle, limbe qui fonce vers le bord et jaunit par places : lues dans la teinte des sommets et dans le monde.
  const age = texture(leaves(), positionWorld.xz.mul(0.13).add(positionWorld.y.mul(0.07))).r;
  const flesh = c.mul(mix(vec3(0.72, 0.8, 0.7), vec3(1.18, 1.02, 0.72), smoothstep(0.3, 0.7, age)));
  const through = pow(dot(positionViewDirection.negate(), nodes.viewDirection(sun)).mul(0.5).add(0.5), 2);
  m.colorNode = flesh;
  m.vertexColors = false;
  m.emissiveNode = flesh.mul(vec3(1.05, 1.05, 0.5)).mul(through.mul(0.36).add(0.05)).mul(day).mul(gain);
  return m;
}

/** Une feuille : pointue, pliée sur sa nervure, qui retombe. Elle part de l'origine vers +z. */
function leaf(len, wide, droop, hex, { segments = 6, rise = 0.6 } = {}) {
  const pos = [];
  const col = [];
  const c = new THREE.Color(hex);
  const at = (t, s) => {
    const w = wide * Math.sin(Math.PI * Math.min(1, t ** 0.75)) ** 0.8;
    return [s * w, len * (rise * t - droop * t * t) + Math.abs(s) * w * 0.35, len * t * (1 - 0.15 * droop * t)];
  };
  for (let i = 0; i < segments; i++)
    for (const s of [-1, 1]) {
      const [a, b] = [i / segments, (i + 1) / segments];
      const q = [at(a, 0), at(a, s), at(b, s), at(b, 0)];
      for (const k of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) pos.push(...q[k]);
      // (Ordre des sommets : 0 et 3 sur la nervure, 1 et 2 au bord.)
      for (const k of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
        const rib = k === 0 || k === 3;
        const shade = (0.72 + 0.34 * a) * (rib ? 1.28 : 0.74 + 0.16 * (i % 2));
        col.push(c.r * shade * (rib ? 1.12 : 1), c.g * shade, c.b * shade * (rib ? 1.2 : 0.9));
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Plante à grandes feuilles ; fougère (chaque fronde porte ses folioles). */
const broadleaf = (d, n, hexes) => fuse(Array.from({ length: n }, (_, i) => leaf(d.range(0.9, 1.5), d.range(0.16, 0.26), d.range(0.5, 0.9), d.pick(hexes), { rise: d.range(0.8, 1.5) }).rotateY(i * 2.4)));
function fern(d, n) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const frond = [];
    const [L, drop] = [d.range(1.1, 1.6), d.range(0.7, 1)];
    for (let k = 1; k < 15; k++) {
      const t = k / 15;
      const [y, z] = [L * (1.1 * t - drop * t * t), L * t * (1 - 0.2 * t)];
      for (const s of [-1, 1]) frond.push(leaf(0.34 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.15)), 0.035, 0.4, k % 2 ? 0x4c7a24 : 0x5c8c2c, { segments: 2, rise: 0.15 }).rotateY(s * 1.15).translate(0, y, z));
    }
    list.push(fuse(frond).rotateY((i / n) * 6.283 + d.range(-0.2, 0.2)));
  }
  return fuse(list);
}

/** Bloc de pierre un peu usé, un peu déplacé. */
function block(d, w, h, deep, x, y, z, loose = 1) {
  const g = new THREE.BoxGeometry(w - 0.03, h - 0.03, deep, 2, 1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + 0.03 * (noise(p.getX(i) + x, p.getY(i) + y, i % 3) - 0.5), p.getY(i) + 0.03 * (noise(p.getY(i) * 3 + x, y) - 0.5), p.getZ(i));
  return g.rotateY(d.range(-0.02, 0.02) * loose).rotateZ(d.range(-0.008, 0.008) * loose).translate(x, y + h / 2, z + d.range(-0.09, 0.09) * loose);
}

/** Pilier de visages empilés : arcades, yeux ronds, nez, bouche ouverte, coiffe. */
function totem(d, n) {
  const all = [];
  const s = 1.7;
  let level = 0;
  for (let k = 0; k < n; k++) {
    const list = [];
    // Aucun visage ne revient : regard, nez, bouche, coiffe, et ce que le temps a emporté.
    const [wide, eye, brow, nose, mouth, hat, turn] = [d.range(0.2, 0.26), d.range(0.09, 0.14), d.range(-0.25, 0.5), d.range(0.8, 1.25), d.range(0.7, 1.2), d.range(0.12, 0.22), d.range(-0.05, 0.05)];
    const [lost, square, teeth] = [d.next() < 0.3 ? d.sign() : 0, d.next() < 0.4, d.next() < 0.65];
    const add = (...gs) => list.push(...gs.map((g) => g.rotateY(turn)));
    // Le visage est taillé dans le bloc, et non collé dessus : une seule peau de pierre, creusée et bombée.
    const bump = (x, w) => Math.exp(-((x / w) ** 2));
    const relief = (u, v) => {
      const x = Math.abs(u);
      const [ex, ey] = [x - wide, v - 0.1];
      const e = square ? Math.max(Math.abs(ex), Math.abs(ey) * 1.25) : Math.hypot(ex, ey * 1.2);
      let h = 0.035 * bump(x - 0.24, 0.13) * bump(v + 0.1, 0.13); // pommettes
      h -= 0.075 * smooth(eye * 1.75, eye * 1.15, e); // orbite
      h += 0.075 * Math.sqrt(Math.max(0, 1 - (e / (eye * 1.05)) ** 2)) - 0.022 * smooth(eye * 0.42, eye * 0.3, e); // globe, pupille percée
      h += 0.062 * bump(v - 0.255 + brow * (x - 0.2) * 0.35, 0.036) * smooth(0.46, 0.4, x); // arcade
      const run = smooth(0.24, -0.07, v); // le nez s'élargit et avance en descendant
      const side = 0.035 + 0.075 * nose * run;
      h += (0.045 + 0.115 * nose * run) * smooth(side, side * 0.55, x) * smooth(-0.105, -0.07, v) * smooth(0.27, 0.2, v);
      const m = Math.hypot(x / (0.27 * mouth), (v + 0.27) / 0.115);
      h += 0.06 * bump(m - 1, 0.22) - 0.095 * smooth(0.92, 0.72, m); // lèvres, bouche ouverte
      if (teeth) h += 0.075 * smooth(0.8, 0.7, m) * smooth(-0.255, -0.24, v) * smooth(0.5, 0.36, Math.abs((((u / 0.075) % 1) + 1.5) % 1 - 0.5));
      const band = smooth(0.5 - hat - 0.015, 0.5 - hat + 0.015, v); // coiffe : un bandeau et sa grecque
      const key = Math.max(Math.abs((((u / 0.17) % 1) + 1.5) % 1 - 0.5) * 2, Math.abs((v - 0.5 + hat / 2) / hat) * 2);
      h = h * (1 - band) + band * (0.06 - 0.03 * smooth(0.45, 0.55, key) * smooth(0.82, 0.72, key));
      return h * smooth(0.5, 0.45, x);
    };
    const stone = new THREE.BoxGeometry(1, 1, 1, 44, 44, 8);
    for (let i = 0, q = stone.attributes.position; i < q.count; i++) {
      const [u, v, w] = [q.getX(i), q.getY(i), q.getZ(i)];
      // Arêtes mangées : le bloc est un cube aux angles ronds.
      const near = [u, v, w].map((c) => Math.sign(c) * Math.max(0, Math.abs(c) - 0.44));
      const far = Math.hypot(...near);
      const pull = far > 0.06 ? 0.06 / far : 1;
      const at_ = [u, v, w].map((c, a) => c - near[a] + near[a] * pull);
      if (w > 0.499) at_[2] += relief(u, v);
      q.setXYZ(i, at_[0] * s, (at_[1] + 0.5) * s, at_[2] * s * 0.95);
    }
    add(stone);
    for (const x of [-1, 1]) if (x !== lost) add(new THREE.CylinderGeometry(s * 0.13, s * 0.14, s * 0.14, 24, 2).rotateZ(Math.PI / 2).translate(x * s * 0.55, s * 0.44, s * 0.06), new THREE.TorusGeometry(s * 0.085, s * 0.022, 8, 24).rotateY(Math.PI / 2).translate(x * s * 0.62, s * 0.44, s * 0.06)); // tambours d'oreille
    // Chaque tambour a été taillé puis remonté à part : ni la même hauteur, ni la même largeur, ni d'aplomb. La
    // pluie a mangé les arêtes, et l'un ou l'autre a perdu un coin.
    const g = fuse(list);
    const [high, broad, yaw] = [d.range(0.72, 1.28), d.range(0.86, 1.1), d.range(-0.16, 0.16)];
    const [dx, dz, seed] = [d.range(-0.07, 0.07), d.range(-0.07, 0.07), d.range(0, 50)];
    const chip = d.next() < 0.45 ? d.sign() : 0;
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = [p.getX(i), p.getY(i), p.getZ(i)];
      const worn = v.map((c, j) => 0.12 * (noise(v[0] * 1.9 + seed, v[1] * 1.9 + j * 7, v[2] * 1.9) - 0.5));
      const corner = chip ? Math.max(0, (chip * v[0] + v[1] - s * 0.5 + v[2] * 0.6) / s - 0.95) : 0;
      p.setXYZ(i, v[0] + worn[0] - chip * corner * s * 0.8, v[1] * high + worn[1] * (v[1] > 0.05 && v[1] < s - 0.05 ? 1 : 0) - corner * s * 0.7, v[2] + worn[2] - corner * s * 0.4);
    }
    all.push(g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(broad, 1, broad)).setPosition(dx, level, dz)));
    level += s * high;
  }
  return fuse(all);
}

export class Temple extends Place {
  constructor() {
    super('temple');
    this.floor = flagstones();
  }

  build({ film, wallR, rose }) {
    const d = dice(53);
    const { span, front, tall } = this;
    const { day, sun, accent, night } = this.u;
    // --- La voûte des arbres : brume dorée à l'horizon, ciel aperçu par les trouées.
    this.sky((dir) => {
      const up = dir.y.clamp(-0.1, 1);
      const p = dir.xz.div(up.add(0.35));
      const holes = texture(leaves(), p.mul(0.21).add(time.mul(0.0006))).r.mul(texture(leaves(), p.mul(0.47).add(0.3)).r);
      const toSun = pow(dot(dir, sun).clamp(0, 1), 5);
      const mist = mix(vec3(0.13, 0.18, 0.075), vec3(0.42, 0.36, 0.13), toSun);
      const canopy = vec3(0.03, 0.065, 0.014).add(vec3(1, 0.96, 0.62).mul(holes).mul(toSun.mul(3).add(0.8)));
      // L'horizon n'est pas un voile uni : trois rideaux de feuillage s'y devinent, plus pâles de l'un à l'autre.
      const az = dir.x.atan(dir.z);
      const veil = (k, o) => smoothstep(0.32, 0.62, texture(leaves(), vec2(az.mul(k), dir.y.mul(k * 0.55)).add(o)).r);
      const depths = veil(2.7, 0.1).mul(0.36).add(veil(6.1, 0.47).mul(0.4)).add(veil(14, 0.73).mul(0.3)).add(0.16);
      // Entre les rideaux, le jour passe par des trous nets : c'est lui, derrière, qui découpe les feuilles et les fûts.
      const hole = (k, o) => texture(leaves(), vec2(az.mul(k), dir.y.mul(k * 0.9)).add(o)).r;
      const gaps = smoothstep(0.45, 0.8, hole(4.3, 0.21)).mul(smoothstep(0.35, 0.8, hole(13, 0.6))).mul(smoothstep(0.2, 0.7, hole(29, 0.37)).mul(0.7).add(0.3));
      const low = gaps.mul(smoothstep(0.02, 0.14, dir.y)).mul(toSun.mul(2.2).add(0.75));
      return mix(mist.mul(depths).add(accent.mul(0.02)), canopy, smoothstep(0.08, 0.5, up)).add(vec3(0.8, 0.86, 0.5).mul(low)).mul(day).mul(0.8);
    });
    const ground = (u, z) => -0.15 + smooth(0, 8, z) * (0.8 * noise(u * 0.15, z * 0.14) + 0.2 * noise(u * 0.6, z * 0.6)) + smooth(12, 50, z) * (13 * noise(u * 0.06, z * 0.05, 2) + 4);
    this.add(this.bend(terrain(span, 90, ground, { nx: 230, nz: 30 })), undergrowth(), { name: 'sous-bois' });

    // --- La pyramide : quatre degrés de blocs, un escalier, un portail et son disque solaire.
    const stones = [];
    const L = front * (film ? 0.78 : 0.7);
    const step = (tall + 4.5) / 4;
    for (let tier = 0; tier < 4; tier++) {
      const half = L * (1 - tier * 0.17);
      const depth = 4 + tier * 1.9;
      const rows = 3;
      const h = step / rows;
      for (let r = 0; r < rows; r++) {
        const y = tier * step + r * h;
        let x = -half + (r % 2) * 0.6;
        while (x < half - 0.5) {
          const w = Math.min(half - x, d.range(1.5, 2.9));
          // Le haut des degrés s'effrite vers les bords.
          const ruin = noise(x * 0.35 + 7, tier * 3.1 + r) + 0.35 * (Math.abs(x) / half) + (tier === 3 ? 0.16 : 0);
          if (!(r === rows - 1 && ruin > 0.86) && !(tier > 1 && ruin > 1.02)) stones.push(block(d, w, h, 1.3, x + w / 2, y, -depth - 0.65));
          x += w;
        }
        // Une corniche en saillie couronne chaque degré.
        if (r === rows - 1) for (let u = -half; u < half; u += 2.1) if (noise(u * 0.5, tier * 5) < 0.72) stones.push(block(d, 2.06, 0.34, 1.7, u + 1, y + h, -depth - 0.6));
      }
      // Le remblai derrière : il ferme les jours.
      stones.push(new THREE.BoxGeometry(2 * half - 1.6, step * 0.94, 2.2, 16, 1, 1).translate(0, tier * step + step * 0.47, -depth - 2.1));
    }
    this.add(this.bend(fuse(stones)), carvedStone(0x34352c, { size: 1.5, moss: 1.1, share: 0.4 }), { cast: true, name: 'pyramide' });
    // Portail au sommet, au-dessus de ce qui joue : deux montants, un linteau, le disque.
    const gate = [];
    const [gy, gz] = [tall + 1.2, 3.4];
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) gate.push(block(d, 1.5, 1.6, 1.5, s * 4.3, gy - 1.2 + i * 1.6, -gz - 1, 0.6));
    for (let i = -2; i <= 2; i++) gate.push(block(d, 2.3, 1.15, 1.8, i * 2.28, gy + 5.2, -gz - 1, 0.6));
    for (let i = -1; i <= 1; i++) gate.push(block(d, 2, 0.95, 1.6, i * 2, gy + 6.35, -gz - 1, 0.6));
    // Il est porté par deux pylônes qui descendent jusqu'au sol, devant le premier degré.
    for (const s of [-1, 1]) for (let y = -0.2; y < gy - 1.4; y += 1.7) gate.push(block(d, 1.9, Math.min(1.7, gy - 1.2 - y), 1.7, s * 4.3, y, -gz - 1, 0.5));
    this.add(this.bend(fuse(gate)), carvedStone(0x4c4938, { size: 0.8, moss: 0.9 }), { cast: true, name: 'portail' });
    // (Avec la rosace, c'est elle le soleil.)
    if (!film && !rose) {
      const gold = mat.gold();
      const disc = [new THREE.CylinderGeometry(1.35, 1.45, 0.4, 48).rotateX(Math.PI / 2), new THREE.TorusGeometry(1.75, 0.13, 10, 60), new THREE.TorusGeometry(2.55, 0.1, 10, 72)];
      for (let i = 0; i < 24; i++) disc.push(new THREE.ConeGeometry(i % 2 ? 0.13 : 0.2, i % 2 ? 0.75 : 1.15, 4).translate(0, i % 2 ? 2.15 : 2.35, 0).rotateZ((i / 24) * 6.283));
      for (const x of [-0.45, 0.45]) disc.push(new THREE.TorusGeometry(0.2, 0.06, 8, 18).translate(x, 0.25, 0.2));
      disc.push(new THREE.TorusGeometry(0.34, 0.075, 8, 32).scale(1, 0.42, 1).translate(0, -0.55, 0.2), ...[-1, 1].map((x) => new THREE.TorusGeometry(0.42, 0.06, 8, 18, 1.5).rotateZ(0.82).scale(1, 0.6, 1).translate(x * 0.45, 0.3, 0.2)), new THREE.CylinderGeometry(0.08, 0.16, 0.5, 4).rotateX(0.2).translate(0, 0.05, 0.28));
      const relief = this.add(new THREE.Mesh(fuse(disc), gold), gold, { cast: true, name: 'disque' });
      this.spot(0, gy + 2.7, gz + 0.9).decompose(relief.position, relief.quaternion, relief.scale);
      const axle = mat.steel();
      this.add(fuse([new THREE.BoxGeometry(7.4, 0.24, 0.24).translate(0, 0, -0.5), new THREE.CylinderGeometry(0.14, 0.14, 0.9, 10).rotateX(Math.PI / 2).translate(0, 0, -0.3)]).applyMatrix4(this.spot(0, gy + 2.7, gz + 0.9)), axle, { name: 'essieu' });
      const face = relief.quaternion.clone();
      const q = new THREE.Quaternion();
      this.move(relief, (o, t) => o.quaternion.copy(face).multiply(q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.12 * Math.sin(t * 0.12))));
    }

    // --- Piliers aux visages, et blocs tombés.
    const carved = [];
    for (const [u, n, lean] of [[-0.72, 5, 0], [0.7, 6, 0.03], [-1.08, 4, -0.09], [1.04, 4, 0.05], [-1.5, 5, 0.02], [1.45, 5, -0.05]]) carved.push(totem(d, n).applyMatrix4(this.spot(u * front, -0.25, 1.9, { roll: lean, yaw: d.range(-0.15, 0.15) })));
    this.add(fuse(carved), carvedStone(0x8c856c, { moss: 0.75 }), { cast: true, name: 'piliers' });
    const fallen = [];
    for (let i = 0; i < 26; i++) {
      const u = d.sign() * d.range(front * 0.5, span * 0.85);
      fallen.push(block(d, d.range(0.8, 1.8), d.range(0.6, 1), d.range(0.7, 1.2), 0, 0, 0).applyMatrix4(this.spot(u, -0.2, d.range(0.9, 3.4), { yaw: d.range(0, 3), roll: d.range(-0.35, 0.35), pitch: d.range(-0.2, 0.2) })));
    }
    for (let i = 0; i < 14; i++) fallen.push(boulder(i * 2.3, 3, 0.6).scale(d.range(0.8, 2), d.range(0.6, 1.4), d.range(0.8, 1.8)).applyMatrix4(this.spot(d.sign() * d.range(front * 0.6, span * 0.9), 0.1, d.range(4, 9))));
    this.add(fuse(fallen), carvedStone(0x6e6650, { size: 0.55, moss: 1 }), { cast: true, name: 'éboulis' });

    // --- Les arbres : troncs, contreforts, branches ; les lianes en pendent.
    const wood = [];
    const vines = [];
    const crowns = [];
    const top = tall + 17;
    const trunk = (u, depth, r) => {
      const y0 = ground(u, depth) - 0.3;
      const lean = d.range(-1.6, 1.6);
      const line = [[u, y0, -depth], [u + lean * 0.25, top * 0.4, -depth - 0.4], [u + lean, top + 6, -depth + 0.4]];
      wood.push(tube(line, (t) => r * (1 - 0.42 * t) * (1 + 0.5 * Math.exp(-t * 22)), { segments: 26, sides: 16, wobble: 0.22 }));
      for (let i = 0, a = d.next() * 6; i < 6; i++, a += 1.05) {
        const far = r * d.range(2.2, 3.4);
        // Le contrefort part haut sur le tronc et court au sol ; aucun ne revient sur la scène.
        const zz = -depth + Math.sin(a) * far;
        if (zz > -0.8) continue;
        wood.push(tube([[u + Math.cos(a) * r * 0.55, y0 + r * 3.6, -depth + Math.sin(a) * r * 0.55], [u + Math.cos(a) * r * 1.2, y0 + r * 1.5, -depth + Math.sin(a) * r * 1.2], [u + Math.cos(a) * far, y0 + 0.12, zz]], (t) => r * (0.36 - 0.2 * t), { segments: 12, sides: 8, wobble: 0.3 }));
      }
      for (let i = 0; i < 3; i++) {
        const [y, s] = [top * d.range(0.62, 0.95), d.sign()];
        const end = [u + s * d.range(5, 9), y + d.range(0.5, 3), -depth - d.range(-0.6, 3)];
        wood.push(tube([[u + lean * (y / top) * 0.7, y - 1, -depth], [u + s * 2.6, y + 0.9, -depth - 0.3], end], (t) => r * (0.3 - 0.2 * t), { segments: 12, sides: 7, wobble: 0.2 }));
        crowns.push([end[0], end[1], -end[2]], [u + s * 3, y + 1.2, depth]);
        for (let k = 0; k < 2; k++) {
          const [vx, vz] = [u + s * d.range(1.6, 6), Math.min(-0.8, -depth - 0.2)];
          vines.push([vx, y + 0.8, vz, d.range(top * 0.3, top * 0.72)]);
        }
      }
    };
    for (const [u, depth, r] of [[-0.9, 3.4, 1.15], [0.88, 3.6, 1.3], [-0.55, 12.5, 1.1], [0.5, 13, 1.2], [-1.3, 5, 1], [1.28, 4.6, 1.1]]) trunk(u * front, depth, r);
    for (let u = -span; u < span; u += d.range(4, 7)) trunk(u, d.range(14, 34), d.range(0.7, 1.4));
    // Entre les grands, des fûts minces par bouquets, de plus en plus loin : la brume les pâlit rang après rang.
    for (let i = 0; i < 64; i++) {
      const [u, depth, r] = [d.range(-span, span), 9 + 30 * (i / 64) ** 0.8, d.range(0.13, 0.42)];
      if (Math.abs(u) < L + 1.5 && depth < 14) continue;
      const lean = d.range(-2.4, 2.4);
      const y0 = ground(u, depth) - 0.3;
      wood.push(tube([[u, y0, -depth], [u + lean * 0.3 + d.range(-0.5, 0.5), top * 0.4, -depth], [u + lean, top + 4, -depth]], (t) => r * (1 - 0.5 * t) * (1 + 0.6 * Math.exp(-t * 26)), { segments: 12, sides: 7, wobble: 0.2 }));
    }
    this.add(this.bend(fuse(wood)), bark(), { cast: true, name: 'arbres' });

    // Lianes : une corde qui se balance à peine, ses feuilles ; quelques-unes festonnent la pyramide.
    const green = [0x4a7a22, 0x5f8f2a, 0x3c661c, 0x76a034];
    const hanging = [];
    const drape = (points, weight) => {
      const curve = new THREE.CatmullRomCurve3(points);
      hanging.push(limp(paint(tube(points, () => 0.035, { segments: 18, sides: 5, wobble: 0.3 }), 0x3a4418), weight));
      const n = Math.floor(curve.getLength() / 0.3);
      for (let i = 1; i < n; i++) {
        const p = curve.getPoint(i / n);
        hanging.push(limp(leaf(d.range(0.18, 0.34), 0.07, 0.8, d.pick(green), { segments: 2, rise: 0 }).rotateY(d.range(0, 6.28)).translate(p.x, p.y, p.z), weight));
      }
    };
    for (const [x, y, z, len] of vines.slice(0, 40)) {
      const foot = Math.max(3.5, y - len);
      drape([new THREE.Vector3(x, y, z), new THREE.Vector3(x + d.range(-0.4, 0.4), (y + foot) / 2, z - 0.1), new THREE.Vector3(x + d.range(-0.5, 0.5), foot, z)], (px, py) => Math.min(1, (y - py) / (y - foot + 0.01)));
    }
    for (let i = 0; i < 15; i++) {
      const tier = i % 4;
      const x = d.range(-0.9, 0.9) * L * (1 - tier * 0.17);
      const [y, z] = [(tier + 1) * step + 0.3, -(4 + tier * 1.9) + 0.35];
      const w = d.range(1.6, 4);
      drape([new THREE.Vector3(x, y, z), new THREE.Vector3(x + w * 0.5, y - d.range(1, 2.2), z + 0.12), new THREE.Vector3(x + w, y - 0.1, z)], () => 0.12);
      drape([new THREE.Vector3(x + 0.4, y, z), new THREE.Vector3(x + 0.5, y - 1, z + 0.1), new THREE.Vector3(x + 0.35, y - d.range(1.8, 2.8), z + 0.06)], (px, py) => Math.min(0.4, (y - py) / 6));
    }
    this.add(this.bend(fuse(hanging)), sway(foliage(day, sun), { reach: 0.45, speed: 0.6 }), { cast: true, name: 'lianes' });

    // --- Couronnes et sous-bois.
    const lush = (g, list, reach, tallness, cast = false) => list.length && this.many(g, sway(foliage(day, sun), { reach, speed: 0.9, tall: tallness }), list, { cast, tints: () => new THREE.Color().setHSL(0.22 + d.range(-0.05, 0.05), 0.25, d.range(0.7, 1)).getHex() });
    // Une ramure, et non des feuilles semées : des rameaux partent du cœur, retombent, et portent leurs feuilles de part et
    // d'autre, de plus en plus petites. Le cœur, à l'ombre des autres, est presque noir ; les bouts prennent le jour.
    const branch = (twigs, blades, segments, big) => {
      const all = [];
      for (let k = 0; k < twigs; k++) {
        const [yaw, len, lift] = [(k / twigs) * 6.283 * 2 + d.range(-0.3, 0.3), d.range(1.2, 1.9), d.range(-0.3, 1.2)];
        const at = (t) => new THREE.Vector3(Math.sin(yaw) * len * t, lift * t - 0.85 * t * t, Math.cos(yaw) * len * t);
        all.push(paint(tube([at(0), at(0.5), at(1)], (t) => 0.022 * (1 - 0.7 * t), { segments: 4, sides: 3 }), 0x2c2614));
        for (let i = 1; i <= blades; i++) {
          const t = i / blades;
          const p = at(t);
          const blade = leaf(big * d.range(0.46, 0.7) * (1.1 - 0.45 * t), big * d.range(0.11, 0.17) * (1.1 - 0.4 * t), d.range(0.5, 1.1), d.pick(green), { segments, rise: d.range(0, 0.5) });
          const c = blade.attributes.color;
          for (let n = 0; n < c.array.length; n++) c.array[n] *= 0.3 + 0.8 * t;
          all.push(blade.rotateZ(d.range(-0.5, 0.5)).rotateY(yaw + (i === blades ? 0 : (i % 2 ? 1 : -1) * d.range(0.6, 1.2))).translate(p.x, p.y, p.z));
        }
      }
      return fuse(all);
    };
    const bough = branch(9, 7, 2, 1.25);
    const thicket = branch(8, 7, 2, 1.05); // au loin : moins de feuilles, plus larges
    const heads = [];
    const heads2 = [];
    for (const [u, y, depth] of crowns) for (let i = 0; i < 5; i++) heads.push(this.spot(u + d.range(-2.4, 2.4), y + d.range(-0.8, 1.6), Math.max(2.4, depth + d.range(-1.6, 2.4)), { yaw: d.range(0, 6), scale: d.range(1, 1.9) }));
    lush(bough, heads, 0.14, 1);
    const [ferns, broad, tallones] = [[], [], []];
    const strew = (list, n, u0, u1, z0, z1, s0, s1) => {
      for (let i = 0; i < n; i++) {
        const [u, depth] = [d.sign() * d.range(u0, u1), d.range(z0, z1)];
        list.push(this.spot(u, ground(u, depth) - 0.05, depth, { yaw: d.range(0, 6), scale: d.range(s0, s1) }));
      }
    };
    strew(ferns, 90, front * 0.35, span * 0.9, 1.7, 3.6, 0.7, 1.3);
    strew(ferns, 70, front * 0.75, span * 0.95, 4, 15, 1, 2);
    strew(broad, 60, front * 0.45, span * 0.9, 1.9, 3.8, 0.7, 1.4);
    // Le rideau du fond : des buissons serrés qui ferment l'horizon.
    for (let i = 0; i < 420; i++) {
      const [u, depth] = [d.range(-span, span), d.range(12, 40)];
      heads2.push(this.spot(u, ground(u, depth) + d.range(0.2, 3.5), depth, { yaw: d.range(0, 6), scale: d.range(1.8, 3.8) }));
    }
    // Entre les fûts, l'étage moyen : de jeunes arbres par bouquets, et des trouées de jour entre eux.
    for (let i = 0; i < 46; i++) {
      const [u, depth, y] = [d.range(-span, span), d.range(13, 34), d.range(5, top * 0.6)];
      for (let k = 0; k < 7; k++) heads2.push(this.spot(u + d.range(-3, 3), ground(u, depth) + y + d.range(-1.6, 1.6), depth + d.range(-1.5, 1.5), { yaw: d.range(0, 6), scale: d.range(1.5, 3) }));
    }
    lush(thicket, heads2, 0.1, 1);
    strew(tallones, 70, front * 0.8, span * 0.95, 4.5, 16, 1.6, 3.4);
    // Sur les degrés de la pyramide aussi.
    for (let i = 0; i < 46; i++) {
      const tier = i % 4;
      const u = d.range(-0.92, 0.92) * L * (1 - tier * 0.17);
      (i % 3 ? ferns : broad).push(this.spot(u, (tier + 1) * step + 0.3, 4.6 + tier * 1.9, { yaw: d.range(0, 6), scale: d.range(0.5, 1.1) }));
    }
    lush(fern(d, 9), ferns, 0.1, 0.6, true);
    lush(broadleaf(d, 11, [0x3c6a1e, 0x4f8426, 0x6a9a30]), broad, 0.1, 0.9, true);
    lush(broadleaf(dice(3), 13, [0x35611c, 0x467a22, 0x5c8f2c]), tallones, 0.16, 0.9);

    // --- Avant-plan : feuilles tombées et cailloux sur les dalles, fougères et blocs gravés sur les côtés.
    if (film) {
      const e = dice(83);
      const fallenLeaf = leaf(0.34, 0.075, 0.25, 0xb07a34, { segments: 5, rise: 0.12 });
      this.many(fallenLeaf, foliage(day, sun, 0.5), this.near(e, 420, { low: true, scale: [0.5, 1.3], y: 0.015 }), { cast: true, tints: () => e.pick([0xffffff, 0xffb070, 0xd0a060, 0xa0d060, 0xff8050]) });
      this.many(boulder(3, 2, 0.6).scale(1, 0.6, 0.85), carvedStone(0x5a5442, { moss: 0.8 }), this.near(e, 150, { low: true, scale: [0.02, 0.1] }));
      // Contre le socle et les pieds : des années de feuilles, et la mousse qui a pris dedans.
      const drifted = leaf(0.34, 0.075, 0.25, 0xb07a34, { segments: 4, rise: 0.12 }).translate(0, 0, -0.17);
      this.many(drifted, foliage(day, sun, 0.4), this.banked(e, 1100, { reach: 0.19, far: 0.55, scale: [0.3, 0.8], y: 0.014, tilt: 0.22 }), { cast: true, tints: () => e.pick([0xb09080, 0x8a6a50, 0xffb070, 0xd0a060, 0x9ab060, 0x705040]) });
      this.many(boulder(5, 2, 0.55).scale(1, 0.42, 0.9), carvedStone(0x3a3222, { moss: 1.6 }), this.banked(e, 300, { reach: 1.3, far: 0.12, scale: [0.02, 0.085] }), { cast: true });
      this.many(fern(e, 9), sway(foliage(day, sun), { reach: 0.1, speed: 0.9, tall: 0.6 }), [...this.near(e, 26, { scale: [0.7, 1.25] }), ...this.near(e, 16, { mid: true, scale: [0.22, 0.5] })]);
      this.many(broadleaf(e, 11, [0x3c6a1e, 0x4f8426, 0x6a9a30]), sway(foliage(day, sun), { reach: 0.1, speed: 0.9, tall: 0.9 }), [...this.near(e, 16, { scale: [0.6, 1.1] }), ...this.near(e, 9, { mid: true, scale: [0.18, 0.36] })]);
      const lumps = this.near(e, 9, { scale: [0.7, 1.1], sink: 0.12 }).map((m) => block(e, e.range(0.9, 1.5), e.range(0.5, 0.8), e.range(0.7, 1), 0, 0, 0).applyMatrix4(m));
      this.add(fuse(lumps), carvedStone(0x5e5744, { size: 0.42, moss: 1 }), { name: 'blocs' });
    }

    // --- L'air : rayons, pollen qui luit, feuilles qui tombent, papillons.
    const lean = this.o.sun;
    shafts(this, Array.from({ length: 11 }, (_, i) => {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(((i - 5) / 5) * front * 1.15 + d.range(-2, 2), 0, d.range(1, 9)));
      const h = top + 4;
      return { from: [p.x + (lean.x / lean.y) * h * 0.85, h, p.z], to: [p.x, 0.3, p.z], wide: d.range(0.7, 2.2), phase: d.next() };
    }), 0xffe6a0, { gain: 0.15, speed: 0.12 });
    const strewn = (n, z1, s0, s1) => Array.from({ length: n }, () => {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(d.range(-front * 1.4, front * 1.4), 0, d.range(0.5, z1)));
      return { x: p.x, z: p.z, size: d.range(s0, s1) };
    });
    const spark = nodes.basic({ fog: false });
    spark.colorNode = vec3(1, 0.86, 0.4).mul(1.5).mul(day);
    this.add(shower(new THREE.OctahedronGeometry(1, 0), spark, strewn(240, 9, 0.012, 0.028), { low: 0.2, high: tall + 8, speed: 0.16, drift: 0.9 }), null, { receive: false, name: 'pollen' });
    // Le soir, les lucioles : chacune à son rythme, au ras des fougères.
    const fire = nodes.effect({}, () => vec4(0), { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.add(shower(new THREE.IcosahedronGeometry(1, 1), fire, strewn(190, 8, 0.026, 0.05), { low: 0.3, high: 5.5, speed: 0.13, drift: 1.1 }), null, { receive: false, name: 'lucioles' });
    const lot = fire.userData.lot;
    const pulse = pow(sin(time.mul(lot.mul(1.1).add(0.7)).add(lot.mul(70))).mul(0.5).add(0.5), 5);
    fire.outputNode = vec3(0.72, 1, 0.2).mul(pulse.mul(5)).mul(smoothstep(lot.mul(0.7), lot.mul(0.7).add(0.3), night)).toVec4(1);
    this.add(shower(leaf(1, 0.26, 0.4, 0xc89a34, { segments: 3, rise: 0.1 }), foliage(day, sun), strewn(56, 9, 0.16, 0.3), { high: top - 2, speed: -0.6, spin: 1.7, drift: 0.8 }), null, { name: 'feuilles' });
    carried(this, leaf(1, 0.26, 0.4, 0xb8862c, { segments: 3, rise: 0.1 }), foliage(day, sun), 150, { size: [0.13, 0.27], low: 0.35, high: tall * 0.9, name: 'feuilles au vent' });
    const wing = (s) => {
      const outline = [[0.03, 0.1], [0.5, 0.62], [0.95, 0.55], [0.8, 0.05], [0.62, -0.45], [0.25, -0.5], [0.03, -0.1]];
      const pos = [];
      for (let i = 1; i < outline.length - 1; i++) for (const k of [0, i, i + 1]) pos.push(s * outline[k][0], 0, outline[k][1]);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return paint(g, (x) => (Math.abs(x) > 0.62 ? 0x101820 : 0x1f9fe0));
    };
    const fly = fuse([wing(1), wing(-1), paint(new THREE.CapsuleGeometry(0.04, 0.5, 3, 6).rotateX(Math.PI / 2), 0x181410)]);
    const back = film ? -8.4 : -wallR - 1.6;
    this.add(flock(fly, foliage(day, sun, 0.5), Array.from({ length: 11 }, () => ({ center: [d.range(-front * 0.9, front * 0.9), d.range(2.5, tall + 2), back + d.range(-1.4, 0.2)], radius: [d.range(1.2, 3), d.range(0.4, 0.9), d.range(0.5, 1)], speed: d.sign() * d.range(0.35, 0.6), phase: d.range(0, 6), scale: d.range(0.16, 0.26) })), { flap: 1.05, beat: 13, glide: 0.35 }), null, { name: 'papillons' });
  }
}
