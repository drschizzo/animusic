import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { archetPose, consortState, stringAt, stringRadius, BODY } from '../models/consort.js';
import { sinceNote, sound, struck } from './strikes.js';
import { mat, fx, instanceGlow } from '../render/materials.js';
import { plinth, lamp, finial, lathe } from './parts.js';
import { Kit, cylinder, ring, rod, softBox, softCylinder, toX, toZ } from './machineKit.js';
import { bladeGeometry, volute } from './luthier.js';

const RAIL = 0.1; // de la mèche au rail de sa potence
const PULL = 0.03; // de l'axe d'un montant à la tige de commande
const DROP = 0.052; // du rail à sa console, dessous
const VEIL = new THREE.Color(0xfff0dc);
const VARNISH = [[0x6b3513, 0x57250d, 0x7a4417], [0x4c200e, 0x613013, 0x451a0b]];

/** Demi-contour d'une caisse de longueur 1 : lobe du bas, coin, taille, coin, lobe du haut. */
const HALF = [
  [[0, 0], [0.17, 0], [0.29, 0.07], [0.29, 0.2]],
  [[0.29, 0.2], [0.29, 0.31], [0.205, 0.345], [0.238, 0.415]],
  [[0.238, 0.415], [0.178, 0.43], [0.156, 0.5], [0.156, 0.555]],
  [[0.156, 0.555], [0.156, 0.61], [0.168, 0.668], [0.212, 0.69]],
  [[0.212, 0.69], [0.196, 0.74], [0.235, 0.755], [0.235, 0.815]],
  [[0.235, 0.815], [0.235, 0.94], [0.13, 0.99], [0, 0.99]],
];
const bezier = ([a, b, c, d], u) => [0, 1].map((k) => (1 - u) ** 3 * a[k] + 3 * u * (1 - u) ** 2 * b[k] + 3 * u * u * (1 - u) * c[k] + u ** 3 * d[k]);
const RIGHT = HALF.flatMap((p) => Array.from({ length: 14 }, (_, i) => bezier(p, i / 14)));
/** Contour fermé, dans le sens direct vu de devant. */
const OUTLINE = [...RIGHT, [0, 0.99], ...RIGHT.slice(1).reverse().map(([x, y]) => [-x, y])];

const toEdge = (x, y) => {
  let best = Infinity;
  for (let i = 0; i < OUTLINE.length; i++) {
    const [a, b] = [OUTLINE[i], OUTLINE[(i + 1) % OUTLINE.length]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - a[0] - u * dx, y - a[1] - u * dy));
  }
  return best;
};
/** Voûte : un chant arrondi, une gorge, puis la table monte jusqu'à l'axe. */
const arch = (d) => {
  const s = Math.min(1, Math.max(0, (d - 0.018) / 0.14));
  const edge = d < 0.018 ? 0.006 * Math.sin(Math.PI * Math.min(1, d / 0.018 + 0.18)) : 0;
  return edge + 0.034 * s * s * (3 - 2 * s);
};
const RINGS = [0, 0.02, 0.05, 0.09, 0.15, 0.24, 0.36, 0.5, 0.66, 0.83, 1];
const spine = ([, y]) => [0, 0.24 + 0.56 * y];

