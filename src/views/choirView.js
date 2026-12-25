import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { voiceState, lipAngle } from '../models/choir.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { softBox, softCylinder, softTorus } from './machineKit.js';

/**
 * Rendu du chœur de pavillons (voir choir.js) : un sommier de bois cerclé de laiton, d'où
 * montent les gorges des voix sur deux rangs. Chaque gorge naît d'une boîte d'anche tournée,
 * monte, se coude vers le public et s'évase en pavillon ; deux lèvres dorées, articulées en
 * haut et en bas du bord, ferment la bouche. Quand la voix chante, sa soupape s'ouvre au dos
 * du sommier (tirée par la vergette de la coupelle, avec les billes), les lèvres s'écartent
 * et le fond du pavillon s'allume dans la couleur de la piste.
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
    const capsule = new THREE.LatheGeometry(
      [[0.001, 0], [0.05, 0], [0.058, 0.012], [0.058, 0.05], [0.048, 0.07], [t * 1.15, 0.085], [t * 1.15, 0.1]].map(([r, y]) => new THREE.Vector2(r, y)),
      28,
    );
    // Gorge, coude et pavillon forment un seul conduit : même rayon aux raccords, ni congé ni
    // jonc épaissi (softTorus, softCylinder) qui y feraient un ressaut ou une gorge.
    const bendGeo = new THREE.TorusGeometry(o.bend, t, 32, 24, Math.PI / 2).rotateY(Math.PI / 2);
    const knuckleGeo = softCylinder(0.009, 0.009, 0.05, 10).rotateZ(Math.PI / 2);
    this.voiceViews = model.voices.map((v) => {
      const y0 = top + 0.02;
      // Boîte d'anche sur la table du sommier, puis la gorge jusqu'au coude.
      const box = new THREE.Mesh(capsule, brass);
      box.position.set(v.x, y0, v.z);
      box.castShadow = true;
      const throat = new THREE.Mesh(new THREE.CylinderGeometry(t, t, v.h - (y0 + 0.09), 32, 1, true), metal);
      throat.position.set(v.x, (v.h + y0 + 0.09) / 2, v.z);
      throat.castShadow = true;
      const bend = new THREE.Mesh(bendGeo, metal);
      bend.position.set(v.x, v.h, v.z + o.bend);
      // Pavillon : de la gorge à la bouche, évasé (même profil que voiceClearance).
      const flare = [];
      for (let k = 0; k <= 14; k++) {
        const u = k / 14;
        flare.push(new THREE.Vector2(t + (v.rb - t) * u * u, o.pavLen * u));
      }
      const pavGeo = new THREE.LatheGeometry(flare, 40).rotateX(Math.PI / 2);
      const pav = new THREE.Mesh(pavGeo, metal);
      const [my, mz] = v.mouth;
      pav.position.set(v.x, my, v.z + o.bend);
      pav.castShadow = true;
      const rim = new THREE.Mesh(softTorus(v.rb, 0.012, 8, 40), metal);
      rim.position.set(v.x, my, mz);
      // Fond lumineux du pavillon (éteint au repos).
      const coreMat = mat.light(0x000000);
      // Au tiers de la profondeur du pavillon, un peu plus petit que lui à cet endroit.
      const coreU = 0.65;
      const core = fx(new THREE.Mesh(new THREE.CircleGeometry(0.9 * (t + (v.rb - t) * coreU * coreU), 28), coreMat));
      core.position.set(v.x, my, v.z + o.bend + o.pavLen * coreU);
      core.visible = false;
      // Lèvres : demi-disques dorés, la supérieure articulée en haut du bord, l'inférieure en bas.
      const zl = mz + o.lipGap + 0.002;
      const lip = (upper) => {
        const geo = new THREE.CylinderGeometry(v.rb, v.rb, 0.008, 32, 1, false, upper ? Math.PI / 2 : -Math.PI / 2, Math.PI).rotateX(Math.PI / 2);
        const hinge = new THREE.Group();
        const s = upper ? 1 : -1;
        hinge.position.set(v.x, my + s * (v.rb + 0.002), zl);
        const plate = new THREE.Mesh(geo, gold);
        plate.position.y = -s * v.rb; // le bord droit de la lèvre passe au centre de la bouche
        plate.castShadow = true;
        hinge.add(plate);
        const knuckle = new THREE.Mesh(knuckleGeo, brass);
        hinge.add(knuckle);
        // Patte fixe qui tient la charnière au bord du pavillon.
        const lug = new THREE.Mesh(softBox(0.02, 0.012, o.lipGap + 0.01), brass);
        lug.position.set(v.x, my + s * (v.rb + 0.002), mz + (o.lipGap + 0.002) / 2);
        g.add(hinge, lug);
        return hinge;
      };
      const upper = lip(true);
      const lower = lip(false);
      // Soupape et son trou au dos du sommier.
      const hole = new THREE.Mesh(holeGeo, bore);
      hole.position.set(v.x, palletY - 0.045, o.chestBack - 0.001);
      const pallet = new THREE.Mesh(palletGeo, brass);
      pallet.position.set(v.x, palletY, o.chestBack - 0.002);
      g.add(box, throat, bend, pav, rim, core, hole, pallet);
      return { v, upper, lower, pallet, core, coreMat };
    });

    // Avec les billes : la vergette de chaque coupelle monte jusqu'à l'équerre de sa soupape.
    if (model.row) {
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
    }

    this.lamp = lamp(0xffffff, 0, 9, 1.6);
    // Assez loin devant les bouches : de près, elle brûlait les lèvres dorées des voix voisines.
    this.lamp.position.set(0, 2.2, 1.8);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this._dark = dark;
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let energy = 0;
    let best = 0;
    for (const w of this.voiceViews) {
      const { level, valve, track } = voiceState(m, w.v, t);
      const a = lipAngle(m, w.v, t);
      w.upper.rotation.x = -a;
      w.lower.rotation.x = a;
      w.pallet.rotation.x = valve * 0.7;
      const color = track >= 0 ? this.trackColors[track] : null;
      w.core.visible = level > 0.003 && !!color;
      if (w.core.visible) w.coreMat.color.copy(color).multiplyScalar(0.25 + 1.2 * level);
      energy += level;
      if (level > best && color) {
        best = level;
        this._lit = color;
      }
    }
    energy = Math.min(1, energy / 2.5);
    if (this._lit) {
      this.lamp.color.copy(this._lit);
      this.led.emissive.copy(this._lit);
    }
    this.lamp.intensity = 6 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
