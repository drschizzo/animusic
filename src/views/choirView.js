import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { sinceNote, sound } from './strikes.js';
import { voiceState, lipAngle } from '../models/choir.js';
import { mat } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { Kit, cylinder, ring, rod as bar, softBox, softCylinder, toZ, turn } from './machineKit.js';
import { glowDisc, glowInstances } from './glows.js';

const PETALS = 6;

/** Pétale d'une bouche de rayon 1, charnière à l'origine, pointe vers −y, bombé de `dome` vers +z : [dehors, dedans]. */
function petalGeometry(dome) {
  const [R, S] = [14, 14];
  const half = Math.PI / PETALS - 0.012;
  const face = (back) => {
    const pos = [];
    const idx = [];
    for (let j = 0; j <= R; j++)
      for (let i = 0; i <= S; i++) {
        const rho = 0.985 - 0.965 * (j / R);
        const w = 2 * (i / S) - 1;
        const a = w * half;
        // Bombé du bouton, nervure au milieu, bords ourlés ; l'envers est 1,5 % plus bas, bords joints.
        const rib = 0.03 * Math.exp(-((w / 0.13) ** 2)) * rho;
        const z = dome * (1 - rho * rho) + rib + 0.02 * rho * w ** 6 - (back ? 0.02 * (1 - w ** 6) + 0.004 : 0);
        pos.push(rho * Math.sin(a), rho * Math.cos(a) - 1, z);
        if (j < R && i < S) {
          const k = j * (S + 1) + i;
          back ? idx.push(k, k + 1, k + S + 1, k + 1, k + S + 2, k + S + 1) : idx.push(k, k + S + 1, k + 1, k + 1, k + S + 1, k + S + 2);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  return [face(false), face(true)];
}

/**
 * Rendu du chœur de pavillons (voir choir.js) : un sommier de bois cerclé de laiton, d'où
 * montent les gorges des voix sur deux rangs. Chaque gorge naît d'une boîte d'anche tournée,
 * monte, se coude vers le public et s'évase en corolle à six côtes ; six pétales, dorés
 * dehors, émaillés dedans, articulés sur l'ourlet, ferment la bouche en un bouton. Quand la voix chante, sa soupape s'ouvre au dos
 * du sommier (tirée par la vergette de la coupelle), la fleur s'ouvre
 * et le fond de la corolle s'allume dans la couleur de la piste.
 */
export class ChoirView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const metal = [mat.brass, mat.copper, mat.chrome][model.finish]();
    metal.side = THREE.DoubleSide;
    const gold = mat.gold();
    const brass = mat.brass();
    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const wood = mat.wood(0x3e2414);
    const baseH = 0.35;
    const base = plinth(model.width, 1.1, baseH, { color: [0xffc46b, 0xff8a5c, 0x9ad8ff][model.finish], mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);

    // Sommier : coffre à vent sous les deux rangs, soupapes sur sa face arrière.
    const half = model.width / 2 - 0.12;
    const zFront = o.frontZ + 0.1;
    const depth = zFront - o.chestBack;
    const zMid = (zFront + o.chestBack) / 2;
    const top = o.chestTop;
    const chest = roundedBox(2 * half, top - baseH, depth, 0.02, wood);
    chest.position.set(0, (top + baseH) / 2, zMid);
    chest.castShadow = chest.receiveShadow = true;
    g.add(chest);
    for (const [y, z] of [
      [top, zFront],
      [top, o.chestBack],
      [baseH + 0.03, zFront],
      [baseH + 0.03, o.chestBack],
    ])
      g.add(rod(V(-half, y, z), V(half, y, z), 0.012, brass, 8));
    const table = roundedBox(2 * half - 0.04, 0.02, depth - 0.04, 0.006, mat.wood(0x9a5a28));
    table.position.set(0, top + 0.01, zMid);
    g.add(table);

    // Soupapes : volets de laiton charnière en haut, au dos du sommier (ils s'ouvrent vers −z).
    const palletW = Math.min(0.1, model.spacing * 0.6);
    const palletGeo = softBox(palletW, 0.09, 0.012);
    palletGeo.translate(0, -0.045, -0.006);
    const holeGeo = new THREE.PlaneGeometry(palletW * 0.85, 0.075);
    holeGeo.rotateY(Math.PI);
    const bore = mat.bore();
    const palletY = top - 0.05;

    const t = o.throat;
    // Gorge, coude et pavillon forment un seul conduit : même rayon aux raccords, ni congé ni
    // jonc épaissi (softTorus, softCylinder) qui y feraient un ressaut ou une gorge.
    const bendGeo = new THREE.TorusGeometry(o.bend, t, 32, 24, Math.PI / 2).rotateY(Math.PI / 2);
    const kit = new Kit();
    // Face du sommier : un panneau en relief par voix du premier rang, bordé d'un jonc doré.
    const panelH = top - baseH - 0.11;
    for (const v of model.voices.filter((q) => !q.rank)) {
      const w = Math.min(0.42, model.spacing * 2 - 0.09);
      kit.add(wood, softBox(w - 0.03, panelH - 0.03, 0.016, 0.006).translate(v.x, (top + baseH) / 2, zFront));
      const [px, py] = [w / 2, panelH / 2];
      for (const [p, q] of [[[-px, -py], [px, -py]], [[px, -py], [px, py]], [[px, py], [-px, py]], [[-px, py], [-px, -py]]])
        kit.add(gold, bar([v.x + p[0], (top + baseH) / 2 + p[1], zFront + 0.002], [v.x + q[0], (top + baseH) / 2 + q[1], zFront + 0.002], 0.0035, 8));
    }
    this.voiceViews = model.voices.map((v) => {
      const y0 = top + 0.02;
      const put = (geo, y, z) => geo.translate(v.x, y, z);
      // Boîte d'anche sur la table du sommier, puis la gorge jusqu'au coude, baguée à ses raccords.
      kit.add(brass, put(turn([[0, 0], [0.056, 0], [0.06, 0.006], [0.056, 0.014], [0.036, 0.024], [0.034, 0.03], [0.05, 0.046], [0.054, 0.06], [0.046, 0.076], [t * 1.3, 0.088], [t * 1.3, 0.1], [0, 0.1]], { segments: 30 }), y0, v.z));
      kit.add(metal, put(new THREE.CylinderGeometry(t, t, v.h - (y0 + 0.09), 32, 1, true), (v.h + y0 + 0.09) / 2, v.z));
      kit.add(metal, put(bendGeo.clone(), v.h, v.z + o.bend));
      for (const y of [v.h - 0.004, y0 + 0.62 * (v.h - y0)]) {
        kit.add(gold, put(ring(t + 0.009, t - 0.001, 0.022, 0.003, 28), y, v.z));
        for (const s of [-1, 1]) kit.add(gold, put(ring(t + 0.005, t - 0.001, 0.006, 0.002, 28), y + s * 0.02, v.z));
      }
      const [my, mz] = v.mouth;
      const zb = v.z + o.bend;
      kit.add(gold, put(toZ(ring(t + 0.009, t - 0.001, 0.02, 0.003, 28)), my, zb + 0.006));
      // Corolle : le pavillon s'évase en six côtes, rondes au cœur, fondues dans l'ourlet du bord.
      kit.add(metal, put(this.corolla(v.rb), my, zb));
      kit.add(gold, put(new THREE.TorusGeometry(v.rb, 0.0115, 12, 60), my, mz));
      // Pistil : trois étamines et un bulbe, au fond de la gorge.
      const len = o.pavLen * 0.72;
      kit.add(gold, bar([v.x - t, my, zb + 0.004], [v.x + t, my, zb + 0.004], 0.0035, 8)); // il est tenu par une traverse, d'une paroi à l'autre
      kit.add(gold, put(toZ(cylinder(0.0045, len, 0.001, 10)).translate(0, 0, len / 2), my, zb));
      kit.add(gold, put(new THREE.SphereGeometry(0.095 * v.rb, 18, 12), my, zb + len));
      for (let k = 0; k < 3; k++) {
        const a = Math.PI / 2 + (k * Math.PI * 2) / 3;
        const d = 0.24 * v.rb;
        kit.add(gold, bar([v.x, my, zb + len * 0.45], [v.x + d * Math.cos(a), my + d * Math.sin(a), zb + len * 0.98], 0.0022, 8));
        kit.add(brass, put(new THREE.SphereGeometry(0.045 * v.rb, 12, 9).scale(1, 1, 1.5), my + d * Math.sin(a), zb + len).translate(d * Math.cos(a), 0, 0));
      }
      // Soupape et son trou au dos du sommier.
      const hole = new THREE.Mesh(holeGeo, bore);
      hole.position.set(v.x, palletY - 0.045, o.chestBack - 0.001);
      const pallet = new THREE.Mesh(palletGeo, brass);
      pallet.position.set(v.x, palletY, o.chestBack - 0.002);
      g.add(hole, pallet);
      return { v, pallet, len };
    });
    for (const m of kit.build(g, 'corolles')) m.userData.mergeable = true;

    // Pétales : six par voix, articulés sur l'ourlet ; fermés, ils se rejoignent en un bouton bombé.
    const n = model.voices.length;
    const count = n * PETALS;
    // Ouvert, un pétale se creuse vers son voisin de rang : son bombé dépend de la place qu'il a.
    const dome = Math.min(0.46, ...model.voices.map((v) => Math.max(0.12, (2 * model.spacing - 2 * v.rb) / (1.7 * v.rb))));
    // De même, la fleur ne s'épanouit au-delà du cylindre de sa bouche que si ses voisines sont loin.
    this.bloom = 1 + 0.32 * Math.min(1, Math.max(0, Math.min(...model.voices.map((v) => (2 * model.spacing - 2 * v.rb) / v.rb)) - 0.75) / 0.25);
    const [outer, inner] = petalGeometry(dome);
    this.petals = [new THREE.InstancedMesh(outer, gold, count), new THREE.InstancedMesh(inner, mat.enamel([0xb5303e, 0xd07a2c, 0x3a78c2][model.finish]), count)];
    for (const mesh of this.petals) {
      mesh.name = 'pétales';
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.unfold = true;
      g.add(mesh);
    }
    // La voix : une clarté au fond de la corolle, qui déborde un peu sur ses pétales.
    this.shine = glowInstances(g, glowDisc((r) => 0.9 * Math.exp(-((r / 0.3) ** 2)) + 0.16 * (1 - r) ** 1.4, (r) => 0.35 * r * r, 10, 36), n);
    this._m = new THREE.Matrix4();
    this._r = new THREE.Matrix4();
    this._f = new THREE.Color();

    // La vergette de chaque coupelle monte jusqu'à l'équerre de sa soupape.
    this.attachRow();
    const z1 = o.chestBack - 0.06;
    const paths = model.voices.map((v, i) => {
      const [x, gy, gz] = this.rowView.cupGrip(model.row.stations[i]);
      return [[x, gy, gz], [x, gy, z1], [x, palletY + 0.02, z1], [x, palletY + 0.02, o.chestBack - 0.03]];
    });
    this.rowView.linkCups(g, paths);
    for (const v of model.voices) {
      const pivot = new THREE.Mesh(softCylinder(0.01, 0.01, palletW * 0.6, 8), chrome);
      pivot.rotation.z = Math.PI / 2;
      pivot.position.set(v.x, palletY + 0.02, o.chestBack - 0.02);
      g.add(pivot);
    }

    this.lamp = lamp(0xffffff, 0, 9, 1.6);
    // Assez loin devant les bouches : de près, elle brûlait les lèvres dorées des voix voisines.
    this.lamp.position.set(0, 2.2, 1.8);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this._dark = dark;
  }

  /** Pavillon à six côtes : rayon de la gorge au coude, `rb` à la bouche (même enveloppe que voiceClearance, à 5 % près). */
  corolla(rb) {
    const { throat, pavLen } = this.model.options;
    const [R, S] = [28, 96];
    const pos = [];
    const idx = [];
    for (let j = 0; j <= R; j++)
      for (let i = 0; i <= S; i++) {
        const u = j / R;
        const a = (i / S) * Math.PI * 2;
        const r = (throat + (rb - throat) * u * u) * (1 + 0.3 * u * u * (1 - u) * Math.cos(PETALS * a + Math.PI));
        pos.push(r * Math.sin(a), r * Math.cos(a), pavLen * u);
        if (j < R && i < S) {
          const k = j * (S + 1) + i;
          idx.push(k, k + 1, k + S + 1, k + 1, k + S + 2, k + S + 1);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let energy = 0;
    let best = 0;
    for (const w of this.voiceViews) {
      const { level, valve, track } = voiceState(m, w.v, t);
      const a = lipAngle(m, w.v, t) * this.bloom;
      const { v } = w;
      const [my, mz] = v.mouth;
      for (let k = 0; k < PETALS; k++) {
        // Un pétale : il bascule sur l'ourlet, à sa place autour de la bouche.
        this._m.makeRotationZ((k * Math.PI * 2) / PETALS).setPosition(v.x, my, mz + m.options.lipGap + 0.004);
        this._m.multiply(this._r.makeTranslation(0, v.rb, 0)).multiply(this._r.makeRotationX(-a)).multiply(this._r.makeScale(v.rb, v.rb, v.rb));
        for (const mesh of this.petals) mesh.setMatrixAt(v.index * PETALS + k, this._m);
      }
      w.pallet.rotation.x = valve * 0.7;
      const color = track >= 0 ? this.trackColors[track] : null;
      const lit = level > 0.003 && color;
      sound(this.group, [v.x, my, mz - 0.6 * m.options.pavLen], [v.x, my, mz], v.rb * 0.9, color, level, sinceNote(v.notes, t));
      const wide = v.rb * (0.55 + 0.35 * level);
      this.shine.setMatrixAt(v.index, this._m.makeScale(wide, wide, wide).setPosition(v.x, my, v.z + m.options.bend + w.len * 0.86));
      this.shine.setColorAt(v.index, lit ? this._f.copy(color).multiplyScalar(0.3 + 1.6 * level) : this._f.setRGB(0, 0, 0));
      energy += level;
      if (level > best && color) {
        best = level;
        this._lit = color;
      }
    }
    for (const mesh of this.petals) mesh.instanceMatrix.needsUpdate = true;
    this.shine.instanceMatrix.needsUpdate = this.shine.instanceColor.needsUpdate = true;
    energy = Math.min(1, energy / 2.5);
    if (this._lit) {
      this.lamp.color.copy(this._lit);
      this.led.emissive.copy(this._lit);
    }
    this.lamp.intensity = 6 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
