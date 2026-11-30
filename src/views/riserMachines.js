import * as THREE from 'three';
import { mat } from '../render/materials.js';
import { lowerBound } from '../core/util.js';

/**
 * Mécanismes d'estrade (style « billes ») : les faces visibles d'une estrade (l'avant et
 * les deux côtés) portent une bande de petites machines entraînées par l'instrument qui
 * joue dessus. Rien de décoratif au hasard : chaque pièce dit quelque chose du jeu.
 *   engrenages : avancent d'une dent à chaque note (cliquet), en sens alternés ;
 *   manomètre : l'aiguille monte avec la densité des notes des deux dernières secondes ;
 *   pompe : le piston s'enfonce à chaque note et remonte ;
 *   volant à bielle : tourne d'autant plus vite que l'instrument joue serré ;
 *   voyants : clignent sur les notes.
 * Les pièces qui bougent portent un nom : la fusion des pièces fixes (freeze.js) les laisse.
 */

const TAU = Math.PI * 2;
const gearCache = new Map();

/** Roue dentée : disque extrudé, `teeth` dents trapézoïdales, moyeu percé. Axe z, épaisseur `depth`. */
function gearGeometry(R, teeth, depth = 0.03) {
  const key = `${R.toFixed(3)}|${teeth}|${depth}`;
  if (gearCache.has(key)) return gearCache.get(key);
  const shape = new THREE.Shape();
  const root = R * 0.86;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * TAU;
    const w = TAU / teeth;
    const pts = [
      [root, a],
      [R, a + w * 0.18],
      [R, a + w * 0.48],
      [root, a + w * 0.66],
    ];
    pts.forEach(([r, b], k) => (i === 0 && k === 0 ? shape.moveTo(r * Math.cos(b), r * Math.sin(b)) : shape.lineTo(r * Math.cos(b), r * Math.sin(b))));
  }
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, R * 0.16, 0, TAU, true);
  shape.holes.push(hole);
  // Ajours : quatre lumières entre moyeu et jante, sur les grandes roues.
  if (R > 0.12)
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      const h = new THREE.Path();
      h.absarc(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, R * 0.18, 0, TAU, true);
      shape.holes.push(h);
    }
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  gearCache.set(key, g);
  return g;
}