/** Table (ou fond, `s` = −1) voûtée d'une caisse de longueur 1 ; `out` : débord sur les éclisses. */
function plate(s = 1) {
  const n = OUTLINE.length;
  const rows = RINGS.map((k) => OUTLINE.map((p) => {
    const c = spine(p);
    const [x, y] = [p[0] + (c[0] - p[0]) * k, p[1] + (c[1] - p[1]) * k];
    return [x, y, s * arch(k ? toEdge(x, y) : 0)];
  }));
  // Chant de la planche, vers les éclisses.
  rows.unshift(OUTLINE.map(([x, y]) => [x, y, -s * 0.012]), rows[0].map((p) => [...p]));
  const pos = [];
  const idx = [];
  rows.forEach((r) => r.forEach((p) => pos.push(...p)));
  for (let j = 0; j < rows.length - 1; j++) {
    if (j === 1) continue; // (arête vive entre le chant et la table)
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [j * n + i, j * n + ((i + 1) % n), (j + 1) * n + i, (j + 1) * n + ((i + 1) % n)];
      s > 0 ? idx.push(a, b, d, a, d, c) : idx.push(a, d, b, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Éclisses : la paroi, un peu en retrait des tables, de z = 0 à −`deep`. */
function ribs(deep) {
  const inset = OUTLINE.map(([x, y]) => [x * 0.965, 0.495 + (y - 0.495) * 0.982]);
  const n = inset.length;
  const pos = [];
  const idx = [];
  for (const z of [0, -deep]) for (const [x, y] of inset) pos.push(x, y, z);
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [i, (i + 1) % n, n + i, n + ((i + 1) % n)];
    idx.push(a, d, b, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 4), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Ruban posé sur la table (filet, ouïes) : `path` [x, y, demi-largeur], à peine au-dessus du bois. */
function inlay(path, closed = false) {
  const n = path.length;
  const pos = [];
  const idx = [];
  path.forEach(([x, y, w], i) => {
    const a = path[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
    const b = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [nx, ny] = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    for (const s of [1, 0, -1]) {
      const [u, v] = [x + nx * w * s, y + ny * w * s];
      pos.push(u, v, arch(toEdge(u, v)) + 0.0028);
    }
  });
  for (let i = 0; i < (closed ? n : n - 1); i++)
    for (const c of [0, 1]) {
      const [a, b, d, e] = [i * 3 + c, i * 3 + c + 1, ((i + 1) % n) * 3 + c, ((i + 1) % n) * 3 + c + 1];
      idx.push(a, b, e, a, e, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Une ouïe en f, côté `s` : deux œillets, une hampe qui s'effile vers eux, deux crans. */
function soundhole(s) {
  const c = new THREE.CatmullRomCurve3([[0.077, 0.483], [0.068, 0.497], [0.075, 0.51], [0.089, 0.5], [0.097, 0.46], [0.109, 0.4], [0.123, 0.345], [0.139, 0.31], [0.154, 0.312], [0.153, 0.33], [0.142, 0.334]].map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'centripetal');
  const path = c.getSpacedPoints(44).map((p, i) => [s * p.x, p.y, 0.0022 + 0.0068 * Math.sin((Math.PI * i) / 44) ** 1.6]);
  if (s < 0) path.reverse();
  const dot = (x, y, r) => Array.from({ length: 9 }, (_, i) => [s * (x + r * Math.cos((Math.PI * i) / 8)), y, Math.max(0.0004, r * Math.sin((Math.PI * i) / 8))]);
  const notch = [[s * 0.094, 0.4, 0.0022], [s * 0.126, 0.405, 0.0022]];
  return [path, dot(0.079, 0.482, 0.0105), dot(0.139, 0.335, 0.0125), notch].map((p) => inlay(p));
}

let shapes = null;
/** Pièces d'une caisse de longueur 1 (partagées par tous les instruments). */
const unit = () => (shapes ??= {
  belly: plate(1),
  back: plate(-1).translate(0, 0, -BODY.deep),
  ribs: ribs(BODY.deep),
  purfling: inlay(OUTLINE.map((p) => { const c = spine(p); const l = Math.hypot(c[0] - p[0], c[1] - p[1]); return [p[0] + ((c[0] - p[0]) * 0.017) / l, p[1] + ((c[1] - p[1]) * 0.017) / l, 0.0017]; }), true),
  holes: [...soundhole(1), ...soundhole(-1)],
});

/** Chevalet d'érable : deux pieds, une taille, deux cœurs évidés, une crête arrondie. */
function bridge(L) {
  const w = 2 * BODY.gap;
  const h = BODY.rise - 0.003;
  const foot = 0.034;
  const s = new THREE.Shape();
  s.moveTo(-w * 0.86, foot);
  s.lineTo(-w * 0.36, foot);
  s.quadraticCurveTo(-w * 0.34, foot + 0.016, 0, foot + 0.018);
  s.quadraticCurveTo(w * 0.34, foot + 0.016, w * 0.36, foot);
  s.lineTo(w * 0.86, foot);
  s.quadraticCurveTo(w * 0.8, foot + 0.02, w * 0.62, foot + 0.028);
  s.quadraticCurveTo(w * 0.6, foot + 0.044, w * 0.86, h - 0.012);
  s.quadraticCurveTo(0, h + 0.012, -w * 0.86, h - 0.012);
  s.quadraticCurveTo(-w * 0.6, foot + 0.044, -w * 0.62, foot + 0.028);
  s.quadraticCurveTo(-w * 0.8, foot + 0.02, -w * 0.86, foot);
  for (const q of [-1, 0, 1]) {
    const hole = new THREE.Path();
    hole.absellipse(q * w * 0.36, foot + (q ? 0.05 : 0.038), q ? 0.008 : 0.006, q ? 0.011 : 0.007, 0, Math.PI * 2);
    s.holes.push(hole);
  }
  // Dressé sur la table : son plan est perpendiculaire aux cordes.
  return new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1, curveSegments: 10 }).translate(0, 0, -0.006).rotateX(Math.PI / 2).scale(1, -1, 1).scale(L, L, L);
}

/** Baguette d'un archet : à peine cambrée vers la mèche, de la tête (x = −l) au bouton (x = 0,03). */
function stick(l) {
  const pts = Array.from({ length: 25 }, (_, i) => {
    const u = i / 24;
    return new THREE.Vector3(0.03 - (l + 0.03) * u, 0, 0.04 - 0.017 * Math.sin(Math.PI * u) ** 1.2);
  });
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 1, 10);
  const { position, normal } = g.attributes;
  for (let j = 0; j <= 40; j++) {
    const c = new THREE.CatmullRomCurve3(pts).getPointAt(j / 40);
    const r = 0.0125 - 0.0045 * (j / 40);
    for (let i = 0; i <= 10; i++) {
      const k = j * 11 + i;
      position.setXYZ(k, c.x + normal.getX(k) * r, c.y + normal.getY(k) * r, c.z + normal.getZ(k) * r);
    }
  }
  return g;
}

/**
 * Rendu du consort (voir consort.js) : violoncelles, altos et violons debout, tenus par le dos ; deux archets par
 * instrument, chacun sur le chariot de sa potence ; devant, sous les caisses, les coupelles où les billes se posent.
 */
export class ConsortView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const look = { gold: mat.gold(), brass: mat.brass(), steel: mat.steel(), dark: mat.gunmetal(), ebony: mat.ebony(), frame: mat.wood(0x4a3020), pale: mat.paleWood(), ivory: mat.ivory(), bore: mat.bore(), felt: mat.felt(0x6e1a1c) };
    const kit = new Kit();
    const baseH = 0.35;
    const [back, front] = [-0.34, o.cupZ + 0.14];
    const base = plinth(model.width, front - back, baseH, { color: 0xffa24d, mounted: model.mounted });
    base.group.position.z = (front + back) / 2;
    this.led = base.led;
    g.add(base.group);
    const floor = baseH + 0.027;

    const varnish = VARNISH[(o.variant ?? 0) % 2].map((c) => mat.wood(c));
    model.bodies.forEach((b) => this.addBody(kit, b, look, varnish[b.index % 3], floor));
    this.addFrame(kit, look, floor);

    // Sommier des coupelles : chaque tige y disparaît, et y tire la commande de sa potence.
    const xs = model.strings.map((s) => s.x);
    const [xa, xb] = [xs[0] - 0.12, xs.at(-1) + 0.12];
    const top = floor + 0.1;
    kit.add(look.frame, softBox(xb - xa, 0.1, 0.13, 0.012).translate((xa + xb) / 2, floor + 0.05, o.cupZ));
    for (const s of [-1, 1]) kit.add(look.brass, rod([xa + 0.01, top, o.cupZ + s * 0.06], [xb - 0.01, top, o.cupZ + s * 0.06], 0.0045, 8));
    if (model.row) {
      this.attachRow();
      const paths = model.strings.map((s, i) => {
        const [x, y, z] = this.rowView.cupGrip(model.row.stations[i]);
        kit.add(look.brass, ring(0.02, 0.009, 0.012, 0.003, 18).translate(x, top + 0.004, z));
        return [[x, y, z], [x, top - 0.05, z]];
      });
      this.rowView.linkCups(g, paths);
    }
    for (const m of kit.build(g, 'consort')) m.userData.mergeable = true;

    this.addStrings(look);
    this.addArchets(look);
    this.lamp = lamp(0xffffff, 0, 8, 1.6);
    this.lamp.position.set(0, o.waistY + 0.4, 1);
    g.add(this.lamp);
    this._c = new THREE.Color();
  }

  instanced(geometry, material, count, name) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData.unfold = true;
    this.group.add(mesh);
    return mesh;
  }

  /** Caisse, manche, volute, touche, chevalet, cordier, chevilles et pique d'un instrument. */
  addBody(kit, b, look, varnish, floor) {
    const { L } = b;
    const at = (geo) => geo.translate(b.x, b.y, b.z);
    const part = (geo) => {
      const g = at(geo.clone().scale(L, L, L));
      g.userData.carved = true;
      return g;
    };
    const u = unit();
    kit.add(varnish, part(u.belly));
    kit.add(varnish, part(u.back));
    kit.add(varnish, part(u.ribs));
    kit.add(look.bore, part(u.purfling));
    for (const h of u.holes) kit.add(look.bore, part(h));
    kit.add(look.pale, at(bridge(L).translate(0, BODY.bridge * L, 0)));
    // Manche, cheviller et volute : une lame de profil, enroulée vers l'avant.
    const zNut = 0.05 - 0.034;
    const neck = [[-0.075, 0.965, 1.5], [-0.028, 1.0, 1.15], [zNut - 0.016, 1.06, 0.92], [zNut - 0.016, BODY.nut - 0.02, 0.9], [zNut - 0.03, BODY.nut + 0.05, 1.15], [zNut - 0.052, BODY.nut + 0.15, 0.85]];
    const curve = new THREE.CatmullRomCurve3(neck.map(([z, y, k]) => new THREE.Vector3(z, y, k)), false, 'centripetal').getSpacedPoints(30).map((p) => [p.x, p.y, p.z]);
    const [p, q] = [curve.at(-2), curve.at(-1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const roll = volute(q, [(q[0] - p[0]) / l, (q[1] - p[1]) / l], -1, 0.046, { turns: 1.6, thin: 0.55 });
    kit.add(varnish, at(bladeGeometry([...curve, ...roll.points].map(([z, y, k]) => [z * L, y * L, k]), { z: 0.026 * L, v: 0.021 * L }).rotateY(-Math.PI / 2)));
    kit.add(varnish, at(toX(cylinder(0.014 * L, 0.066 * L, 0.004, 20)).translate(0, roll.eye[1] * L, roll.eye[0] * L)));
    // Touche d'ébène, bombée, sous les cordes ; elle s'arrête avant le passage des archets.
    const [y0, y1] = [BODY.board, BODY.nut];
    const pos = [];
    const idx = [];
    const M = 10;
    for (let j = 0; j <= 1; j++) {
      const y = [y0, y1][j];
      const w = [0.062, 0.043][j];
      const z = stringAt({ L: 1, x: 0, y: 0, z: 0 }, 1, y)[2] - 0.009;
      for (let i = 0; i <= M; i++) pos.push(w * (2 * i / M - 1), y, z - 0.011 * (2 * i / M - 1) ** 2);
      pos.push(w * 0.86, y, z - 0.034, -w * 0.86, y, z - 0.034);
    }
    const ring0 = M + 3;
    for (let i = 0; i < ring0; i++) {
      const n = (i + 1) % ring0;
      idx.push(i, n, ring0 + n, i, ring0 + n, ring0 + i);
    }
    for (let i = 1; i < ring0 - 1; i++) idx.push(0, i + 1, i, ring0, ring0 + i, ring0 + i + 1);
    const board = new THREE.BufferGeometry();
    board.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    board.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    board.setIndex(idx);
    const hard = board.toNonIndexed();
    hard.computeVertexNormals();
    kit.add(look.ebony, at(hard.scale(L, L, L)));
    kit.add(look.ivory, at(softBox(0.082 * L, 0.011 * L, 0.016 * L, 0.002).translate(0, (y1 + 0.004) * L, 0.044 * L)));
    // Cordier, son attache, ses tendeurs.
    const tail = new THREE.Shape();
    tail.moveTo(-0.028, 0.045);
    tail.quadraticCurveTo(0, 0.03, 0.028, 0.045);
    tail.lineTo(0.074, 0.235);
    tail.quadraticCurveTo(0, 0.252, -0.074, 0.235);
    tail.closePath();
    const plateGeo = new THREE.ExtrudeGeometry(tail, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 8 });
    kit.add(look.ebony, at(plateGeo.translate(0, 0, 0.052).scale(L, L, L)));
    kit.add(look.dark, at(rod([0, 0.05 * L, 0.058 * L], [0, -0.006 * L, 0.012 * L], 0.004, 8)));
    for (let j = 0; j < 4; j++) kit.add(look.gold, at(toZ(cylinder(0.0075 * L, 0.022 * L, 0.002, 14)).translate((j - 1.5) * 0.034 * L, 0.222 * L, 0.078 * L)));
    // Chevilles.
    for (let j = 0; j < 4; j++) {
      const s = j % 2 ? 1 : -1;
      const y = (BODY.nut + 0.035 + 0.028 * j) * L;
      const z = (zNut - 0.026 - 0.006 * j) * L;
      kit.add(look.ebony, at(toX(cylinder(0.0062 * L, 0.11 * L, 0.002, 12)).translate(s * 0.03 * L, y, z)));
      kit.add(look.ebony, at(softBox(0.036 * L, 0.03 * L, 0.011 * L, 0.004).translate(s * 0.098 * L, y, z)));
    }
    // Pique : bouton d'ébène, tige d'acier, pointe dans une rondelle du socle.
    const zp = -(BODY.deep / 2) * L;
    kit.add(look.ebony, at(cylinder(0.018 * L, 0.05 * L, 0.004, 20).translate(0, -0.012 * L, zp)));
    kit.add(look.steel, rod([b.x, floor + 0.004, b.z + zp], [b.x, b.y, b.z + zp], 0.0075, 14));
    kit.add(look.brass, cylinder(0.03, 0.012, 0.003, 22).translate(b.x, floor + 0.006, b.z + zp));
  }

  /** Bâti : un montant dans chaque intervalle, une lisse derrière les caisses, et les consoles des potences. */
  addFrame(kit, look, floor) {
    const m = this.model;
    const o = m.options;
    const zP = -0.04;
    const zB = Math.min(...m.bodies.map((b) => b.z - (BODY.deep + 0.036) * b.L)) - 0.045;
    const y = o.waistY;
    const high = y + 2.4 * o.slot;
    for (const x of m.posts) {
      kit.add(look.dark, rod([x, floor, zP], [x, high, zP], 0.0125, 16));
      kit.add(look.brass, cylinder(0.034, 0.024, 0.004, 22).translate(x, floor + 0.012, zP));
      const knob = finial(0.024, look.brass);
      knob.position.set(x, high + 0.03, zP);
      this.group.add(knob);
      kit.add(look.dark, rod([x, y - 0.2, zP], [x, y - 0.2, zB], 0.008, 10));
    }
    const [xa, xb] = [m.posts[0], m.posts.at(-1)];
    kit.add(look.frame, softBox(xb - xa + 0.08, 0.06, 0.03, 0.006).translate((xa + xb) / 2, y - 0.2, zB - 0.012));
    // Chaque caisse s'appuie sur un tampon de feutre, et une griffe tient son manche.
    for (const b of m.bodies) {
      const zBack = b.z - (BODY.deep + 0.034) * b.L;
      const gap = zBack - zB - 0.003;
      kit.add(look.felt, toZ(cylinder(0.035, Math.max(0.01, gap), 0.004, 20)).translate(b.x, y - 0.2, zB + 0.003 + gap / 2));
    }
    for (const a of m.archets) {
      const yb = a.y - DROP;
      // Commande : du sommier des coupelles au pied du montant, puis une tige (mobile) jusqu'à la console.
      const xc = a.post - a.side * PULL;
      const y0 = floor + 0.075;
      kit.add(look.brass, rod([xc, y0, zP], [xc, y0, o.cupZ - 0.06], 0.005, 10));
      kit.add(look.dark, softBox(0.022, 0.05, 0.03, 0.004).translate(xc, y0, zP));
      for (const h of [floor + 0.42, Math.min(yb - 0.16, o.waistY - 0.34)]) kit.add(look.dark, softBox(PULL + 0.012, 0.012, 0.014, 0.003).translate((xc + a.post) / 2, h, zP));
      const end = o.stringZ + 0.36;
      kit.add(look.dark, softBox(0.016, 0.014, end - zP, 0.003).translate(a.post, yb, (end + zP) / 2));
      kit.add(look.brass, ring(0.024, 0.0165, 0.034, 0.003, 18).translate(a.post, yb, zP));
      // Jambe de force, du montant à la console.
      const low = yb - 0.12;
      if (a.y < y) kit.add(look.dark, rod([a.post, low, zP], [a.post, yb - 0.004, o.stringZ + 0.1], 0.005, 8));
    }
  }

  addStrings(look) {
    const m = this.model;
    this.wires = m.bodies.flatMap((b) => [0, 1, 2, 3].map((place) => ({ b, place, all: b.strings.filter((s) => s.place === place) })));
    const n = this.wires.length;
    const span = (b, place) => {
      const [p, q] = [BODY.bridge, BODY.nut].map((y) => new THREE.Vector3(...stringAt(b, place, b.y + y * b.L)));
      const dir = q.clone().sub(p);
      return { p, q, len: dir.length(), mid: p.clone().add(q).multiplyScalar(0.5), turn: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()) };
    };
    const geo = new THREE.CylinderGeometry(1, 1, 1, 8);
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('instanceGlow', this.glow);
    const cores = this.instanced(geo, instanceGlow(mat.machined()), n, 'cordes');
    // Enveloppe d'une corde frottée : large et régulière tant que l'archet la tient.
    const blur = new THREE.LatheGeometry(Array.from({ length: 17 }, (_, i) => new THREE.Vector2(Math.sin((Math.PI * i) / 16), i / 16 - 0.5)), 12);
    this.blurs = this.instanced(blur, mat.light(0xffffff), n, 'vibration');
    fx(this.blurs);
    this.blurs.castShadow = this.blurs.receiveShadow = false;
    this.blurs.userData.unfold = false;
    this.blurs.setColorAt(0, VEIL);
    const M = new THREE.Matrix4();
    const kit = new Kit();
    this.wires.forEach((w, i) => {
      const { b, place } = w;
      Object.assign(w, span(b, place));
      const r = stringRadius(b, place);
      cores.setMatrixAt(i, M.compose(w.mid, w.turn, new THREE.Vector3(r, w.len, r)));
      const tail = [b.x + (place - 1.5) * 0.034 * b.L, b.y + 0.226 * b.L, b.z + 0.072 * b.L];
      kit.add(look.steel, rod(tail, w.p.toArray(), r * 0.7, 6));
      const peg = [b.x, b.y + (BODY.nut + 0.035 + 0.028 * place) * b.L, b.z - 0.012 * b.L];
      kit.add(look.steel, rod(w.q.toArray(), [peg[0] + (place - 1.5) * 0.008, peg[1], peg[2]], r * 0.6, 6));
    });
    for (const q of kit.build(this.group, 'cordes, bouts')) q.userData.mergeable = true;
  }

  /** Potences, chariots et archets : les mêmes pour tous, une instance chacun. */
  addArchets(look) {
    const m = this.model;
    const n = m.archets.length;
    const W = m.wide;
    const c = m.archets.map((a) => Math.abs(a.post - m.bodies[a.body].x));
    const l = m.hair;
    const [from, to] = [0.1 * W - Math.max(...c) - 0.03, 0.7 * W - Math.min(...c) + 0.09];
    const merged = (fill) => {
      const kit = new Kit();
      fill(kit);
      return kit.build(new THREE.Group(), 'archet').map((q) => [q.geometry, q.material]);
    };
    const many = (parts, name) => parts.map(([geo, material]) => this.instanced(geo, material, n, name));
    this.arms = many(merged((k) => {
      k.add(look.dark, softBox(to - from, 0.012, 0.009, 0.002).translate((from + to) / 2, 0, RAIL));
      for (const x of [from, to]) {
        k.add(look.dark, softBox(0.014, 0.034, 0.024, 0.003).translate(x, 0, RAIL));
        k.add(look.brass, toZ(cylinder(0.014, 0.007, 0.002, 20)).translate(x, 0, RAIL + 0.018));
      }
      // Cordon sans fin, d'une poulie à l'autre ; il tire le chariot.
      for (const s of [-1, 1]) k.add(look.dark, rod([from, s * 0.0135, RAIL + 0.018], [to, s * 0.0135, RAIL + 0.018], 0.0009, 5));
      k.add(look.dark, softBox(0.03, 0.036, 0.018, 0.003).translate(0, 0, RAIL + 0.0035));
      k.add(look.steel, cylinder(0.0065, 2 * DROP - 0.012, 0.002, 12).translate(0, 0, RAIL + 0.0035));
    }), 'potences');
    this.sliders = many(merged((k) => k.add(look.brass, softBox(0.034, 0.03, 0.045, 0.004).translate(0, 0, 0))), 'coulisseaux');
    // L'archet : la mèche passe en z = 0, de x = 0 (le talon) à −l (la tête).
    this.bowParts = many(merged((k) => {
      k.add(mat.wood(0xa3531c), stick(l + 0.012));
      k.add(look.ivory, softBox(0.015, 0.016, 0.042, 0.004).rotateY(0.25).translate(-l - 0.008, 0, 0.02));
      k.add(look.ebony, softBox(0.062, 0.026, 0.03, 0.004).translate(-0.024, 0, 0.0145));
      k.add(look.gold, softBox(0.012, 0.0275, 0.012, 0.002).translate(-0.056, 0, 0.004));
      k.add(look.gold, toX(cylinder(0.0122, 0.024, 0.002, 16)).translate(0.038, 0, 0.04));
      for (const s of [-1, 1]) k.add(look.ivory, cylinder(0.006, 0.0012, 0.0004, 14).translate(-0.026, s * 0.0133, 0.015));
      // Pince et chariot.
      k.add(look.brass, softBox(0.022, 0.03, 0.03, 0.004).translate(0.014, 0, 0.036));
      k.add(look.dark, rod([0.014, 0, 0.045], [0.014, 0, RAIL - 0.01], 0.006, 12));
      k.add(look.brass, softBox(0.05, 0.036, 0.022, 0.005).translate(0.014, 0, RAIL));
    }), 'archets');
    // Tiges de commande : le poids de la bille les tire, et la potence avance.
    const low = 0.35 + 0.027 + 0.09;
    this.pulls = m.archets.map((a) => {
      const pull = new THREE.Group();
      const k = new Kit();
      const [x, y] = [a.post - a.side * PULL, a.y - DROP];
      k.add(look.brass, rod([x, low, -0.04], [x, y + 0.02, -0.04], 0.0042, 10));
      k.add(look.brass, softBox(0.014, 0.018, 0.014, 0.003).translate(x, y + 0.026, -0.04));
      for (const q of k.build(pull, 'commande')) q.userData.mergeable = true;
      this.group.add(pull);
      return pull;
    });
    const hair = softBox(l - 0.03, 0.021, 2 * m.options.hair, 0.0012).translate(-(l + 0.03) / 2, 0, 0);
    this.hairGlow = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    hair.setAttribute('instanceGlow', this.hairGlow);
    this.hairs = this.instanced(hair, instanceGlow(mat.ivory()), n, 'mèches');
    this.reach = c;
    this._arm = new THREE.Matrix4();
    this._bow = new THREE.Matrix4();
    this._ax = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let total = 0;
    let best = 0;
    // Cordes.
    const s1 = (this._s ??= new THREE.Vector3());
    this.wires.forEach((w, i) => {
      let [level, track] = [0, -1];
      for (const s of w.all) {
        const q = consortState(m, s, t);
        if (q.level > level) ({ level, track } = q);
      }
      const color = track >= 0 ? this.trackColors[track] : null;
      if (color && level > 0.003) {
        let since = Infinity;
        for (const s of w.all) since = Math.min(since, sinceNote(s.notes, t));
        sound(this.group, w.p.toArray(), w.q.toArray(), 0.012, color, level, since);
        this._c.copy(color).multiplyScalar(1.5 * level * struck()).toArray(this.glow.array, i * 3);
        const wide = level * w.b.L * (0.0125 + 0.0025 * Math.sin(t * 90 + i));
        this._arm.compose(w.mid, w.turn, s1.set(wide, w.len, wide * 0.3));
        this.blurs.setColorAt(i, this._c.copy(color).lerp(VEIL, 0.45).multiplyScalar(0.3 * level));
      } else {
        this.glow.array.fill(0, i * 3, i * 3 + 3);
        this._arm.makeScale(0, 0, 0);
      }
      this.blurs.setMatrixAt(i, this._arm);
      total += level;
      if (level > best) {
        best = level;
        this._lit = color;
      }
    });
    this.glow.needsUpdate = this.blurs.instanceMatrix.needsUpdate = true;
    if (this.blurs.instanceColor) this.blurs.instanceColor.needsUpdate = true;
    // Archets.
    const [ex, ey, ez] = this._ax;
    m.archets.forEach((a, i) => {
      const p = archetPose(m, a, t);
      const [c, s] = [Math.cos(p.slope), Math.sin(p.slope)];
      ex.set(a.side * c, 0, s);
      ey.set(0, a.side, 0);
      ez.set(-a.side * s, 0, c);
      this._arm.makeBasis(ex, ey, ez).setPosition(a.post, a.y, p.z);
      for (const q of this.arms) q.setMatrixAt(i, this._arm);
      const x = (p.q - this.reach[i]) / c;
      this._bow.makeTranslation(x, 0, 0).premultiply(this._arm);
      for (const q of this.bowParts) q.setMatrixAt(i, this._bow);
      this.hairs.setMatrixAt(i, this._bow);
      this.pulls[i].position.y = -0.022 * p.press;
      // Le coulisseau suit le pivot, sur sa console.
      this._bow.makeTranslation(a.post + ez.x * RAIL, a.y - DROP, p.z + c * RAIL);
      for (const q of this.sliders) q.setMatrixAt(i, this._bow);
      const color = p.track >= 0 ? this.trackColors[p.track] : null;
      if (color) this._c.copy(color).multiplyScalar(0.55 * p.press * p.moving).toArray(this.hairGlow.array, i * 3);
      else this.hairGlow.array.fill(0, i * 3, i * 3 + 3);
    });
    for (const q of [...this.arms, ...this.bowParts, ...this.sliders, this.hairs]) q.instanceMatrix.needsUpdate = true;
    this.hairGlow.needsUpdate = true;
    const energy = Math.min(1, total / 2.5);
    if (best > 0 && this._lit) this.lamp.color.copy(this._lit);
    if (this._lit) this.led.emissive.copy(this._lit);
    this.lamp.intensity = 5 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
