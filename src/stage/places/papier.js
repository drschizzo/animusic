// Théâtre de papier : la scène d'un livre animé. Collines découpées, bois et villages en silhouettes, un
// soleil qui tourne, des nuages, des étoiles et des oiseaux pendus à leurs fils, deux rideaux plissés.
// Tout tient à quelque chose : une languette au sol, ou un fil qui monte au cintre.

import * as THREE from 'three';
import { atan, attribute, dot, float, floor, fract, fwidth, max, mix, positionWorld, sin, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { mat } from '../../render/materials.js';
import { concrete, surface } from '../../render/bakery.js';
import { onGround, pulp } from '../../render/reliefs.js';
import { cavity } from '../../render/skins.js';
import { nodes } from '../../render/gpu.js';
import { windAt } from '../../core/gust.js';
import { Place, carried, dice, flock, fuse, limp, noise, paint, shower, smooth, time } from './kit.js';

const { recipe, bumped, embossed } = nodes;

/** Papier peint au sommet : la matière de la machine, une couleur par pièce. */
const painted = (side = THREE.FrontSide) => Object.assign(mat.chrome(), { color: new THREE.Color(0xffffff), vertexColors: true, side });

/** Le sol : de grands carreaux de papier crème, pliés, à peine différents. */
function sheets() {
  const m = nodes.standard({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  const r = recipe('place:sheets', () => {
    const p = positionWorld.xz;
    const a = onGround(pulp());
    const b = onGround(pulp(), { scale: 3.3, turn: true, shift: 0.2 });
    const far = texture(concrete(), p.div(9.3)).toVar();
    const q = vec2(p.x.add(p.y), p.x.sub(p.y)).div(3.4);
    const cell = floor(q);
    const h = fract(sin(dot(cell, vec2(41.3, 289.1))).mul(43758.5453));
    const f = fract(q).sub(0.5).abs();
    const px = max(fwidth(q.x), fwidth(q.y));
    const edge = float(0.5).sub(max(f.x, f.y));
    const fold = smoothstep(px.mul(1.5).add(0.006), 0, edge).mul(smoothstep(0.2, 0.03, px));
    const checker = fract(cell.x.add(cell.y).mul(0.5)).mul(2);
    const tint = mix(vec3(0.62, 0.5, 0.34), vec3(0.69, 0.58, 0.42), checker).mul(h.mul(0.06).add(0.95));
    return { color: tint.mul(a.a.mul(0.14).add(b.a.mul(0.2)).add(0.78)).add(a.b.mul(0.06)).mul(a.c.mul(-0.22).add(1)).mul(far.a.mul(0.12).add(0.92)).mul(fold.mul(-0.2).add(1)).mul(cavity(a.ao, 0.4)).mul(nodes.seated(p, float(0.5))), normal: bumped(a.dh.add(b.dh.mul(0.7)), embossed(fold.mul(-0.003))) };
  });
  return Object.assign(m, { colorNode: r.color, normalNode: r.normal });
}

const RIM = 0xfdf6e6; // la tranche, là où les ciseaux sont passés

/** Feuille découpée le long d'un profil y = h(u), debout à la profondeur z ; sa tranche est blanche. */
function cutout(u0, u1, h, z, hex, { step = 0.45, thick = 0.09, foot = -0.4 } = {}) {
  const n = Math.ceil((u1 - u0) / step);
  const pos = [];
  const col = [];
  const [body, rim] = [new THREE.Color(hex), new THREE.Color(RIM)];
  const quad = (a, b, c, d, color) => {
    for (const v of [a, b, c, a, c, d]) pos.push(...v);
    for (let i = 0; i < 6; i++) col.push(color.r, color.g, color.b);
  };
  for (let i = 0; i < n; i++) {
    const [x0, x1] = [u0 + ((u1 - u0) * i) / n, u0 + ((u1 - u0) * (i + 1)) / n];
    const [y0, y1] = [h(x0), h(x1)];
    const lip = 0.07;
    quad([x0, foot, z], [x1, foot, z], [x1, y1 - lip, z], [x0, y0 - lip, z], body);
    quad([x0, y0 - lip, z], [x1, y1 - lip, z], [x1, y1, z], [x0, y0, z], rim);
    quad([x0, y0, z], [x1, y1, z], [x1, y1, z - thick], [x0, y0, z - thick], rim);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Forme découpée : contour [[x, y], …], épaisseur, un liseré blanc derrière. */
function shape(points, hex, thick = 0.06, rim = 0.035) {
  const extrude = (pts, depth, z) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map((p) => new THREE.Vector2(...p))), { depth, bevelEnabled: false }).translate(0, 0, z);
  const front = paint(extrude(points, thick, 0), hex);
  if (!rim) return front;
  const c = points.reduce((s, p) => [s[0] + p[0] / points.length, s[1] + p[1] / points.length], [0, 0]);
  const grown = points.map(([x, y]) => {
    const l = Math.hypot(x - c[0], y - c[1]) || 1;
    return [x + ((x - c[0]) / l) * rim, y + ((y - c[1]) / l) * rim];
  });
  return fuse([front, paint(extrude(grown, thick * 0.6, -thick * 0.6), RIM)]);
}
const star = (n, R, r, turn = 0) => Array.from({ length: 2 * n }, (_, i) => [Math.sin((i * Math.PI) / n + turn) * (i % 2 ? r : R), Math.cos((i * Math.PI) / n + turn) * (i % 2 ? r : R)]);
const disc = (R, n = 40) => star(n / 2, R, R);

/** Nuage : des ronds collés les uns sur les autres, sur trois épaisseurs. */
function cloud(d, w) {
  const list = [];
  for (let k = 0; k < 3; k++) {
    const n = 6 - k;
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1) - 0.5) * w * (1 - k * 0.12);
      const r = w * 0.17 * (1.15 - 1.5 * (u / w) ** 2) * d.range(0.85, 1.15);
      list.push(paint(new THREE.CylinderGeometry(r, r, 0.07, 26).rotateX(Math.PI / 2).translate(u, r * 0.55 - k * 0.12 * w * 0.5, k * 0.2), [0xe4eef0, 0xf4f4ee, 0xffffff][k]));
    }
  }
  return fuse(list);
}

