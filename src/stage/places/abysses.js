// Les abysses : la machine repose au fond, devant la carcasse du navire qui la portait. Fond de sable
// ridé, membrures brisées, récifs, forêts de varech ; bancs de poissons, méduses, bulles, et la
// surface très loin au-dessus, d'où tombent les rayons.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { step, cos, float, materialColor, dot, max, mix, normalView, positionGeometry, positionViewDirection, positionWorld, pow, sin, smoothstep, texture, vec2, vec3, vec4, vertexColor, fwidth } from 'three/tsl';
import { mat } from '../../render/materials.js';
import { caustics, concrete } from '../../render/bakery.js';
import { cirripeds, crust, grains, onGround, onSides } from '../../render/reliefs.js';
import { cavity, wear, wreckWood } from '../../render/skins.js';
import { nodes } from '../../render/gpu.js';
import { softTorus } from '../../views/machineKit.js';
import { Place, at, boulder, dice, flock, fuse, limp, noise, paint, shafts, shower, smooth, suspended, sway, terrain, time, tube } from './kit.js';

const { recipe, bumped, embossed } = nodes;
const facing = () => positionViewDirection.dot(normalView).abs().clamp(0, 1);

/** Sable : rides de courant, grains, débris de coquilles et de brins, vase brune dans les creux. */
function sand() {
  return wear(nodes.standard({ color: 0xffffff, roughness: 0.95, metalness: 0 }), 'place:sand', () => {
    const p = positionWorld.xz;
    const broad = texture(concrete(), p.div(13)).toVar();
    const mid = texture(concrete(), p.div(3.7).add(0.3)).toVar();
    const a = onGround(grains());
    const b = onGround(grains(), { scale: 3.1, turn: true, shift: 0.4 });
    const x = p.x.mul(0.5).add(p.y.mul(4.6)).add(broad.r.mul(9)).add(mid.a.mul(3.2)).toVar();
    const seen = smoothstep(1.6, 0.3, fwidth(x)).mul(smoothstep(0.3, 0.6, broad.a).mul(0.7).add(0.3)).toVar();
    // Ride de courant : pente douce d'un côté, raide de l'autre, crête émoussée.
    const wave = (v) => pow(sin(v.add(sin(v).mul(0.42))).mul(0.5).add(0.5), 1.35);
    const crest = wave(x).mul(seen).toVar();
    // Houle du fond : de larges bancs, que le regard tient encore de loin quand les rides se confondent.
    const y = p.x.mul(-0.32).add(p.y.mul(1.7)).add(broad.a.mul(5)).add(mid.r.mul(0.9)).toVar();
    const bank = wave(y).mul(smoothstep(0.35, 0.62, broad.b).mul(0.6).add(0.4)).toVar();
    const silt = smoothstep(0.5, 0.72, broad.r.mul(0.6).add(mid.r.mul(0.4))).mul(crest.oneMinus().mul(0.6).add(0.4)).toVar();
    const base = mix(vec3(0.04, 0.035, 0.023), vec3(0.14, 0.122, 0.084), a.a.mul(0.7).add(b.a.mul(0.35))).mul(crest.mul(0.45).add(0.68)).mul(bank.mul(0.6).add(0.66));
    const shell = mix(vec3(0.5, 0.42, 0.34), vec3(0.52, 0.28, 0.22), smoothstep(0.7, 0.8, a.b));
    const color = mix(mix(mix(base, vec3(0.035, 0.045, 0.022), silt.mul(0.75)), shell, a.b.mul(0.8)), vec3(0.03, 0.022, 0.014), a.c.mul(0.8)).mul(cavity(a.ao, 0.7)).mul(nodes.seated(p, mid.a)).toVar();
    return {
      color,
      rough: float(0.95),
      normal: bumped(a.dh.add(b.dh), embossed(crest.mul(0.026).add(mid.b.mul(0.01)).add(bank.mul(0.085)))),
      ao: a.ao.mul(crest.mul(0.35).add(0.65)),
      // L'eau diffuse le jour de partout : une ombre au fond reste bleu-vert et lisible, jamais noire.
      glow: color.mul(vec3(0.1, 0.36, 0.4)),
    };
  });
}

/** Roche de récif : algues calcaires roses et mauves en croûtes, gazon brun, coquilles prises dans la pierre. */
function reefRock() {
  return wear(nodes.standard({ color: 0xffffff, roughness: 0.95, metalness: 0 }), 'place:reef', () => {
    const p = positionWorld;
    const n = texture(concrete(), p.xy.add(p.zz.mul(0.7)).div(1.9)).toVar();
    const b = texture(concrete(), p.zy.add(p.xx.mul(0.6)).div(4.1)).toVar();
    const a = onSides(crust(), { scale: 1.7 });
    const s = onSides(cirripeds(), { scale: 1.8, turn: true });
    const pink = smoothstep(0.5, 0.56, b.a.mul(0.7).add(a.h.mul(0.35))).toVar();
    const turf = smoothstep(0.5, 0.58, b.r.mul(0.6).add(n.a.mul(0.25)).add(a.h.mul(0.2))).toVar();
    const colony = smoothstep(0.58, 0.63, n.a.mul(0.7).add(b.b.mul(0.35))).mul(s.b).toVar();
    const bare = mix(vec3(0.03, 0.032, 0.03), vec3(0.17, 0.155, 0.125), a.a);
    const coralline = mix(vec3(0.12, 0.028, 0.06), vec3(0.42, 0.17, 0.25), a.a.mul(0.8).add(a.b.mul(0.35)));
    const weed = mix(vec3(0.02, 0.026, 0.01), vec3(0.11, 0.1, 0.03), a.c);
    return {
      color: mix(mix(mix(bare, coralline, pink.mul(0.9)), weed, turf.mul(0.85)), mix(vec3(0.04), vec3(0.36, 0.32, 0.26), s.a), colony).mul(cavity(a.ao, 0.8)),
      rough: float(0.93),
      dh: a.dh.mul(2.2).add(s.dh.mul(colony)),
      ao: a.ao.mul(mix(float(1), s.ao, colony)),
    };
  });
}

/**
 * Massif de récif : des bancs de roche superposés, minés par-dessous, fendus, puis rongés à trois échelles. (Une boule
 * cabossée donnait des pointes : la roche calcaire se casse par bancs et s'use en creux.)
 */