/** Pseudo-aléatoire déterministe. */
const hash = (a, b) => {
  const x = Math.sin(a * 91.7 + b * 47.3) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Jeu de l'instrument vu par les machines : nombre de notes jouées jusqu'à t, temps depuis
 * la dernière, densité récente (notes des deux dernières secondes).
 */
function playAt(onsets, t) {
  const n = lowerBound(onsets, t + 1e-9);
  const since = n ? t - onsets[n - 1] : Infinity;
  const recent = n - lowerBound(onsets, t - 2);
  return { n, since, recent };
}

export class RiserMachines {
  /**
   * @param inst instrument (onsets, index) ; size { halfX, halfZ, h } de l'estrade (repère de
   *   l'estrade : face avant en z = +halfZ) ; color couleur de l'instrument (THREE.Color)
   */
  constructor(inst, index, size, color, parent) {
    this.onsets = inst.onsets ?? [];
    this.color = color;
    this.group = new THREE.Group();
    this.group.name = "mécanismes d'estrade";
    parent.add(this.group);
    this.gears = [];
    this.needles = [];
    this.pistons = [];
    this.wheels = [];
    this.lamps = [];
    const m = {
      plate: mat.gunmetal(),
      brass: mat.brass(),
      steel: mat.steel(),
      chrome: mat.chrome(),
      face: mat.enamel(0xe8e2d0),
      red: mat.enamel(0x9a2a20),
      lamp: mat.glow(0xffffff, 0),
    };
    this.lampMat = m.lamp;
    const { halfX, halfZ, h } = size;
    const top = Math.min(h - 0.07, 1.5);
    const bottom = 0.22; // au-dessus des tapis du réseau qui viennent au pied de l'estrade
    if (top - bottom < 0.3) return;
    // Faces : avant (vers +z), côtés gauche et droit. Repère de face : u le long, y, n vers dehors.
    const faces = [
      { origin: [0, 0, halfZ], u: [1, 0, 0], n: [0, 0, 1], width: 2 * halfX },
      { origin: [-halfX, 0, 0], u: [0, 0, 1], n: [-1, 0, 0], width: 2 * halfZ },
      { origin: [halfX, 0, 0], u: [0, 0, -1], n: [1, 0, 0], width: 2 * halfZ },
    ];
    faces.forEach((f, fi) => {
      const face = new THREE.Group();
      face.position.set(...f.origin);
      // Axe z du groupe vers l'extérieur de la face, x le long.
      face.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.u), new THREE.Vector3(0, 1, 0), new THREE.Vector3(...f.n)));
      // Côtés : relief aplati, les estrades voisines (et l'emprise déclarée) sont proches.
      if (fi > 0) face.scale.z = 0.45;
      this.group.add(face);
      const H = top - bottom;
      const y0 = bottom;
      // Modules côte à côte, d'un bout à l'autre de la face (marges aux coins).
      let u = -f.width / 2 + 0.25;
      let slot = 0;
      while (u < f.width / 2 - 0.25) {
        const kind = Math.floor(hash(index * 7 + fi, slot) * 5);
        const w = this.module(face, kind, u, y0, H, f.width / 2 - 0.25 - u, m, index * 13 + fi * 5 + slot);
        if (!w) break;
        u += w + 0.12;
        slot++;
      }
    });
    // Pièces mobiles posées dès la construction (avant la première note).
    this.update(-1);
  }

  /**
   * Pose un module de genre `kind` à partir de l'abscisse u sur la face ; renvoie sa largeur
   * (0 s'il ne tient pas dans `room`).
   */
  module(face, kind, u, y0, H, room, m, seed) {
    const plateAt = (w, hh, cx, cy) => {
      const p = new THREE.Mesh(new THREE.BoxGeometry(w, hh, 0.02), m.plate);
      p.position.set(cx, cy, 0.01);
      face.add(p);
      // Rivets aux coins.
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const r = new THREE.Mesh(rivetGeo, m.chrome);
        r.position.set(cx + dx * (w / 2 - 0.025), cy + dy * (hh / 2 - 0.025), 0.022);
        face.add(r);
      }
    };
    const s = Math.min(H, 0.9); // taille de référence du module
    const cy = y0 + H / 2;
    if (kind === 0 || kind === 1) {
      // Train d'engrenages : deux ou trois roues qui engrènent.
      const R1 = s * 0.36;
      const R2 = s * (kind ? 0.22 : 0.27);
      const w = 2 * R1 + 2 * R2 * 0.86 + (kind ? 2 * R2 * 0.86 : 0) + 0.06;
      if (w > room) return 0;
      plateAt(w, s * 0.92, u + w / 2, cy);
      const teeth1 = Math.max(10, Math.round(R1 * 90));
      const teeth2 = Math.max(8, Math.round((teeth1 * R2) / R1));
      let x = u + 0.03 + R1;
      const wheels = [[R1, teeth1, x]];
      x += R1 * 0.93 + R2 * 0.93;
      wheels.push([R2, teeth2, x]);
      if (kind) wheels.push([R2, teeth2, x + 2 * R2 * 0.93]);
      wheels.forEach(([R, teeth, gx], i) => {
        const gear = new THREE.Mesh(gearGeometry(R, teeth), i % 2 ? m.steel : m.brass);
        gear.name = 'engrenage';
        gear.position.set(gx, cy + (i === 1 ? 0.0 : 0), 0.045);
        gear.castShadow = true;
        face.add(gear);
        const hub = new THREE.Mesh(hubGeo, m.chrome);
        hub.scale.setScalar(R * 0.22);
        hub.rotation.x = Math.PI / 2;
        hub.position.set(gx, cy, 0.06);
        face.add(hub);
        // Rapport : une dent de la grande roue = une dent de la petite ; sens alternés.
        this.gears.push({ mesh: gear, step: TAU / teeth, sign: i % 2 ? -1 : 1, phase: (i * Math.PI) / teeth });
      });
      return w;
    }
    if (kind === 2) {
      // Manomètre : boîtier, cadran, aiguille rouge.
      const R = s * 0.3;
      const w = 2 * R + 0.1;
      if (w > room) return 0;
      plateAt(w, 2 * R + 0.1, u + w / 2, cy);
      const box = new THREE.Mesh(dialGeo, m.plate);
      box.scale.set(R, 0.06, R);
      box.rotation.x = Math.PI / 2;
      box.position.set(u + w / 2, cy, 0.05);
      const dial = new THREE.Mesh(dialGeo, m.face);
      dial.scale.set(R * 0.86, 0.062, R * 0.86);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(u + w / 2, cy, 0.052);
      const needle = new THREE.Mesh(needleGeo, m.red);
      needle.name = 'aiguille';
      needle.scale.set(R * 0.8, R * 0.8, 1);
      needle.position.set(u + w / 2, cy, 0.086);
      face.add(box, dial, needle);
      this.needles.push(needle);
      return w;
    }
    if (kind === 3) {
      // Pompe : cylindre vertical, tige qui s'enfonce à chaque note, deux brides.
      const w = 0.3;
      if (w > room) return 0;
      const len = H * 0.55;
      const body = new THREE.Mesh(cylGeo, m.brass);
      body.scale.set(0.07, len, 0.07);
      body.position.set(u + w / 2, y0 + 0.04 + len / 2, 0.09);
      const rod = new THREE.Mesh(cylGeo, m.chrome);
      rod.name = 'tige de pompe';
      rod.scale.set(0.025, H * 0.4, 0.025);
      const cap = new THREE.Mesh(capGeo, m.plate);
      cap.name = 'tête de pompe';
      cap.scale.setScalar(0.06);
      face.add(body, rod, cap);
      for (const fy of [y0 + 0.06, y0 + len]) {
        const fl = new THREE.Mesh(cylGeo, m.plate);
        fl.scale.set(0.095, 0.025, 0.095);
        fl.position.set(u + w / 2, fy, 0.09);
        face.add(fl);
      }
      this.pistons.push({ rod, cap, x: u + w / 2, base: y0 + 0.04 + len, stroke: Math.min(0.18, H * 0.2), rodLen: H * 0.4 });
      return w;
    }
    // Volant et bielle (kind 4) : le volant tourne, la bielle pousse un coulisseau.
    const R = s * 0.34;
    const w = 2 * R + 0.5;
    if (w > room) return 0;
    plateAt(w, 2 * R + 0.08, u + w / 2, cy);
    const wheel = new THREE.Mesh(gearGeometry(R, 40, 0.035), m.steel);
    wheel.name = 'volant';
    wheel.position.set(u + R + 0.04, cy, 0.05);
    face.add(wheel);
    const rodMesh = new THREE.Mesh(cylGeo, m.chrome);
    rodMesh.name = 'bielle';
    const slider = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.05), m.brass);
    slider.name = 'coulisseau';
    const guide = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.02), m.plate);
    guide.position.set(u + 2 * R + 0.27, cy - 0.045, 0.04);
    face.add(rodMesh, slider, guide);
    this.wheels.push({ wheel, rod: rodMesh, slider, cx: u + R + 0.04, cy, crank: R * 0.6, length: R * 0.6 + 0.26, phase: hash(seed, 3) * TAU });
    // Voyant au coin de la plaque.
    const lamp = new THREE.Mesh(capGeo, m.lamp);
    lamp.name = 'voyant';
    lamp.scale.setScalar(0.022);
    lamp.position.set(u + w - 0.05, cy + R - 0.01, 0.03);
    face.add(lamp);
    return w;
  }

  update(t) {
    const { n, since, recent } = playAt(this.onsets, t);
    // Cliquet : la dent avance en 80 ms après chaque note.
    const click = n ? n - 1 + Math.min(1, since / 0.08) ** 0.5 : 0;
    for (const g of this.gears) g.mesh.rotation.z = g.sign * (click * g.step + g.phase);
    const level = Math.min(1, recent / 10);
    for (const needle of this.needles) needle.rotation.z = 2.2 - level * 3.4 - 0.12 * Math.exp(-since * 10);
    const push = Math.exp(-since * 7);
    for (const p of this.pistons) {
      const top = p.base + p.rodLen * 0.5 - p.stroke * push;
      p.rod.position.set(p.x, top - p.rodLen / 2, 0.09);
      p.cap.position.set(p.x, top, 0.09);
    }
    // Volant : un quart de tour par note, plus un ralenti continu.
    for (const v of this.wheels) {
      const a = v.phase + 0.08 * t * TAU + (n ? n - 1 + Math.min(1, since / 0.25) : 0) * (TAU / 4);
      v.wheel.rotation.z = -a;
      const px = v.cx + Math.cos(a) * v.crank;
      const py = v.cy + Math.sin(a) * v.crank * 0.999;
      const sx = px + Math.sqrt(Math.max(0, v.length * v.length - (py - v.cy) ** 2));
      const dx = sx - px;
      const dy = v.cy - py;
      v.rod.position.set((px + sx) / 2, (py + v.cy) / 2, 0.085);
      v.rod.rotation.z = Math.atan2(dy, dx) - Math.PI / 2;
      v.rod.scale.set(0.012, Math.hypot(dx, dy), 0.012);
      v.slider.position.set(sx, v.cy, 0.07);
    }
    this.lampMat.emissive.copy(this.color);
    this.lampMat.emissiveIntensity = 0.3 + 3 * push;
  }
}

const rivetGeo = new THREE.SphereGeometry(0.008, 6, 4);
const hubGeo = new THREE.CylinderGeometry(1, 1, 0.08, 16);
const dialGeo = new THREE.CylinderGeometry(1, 1, 1, 28);
const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 14);
const capGeo = new THREE.SphereGeometry(1, 12, 8);
// Aiguille : triangle effilé de l'axe (origine) vers +y, à plat (axe z vers dehors).
const needleGeo = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.06, -0.15, 0, 0.06, -0.15, 0, 0, 1, 0], 3));
  g.computeVertexNormals();
  return g;
})();