/** Arbre de papier : trois cônes plissés, ou une boule de disques croisés. */
function tree(d, kind, hex) {
  const list = [paint(new THREE.CylinderGeometry(0.07, 0.1, 1.1, 6).translate(0, 0.5, 0), 0x9a6a44)];
  if (kind) for (let i = 0; i < 3; i++) list.push(paint(new THREE.ConeGeometry(0.85 - i * 0.2, 1.15, 9, 1).rotateY(i * 0.5).translate(0, 1.3 + i * 0.62, 0), i % 2 ? new THREE.Color(hex).lerp(new THREE.Color(RIM), 0.16).getHex() : hex));
  else for (let i = 0; i < 4; i++) list.push(paint(new THREE.CylinderGeometry(0.85, 0.85, 0.05, 24).rotateX(Math.PI / 2).rotateY((i * Math.PI) / 4).translate(0, 1.75, 0), i % 2 ? hex : new THREE.Color(hex).lerp(new THREE.Color(RIM), 0.2).getHex()));
  return fuse(list);
}

/** Maison : murs, pignon, toit plié, fenêtres. */
function house(d, wall, roof, panes) {
  const [w, h] = [d.range(1.1, 1.7), d.range(1.1, 2)];
  const list = [paint(new THREE.BoxGeometry(w, h, 1.1).translate(0, h / 2, 0), wall)];
  const gable = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, w * 0.55)]), { depth: 1.1, bevelEnabled: false }).translate(0, h, -0.55);
  list.push(paint(gable, wall));
  const len = Math.hypot(w / 2, w * 0.55) + 0.16;
  for (const s of [-1, 1]) list.push(paint(new THREE.BoxGeometry(len, 0.06, 1.35).rotateZ(-s * Math.atan2(w * 0.55, w / 2)).translate((s * w) / 4 + s * 0.04, h + w * 0.275 + 0.03, 0), roof));
  for (const x of [-0.28, 0.28]) panes.push(limp(new THREE.BoxGeometry(0.24, 0.34, 0.05).translate(x * w, h * 0.62, 0.56), () => 0)), list.push(paint(new THREE.BoxGeometry(0.32, 0.42, 0.03).translate(x * w, h * 0.62, 0.55), RIM));
  list.push(paint(new THREE.BoxGeometry(0.28, 0.5, 0.05).translate(0, 0.25, 0.56), roof));
  return fuse(list);
}