function reefMass(seed, detail) {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute('uv').deleteAttribute('normal'), 1e-4);
  const p = g.attributes.position;
  const crack = (x, y, z) => 1 - Math.abs(2 * noise(x, y, z) - 1); // 1 au fond de la fente
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const q = [x * 1.1 + seed, y * 1.1, z * 1.1 - seed];
    let k = 0.72 + 0.62 * (noise(...q) - 0.35);
    const tilt = y * 3.4 + 0.5 * x + 1.5 * noise(x * 1.6 + seed, z * 1.6, 3);
    const bed = tilt - Math.floor(tilt); // 0 au pied d'un banc, 1 à son sommet
    k += 0.15 * (smooth(0, 0.4, bed) - smooth(0.86, 1, bed) - 0.5);
    k -= 0.3 * smooth(0.86, 0.99, crack(x * 1.5 - seed, y * 0.6, z * 1.5));
    k += 0.13 * (noise(x * 4.3, y * 4.3 + seed, z * 4.3) - 0.5) - 0.1 * smooth(0.8, 1, crack(x * 5 + seed, y * 5, z * 5)) + 0.05 * (noise(x * 11, y * 11, z * 11 + seed) - 0.5);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Pièce de charpente cintrée : une section d'équerre `wide` × `thick` menée le long de `path(s)` → { p, up, out }.
 * Bouts éclatés selon le fil (`torn` : longueur arrachée à chaque bout), rives mangées par les tarets.
 */
function beam(path, wide, thick, { seed = 0, torn = [0, 0], cells = 44, gnaw = 0.12 } = {}) {
  const g = new THREE.BoxGeometry(1, 1, 1, cells, 6, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i) + 0.5, p.getY(i), p.getZ(i)];
    const shard = (end) => torn[end] * (0.15 + 0.85 * noise(y * 9 + seed + end * 31, z * 2.2 + seed)) ** 1.4;
    const at_ = path(shard(0) + x * (1 - shard(0) - shard(1)));
    const rim = Math.max(0, Math.abs(y) * 2 - 0.55) / 0.45;
    const eaten = 1 - gnaw * rim * smooth(0.45, 0.85, noise(x * cells * 0.32 + seed, y > 0 ? 3 : 9)) - 0.05 * rim * noise(x * cells * 0.9, seed);
    const worn = 1 - 0.3 * Math.max(0, x < 0.5 ? torn[0] * 4 * (0.25 - x) : torn[1] * 4 * (x - 0.75));
    const rough = 0.09 * thick * (noise(x * cells * 0.6 + seed, y * 11, z * 3) - 0.5);
    p.setXYZ(i, ...at_.p.clone().addScaledVector(at_.up, y * wide * eaten).addScaledVector(at_.out, z * thick * worn + rough));
  }
  g.computeVertexNormals();
  return g;
}

/** Chair de corail : la couleur du sommet, plus vive au bord (la lumière la traverse). */
function flesh(day, { glow = 0.35, side = THREE.FrontSide } = {}) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.75, metalness: 0, vertexColors: true, side });
  // Polypes serrés, chacun sa bouche sombre et sa lèvre claire.
  const r = nodes.recipe('place:polyps', () => {
    const a = onSides(cirripeds(), { scale: 0.42 });
    const b = onSides(crust(), { scale: 0.7, turn: true });
    return { a, tone: b.a.mul(0.5).add(0.62).add(a.a.mul(a.b).mul(0.45)).mul(cavity(a.ao, 0.8)), normal: bumped(a.dh.mul(0.8).add(b.dh.mul(0.5))) };
  });
  m.colorNode = materialColor.mul(r.tone);
  m.normalNode = r.normal;
  m.aoNode = r.a.ao;
  m.emissiveNode = vertexColor().rgb.mul(facing().oneMinus().pow(1.6).mul(glow).add(glow * 0.18)).mul(r.tone).mul(day);
  return m;
}

/** Corail branchu : chaque rameau se divise. */
function staghorn(d, hex, tip) {
  const list = [];
  const grow = (from, dir, len, r, level) => {
    const to = from.clone().addScaledVector(dir, len);
    const bend = from.clone().lerp(to, 0.5).add(new THREE.Vector3(d.range(-0.1, 0.1), 0.05, d.range(-0.1, 0.1)).multiplyScalar(len));
    list.push(paint(tube([from, bend, to], (t) => r * (1 - 0.35 * t) * (t > 0.96 && !level ? 0.55 : 1), { segments: 3, sides: 5, wobble: 0.25 }), level ? hex : tip));
    if (!level) return;
    const n = 2 + (d.next() < 0.5 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + d.next() * 2;
      const out = dir.clone().add(new THREE.Vector3(Math.cos(a), 0.35, Math.sin(a)).multiplyScalar(d.range(0.45, 0.8))).normalize();
      grow(to, out, len * d.range(0.62, 0.85), r * 0.68, level - 1);
    }
  };
  for (let i = 0; i < 4; i++) grow(new THREE.Vector3(d.range(-0.12, 0.12), 0, d.range(-0.12, 0.12)), new THREE.Vector3(d.range(-0.6, 0.6), 1, d.range(-0.6, 0.6)).normalize(), 0.36, 0.06, 3);
  return fuse(list);
}

/** Éponges tubulaires, ouvertes en haut. */
function pipesponge(d, hex) {
  const list = [];
  for (let i = 0; i < 7; i++) {
    const [h, r, a] = [d.range(0.4, 1.3), d.range(0.09, 0.15), i * 0.95];
    const lean = d.range(0.05, 0.3);
    const x = Math.cos(a) * 0.2;
    const z = Math.sin(a) * 0.2;
    list.push(paint(tube([[x, 0, z], [x * (1.4 + lean), h * 0.5, z * (1.4 + lean)], [x * (1.9 + 2 * lean), h, z * (1.9 + 2 * lean)]], (t) => r * (0.7 + 0.4 * t), { segments: 5, sides: 9, wobble: 0.15 }), hex));
    list.push(paint(new THREE.TorusGeometry(r * 1.05, r * 0.26, 5, 10).rotateX(Math.PI / 2).translate(x * (1.9 + 2 * lean), h, z * (1.9 + 2 * lean)), new THREE.Color(hex).multiplyScalar(1.25).getHex()));
  }
  return fuse(list);
}

