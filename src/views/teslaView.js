import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { sinceNote, sound } from './strikes.js';
import { coilState, arcPath } from '../models/tesla.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { turn, Kit, toX, cylinder, ring, softBox, softCylinder } from './machineKit.js';

const SEG = 14; // segments d'un arc
const LAYERS = [
  { width: 0.009, gain: 2.6, white: 0.75 }, // cœur, presque blanc
  { width: 0.05, gain: 0.55, white: 0.1 }, // halo, couleur de la piste
];

/**
 * Rendu des bobines Tesla (voir tesla.js) : un banc de condensateurs émaillé portant une
 * bouteille de Leyde par bobine ; chaque bobine a son primaire en tube de cuivre, son
 * secondaire bobiné entre deux flasques, son tore de décharge et sa pointe. Une barre de terre
 * de laiton passe au-dessus de la rangée, sur deux mâts. Au dos du banc, un interrupteur à
 * couteau par bobine, fermé par la vergette de la coupelle (billes) ou de lui-même. Les arcs,
 * tous dans un seul maillage, vont de la pointe à la barre tant que dure la note.
 */
export class TeslaView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const chrome = mat.chrome();
    const copper = mat.copper();
    const brass = mat.brass();
    const dark = mat.gunmetal();
    const enamel = mat.enamel(0x1f2a33);
    const porcelain = mat.shell();
    const baseH = 0.35;
    const base = plinth(model.width, 1.0, baseH, { color: 0x8fd0ff, mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);
    const floor = baseH + 0.027;

    // Banc de condensateurs, filets de laiton.
    const half = model.width / 2 - 0.12;
    const top = o.benchTop;
    const depth = o.benchFront - o.benchBack;
    const zMid = (o.benchFront + o.benchBack) / 2;
    const bench = roundedBox(2 * half, top - floor, depth, 0.02, enamel);
    bench.position.set(0, (top + floor) / 2, zMid);
    bench.castShadow = bench.receiveShadow = true;
    g.add(bench);
    for (const z of [o.benchFront, o.benchBack]) g.add(rod(V(-half, top, z), V(half, top, z), 0.01, brass, 8));

    // Pièces fixes de toutes les bobines, fusionnées par matière.
    const k = new Kit();
    const coils = model.coils;
    for (const c of coils) {
      const y0 = top + 0.08; // pied du secondaire
      // Isolateur de porcelaine sous le secondaire.
      k.add(porcelain, cylinder(c.coil * 0.9, 0.08, 0.01, 24).translate(c.x, top + 0.04, 0));
      for (let j = 0; j < 3; j++) k.add(porcelain, ring(c.coil * 1.15, c.coil * 0.85, 0.012, 0.004, 24).translate(c.x, top + 0.015 + j * 0.025, 0));
      // Secondaire : fil de cuivre verni entre deux flasques sombres.
      // Secondaire : un mandrin d'ébonite, bobiné de fil de cuivre (ses spires accrochent la lumière).
      k.add(dark, cylinder(c.coil * 0.97, c.h, 0.003, 28).translate(c.x, y0 + c.h / 2, 0));
      const turns = Math.min(110, Math.round((c.h - 0.07) / 0.0085));
      const pitch = (c.h - 0.07) / turns;
      const wire = [];
      for (let j = 0; j <= turns * 2; j++) wire.push([c.coil * (j % 2 ? 1.012 : 0.965), 0.035 + (j * pitch) / 2]);
      k.add(copper, turn(wire, { segments: 26, smooth: 5 }).translate(c.x, y0, 0));
      for (const y of [y0, y0 + c.h]) k.add(dark, cylinder(c.coil * 1.18, 0.018, 0.005, 32).translate(c.x, y, 0));
      // Primaire : trois tours de tube de cuivre autour du pied du secondaire.
      const rp = Math.min(c.coil + 0.045, model.spacing / 2 - 0.03);
      const helix = new THREE.Curve();
      helix.getPoint = (u, out = new THREE.Vector3()) => out.set(c.x + rp * Math.cos(u * 6 * Math.PI), y0 + 0.03 + u * 0.09, rp * Math.sin(u * 6 * Math.PI));
      k.add(copper, new THREE.TubeGeometry(helix, 90, 0.007, 8, false));
      // Peignes de porcelaine : trois colonnettes vissées sur le banc, où passent les tours du primaire.
      for (let j = 0; j < 3; j++) {
        const a = -Math.PI / 2 + (j * 2 * Math.PI) / 3;
        const [px, pz] = [c.x + rp * Math.cos(a), rp * Math.sin(a)];
        k.add(porcelain, cylinder(0.0105, y0 + 0.14 - top, 0.004, 14).translate(px, (y0 + 0.14 + top) / 2, pz));
        k.add(porcelain, cylinder(0.018, 0.014, 0.004, 16).translate(px, top + 0.006, pz));
        k.add(brass, cylinder(0.006, 0.008, 0.002, 10).translate(px, y0 + 0.143, pz));
      }
      // Tore de décharge, plateau sur son trou, pointe et sa perle.
      const [R, r] = c.torus;
      k.add(chrome, new THREE.TorusGeometry(R, r, 20, 48).rotateX(Math.PI / 2).translate(c.x, c.torusY, 0));
      k.add(chrome, cylinder(R, 0.012, 0.004, 40).translate(c.x, c.torusY, 0));
      k.add(chrome, cylinder(0.006, o.spike + r, 0.002, 10).translate(c.x, c.torusY + (o.spike + r) / 2, 0));
      k.add(brass, new THREE.SphereGeometry(0.011, 14, 10).translate(c.x, c.tip[0] - 0.006, 0));
      // Tige du secondaire au tore.
      k.add(dark, cylinder(0.008, c.torusY - (y0 + c.h), 0.002, 10).translate(c.x, (c.torusY + y0 + c.h) / 2, 0));
      // Bouteille de Leyde, devant la bobine : verre sombre, robe de cuivre, tige et boule.
      const jz = o.benchFront - 0.07;
      k.add(enamel, cylinder(0.035, 0.12, 0.008, 24).translate(c.x, top + 0.06, jz));
      k.add(copper, ring(0.037, 0.034, 0.07, 0.002, 24).translate(c.x, top + 0.04, jz));
      k.add(brass, cylinder(0.005, 0.07, 0.002, 8).translate(c.x, top + 0.155, jz));
      k.add(brass, new THREE.SphereGeometry(0.014, 14, 10).translate(c.x, top + 0.195, jz));
    }
    // Barre de terre sur deux mâts, plaque de frappe au-dessus de chaque bobine.
    const barR = o.barR;
    const xa = coils[0].x - 0.2;
    const xb = coils[coils.length - 1].x + 0.2;
    k.add(brass, toX(cylinder(barR, xb - xa, 0.004, 20)).translate((xa + xb) / 2, model.groundY, 0));
    for (const x of [xa, xb]) {
      k.add(dark, cylinder(0.025, model.groundY - floor, 0.006, 16).translate(x, (model.groundY + floor) / 2, 0));
      k.add(dark, cylinder(0.07, 0.03, 0.008, 24).translate(x, floor + 0.015, 0));
      k.add(brass, new THREE.SphereGeometry(barR * 1.6, 16, 12).translate(x, model.groundY, 0));
    }
    for (const c of coils) k.add(copper, cylinder(0.03, 0.008, 0.002, 24).translate(c.x, model.groundY - barR - 0.002, 0));
    for (const mesh of k.build(g, 'bobines')) mesh.userData.mergeable = true;

    // Interrupteurs à couteau au dos du banc : lame articulée en bas, fermée vers le haut.
    const swY = top - 0.17;
    const zb = o.benchBack - 0.012;
    const bladeGeo = softBox(0.012, 0.12, 0.008);
    bladeGeo.translate(0, 0.06, 0);
    this.switches = coils.map((c) => {
      const plate = new THREE.Mesh(softBox(0.06, 0.18, 0.012), porcelain);
      plate.position.set(c.x, swY + 0.06, o.benchBack - 0.006);
      const jaw = new THREE.Mesh(softBox(0.03, 0.02, 0.02), copper);
      jaw.position.set(c.x, swY + 0.125, zb - 0.01);
      const hinge = new THREE.Mesh(softCylinder(0.008, 0.008, 0.03, 10).rotateZ(Math.PI / 2), brass);
      hinge.position.set(c.x, swY, zb - 0.01);
      const blade = new THREE.Mesh(bladeGeo, copper);
      blade.position.set(c.x, swY, zb - 0.01);
      g.add(plate, jaw, hinge, blade);
      return blade;
    });
    this.attachRow();
    const z1 = o.benchBack - 0.08;
    // La vergette s'accroche à l'équerre sous la charnière : tirée vers le bas, elle fait
    // pivoter la lame jusque dans sa mâchoire.
    const paths = coils.map((c, i) => {
      const [x, gy, gz] = this.rowView.cupGrip(model.row.stations[i]);
      return [[x, gy, gz], [x, gy, z1], [x, swY - 0.04, z1], [x, swY - 0.04, zb - 0.02]];
    });
    this.rowView.linkCups(g, paths);

    // Arcs : deux nappes croisées par couche, sommets colorés, un seul maillage additif.
    const perCoil = LAYERS.length * 2 * (SEG + 1) * 2;
    const positions = new Float32Array(coils.length * perCoil * 3);
    const colors = new Float32Array(coils.length * perCoil * 3);
    const index = [];
    for (let ci = 0; ci < coils.length; ci++)
      for (let s = 0; s < LAYERS.length * 2; s++) {
        const b = ci * perCoil + s * (SEG + 1) * 2;
        for (let i = 0; i < SEG; i++) {
          const v = b + i * 2;
          index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
        }
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', (this.arcPos = new THREE.BufferAttribute(positions, 3)));
    geo.setAttribute('color', (this.arcCol = new THREE.BufferAttribute(colors, 3)));
    geo.setIndex(index);
    const arcs = fx(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })));
    arcs.frustumCulled = false;
    arcs.renderOrder = 3;
    g.add(arcs);
    this.perCoil = perCoil;
    this._path = [];

    this.lamp = lamp(0xffffff, 0, 10, 1.6);
    this.lamp.position.set(0, model.groundY - 0.2, 0.6);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this._w = new THREE.Color(1, 1, 1);
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    const pos = this.arcPos.array;
    const col = this.arcCol.array;
    let energy = 0;
    let best = 0;
    m.coils.forEach((c, ci) => {
      const { level, valve, track } = coilState(m, c, t);
      // Lame : ouverte à 70°, fermée verticale.
      this.switches[ci].rotation.x = -1.2 * (1 - valve);
      const base = ci * this.perCoil * 3;
      const color = track >= 0 ? this.trackColors[track] : null;
      if (level <= 0.003 || !color) {
        pos.fill(0, base, base + this.perCoil * 3);
        col.fill(0, base, base + this.perCoil * 3);
        return;
      }
      const path = arcPath(m, c, t, SEG, this._path);
      // Scintillement : chaque image de l'éclair a sa force.
      const flicker = 0.75 + 0.25 * Math.sin(Math.floor(t * 30) * 12.9898 + ci * 78.233) ** 2;
      sound(this.group, path[0], path[SEG], 0.03, color, level * flicker, sinceNote(c.notes, t), 0.01);
      let v = base;
      LAYERS.forEach((layer) => {
        this._c.copy(color).lerp(this._w, layer.white).multiplyScalar(layer.gain * level * flicker);
        for (const axis of [0, 2]) {
          for (let i = 0; i <= SEG; i++) {
            const p = path[i];
            // Plus fin aux deux bouts, là où l'arc s'accroche.
            const w = layer.width * (0.45 + 0.55 * Math.sin((Math.PI * i) / SEG)) * (0.7 + 0.3 * level);
            for (const s of [-1, 1]) {
              pos[v] = p[0] + (axis === 0 ? s * w : 0);
              pos[v + 1] = p[1];
              pos[v + 2] = p[2] + (axis === 2 ? s * w : 0);
              col[v] = this._c.r;
              col[v + 1] = this._c.g;
              col[v + 2] = this._c.b;
              v += 3;
            }
          }
        }
      });
      energy += level * flicker;
      if (level > best) {
        best = level;
        this._lit = color;
      }
    });
    this.arcPos.needsUpdate = true;
    this.arcCol.needsUpdate = true;
    if (this._lit) {
      this.lamp.color.copy(this._lit);
      this.led.emissive.copy(this._lit);
    }
    energy = Math.min(1, energy / 2);
    this.lamp.intensity = 9 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