/** Fenêtres des maisons : du papier bleu, le jour ; le soir une lampe s'allume derrière, l'une après l'autre (`limp` : son tour). */
function windows(lit) {
  const m = nodes.standard({ color: 0x35507c, roughness: 0.95, metalness: 0 });
  const lot = attribute('limp', 'float');
  const on = smoothstep(lot, lot.add(0.012), lit);
  const flame = sin(time.mul(7).add(lot.mul(90))).mul(sin(time.mul(4.3).add(lot.mul(50)))).mul(0.06).add(0.94);
  m.emissiveNode = mix(vec3(1, 0.36, 0.07), vec3(1, 0.5, 0.15), fract(lot.mul(17))).mul(on).mul(flame).mul(1.9);
  return m;
}

/** Oiseau plié : corps, tête, deux ailes. Il regarde vers +z. */
function bird(hex) {
  const tri = (...pts) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...pts, pts[0], pts[2], pts[1]].flat(), 3));
    g.computeVertexNormals();
    return paint(g, hex);
  };
  return fuse([
    tri([0, 0.05, 0.75], [0.16, 0.05, 0], [0, -0.18, 0]),
    tri([0, 0.05, 0.75], [-0.16, 0.05, 0], [0, -0.18, 0]),
    tri([0, 0.05, -1], [0.16, 0.05, 0], [0, -0.18, 0]),
    tri([0, 0.05, -1], [-0.16, 0.05, 0], [0, -0.18, 0]),
    tri([0, 0.05, 0.75], [0, 0.35, 0.95], [0, 0.02, 0.45]),
    tri([0.08, 0.05, 0.38], [1.35, 0.05, -0.15], [0.08, 0.05, -0.42]),
    tri([-0.08, 0.05, 0.38], [-1.35, 0.05, -0.15], [-0.08, 0.05, -0.42]),
  ]);
}

export class Papier extends Place {
  constructor() {
    super('papier');
    this.floor = sheets();
  }