/** Gorgone : un éventail de fines branches dans un plan. */
function seafan(d, hex) {
  const list = [];
  const grow = (x, y, a, len, r, level) => {
    const [x1, y1] = [x + Math.sin(a) * len, y + Math.cos(a) * len];
    list.push(paint(tube([[x, y, 0], [(x + x1) / 2 + d.range(-0.03, 0.03), (y + y1) / 2, d.range(-0.04, 0.04)], [x1, y1, 0]], () => r, { segments: 1, sides: 4 }), hex));
    if (!level) return;
    for (const s of [-1, 0.15, 1]) if (s || d.next() < 0.5) grow(x1, y1, a + s * d.range(0.22, 0.5), len * d.range(0.72, 0.9), Math.max(0.008, r * 0.7), level - 1);
  };
  grow(0, 0, 0, 0.36, 0.045, 4);
  return fuse(list);
}

/** Corail en plateau, et corail cerveau. */
const table = (d, hex) => fuse([0, 1, 2].map((i) => paint(new THREE.CylinderGeometry(0.75 - i * 0.16, 0.12, 0.2, 22, 2).translate(d.range(-0.2, 0.2), 0.35 + i * 0.3, d.range(-0.2, 0.2)), hex)).concat(paint(tube([[0, 0, 0], [0.05, 0.4, 0], [0, 0.95, 0]], () => 0.11, { segments: 5, sides: 8 }), hex)));
const brain = (hex) => paint(boulder(4, 3, 0.18).scale(0.6, 0.45, 0.6).translate(0, 0.25, 0), hex);

/** Ruban de varech : une tige et ses lames, qui montent vers la lumière. */
function kelp(d, tall) {
  const list = [limp(paint(tube([[0, 0, 0], [d.range(-0.2, 0.2), tall * 0.4, 0], [0, tall, d.range(-0.3, 0.3)]], (t) => 0.035 * (1 - 0.6 * t), { segments: 12, sides: 5 }), 0x3c4a1c), (x, y) => y / tall)];
  for (let y = 0.5, i = 0; y < tall; y += 0.34, i++) {
    const len = d.range(0.7, 1.25) * (1 - 0.4 * (y / tall));
    const g = new THREE.PlaneGeometry(0.17, len, 1, 4).translate(0, len / 2, 0);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const t = p.getY(k) / len;
      p.setXYZ(k, p.getX(k) * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.12)) * 1.25, p.getY(k) * (1 - 0.35 * t), 0.35 * len * t * t + 0.04 * Math.sin(t * 9 + i));
    }
    g.rotateX(0.75).rotateY(i * 2.4).translate(0, y, 0);
    g.deleteAttribute('normal');
    list.push(limp(paint(g, d.pick([0x5f6e22, 0x76802a, 0x4c5c20])), (x, yy) => Math.min(1, yy / tall)));
  }
  return fuse(list);
}

/** Petit poisson, la tête vers +z ; livrée peinte. */
function fish(back, belly, stripe, deep = 0.42) {
  const body = new THREE.SphereGeometry(1, 16, 12).scale(deep * 0.48, deep, 1);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const pinch = z < 0 ? 1 - 0.72 * smooth(0, -1, z) : 1;
    p.setXY(i, p.getX(i) * pinch, p.getY(i) * pinch);
  }
  body.computeVertexNormals();
  const fin = (pts) => {
    const g = new THREE.BufferGeometry();
    const v = [];
    for (let i = 1; i < pts.length - 1; i++) for (const s of [1, -1]) v.push(...(s > 0 ? [pts[0], pts[i], pts[i + 1]] : [pts[0], pts[i + 1], pts[i]]).flatMap(([y, z]) => [0, y, z]));
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    return g;
  };
  // Dos sombre, ventre clair, fondus l'un dans l'autre ; un œil noir, l'ouïe d'un trait.
  const [dark, pale, mixed] = [new THREE.Color(back), new THREE.Color(belly), new THREE.Color()];
  const livery = (x, y, z) => {
    if (Math.hypot(y - deep * 0.2, z - 0.72) < 0.1) return 0x05080a;
    if (stripe && Math.abs(Math.sin(z * 5.2 + 0.6)) < 0.32) return stripe;
    return mixed.copy(pale).lerp(dark, smooth(-0.35, 0.45, y / deep)).multiplyScalar(Math.abs(z - 0.42) < 0.06 ? 0.55 : 1).getHex();
  };
  return fuse([paint(body, livery), paint(fin([[0, -0.85], [0.42, -1.45], [0.1, -1.28], [-0.1, -1.28], [-0.42, -1.45]]), back), paint(fin([[0.3, 0.35], [0.68, -0.1], [0.5, -0.6], [0.2, -0.6]]), back), paint(fin([[-0.3, 0.1], [-0.6, -0.3], [-0.2, -0.5]]), back)]);
}

export class Abysses extends Place {
  constructor() {
    super('abysses');
    this.floor = sand();
  }

