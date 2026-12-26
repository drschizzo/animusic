// Les abysses : la machine repose au fond, devant la carcasse du navire qui la portait. Fond de sable
// ridé, membrures brisées, récifs, forêts de varech ; bancs de poissons, méduses, bulles, et la
// surface très loin au-dessus, d'où tombent les rayons.

import * as THREE from 'three';
import { cos, float, materialColor, dot, max, mix, normalView, positionGeometry, positionViewDirection, positionWorld, pow, sin, smoothstep, texture, vec2, vec3, vertexColor, fwidth } from 'three/tsl';
import { mat } from '../../render/materials.js';
import { caustics, concrete } from '../../render/bakery.js';
import { cirripeds, crust, grains, onGround, onSides } from '../../render/reliefs.js';
import { cavity, wear } from '../../render/skins.js';
import { nodes } from '../../render/gpu.js';
import { softTorus } from '../../views/machineKit.js';
import { Place, at, boulder, dice, flock, fuse, limp, noise, paint, shafts, shower, smooth, sway, terrain, time, tube } from './kit.js';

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
    const silt = smoothstep(0.5, 0.72, broad.r.mul(0.6).add(mid.r.mul(0.4))).mul(crest.oneMinus().mul(0.6).add(0.4)).toVar();
    const base = mix(vec3(0.13, 0.105, 0.062), vec3(0.4, 0.34, 0.225), a.a.mul(0.7).add(b.a.mul(0.35))).mul(crest.mul(0.45).add(0.68));
    const shell = mix(vec3(0.5, 0.42, 0.34), vec3(0.52, 0.28, 0.22), smoothstep(0.7, 0.8, a.b));
    return {
      color: mix(mix(mix(base, vec3(0.035, 0.045, 0.022), silt.mul(0.75)), shell, a.b.mul(0.8)), vec3(0.03, 0.022, 0.014), a.c.mul(0.8)).mul(cavity(a.ao, 0.7)),
      rough: float(0.95),
      normal: bumped(a.dh.add(b.dh), embossed(crest.mul(0.026).add(mid.b.mul(0.01)))),
      ao: a.ao.mul(crest.mul(0.35).add(0.65)),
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
function fish(back, belly, stripe) {
  const body = new THREE.SphereGeometry(1, 12, 9).scale(0.2, 0.42, 1);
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
  const livery = (x, y, z) => (stripe && Math.abs(Math.sin(z * 5.2 + 0.6)) < 0.32 ? stripe : y > 0.08 ? back : belly);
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
    const { day, sun } = this.u;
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
      rocks.push(boulder(rocks.length * 3.7 + 1, r > 2 ? 4 : 3, 0.75).scale(r, h, r * d.range(0.7, 1)).rotateY(d.range(0, 6)).translate(x, h * 0.25 + dune(u, depth), z));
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
    const palette = { staghorn: [0xff7a5c, 0xffd0a8], pipes: 0xe8a23a, fan: 0xc83a78, table: 0x3fa890, brain: 0xb8a04a };
    const species = [
      [staghorn(dice(3), ...palette.staghorn), 0.26],
      [staghorn(dice(5), 0x7a5cd0, 0xd8c8ff), 0.16],
      [pipesponge(dice(7), palette.pipes), 0.16],
      [seafan(dice(9), palette.fan), 0.18],
      [table(dice(13), palette.table), 0.12],
      [brain(palette.brain), 0.12],
    ];
    const coral = flesh(day, { side: THREE.DoubleSide });
    const placed = species.map(() => []);
    for (const [u, y, depth, size] of reef) {
      let k = 0;
      for (let q = d.next(); k < species.length - 1 && (q -= species[k][1]) > 0; ) k++;
      placed[k].push(this.spot(u, y, depth, { yaw: d.range(-0.8, 0.8), scale: size * d.range(0.8, 1.3) }));
    }
    species.forEach(([g], k) => placed[k].length && this.many(g, coral, placed[k], { tints: () => new THREE.Color().setHSL(d.next(), 0.15, d.range(0.75, 1)).getHex() }));

    // --- L'épave : quille, membrures qui se referment au-dessus de la scène, bordé arraché.
    const oak = mat.wood(0x564638);
    const iron = mat.gunmetal();
    const timber = [];
    const ribs = [];
    const H = tall + 5.5;
    const L = front * 0.98;
    for (let u = -L, i = 0; u <= L; u += film ? 3.6 : (2 * L) / 15, i++) {
      const shape = 1 - 0.35 * (Math.abs(u) / L) ** 2;
      const cut = [1, 0.92, 0.55, 1, 0.8, 0.98, 0.4, 0.95, 0.7, 1, 0.9, 0.5, 0.96, 0.62, 1, 0.85][i % 16];
      const at_ = (t) => new THREE.Vector3(u + 0.5 * Math.sin(i * 2.1) * t, -0.6 + H * shape * Math.sin(Math.min(1, t * 0.96) * 1.45), -(4.2 + 7.5 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.62)) * shape - 4.6 * t * t));
      const pts = Array.from({ length: 9 }, (_, k) => at_((k / 8) * cut));
      ribs.push({ at: at_, cut, u });
      const g = tube(pts, (t, a) => (0.27 - 0.09 * t) * (Math.abs(Math.cos(a)) > 0.7 || Math.abs(Math.sin(a)) > 0.7 ? 1.08 : 1.24), { segments: 22, sides: 8, wobble: 0.16 });
      timber.push(g);
    }
    for (let k = 0; k < 13; k++) {
      const t = 0.06 + k * 0.068;
      for (let i = 0; i < ribs.length - 1; i++) {
        const [a, b] = [ribs[i], ribs[i + 1]];
        if (t > a.cut - 0.03 || t > b.cut - 0.03 || d.next() < 0.16 + 0.5 * t) continue;
        const [p, q] = [a.at(t), b.at(t)];
        const over = d.range(0.1, 0.7);
        const dir = q.clone().sub(p);
        const len = dir.length() + over;
        const plank = new THREE.BoxGeometry(len, H * 0.062, 0.09, 4, 1, 1);
        const v = plank.attributes.position;
        for (let j = 0; j < v.count; j++) v.setY(j, v.getY(j) + 0.05 * (noise(v.getX(j) * 2 + k, i) - 0.5));
        plank.rotateX(-0.9 * t).applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.atan2(dir.y, dir.x) + d.range(-0.02, 0.02)));
        plank.translate((p.x + q.x) / 2 + over * 0.3 * d.sign(), (p.y + q.y) / 2, (p.z + q.z) / 2 - 0.3);
        timber.push(plank);
      }
    }
    // Quille, et le grand mât couché en travers, sa hune et ses haubans.
    timber.push(new THREE.BoxGeometry(2 * L + 3, 0.7, 0.6, 40, 1, 1).translate(0, 0.1, -4.6));
    const mast = [new THREE.Vector3(-L * 0.95, -0.4, -9), new THREE.Vector3(-L * 0.55, H * 0.75, -12), new THREE.Vector3(-L * 0.2, H * 1.42, -14)];
    timber.push(tube(mast, (t) => 0.42 - 0.2 * t, { segments: 20, sides: 12, wobble: 0.05 }));
    timber.push(tube([[-L * 0.86, H * 0.86, -11], [-L * 0.45, H * 0.9, -12.4], [-L * 0.06, H * 0.8, -13]], (t) => 0.2 - 0.08 * Math.abs(2 * t - 1), { segments: 14, sides: 8 }));
    this.add(this.bend(fuse(timber, true)), oak, { cast: true, name: 'épave' });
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
    const weed = flesh(day, { glow: 0.5, side: THREE.DoubleSide });
    sway(weed, { reach: 1.3, speed: 0.55 });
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
    swim(fish(0x2f7a9c, 0xdff4f0), [...shoal([4, tall + 3.5, back - 3], 90, [15, 1, 5], 0.11, 1.5), ...shoal([-12, tall * 0.55, back - 6], 60, [12, 0.8, 4], -0.13, 1.2)], 0.2, { wriggle: 0.16 * 0.2 * 5, beat: 11 });
    swim(fish(0xffa22a, 0xffd87a, 0x28304a), [...shoal([-front * 0.7, 3.8, back + 2.5], 16, [2.6, 0.5, 1.8], 0.32, 0.8), ...shoal([front * 0.66, 4.6, back + 2.5], 18, [3, 0.6, 1.8], -0.28, 0.9)], 0.17, { wriggle: 0.09, beat: 9 });
    // Une raie traverse, très haut, une fois par minute.
    const ray = paint(new THREE.SphereGeometry(1, 20, 10).scale(1.5, 0.13, 0.85), (x, y) => (y > 0 ? 0x1c3a4a : 0xb8d0cc));
    const tail = paint(tube([[0, 0, -0.7], [0, 0.03, -1.6], [0, 0, -2.6]], (t) => 0.05 * (1 - 0.8 * t), { segments: 6, sides: 5 }), 0x1c3a4a);
    this.add(flock(fuse([ray, tail]).scale(1.6, 1.6, 1.6), scales(0.6), [{ center: [0, tall + 7, back - 10], radius: [30, 1.5, 9], speed: 0.09, phase: 1, scale: 1 }, { center: [6, tall + 5, back - 14], radius: [24, 1, 7], speed: 0.1, phase: 3.4, scale: 0.7 }], { flap: 0.35, beat: 1.5 }));

    // Méduses : une cloche qui se contracte, des filaments, une lueur de la couleur du moment.
    const bell = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, 1.75);
    const strands = Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * 6.283;
      const len = i % 2 ? 3.4 : 2.1;
      return limp(tube([[Math.cos(a) * 0.72, -0.1, Math.sin(a) * 0.72], [Math.cos(a) * 0.6, -len * 0.5, Math.sin(a) * 0.6], [Math.cos(a) * 0.45, -len, Math.sin(a) * 0.45]], (t) => 0.03 * (1.1 - t), { segments: 9, sides: 4 }), (x, y) => Math.min(1, -y / 3.4));
    });
    const jelly = nodes.effect({}, () => {
      const rim = facing().oneMinus().pow(1.7);
      const ribsOf = cos(positionGeometry.x.atan(positionGeometry.z).mul(8)).mul(0.5).add(0.5).mul(0.25);
      return mix(vec3(0.5, 0.75, 1), this.u.accent, 0.55).mul(rim.mul(0.85).add(ribsOf.mul(0.35)).add(0.07)).mul(day).mul(this.u.pulse.mul(0.35).add(0.75)).toVec4(1);
    }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const g = fuse([bell, ...strands]);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(g, jelly);
      const [u, y, z] = [[-0.52, 0.95, 4], [0.45, 1.15, 5], [-0.28, 1.4, 8], [0.85, 0.7, 3.5], [-0.98, 0.75, 4], [0.12, 1.5, 9]][i];
      const home = new THREE.Vector3().setFromMatrixPosition(this.spot(u * front, y * tall, z));
      const s = [0.75, 1, 0.6, 0.85, 1.1, 0.7][i];
      this.move(this.add(m, jelly, { receive: false, name: 'méduse' }), (o, t) => {
        const k = Math.sin(t * 1.5 + i * 2);
        o.position.set(home.x + Math.sin(t * 0.09 + i) * 1.6, home.y + Math.sin(t * 0.14 + i * 3) * 1.3 + 0.12 * Math.sin(t * 1.5 + i * 2 - 1.2), home.z + Math.cos(t * 0.08 + i) * 1.1);
        o.scale.set(s * (1 - 0.1 * k), s * (1 + 0.12 * k), s * (1 - 0.1 * k));
        o.rotation.z = 0.14 * Math.sin(t * 0.2 + i);
      });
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
    const lean = this.o.sun;
    shafts(this, Array.from({ length: 13 }, (_, i) => {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(((i - 6) / 6) * front * 1.25 + d.range(-2, 2), 0, d.range(1.5, 12)));
      const h = tall + 20;
      return { from: [p.x + (lean.x / lean.y) * h * 0.8, h, p.z], to: [p.x, 0.5, p.z], wide: d.range(0.8, 2.6), phase: d.next() };
    }), 0x5fd0d8, { gain: 0.11, speed: 0.35 });
  }
}