  build({ film, wallR }) {
    const d = dice(23);
    const { span, front, tall } = this;
    const { day, accent, sun, night, lit } = this.u;
    const loft = tall + 22; // le cintre, hors champ : les fils y montent
    // --- Le ciel : une feuille dégradée, et les rayons du soleil découpés dedans.
    this.sky((dir) => {
      const up = dir.y.clamp(-0.2, 1);
      const base = mix(mix(vec3(0.93, 0.8, 0.62), vec3(0.6, 0.8, 0.79), smoothstep(0.0, 0.34, up)), vec3(0.27, 0.56, 0.66), smoothstep(0.25, 0.95, up));
      // Le soir, il reste de la braise à l'horizon.
      const ember = mix(vec3(1), vec3(2.2, 1.15, 0.62), smoothstep(0.4, 0.02, up).mul(night));
      const from = vec2(dir.x.sub(0.16), up.sub(0.3));
      const beams = smoothstep(-0.05, 0.05, sin(atan(from.x, from.y).mul(14))).mul(0.055);
      const grain = texture(surface(), vec2(atan(dir.x, dir.z.negate()).mul(5), up.mul(7))).a.mul(0.05).add(0.97);
      return mix(base.add(beams.mul(smoothstep(1.4, 0.2, max(from.x.abs(), from.y.abs())))), accent, 0.06).mul(ember).mul(grain).mul(day).mul(sun.y.mul(0).add(0.74));
    });

    // --- Collines, de la plus proche (la plus soutenue) à la plus lointaine (presque le ciel).
    const layers = [
      [2.6, 1.6, 0x3f8f78, 1.6, 0.16], [5.2, 3.4, 0x63ab84, 2.6, 0.11], [9, 6, 0x94c49a, 4, 0.075], [14.5, 9.2, 0x7fb6b4, 6, 0.055], [22, 13.4, 0xa4cccb, 8, 0.04], [32, 18.5, 0xc4dcd8, 9, 0.03],
    ];
    const hills = [];
    const tops = [];
    layers.forEach(([depth, h, hex, amp, f], k) => {
      const lift = film ? 1 : 0.9;
      const profile = (u) => (h + amp * (noise(u * f + k * 9.1, k) - 0.5) * 2 + (k > 2 ? amp * 0.5 * Math.abs(((u * f * 1.7 + k * 3.3) % 2) - 1) : 0) + smooth(front * 0.7, front * 1.6, Math.abs(u)) * h * 0.4) * lift;
      tops.push([depth, profile]);
      hills.push(cutout(-span, span, profile, -depth, hex));
      // Chaque crête est doublée d'une bande plus claire, collée devant.
      hills.push(cutout(-span, span, (u) => profile(u) * 0.72 - 0.5, -depth + 0.35, new THREE.Color(hex).lerp(new THREE.Color(k < 3 ? 0xf0d890 : 0xffffff), 0.16).getHex()));
    });
    const sheet = painted(THREE.DoubleSide);
    this.add(this.bend(fuse(hills)), sheet, { cast: true, name: 'collines' });

    // --- Villages et bois sur les crêtes. Chacun prend sa place au sol, et rien ne pousse à travers un voisin.
    const taken = [];
    const free = (u, depth, r) => {
      const [x, z, nx, nz] = this.edge(u);
      const [px, pz] = [x + nx * depth, z + nz * depth];
      if (taken.some((o) => Math.hypot(o.x - px, o.z - pz) < o.r + r)) return false;
      taken.push({ x: px, z: pz, r });
      return true;
    };
    const town = [];
    const lights = [];
    for (const [centre, n] of [[-front * 0.52, 7], [front * 0.6, 8], [-span * 0.62, 6], [span * 0.55, 6]])
      for (let i = 0; i < n; i++) {
        const [depth, profile] = tops[1 + (i % 2)];
        const u = centre + (i - n / 2) * 1.75;
        const scale = d.range(0.9, 1.35);
        let panes;
        const home = house(d, d.pick([0xf6ead2, 0xf4c878, 0xe9b8a4, 0xbfdcd8]), d.pick([0xd9543a, 0x2f78a8, 0x7a62b0, 0xe08a3c]), (panes = []));
        home.computeBoundingBox(); // (débords du toit compris)
        if (free(u, depth + 0.5, Math.hypot(home.boundingBox.max.x, home.boundingBox.max.z) * scale)) {
          const stand = this.spot(u, profile(u) - 0.55, depth + 0.5, { yaw: d.range(-0.25, 0.25), scale });
          town.push(home.applyMatrix4(stand));
          panes.forEach((g, k) => lights.push(limp(g, () => 0.05 + 0.9 * noise(lights.length * 7.3 + k, i * 1.9)).applyMatrix4(stand)));
        }
      }
    this.add(fuse(town), painted(), { cast: true, name: 'villages' });
    this.add(fuse(lights), windows(lit), { name: 'fenêtres' });
    const greens = [0x2f7d6a, 0x4a9c6c, 0xe08a3c, 0xd9543a, 0xe8b440];
    const woods = greens.map(() => []);
    for (let n = 0; n < greens.length * 26; n++) {
      const k = n % greens.length;
      const layer = n % 3;
      const [depth, profile] = tops[layer];
      for (let tries = 0; tries < 30; tries++) {
        const u = d.range(-span * 0.9, span * 0.9);
        const scale = d.range(0.8, 1.7) * (1 + layer * 0.25);
        const [r, y] = [0.87 * scale, profile(u) - 0.35];
        // Le feuillage commence au-dessus de la crête, même quand elle monte à côté.
        if (Math.max(profile(u - r), profile(u + r)) > y + 0.7 * scale) continue;
        if (!free(u, depth + 0.04, r + 0.06)) continue;
        woods[k].push(this.spot(u, y, depth + 0.04, { yaw: d.range(0, 3), scale }));
        break;
      }
    }
    woods.forEach((list, k) => this.many(tree(d, k % 2 === 0, greens[k]), painted(THREE.DoubleSide), list, { cast: true, name: 'arbres' }));

    // --- Mobiles : soleil, nuages, étoiles, montgolfières, chacun à son fil.
    const threads = [];
    const string = (p, x = 0, y = 0) => threads.push(new THREE.CylinderGeometry(0.012, 0.012, 1, 4).translate(0, 0.5, 0).applyMatrix4(new THREE.Matrix4().makeScale(1, Math.max(0.1, loft - p.y - y), 1).setPosition(p.x + x, p.y + y, p.z)));
    const sunAt = new THREE.Vector3().setFromMatrixPosition(this.spot(front * 0.34, tall + 3.6, 17));
    const face = new THREE.Group();
    const rays = [star(16, 4.6, 3.3), star(16, 4, 2.9, 0.098)].map((pts, i) => new THREE.Mesh(shape(pts, i ? 0xf6b23c : 0xee7a3c, 0.12, 0.09).translate(0, 0, i * 0.35), painted()));
    const heart = new THREE.Mesh(fuse([shape(disc(2.6), 0xf8cf5c, 0.14, 0.08).translate(0, 0, 0.75), shape(disc(1.75), 0xfbe08a, 0.12, 0.06).translate(0, 0, 1.05)]), painted());
    face.add(...rays, heart);
    face.position.copy(sunAt);
    face.quaternion.setFromRotationMatrix(this.spot(front * 0.34, 0, 0));
    this.add(face, null, { cast: true, name: 'soleil' });
    this.move(rays[0], (o, t) => (o.rotation.z = t * 0.05));
    this.move(rays[1], (o, t) => (o.rotation.z = -t * 0.035));
    // Il est monté et descendu par ses fils : bas le matin et le soir, derrière les collines.
    const own = threads.length;
    for (const x of [-1.6, 1.6]) string(sunAt, x, 1.9);
    const line = this.add(fuse(threads.splice(own)), nodes.standard({ color: 0xf4ead6, roughness: 1 }), { receive: false, name: 'fils' });
    const low = (o, base) => (_, t, energy, stir, hours) => (o.position.y = base + (hours?.rise ?? 0) * 0.72);
    this.move(face, low(face, sunAt.y));
    this.move(line, low(line, 0));

    const hang = (g, u, y, depth, { swing = 0.03, scale = 1, lines = [0], top = 0, name = 'mobile' } = {}) => {
      const m = this.spot(u, y, depth, { scale });
      const o = this.add(new THREE.Mesh(g, painted(THREE.DoubleSide)), null, { cast: depth < 12, name });
      m.decompose(o.position, o.quaternion, o.scale);
      const home = o.quaternion.clone();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const phase = d.range(0, 9);
      for (const x of lines) {
        const p = new THREE.Vector3(x * scale, 0, 0).applyQuaternion(home).add(o.position);
        string(p, 0, top * scale);
      }
      // Un mobile tourne un peu sur son fil ; il ne s'en éloigne jamais.
      // Quand le vent passe, il pivote sur ses fils et reprend sa place en oscillant.
      this.move(o, (it, t, energy, stir) => {
        const blown = windAt(stir?.gust, it.position.x);
        it.quaternion.copy(home).multiply(q.setFromEuler(e.set(0, swing * Math.sin(t * 0.5 + phase) + swing * 0.5 * Math.sin(t * 0.83 + phase * 2) + blown * (swing + 0.12) * 2.2 * (0.7 + 0.5 * Math.sin(t * 2.6 + phase)), 0)));
      });
      return o;
    };
    for (const [u, y, depth, w] of [[-0.62, 1.12, 7, 5.5], [-0.2, 1.5, 12, 6.5], [0.72, 1.34, 7, 5], [0.1, 1.24, 20, 7], [-1.05, 1.3, 5, 6], [1.2, 1.2, 5, 6.5], [-0.42, 1.75, 18, 8], [0.95, 1.7, 15, 7]]) hang(cloud(d, w), u * front, y * tall, depth, { swing: 0.06, lines: [-w * 0.2, w * 0.2], top: w * 0.18, name: 'nuage' });
    for (let i = 0; i < 16; i++) {
      const r = d.range(0.28, 0.6);
      hang(shape(star(5, r, r * 0.45), d.pick([0xf8cf5c, 0xee6a4c, 0xffffff, 0x3f9fb4]), 0.05), d.range(-front * 1.2, front * 1.2), tall * d.range(1.02, 1.7), d.range(1.5, 9), { swing: 0.9, top: r * 0.85, name: 'étoile' });
    }
    const balloon = (a, b) => {
      const list = [];
      const prof = Array.from({ length: 13 }, (_, i) => {
        const t = (i / 12) * Math.PI * 0.86;
        return [Math.sin(t) * 1.7 * (1 - 0.12 * (i / 12)), 1.9 * Math.cos(t)];
      });
      for (let i = 0; i < 12; i++) {
        // Un fuseau par couleur, plié sur sa longueur.
        const lobe = new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(...p)), 2, (i / 12) * Math.PI * 2, Math.PI / 6);
        list.push(paint(lobe, i % 2 ? a : b));
      }
      list.push(paint(new THREE.CylinderGeometry(0.42, 0.34, 0.5, 8).translate(0, -2.9, 0), 0xb98a58));
      for (let i = 0; i < 4; i++) list.push(paint(new THREE.CylinderGeometry(0.015, 0.015, 1.1, 4).translate(Math.cos(i * 1.571) * 0.38, -2.1, Math.sin(i * 1.571) * 0.38), 0x6a4a34));
      return fuse(list);
    };
    hang(balloon(0xd9543a, 0xf6ead2), -front * 0.8, tall * 1.18, 6.5, { swing: 0.35, scale: 1.15, top: 1.88, name: 'montgolfière' });
    hang(balloon(0x2f86b8, 0xf0b43a), front * 1.0, tall * 1.42, 11, { swing: 0.3, scale: 0.9, top: 1.88, name: 'montgolfière' });
    this.add(fuse(threads), nodes.standard({ color: 0xf4ead6, roughness: 1 }), { receive: false, name: 'fils' });

    // --- Oiseaux pliés, qui planent au-dessus des collines.
    const back = film ? -15 : -wallR - 7;
    const flight = (n, y, r) => Array.from({ length: n }, () => ({ center: [d.range(-3, 3), y + d.range(-1.4, 1.4), back + d.range(-2, 2)], radius: [r * d.range(0.8, 1.1), 0.8, 5], speed: 0.1 * d.range(0.9, 1.1), phase: d.range(0, 6.28), scale: d.range(0.38, 0.62) }));
    this.add(flock(bird(0xffffff), painted(THREE.DoubleSide), flight(15, tall * 1.15, 18), { flap: 0.5, beat: 5, glide: 0.22 }), null, { name: 'oiseaux' });
    this.add(flock(bird(0xee6a4c), painted(THREE.DoubleSide), flight(9, tall * 1.45, 14).map((o) => ({ ...o, speed: -o.speed })), { flap: 0.5, beat: 5.6, glide: 0.22 }), null, { name: 'oiseaux' });

    // --- Le cadre du théâtre : deux rideaux plissés et leur lambrequin.
    const drapes = [];
    // Plis roulés à la main, jamais deux pareils : serrés sous la tringle, ils s'ouvrent vers l'ourlet et y ondulent.
    // (Tous restent entre z − 0,4 et z : le galon passe devant sans les toucher.)
    const pleat = (u0, u1, y0, y1, hex, z) => {
      const n = Math.round(Math.abs(u1 - u0) / 0.62);
      const [nx, ny] = [n * 10, 14];
      const low = typeof y0 === 'function' ? y0 : () => y0;
      const c = new THREE.Color(hex);
      const g = new THREE.PlaneGeometry(1, 1, nx, ny);
      const p = g.attributes.position;
      const col = new Float32Array(p.count * 3);
      for (let k = 0; k < p.count; k++) {
        const [s, v] = [p.getX(k) + 0.5, p.getY(k) + 0.5]; // le long de la tringle ; de l'ourlet à la tringle
        const u = u0 + (u1 - u0) * s;
        const open = 0.55 + 0.45 * (1 - v) ** 0.7;
        const at = s * n + 0.55 * (noise(u * 0.9, 3) - 0.5) + 0.22 * (1 - v) * (noise(u * 1.3, v * 2.2, 7) - 0.5);
        const fold = 0.5 + 0.5 * Math.cos(at * 6.2832);
        const deep = (0.65 + 0.35 * noise(Math.floor(at) * 7.3, 1)) * open;
        p.setXYZ(k, u, low(u) + (y1 - low(u)) * v, z - 0.4 * (1 - fold ** 0.8 * deep));
        col.set([c.r, c.g, c.b].map((x) => x * (0.62 + 0.38 * fold)), k * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      return g;
    };
    const wing = film ? 18.5 : front * 0.86;
    const high = tall + 8.5;
    for (const s of [-1, 1]) {
      drapes.push(pleat(s * wing, s * (wing + 7.5), 0, high + 2, 0xc8402e, -0.9));
      drapes.push(pleat(s * (wing + 1.2), s * (wing + 6.5), 0.9, 1.35, 0xf0b43a, -0.42));
      drapes.push(pleat(s * (wing - 1), s * (wing + 8), high - 1, high + 3, 0xa83224, -0.35));
    }
    const scallop = (u) => high + 0.6 - 1.5 * Math.abs(Math.sin((u / 5.2) * Math.PI));
    drapes.push(pleat(-wing - 8, wing + 8, scallop, high + 4, 0xc8402e, -1.4));
    drapes.push(pleat(-wing - 8, wing + 8, (u) => scallop(u) - 0.35, high + 0.4, 0xf0b43a, -1.75));
    this.add(this.bend(fuse(drapes)), painted(THREE.DoubleSide), { cast: true, name: 'rideaux' });

    // --- Avant-plan : l'établi du maquettiste. Chutes de papier, crayons, touffes découpées sur les côtés.
    if (film) {
      const e = dice(97);
      const scrap = shape([[-0.2, -0.09], [0.16, -0.12], [0.22, 0.07], [-0.04, 0.13]], 0xffffff, 0.006, 0).rotateX(-Math.PI / 2);
      this.many(scrap, painted(THREE.DoubleSide), this.near(e, 150, { low: true, scale: [0.3, 1], y: 0.012 }), { cast: true, tints: () => e.pick([0xee6a4c, 0x3f9fb4, 0xf0a93a, 0x7a62b0, 0x4fae7c, 0xf6ead2]) });
      const tuft = [];
      for (let i = 0; i < 11; i++) {
        const h = e.range(0.45, 1.1);
        const b = new THREE.BufferGeometry();
        const [w, lean] = [0.06, e.range(-0.25, 0.25)];
        b.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, 0, w, 0, 0, lean * 0.4 + w * 0.7, h * 0.55, 0.05, -w, 0, 0, lean * 0.4 + w * 0.7, h * 0.55, 0.05, lean * 0.4 - w * 0.7, h * 0.55, 0.05, lean * 0.4 - w * 0.7, h * 0.55, 0.05, lean * 0.4 + w * 0.7, h * 0.55, 0.05, lean, h, 0.16], 3));
        b.computeVertexNormals();
        tuft.push(paint(b, e.pick([0x2f7d6a, 0x4a9c6c, 0x7ab86c])).rotateY(e.range(0, 6.28)).translate(e.range(-0.25, 0.25), 0, e.range(-0.25, 0.25)));
      }
      this.many(fuse(tuft), painted(THREE.DoubleSide), [...this.near(e, 34, { scale: [0.8, 1.4] }), ...this.near(e, 18, { mid: true, scale: [0.3, 0.7] })]);
      const pencil = (len, hex) => fuse([
        paint(new THREE.CylinderGeometry(0.17, 0.17, len, 6).translate(0, len / 2, 0), hex),
        paint(new THREE.CylinderGeometry(0.055, 0.165, 0.42, 24).translate(0, len + 0.21, 0), 0xe4bf8c),
        paint(new THREE.CylinderGeometry(0.008, 0.055, 0.16, 16).translate(0, len + 0.5, 0), 0x2a2a30),
        paint(new THREE.CylinderGeometry(0.175, 0.175, 0.3, 24).translate(0, -0.12, 0), 0xc8b070),
        paint(new THREE.CylinderGeometry(0.16, 0.16, 0.26, 24).translate(0, -0.38, 0), 0xe88a8a),
      ]).rotateZ(Math.PI / 2).translate(len / 2, 0.15, 0);
      this.add(fuse([pencil(4.6, 0xf0b43a).rotateY(0.32).translate(-11.4, 0, 8.2), pencil(3.4, 0x2f78a8).rotateY(-0.5).translate(6.4, 0, 7.6), pencil(2.6, 0xd9543a).rotateY(2.6).translate(12.4, 0, 6.6)]), painted(), { cast: true, name: 'crayons' });
    }

    // --- Confettis.
    const bits = [];
    for (let i = 0; i < 190; i++) {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(d.range(-front * 1.4, front * 1.4), 0, d.range(0.6, 10)));
      bits.push({ x: p.x, z: p.z, size: d.range(0.045, 0.09) });
    }
    const square = new THREE.PlaneGeometry(1.4, 1);
    const confetti = nodes.standard({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide, emissive: 0x4a453e });
    const rain = shower(square, confetti, bits, { high: tall + 9, speed: -0.55, spin: 2.4, drift: 0.5 });
    bits.forEach((_, i) => rain.setColorAt(i, new THREE.Color(d.pick([0xee6a4c, 0x3f9fb4, 0xf0a93a, 0x7a62b0, 0xffffff]))));
    this.add(rain, null, { receive: false, name: 'confettis' });
    // Le vent en ramasse une poignée, avec des chutes de papier.
    carried(this, new THREE.PlaneGeometry(1, 0.7).rotateX(-Math.PI / 2), nodes.standard({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide, emissive: 0x4a453e }), 130, { size: [0.07, 0.19], low: 0.3, high: tall * 0.8, name: 'papiers au vent', tints: (q) => q.pick([0xee6a4c, 0x3f9fb4, 0xf0a93a, 0x7a62b0, 0xffffff]) });
  }
}