  build({ film, wallR }) {
    const d = dice(11);
    const { span, front, tall } = this;
    const { sun, night } = this.u;
    // Le soir, la chair des coraux et des algues garde une lueur à elle.
    const day = this.u.day;
    const living = day.add(vec3(0.05, 0.3, 0.36).mul(night));
    // --- L'eau : d'un bleu d'encre au fond à la lumière de la surface, et le soleil brisé au-dessus.
    this.sky((dir) => {
      const up = dir.y.clamp(-1, 1);
      const deep = vec3(0.004, 0.035, 0.055);
      const mid = vec3(0.012, 0.17, 0.215);
      const light = vec3(0.2, 0.62, 0.6);
      const toSun = dot(dir, sun).clamp(0, 1);
      const roof = dir.xz.div(max(up, 0.12));
      const web = texture(caustics(), roof.mul(0.11).add(vec2(time.mul(0.006), time.mul(0.004)))).r.mul(texture(caustics(), roof.mul(0.17).sub(time.mul(0.005))).r);
      const surface = smoothstep(0.35, 0.95, up);
      const water = mix(mix(deep, mid, smoothstep(-0.12, 0.3, up)), light.mul(0.55), smoothstep(0.2, 1, up).pow(1.5));
      return water.add(light.mul(pow(toSun, 7).mul(0.5))).add(vec3(0.7, 1, 0.92).mul(web.mul(surface).mul(pow(toSun, 2.5).mul(4).add(0.4)))).mul(day);
    });

    // --- Le fond : des dunes qui montent au loin, et le récif.
    const dune = (u, z) => -0.12 + smooth(0, 9, z) * (0.9 * noise(u * 0.11, z * 0.12) + 0.25 * noise(u * 0.4, z * 0.5)) + smooth(12, 60, z) * (9 * noise(u * 0.045, z * 0.05, 3) + 2);
    this.add(this.bend(terrain(span, 95, dune, { nx: 260, nz: 34 })), this.floor, { name: 'dunes' });

    const rocks = [];
    const reef = []; // sommets de rochers où poussent les coraux : [u, y, profondeur, taille]
    const mass = (u, depth, r, h) => {
      const [x, z] = [u, -depth];
      rocks.push(reefMass(rocks.length * 3.7 + 1, depth < 8 ? 22 : 13).scale(r, h, r * d.range(0.7, 1)).rotateY(d.range(0, 6)).translate(x, h * 0.25 + dune(u, depth), z));
      for (let i = 0; i < 3 + r * 2.2; i++) {
        const a = d.range(0, 6.28);
        const q = d.range(0, 0.8) * r;
        const up = h * 1.12 * Math.sqrt(Math.max(0, 1 - (q / r) ** 2));
        reef.push([x + Math.cos(a) * q, up * 0.92 + dune(u, depth) - 0.05, depth + Math.sin(a) * q * 0.8, d.range(0.7, 1.5)]);
      }
    };
    for (let u = -span + 6; u < span - 4; u += d.range(5, 9)) if (Math.abs(u) > 9) mass(u, d.range(2.5, 6), d.range(1, 2.2), d.range(0.8, 2.4));
    for (let u = -span; u < span; u += d.range(8, 14)) mass(u, d.range(16, 30), d.range(3, 6), d.range(4, 12));
    for (const u of [-front * 0.72, front * 0.68]) mass(u, 5, 2.8, 3.6);
    this.add(this.bend(fuse(rocks)), reefRock(), { cast: true, name: 'récif' });

    // Au ras de la scène, des touffes basses ; plus haut, tout ce qui pousse sur les rochers.
    for (let i = 0; i < 46; i++) reef.push([d.range(-span * 0.85, span * 0.85), -0.05, d.range(0.7, 4), d.range(0.5, 1.1)]);
    const palette = { staghorn: [0xff7a5c, 0xffd0a8], pipes: 0x9a6238, fan: 0xc83a78, table: 0x3fa890, brain: 0xb8a04a };
    const species = [
      [staghorn(dice(3), ...palette.staghorn), 0.26],
      [staghorn(dice(5), 0x7a5cd0, 0xd8c8ff), 0.16],
      [pipesponge(dice(7), palette.pipes), 0.16],
      [seafan(dice(9), palette.fan), 0.18],
      [table(dice(13), palette.table), 0.12],
      [brain(palette.brain), 0.12],
    ];
    const coral = flesh(living, { side: THREE.DoubleSide });
    const placed = species.map(() => []);
    for (const [u, y, depth, size] of reef) {
      let k = 0;
      for (let q = d.next(); k < species.length - 1 && (q -= species[k][1]) > 0; ) k++;
      placed[k].push(this.spot(u, y, depth, { yaw: d.range(-0.8, 0.8), scale: size * d.range(0.8, 1.3) }));
    }
    species.forEach(([g], k) => placed[k].length && this.many(g, coral, placed[k], { tints: () => new THREE.Color().setHSL(d.next(), 0.15, d.range(0.75, 1)).getHex() }));

    // --- L'épave : quille, membrures qui se referment au-dessus de la scène, bordé arraché.
    const oak = wreckWood(0x3e3428, 0.3); // (coque noircie : la machine passe devant)
    oak.clearcoat = 0;
    // Le jour tombe d'en haut et se perd vers la cale ; les caustiques courent sur ce qui le reçoit.
    {
      const high = smoothstep(0, tall + 6, positionWorld.y);
      const web = texture(caustics(), positionWorld.xy.mul(0.13).add(vec2(time.mul(0.011), time.mul(-0.008)))).r;
      // Quelques nappes de jour passent par les trous du bordé d'en face ; le reste de la cale est dans l'ombre. (Éclairées
      // toutes pareil, les virures ne faisaient, floues, que des bandes bleues : un fond peint.)
      const lean = positionWorld.x.add(positionWorld.y.mul(0.45)).toVar();
      const pools = smoothstep(0.46, 0.68, texture(concrete(), vec2(lean.div(17), positionWorld.y.div(61).add(positionWorld.z.div(43)))).a).toVar();
      oak.colorNode = oak.colorNode.mul(mix(float(0.16), float(0.6), high).add(pools.mul(mix(float(0.75), float(1.5), high)))).mul(web.mul(pools.mul(1.1).add(high.mul(0.4))).add(0.72));
    }
    const iron = mat.gunmetal();
    const timber = [];
    const ribs = [];
    const H = tall + 5.5;
    const L = front * 0.98;
    const growth = []; // concrétions prises sur le bois
    for (let u = -L, i = 0; u <= L; u += film ? 3.6 : (2 * L) / 15, i++) {
      const shape = 1 - 0.35 * (Math.abs(u) / L) ** 2;
      const cut = [1, 0.92, 0.55, 1, 0.8, 0.98, 0.4, 0.95, 0.7, 1, 0.9, 0.5, 0.96, 0.62, 1, 0.85][i % 16];
      const at_ = (t) => new THREE.Vector3(u + 0.5 * Math.sin(i * 2.1) * t, -0.6 + H * shape * Math.sin(Math.min(1, t * 0.96) * 1.45), -(4.2 + 7.5 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.62)) * shape - 4.6 * t * t));
      ribs.push({ at: at_, cut, u });
      // Une membrure est faite de deux couples d'allonges accolés ; ils ne cassent pas à la même hauteur.
      const along = new THREE.Vector3(1, 0, 0);
      const frame = (end, shift) => (x) => {
        const t = x * end;
        const up = along;
        const run = at_(Math.min(1, t + 0.01)).sub(at_(Math.max(0, t - 0.01))).normalize();
        return { p: at_(t).addScaledVector(along, shift), up, out: new THREE.Vector3().crossVectors(run, along).normalize() };
      };
      const twin = Math.max(0.3, cut - d.range(0.08, 0.3));
      timber.push(beam(frame(cut, -0.17), 0.33, 0.52, { seed: i * 7.7, torn: [0, d.range(0.05, 0.13)], cells: 60 }), beam(frame(twin, 0.18), 0.33, 0.46, { seed: i * 9.1 + 4, torn: [0, d.range(0.06, 0.16)], cells: 50 }));
      for (let q = 0; q < 14; q++) {
        const t = d.range(0.04, 0.9) * cut;
        const size = d.range(0.06, 0.2) * (1.2 - 0.5 * t);
        growth.push(reefMass(i * 3.1 + q * 1.7, 4).scale(size * d.range(0.8, 1.4), size * d.range(1, 2.6), size * 0.6).translate(...at_(t).add(new THREE.Vector3(d.range(-0.3, 0.3), 0, 0.2)).toArray()));
      }
    }
    // Le bordé : de longues virures épaisses, chevillées sur deux à quatre membrures, qu'on voit ployer d'une à l'autre.
    const ROWS = 25; // (treize virures d'un mètre vingt faisaient une palissade)
    for (let k = 0; k < ROWS; k++) {
      const t = 0.05 + (k * 0.84) / ROWS;
      const holds = (i) => i < ribs.length && t < ribs[i].cut - 0.03;
      for (let i = 0; i < ribs.length - 1; ) {
        let n = 0;
        while (n < 2 + ((k + i) % 3) && holds(i + n) && holds(i + n + 1)) n++;
        if (!n || d.next() < 0.1 + 0.55 * t) {
          i += Math.max(1, Math.min(n, 1));
          continue;
        }
        const from = i;
        const over = [d.range(0.05, 0.22), d.range(0.05, 0.3)];
        const sag = d.next() < 0.3 ? d.range(0.1, 0.45) : 0; // une cheville a lâché : le bout pend
        const hull = (x, dt = 0) => {
          const v = x * (n + over[0] + over[1]) - over[0];
          const j = Math.min(n - 1, Math.max(0, Math.floor(v)));
          return ribs[from + j].at(t + dt).lerp(ribs[from + j + 1].at(t + dt), v - j);
        };
        const path = (x) => {
          const p = hull(x);
          const up = hull(x, 0.02).sub(hull(x, -0.02)).normalize();
          const run = hull(Math.min(1, x + 0.01)).sub(hull(Math.max(0, x - 0.01))).normalize();
          const out = new THREE.Vector3().crossVectors(run, up).normalize();
          // (Au dos des membrures, contre elles : leur demi-épaisseur, puis la sienne.)
          return { p: p.addScaledVector(out, -0.36).addScaledVector(up, -sag * smooth(0.6, 1, x)), up, out };
        };
        const span = ribs[from].at(t).distanceTo(ribs[from + n].at(t));
        const short = (long) => Math.min(0.3, long / span);
        timber.push(beam(path, H * 0.85 * 0.84 / ROWS * 1.14, 0.16, { seed: k * 17.3 + from * 5.1, torn: [short(d.next() < 0.5 ? d.range(0.5, 1.6) : 0.12), short(d.next() < 0.5 ? d.range(0.6, 2) : 0.12)], cells: 30 + 18 * n, gnaw: 0.16 }));
        i += n;
      }
    }
    // Dedans : les baux des deux ponts, brisés plus ou moins loin de la muraille, leurs courbes, et la serre qui les portait.
    // C'est ce qui donne au navire sa profondeur : on voit le dedans d'une coque, et non une palissade.
    for (const level of [0.3, 0.56])
      ribs.forEach((r, i) => {
        if (level > r.cut - 0.06) return;
        const root = r.at(level).add(new THREE.Vector3(0, 0, 0.2));
        const reach = Math.min(-3.4 - root.z, [3.4, 1.5, 2.6, 0.9, 3, 1.9][(i * 5 + (level > 0.4 ? 2 : 0)) % 6]);
        if (reach < 0.5) return;
        const sag = d.range(0, 0.35) * reach;
        const run = (x) => ({ p: new THREE.Vector3(root.x + 0.1 * x, root.y - sag * x * x, root.z + reach * x), up: new THREE.Vector3(1, 0, 0), out: new THREE.Vector3(0, 1, 0) });
        timber.push(beam(run, 0.3, 0.34, { seed: i * 5.3 + level * 40, torn: [0, 0.16], cells: 26 }));
        // Courbe : l'équerre naturelle qui tient le bau à la membrure.
        const knee = [root.clone().add(new THREE.Vector3(0, -1.15, 0.12)), root.clone().add(new THREE.Vector3(0, -0.42, 0.42)), root.clone().add(new THREE.Vector3(0, -0.12, Math.min(1.2, reach)))];
        timber.push(tube(knee, (q) => 0.13 - 0.05 * Math.abs(2 * q - 1), { segments: 8, sides: 7, wobble: 0.15 }));
        // Quelques bordages de pont tiennent encore, d'un bau au suivant.
        const next = ribs[i + 1];
        if (!next || level > next.cut - 0.06 || (i + (level > 0.4 ? 1 : 0)) % 3 === 0) return;
        const far = next.at(level).add(new THREE.Vector3(0, 0, 0.2));
        for (let q = 0; q < 3; q++) {
          if (d.next() < 0.3) continue;
          const z = 0.45 + q * 0.42;
          if (z > reach) break;
          const lay = (x) => ({ p: root.clone().lerp(far, x).add(new THREE.Vector3(0, 0.24 - sag * (z / reach) ** 2 * (1 - x), z)), up: new THREE.Vector3(0, 0, -1), out: new THREE.Vector3(0, 1, 0) });
          timber.push(beam(lay, 0.34, 0.09, { seed: i * 3.7 + q * 11, torn: [0.06, 0.2], cells: 26 }));
        }
      });
    // Quille, et le grand mât couché en travers, sa hune et ses haubans.
    timber.push(new THREE.BoxGeometry(2 * L + 3, 0.7, 0.6, 40, 1, 1).translate(0, 0.1, -4.6));
    const mast = [new THREE.Vector3(-L * 0.95, -0.4, -9), new THREE.Vector3(-L * 0.55, H * 0.75, -12), new THREE.Vector3(-L * 0.2, H * 1.42, -14)];
    timber.push(tube(mast, (t) => 0.42 - 0.2 * t, { segments: 20, sides: 12, wobble: 0.05 }));
    timber.push(tube([[-L * 0.86, H * 0.86, -11], [-L * 0.45, H * 0.9, -12.4], [-L * 0.06, H * 0.8, -13]], (t) => 0.2 - 0.08 * Math.abs(2 * t - 1), { segments: 14, sides: 8 }));
    this.add(this.bend(fuse(timber, true)), oak, { cast: true, name: 'épave' });
    this.add(this.bend(fuse(growth)), reefRock(), { cast: true, name: 'concrétions' });
    const ropes = [];
    for (let k = 0; k < 7; k++) {
      const top = mast[1].clone().lerp(mast[2], 0.55 + 0.06 * k);
      const foot = new THREE.Vector3(-L * 0.9 + k * L * 0.22, k % 2 ? H * 0.5 : 0.2, -7 - (k % 3));
      ropes.push(paint(tube([top, top.clone().lerp(foot, 0.5).add(new THREE.Vector3(0, -1.4, 0)), foot], () => 0.035, { segments: 14, sides: 5 }), 0x2c3018));
    }
    // --- Une ancre et sa chaîne, à jardin ; des amphores à demi enfouies, à cour.
    const metal = [];
    const ax = film ? 15.5 : front * 0.62;
    const anchor = [tube([[0, 0, 0], [0, 3.4, 0]], () => 0.13, { segments: 2, sides: 10 }), tube([[-1.25, 0.95, 0], [-0.85, 0.25, 0], [0, -0.12, 0], [0.85, 0.25, 0], [1.25, 0.95, 0]], (t) => 0.15 - 0.09 * Math.abs(2 * t - 1), { segments: 20, sides: 10 }), tube([[0, 2.9, -1], [0, 2.9, 1]], () => 0.09, { segments: 2, sides: 8 }), softTorus(0.3, 0.06, 8, 20).translate(0, 3.7, 0)];
    for (const s of [-1, 1]) anchor.push(new THREE.ConeGeometry(0.3, 0.6, 4).scale(1, 1, 0.35).rotateZ(-s * 0.5).translate(s * 1.25, 1.1, 0));
    metal.push(fuse(anchor).applyMatrix4(at(ax, 0.2, -2.8, { yaw: 0.5, roll: -0.5, pitch: -0.15 })));
    const chain = new THREE.CatmullRomCurve3([[ax + 1.7, 3.35, -2.8], [ax + 2.7, 0.6, -3], [ax + 4, 0.09, -2.2], [ax + 6, 0.09, -3.6], [ax + 8, 0.4, -5]].map((p) => new THREE.Vector3(...p)));
    const links = Math.floor(chain.getLength() / 0.2);
    for (let i = 0; i < links; i++) {
      const p = chain.getPointAt(i / links);
      const t = chain.getTangentAt(i / links);
      const m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), t).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (i % 2) * 1.5708))).setPosition(p);
      metal.push(new THREE.TorusGeometry(0.1, 0.03, 5, 9).scale(1.45, 1, 1).applyMatrix4(m));
    }
    this.add(this.bend(fuse(metal)), iron, { cast: true, name: 'ancre' });
    this.add(this.bend(fuse(ropes)), nodes.standard({ color: 0xffffff, vertexColors: true, roughness: 1 }), { name: 'haubans' });
    const jar = new THREE.LatheGeometry([[0, -0.75], [0.07, -0.72], [0.2, -0.45], [0.36, 0], [0.36, 0.25], [0.25, 0.45], [0.1, 0.56], [0.09, 0.8], [0.15, 0.86], [0.12, 0.88], [0.07, 0.8], [0.05, 0.6]].map((p) => new THREE.Vector2(...p)), 24);
    const handles = [-1, 1].map((s) => tube([[s * 0.09, 0.76, 0], [s * 0.27, 0.72, 0], [s * 0.27, 0.42, 0]], () => 0.028, { segments: 8, sides: 6 }));
    const amphora = fuse([jar, ...handles]);
    const pots = [];
    for (let i = 0; i < 9; i++) pots.push(this.spot(-(film ? 13 : front * 0.5) - d.range(0, 6), d.range(0.12, 0.3), d.range(1, 4), { yaw: d.range(0, 6), pitch: d.range(1, 1.7), roll: d.range(-0.4, 0.4), scale: d.range(0.9, 1.3) }));
    this.many(amphora, mat.enamel(0xb06a4a), pots, { cast: true });

    // --- Varech : des forêts sur les côtés, quelques pieds derrière la machine.
    const weed = flesh(living, { glow: 0.5, side: THREE.DoubleSide });
    sway(weed, { reach: 1.3, speed: 0.55, stir: 2.6 });
    const plants = [];
    const stand = (u, depth, h) => plants.push(kelp(d, h).rotateY(d.range(0, 6)).translate(u, dune(u, depth) - 0.1, -depth));
    for (let i = 0; i < 26; i++) stand(d.sign() * d.range(front * 0.62, span * 0.8), d.range(4, 15), d.range(6, tall + 7));
    for (let i = 0; i < 9; i++) stand(d.range(-front * 0.6, front * 0.6), d.range(12, 17), d.range(tall * 0.7, tall + 4));
    this.add(this.bend(fuse(plants)), weed, { name: 'varech' });

    // --- Habitants.
    const shoal = (center, n, radius, speed, spread) => Array.from({ length: n }, () => ({ center: center.map((v, k) => v + d.range(-1, 1) * spread * (k === 1 ? 0.7 : 1)), radius: radius.map((v) => v * d.range(0.9, 1.12)), speed, phase: d.range(0, 1.5), scale: d.range(0.8, 1.25) }));
    const back = film ? -13 : -wallR - 5;
    const scales = (rough = 0.35) => nodes.physical({ color: 0xffffff, vertexColors: true, roughness: rough, metalness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.2, side: THREE.DoubleSide });
    const swim = (g, items, scale, o) => this.add(flock(g.scale(scale, scale, scale), scales(), items, o), null, { name: 'poissons' });
    // Trois espèces du large, chacune sa silhouette et sa taille : un banc serré d'argentés, des fusiliers bleus, quelques grosses carangues.
    swim(fish(0x173a48, 0x8fb0ae, null, 0.3), shoal([4, tall + 3.5, back - 3], 110, [15, 1.4, 6], 0.11, 1.9), 0.13, { wriggle: 0.1, beat: 13, flee: 5 });
    swim(fish(0x123f66, 0x5f93a6, 0x1a5a86, 0.36), shoal([-12, tall * 0.55, back - 6], 46, [12, 1.6, 5], -0.13, 2.2), 0.21, { wriggle: 0.16, beat: 10, flee: 4.5 });
    swim(fish(0x22343a, 0x7f9896, null, 0.5), shoal([6, tall + 1.6, back - 7], 9, [17, 2.4, 6], 0.075, 3), 0.42, { wriggle: 0.2, beat: 6, flee: 3 });
    swim(fish(0xffa22a, 0xffd87a, 0x28304a), [...shoal([-front * 0.7, 3.8, back + 2.5], 16, [2.6, 0.5, 1.8], 0.32, 0.8), ...shoal([front * 0.66, 4.6, back + 2.5], 18, [3, 0.6, 1.8], -0.28, 0.9)], 0.17, { wriggle: 0.09, beat: 9, flee: 2.4 });
    // Une raie traverse, très haut, une fois par minute.
    // (Manta : ailes en faux, bord d'attaque bombé, bord de fuite creusé, deux cornes, le dos taché, le ventre clair.)
    const disc = new THREE.SphereGeometry(1, 40, 14);
    for (let i = 0, p = disc.attributes.position; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const w = Math.abs(x);
      const chord = 0.78 * (1 - w ** 1.6) + 0.06;
      p.setXYZ(i, x * 1.75, y * (0.05 + 0.2 * (1 - w) ** 2.2) + 0.1 * w * w, (z / Math.max(0.12, Math.sqrt(1 - Math.min(0.985, x * x)))) * chord * (z > 0 ? 0.8 : 1) - 0.62 * w ** 1.8 + 0.12);
    }
    disc.computeVertexNormals();
    const horns = [-1, 1].map((s) => paint(tube([[s * 0.2, 0, 0.6], [s * 0.27, -0.02, 0.86], [s * 0.2, -0.05, 1.04]], (t) => 0.07 * (1 - 0.6 * t), { segments: 6, sides: 6 }), 0x16303e));
    const ray = fuse([paint(disc, (x, y, z) => (y < 0.1 * (x / 1.75) ** 2 ? 0xb8d0cc : noise(Math.abs(x) * 5, z * 5) > 0.68 ? 0x7fa0a4 : 0x16303e)), ...horns]);
    const tail = paint(tube([[0, 0, -0.7], [0, 0.03, -1.6], [0, 0, -2.6]], (t) => 0.05 * (1 - 0.8 * t), { segments: 6, sides: 5 }), 0x1c3a4a);
    this.add(flock(fuse([ray, tail]).scale(1.6, 1.6, 1.6), scales(0.6), [{ center: [0, tall + 7, back - 10], radius: [30, 1.5, 9], speed: 0.09, phase: 1, scale: 1 }, { center: [6, tall + 5, back - 14], radius: [24, 1, 7], speed: 0.1, phase: 3.4, scale: 0.7 }], { flap: 0.35, beat: 1.5 }));

    // Méduses : une cloche qui se contracte, des filaments, une lueur de la couleur du moment.
    // Trois espèces : cloche ronde, ombrelle plate à longs filaments, dé à coudre aux bras courts.
    const jellies = [[1, 14, 3.4, 2.1], [0.62, 22, 5.2, 1.3], [1.45, 8, 1.9, 1.5]].map(([tallness, count, long, short]) => {
    const bell = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, 1.75).scale(1, tallness, 1);
    const strands = Array.from({ length: count }, (_, i) => {
      const a = (i / count) * 6.283 + d.range(-0.12, 0.12);
      const len = (i % 2 ? long : short) * d.range(0.7, 1.1);
      return limp(tube([[Math.cos(a) * 0.72, -0.1, Math.sin(a) * 0.72], [Math.cos(a) * 0.6, -len * 0.5, Math.sin(a) * 0.6], [Math.cos(a) * 0.45, -len, Math.sin(a) * 0.45]], (t) => 0.03 * (1.1 - t), { segments: 9, sides: 4 }), (x, y) => Math.min(1, Math.max(0, -y / 3.4)));
    });
    return fuse([bell, ...strands]);
    });
    const jelly = nodes.effect({}, () => {
      const rim = facing().oneMinus().pow(1.7);
      const ribsOf = cos(positionGeometry.x.atan(positionGeometry.z).mul(8)).mul(0.5).add(0.5).mul(0.25);
      return mix(vec3(0.5, 0.75, 1), this.u.accent, 0.55).mul(rim.mul(0.85).add(ribsOf.mul(0.35)).add(0.07)).mul(day).mul(this.u.pulse.max(this.u.beat).mul(0.55).add(0.7)).toVec4(1);
    }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(jellies[[0, 1, 2, 0, 1, 2][i]], jelly);
      const [u, y, z] = [[-0.52, 0.95, 4], [0.45, 1.15, 5], [-0.28, 1.4, 8], [0.85, 0.7, 3.5], [-0.98, 0.75, 4], [0.12, 1.5, 9]][i];
      const home = new THREE.Vector3().setFromMatrixPosition(this.spot(u * front, y * tall, z));
      const s = [0.75, 1, 0.6, 0.85, 1.1, 0.7][i];
      this.move(this.add(m, jelly, { receive: false, name: 'méduse' }), (o, t, _, stir) => {
        // Elle nage d'elle-même ; sur un temps appuyé, sa cloche se ferme davantage.
        const k = Math.sin(t * 1.5 + i * 2) + 1.7 * (stir?.beat ?? 0);
        o.position.set(home.x + Math.sin(t * 0.09 + i) * 1.6, home.y + Math.sin(t * 0.14 + i * 3) * 1.3 + 0.12 * Math.sin(t * 1.5 + i * 2 - 1.2), home.z + Math.cos(t * 0.08 + i) * 1.1);
        o.scale.set(s * (1 - 0.1 * k), s * (1 + 0.12 * k), s * (1 - 0.1 * k));
        o.rotation.z = 0.14 * Math.sin(t * 0.2 + i);
      });
    }

    // --- Avant-plan : galets, coquilles et étoiles sur le sable, herbiers et petits récifs sur les côtés.
    if (film) {
      const e = dice(71);
      const rock = reefRock();
      this.many(boulder(5, 2, 0.5).scale(1, 0.55, 0.8), rock, this.near(e, 420, { low: true, scale: [0.02, 0.1], y: 0.0 }), { cast: true });
      this.many(boulder(9, 4, 0.7).scale(1.2, 0.7, 1), rock, this.near(e, 9, { scale: [0.5, 1], y: 0.1 }));
      const whorl = paint(tube(Array.from({ length: 26 }, (_, i) => [Math.cos(i * 0.72) * 0.09 * (1 - i / 27) * 1.6, i * 0.011, Math.sin(i * 0.72) * 0.09 * (1 - i / 27) * 1.6]), (t) => 0.062 * (1 - 0.93 * t), { segments: 70, sides: 8 }).rotateZ(1.25).translate(0, 0.07, 0), 0xe0bfa0);
      this.many(whorl, coral, this.near(e, 34, { low: true, scale: [0.35, 0.95] }), { cast: true, tints: () => e.pick([0xffffff, 0xf0d0c0, 0xd8b8d0]) });
      const arms = fuse(Array.from({ length: 5 }, (_, i) => paint(tube([[0, 0.03, 0], [0.12, 0.035, 0.01], [0.27, 0.012, 0.03]], (t) => 0.048 * (1 - 0.78 * t), { segments: 8, sides: 8, wobble: 0.2 }), 0xe0542c).rotateY(i * 1.2566)));
      this.many(arms, coral, this.near(e, 9, { low: true, scale: [0.5, 1] }), { cast: true, tints: () => e.pick([0xffffff, 0xffc080, 0xc080ff]) });
      const blades = [];
      for (let i = 0; i < 30; i++) {
        const [h, a, r] = [e.range(0.5, 1.15), e.range(0, 6.28), e.range(0, 0.34)];
        const b = new THREE.PlaneGeometry(0.03, h, 1, 6).translate(0, h / 2, 0);
        const q = b.attributes.position;
        for (let k = 0; k < q.count; k++) q.setXYZ(k, q.getX(k) * (1.1 - (0.7 * q.getY(k)) / h), q.getY(k), 0.32 * h * (q.getY(k) / h) ** 2);
        b.rotateY(a).translate(Math.cos(a) * r, 0, Math.sin(a) * r);
        b.deleteAttribute('normal');
        blades.push(limp(paint(b, (x, y) => (y > h * 0.6 ? 0x8ea23a : 0x4a6424)), (x, y) => Math.min(1, y)));
      }
      const grass = sway(flesh(living, { glow: 0.3, side: THREE.DoubleSide }), { reach: 0.35, speed: 0.8, tall: 1, stir: 0.5 });
      this.many(fuse(blades), grass, [...this.near(e, 95, { scale: [0.7, 1.5] }), ...this.near(e, 60, { low: true, scale: [0.18, 0.42] }), ...this.near(e, 30, { mid: true, scale: [0.25, 0.5] })], { cast: true });
      this.many(species[3][0], coral, [...this.near(e, 7, { scale: [0.8, 1.2] }), ...this.near(e, 7, { mid: true, scale: [0.16, 0.34] })]);
      this.many(species[0][0], coral, [...this.near(e, 7, { scale: [0.7, 1.1] }), ...this.near(e, 6, { mid: true, scale: [0.16, 0.32] })]);
      this.many(species[2][0], coral, this.near(e, 5, { scale: [0.7, 1] }));
    }

    // --- Bulles, en colonnes ; rayons de la surface.
    const pearls = [];
    for (let k = 0; k < 13; k++) {
      const [u, depth] = [d.range(-span * 0.7, span * 0.7), d.range(1, 7)];
      const [x, z] = new THREE.Vector3().setFromMatrixPosition(this.spot(u, 0, depth)).toArray().filter((_, i) => i !== 1);
      for (let i = 0; i < 26; i++) pearls.push({ x: x + d.range(-0.25, 0.25), z: z + d.range(-0.25, 0.25), size: d.range(0.02, 0.085) });
    }
    const film_ = nodes.effect({}, () => vec3(0.6, 0.95, 1).mul(facing().oneMinus().pow(2.2).mul(0.9).add(facing().pow(18).mul(0.6)).add(0.04)).mul(day).toVec4(1), { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.add(shower(new THREE.SphereGeometry(1, 10, 8), film_, pearls, { high: tall + 14, speed: 1.1, drift: 0.12 }), null, { receive: false, name: 'bulles' });
    // Neige marine : ce qui tombe sans fin de la surface, devant la machine comme derrière. C'est elle qui dit qu'il y a de l'eau.
    // La nuit, un grain sur six s'allume : du plancton, qui répond aux temps forts.
    const flake = nodes.effect({}, () => vec4(0), { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.add(suspended(new THREE.IcosahedronGeometry(1, 1).scale(1, 0.7, 0.85), flake, 4000, { box: 11, size: [0.0025, 0.008], fall: 0.035, drift: 0.12, stir: 0.35 }), null, { receive: false, name: 'neige marine' });
    const lot = flake.userData.lot;
    const awake = step(0.83, lot).mul(sin(time.mul(1.3).add(lot.mul(400))).mul(0.5).add(0.5)).mul(this.u.beat.mul(2).add(0.7)).mul(night);
    flake.outputNode = vec3(0.42, 0.6, 0.56).mul(facing().pow(1.5)).mul(0.8).mul(day).add(vec3(0.08, 0.9, 1).mul(awake).mul(2.4)).toVec4(1);
    const lean = this.o.sun;
    shafts(this, Array.from({ length: 13 }, (_, i) => {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(((i - 6) / 6) * front * 1.25 + d.range(-2, 2), 0, d.range(1.5, 12)));
      const h = tall + 20;
      return { from: [p.x + (lean.x / lean.y) * h * 0.8, h, p.z], to: [p.x, 0.5, p.z], wide: d.range(0.8, 2.6), phase: d.next() };
    }), 0x5fd0d8, { gain: 0.11, speed: 0.35 });
  }
}

