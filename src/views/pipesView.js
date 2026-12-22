import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { pipeState } from '../models/pipes.js';
import { cupLift } from '../models/ballistics.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, lathe, rod, roundedBox, V, finial as turnedFinial } from './parts.js';
import { upperBound } from '../core/util.js';
import { softCylinder, softBox, softTorus, CHUNK } from './machineKit.js';

/**
 * Rendu des tuyaux d'orgue lumineux (voir pipes.js) : un petit orgue mécanique. Les tuyaux
 * sont plantés sur un sommier (coffre à vent) ; chacun a son pied conique, sa bouche à lèvres
 * dorées, son corps de verre où monte la lumière, sa coulisse d'accord ; une planche de
 * maintien les tient à mi-hauteur. Sur la face du sommier, une soupape par tuyau s'ouvre
 * pour la note. Avec les billes, la bille posée dans sa coupelle enfonce le poussoir, qui
 * tire, par une vergette et une équerre, la soupape de son tuyau : on suit le geste de la
 * bille jusqu'au son.
 */
export class PipesView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;

    const chrome = mat.chrome();
    const gold = mat.gold();
    const brass = mat.brass();
    const glass = mat.glass();
    const dark = mat.gunmetal();
    const wood = mat.wood(0x5a2a14);
    const baseH = (this.baseH = 0.35);

    const base = plinth(model.width, 0.8, baseH, { color: 0x5cff8f });
    this.led = base.led;
    g.add(base.group);

    // Sommier : coffre de bois cerclé de laiton, sur toute la longueur de la rangée.
    const half = model.width / 2 - 0.12;
    const chestH = 0.24;
    const chestD = 0.36;
    const chestTop = (this.chestTop = baseH + chestH);
    const chest = roundedBox(2 * half, chestH, chestD, 0.02, wood);
    chest.position.set(0, baseH + chestH / 2, 0);
    chest.castShadow = chest.receiveShadow = true;
    g.add(chest);
    for (const [y, z] of [
      [chestTop, chestD / 2],
      [chestTop, -chestD / 2],
      [baseH + 0.02, chestD / 2],
    ])
      g.add(rod(V(-half, y, z), V(half, y, z), 0.012, brass, 8));
    // Table du sommier : planche plus claire où sont percés les trous des pieds.
    const table = roundedBox(2 * half - 0.04, 0.02, chestD - 0.04, 0.006, mat.wood(0x9a5a28));
    table.position.set(0, chestTop + 0.01, 0);
    g.add(table);

    const r = model.spacing * 0.33;
    const footH = 0.26;
    const mouthH = r * 1.1;
    const footGeo = new THREE.LatheGeometry(
      [
        [r * 0.28, 0],
        [r * 0.36, 0.02],
        [r * 0.95, footH - 0.01],
        [r, footH],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      28,
    );
    const capGeo = softTorus(r, 0.016, 10, 32);
    const sleeveGeo = softCylinder(r * 1.06, r * 1.06, 0.07, 28, 1, true);
    const lipGeo = new THREE.BoxGeometry(r * 1.25, mouthH, 0.008);
    const slotGeo = new THREE.BoxGeometry(r * 1.05, 0.016, 0.006);
    const earGeo = new THREE.BoxGeometry(0.008, mouthH * 0.9, 0.03);
    const column = new THREE.CylinderGeometry(1, 1, 1, 24); // géométrie unité mise à l'échelle : un congé y serait déformé
    column.translate(0, 0.5, 0); // base à y = 0
    // Soupape : volet de laiton charnière en haut, contre la face avant du sommier.
    const palletW = Math.min(0.1, model.spacing * 0.7);
    const palletGeo = softBox(palletW, 0.09, 0.012);
    palletGeo.translate(0, -0.045, 0.006);
    const holeGeo = new THREE.PlaneGeometry(palletW * 0.85, 0.075);
    const bore = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const palletY = baseH + chestH - 0.05;

    const rackY = chestTop + footH + 0.55;
    const tallest = Math.max(...model.pipes.map((p) => p.height));
    this.pipeViews = model.pipes.map((p) => {
      // Même hauteur totale qu'avant : le pied et la bouche prennent sur le corps.
      const y0 = chestTop + 0.02;
      const bodyH = Math.max(0.5, p.height + baseH - y0 - footH);
      const foot = new THREE.Mesh(footGeo, chrome);
      foot.position.set(p.x, y0, 0);
      foot.castShadow = true;
      const mouthY = y0 + footH;
      const tube = new THREE.Mesh(softCylinder(r, r, bodyH, 32, 1, true), glass);
      tube.position.set(p.x, mouthY + bodyH / 2, 0);
      tube.renderOrder = 2;
      // Bouche : écusson doré (lèvre supérieure), fente sombre, oreilles de part et d'autre.
      const lip = new THREE.Mesh(lipGeo, gold);
      lip.position.set(p.x, mouthY + mouthH / 2, r + 0.004);
      const slot = new THREE.Mesh(slotGeo, bore);
      slot.position.set(p.x, mouthY + 0.012, r + 0.009);
      const ears = [-1, 1].map((s) => {
        const ear = new THREE.Mesh(earGeo, brass);
        ear.position.set(p.x + s * (r * 0.66), mouthY + mouthH / 2, r + 0.008);
        return ear;
      });
      const top = mouthY + bodyH;
      const cap = new THREE.Mesh(capGeo, gold);
      cap.rotation.x = Math.PI / 2;
      cap.position.set(p.x, top, 0);
      cap.castShadow = true;
      // Coulisse d'accord, près du haut.
      const sleeve = new THREE.Mesh(sleeveGeo, chrome);
      sleeve.position.set(p.x, top - 0.12 - 0.25 * (1 - p.u), 0);
      // Collier de la planche de maintien.
      const collar = new THREE.Mesh(softTorus(r + 0.008, 0.01, 6, 24), brass);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(p.x, Math.min(rackY, top - 0.2), 0);
      const lightMat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
      const light = fx(new THREE.Mesh(column, lightMat)); // colonne de lumière, pas une pièce
      light.position.set(p.x, mouthY + mouthH, 0);
      light.scale.set(r * 0.66, 0.001, r * 0.66);
      // Soupape et son trou, sur la face avant du sommier.
      const hole = new THREE.Mesh(holeGeo, bore);
      hole.position.set(p.x, palletY - 0.045, chestD / 2 + 0.001);
      const pallet = new THREE.Mesh(palletGeo, brass);
      pallet.position.set(p.x, palletY, chestD / 2 + 0.002);
      g.add(foot, tube, lip, slot, ...ears, cap, sleeve, collar, light, hole, pallet);
      return { p, light, lightMat, pallet, bodyH, top };
    });

    // Planche de maintien : deux lisses (devant et derrière les tuyaux), sur deux montants à
    // pommeaux dorés aux bouts de la rangée.
    const xs = model.pipes.map((p) => p.x);
    const [xa, xb] = [Math.min(...xs) - 0.2, Math.max(...xs) + 0.2];
    for (const z of [r + 0.035, -(r + 0.035)]) g.add(rod(V(xa, rackY, z), V(xb, rackY, z), 0.016, wood, 10));
    for (const x of [xa, xb]) {
      g.add(rod(V(x, chestTop, 0), V(x, rackY + 0.25, 0), 0.04, wood, 14));
      g.add(rod(V(x, rackY, r + 0.035), V(x, rackY, -(r + 0.035)), 0.014, wood, 8));
      const finial = turnedFinial(0.07, gold);
      finial.position.set(x, rackY + 0.3, 0);
      g.add(finial);
    }
    // Couronnement : une corniche dorée suit le haut des tuyaux, d'un montant à l'autre.
    const crest = [V(xa, Math.max(rackY + 0.3, this.pipeViews[0].top + 0.12), -r - 0.06)];
    for (const v of this.pipeViews) crest.push(V(v.p.x, v.top + 0.12, -r - 0.06));
    crest.push(V(xb, Math.max(rackY + 0.3, this.pipeViews[this.pipeViews.length - 1].top + 0.12), -r - 0.06));
    if (tallest > 0) {
      const curve = new THREE.CatmullRomCurve3(crest);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12 * crest.length, 0.018 * CHUNK, 12), gold));
      for (const v of this.pipeViews) g.add(rod(V(v.p.x, v.top + 0.12, -r - 0.06), V(v.p.x, v.top - 0.04, -r + 0.004), 0.006, gold, 6));
    }

    // Avec les billes : de chaque coupelle à sa soupape, une vergette (tirée vers le bas par le
    // poussoir de la coupelle) et une équerre sur le sommier.
    const row = model.row;
    if (row) {
      this.attachRow();
      const b = row.ballRadius;
      this.trackers = row.stations.map((st, i) => {
        const v = this.pipeViews[i];
        const [x, cy, cz] = st.hit;
        const grip = cy - b - 0.24; // bas de la tige du poussoir (voir buildCups)
        const tracker = new THREE.Group();
        const z1 = chestD / 2 + 0.06;
        tracker.add(rod(V(x, grip, cz), V(x, grip, z1), 0.006, dark, 6));
        tracker.add(rod(V(x, grip, z1), V(x, palletY + 0.02, z1), 0.006, dark, 6));
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), brass);
        knob.position.set(x, grip, cz);
        tracker.add(knob);
        g.add(tracker);
        // Équerre : charnière sur le sommier, au-dessus de la soupape.
        const pivot = new THREE.Mesh(softCylinder(0.01, 0.01, palletW * 0.6, 8), chrome);
        pivot.rotation.z = Math.PI / 2;
        pivot.position.set(x, palletY + 0.02, chestD / 2 + 0.03);
        // Chape de la charnière, vissée sur le sommier.
        const lug = roundedBox(palletW * 0.4, 0.02, 0.05, 0.004, dark);
        lug.position.set(x, palletY + 0.02, chestD / 2 + 0.013);
        g.add(lug);
        g.add(pivot, rod(V(x, palletY + 0.02, chestD / 2 + 0.03), V(x, palletY + 0.02, z1), 0.005, brass, 6));
        return { st, tracker, v };
      });
    } else {
      this.trackers = [];
    }

    // La lumière des tuyaux éclaire réellement les alentours.
    this.lamp = lamp(0xffffff, 0, 12, 1.6);
    this.lamp.position.set(0, baseH + 1.3, 0.5);
    g.add(this.lamp);
    this._c = new THREE.Color();
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    for (const { st, tracker } of this.trackers) {
      const k = upperBound(st.shots, t, (s) => s.time) - 1;
      const shot = st.shots[k];
      tracker.position.y = shot ? cupLift(st, t - shot.time, shot.hold) : 0;
    }
    let total = 0;
    let best = 0;
    for (const v of this.pipeViews) {
      const { level, valve, track } = pipeState(m, v.p, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      if (level <= 0.003) v.lightMat.color.setRGB(0, 0, 0);
      else if (color) {
        // Cœur presque blanc à pleine puissance, couleur de la piste autour (halo).
        v.lightMat.color.copy(color).lerp(WHITE, 0.1 * level).multiplyScalar(0.4 + 1.1 * level);
      }
      v.light.scale.y = Math.max(0.001, level * (v.bodyH - 0.2));
      v.pallet.rotation.x = valve * 0.7; // la soupape s'ouvre vers l'avant
      total += level;
      if (level > best) {
        best = level;
        this._c.copy(color);
        this._lit = color;
      }
    }
    const energy = Math.min(1, total / 2.5);
    if (best > 0) this.lamp.color.copy(this._c);
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    if (this._lit) this.led.emissive.copy(this._lit);
    this.lamp.intensity = 9 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}

const WHITE = new THREE.Color(1, 1, 1);
