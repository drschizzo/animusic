import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { bowPose, bowedString, bowedHelix } from '../models/bowed.js';
import { mat, fx } from '../render/materials.js';
import { lathe, rod, roundedBox, V, lamp, finial as turnedFinial } from './parts.js';
import { buildRide, ridePaint } from './circuitView.js';
import { softCylinder, softTorus } from './machineKit.js';
import { blade, harpColumn, wrap } from './luthier.js';

/** Rendu des cordes frottées (voir bowed.js). */
export class BowedView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const o = model.options;
    const R = model.radius;
    const g = this.group;

    const chrome = mat.chrome();
    const gold = mat.gold();
    const dark = mat.gunmetal();
    const wood = mat.wood(0x552410);
    const at = (a, r, y) => V(Math.sin(a) * r, y, Math.cos(a) * r);

    // Socle circulaire en bois verni, ceinturé de lumière, et cordier doré.
    const base = lathe(
      [
        [0, 0],
        [R + 0.62, 0],
        [R + 0.62, 0.045],
        [R + 0.58, 0.07],
        [R + 0.52, 0.085],
        [R + 0.5, 0.11],
        [R + 0.5, 0.26],
        [R + 0.52, 0.27],
        [R + 0.52, 0.29],
        [R + 0.46, 0.305],
        [R + 0.43, 0.305],
        [R + 0.41, 0.32],
        [0, 0.32],
      ],
      72,
      wood,
    );
    this.ledMat = mat.glow(0xff8a3d, 2.5);
    const led = new THREE.Mesh(softTorus(R + 0.51, 0.014, 8, 96), this.ledMat);
    led.rotation.x = Math.PI / 2;
    led.position.y = 0.2;
    const tail = new THREE.Mesh(softTorus(R, 0.024, 10, 96), gold);
    tail.rotation.x = Math.PI / 2;
    tail.position.y = o.bottom;
    // Filets dorés du socle.
    for (const [r, y] of [[R + 0.505, 0.115], [R + 0.525, 0.28], [R + 0.3, 0.32]]) {
      const line = new THREE.Mesh(softTorus(r, 0.007, 8, 96), gold);
      line.rotation.x = Math.PI / 2;
      line.position.y = y;
      g.add(line);
    }
    g.add(base, led, tail);

    // Mât central et spirale qui tient le haut des cordes.
    const strings = model.strings;
    const tops = strings.map((s) => at(s.angle, R, o.bottom + s.length));
    const topY = Math.max(...tops.map((p) => p.y));
    g.add(...harpColumn(0, 0.3, topY + 0.25, { wood, gold, r: 0.06 }));
    const finial = turnedFinial(0.13, gold);
    finial.position.set(0, topY + 0.3, 0);
    g.add(finial);
    const line = bowedHelix(model);
    const turn = line.map(([a, y]) => at(a, R, y));
    // La lame de l'hélice : une console de harpe enroulée sur la cage, une volute à chaque bout.
    g.add(...wrap(blade(line.map(([a, y]) => [a * R, y + 0.012]), { wood, gold, from: { R: 0.07, turn: -1 }, to: { R: 0.07, turn: 1 } }), R));
    // Rayons réguliers du mât à l'hélice (bouts compris).
    const spokes = Math.max(2, Math.ceil((line[line.length - 1][0] - line[0][0]) / 0.75));
    for (let k = 0; k <= spokes; k++) {
      const p = turn[Math.round((k / spokes) * (turn.length - 1))];
      g.add(rod(V(0, p.y - 0.05, 0), p, 0.011, gold, 10));
    }
    // Montants de la cage (entre deux cordes) jusqu'au cordier.
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      g.add(rod(at(a, R + 0.08, 0.3), at(a, R * 0.6, o.bottom + 0.05), 0.02, dark, 8));
    }

    // Cordes : âme cuivrée + enveloppe floue lumineuse quand elle vibre.
    const blurGeo = new THREE.LatheGeometry(
      Array.from({ length: 17 }, (_, i) => new THREE.Vector2(Math.sin((Math.PI * i) / 16), i / 16 - 0.5)),
      12,
    );
    const pegGeo = new THREE.SphereGeometry(0.03, 10, 8);
    this.stringViews = strings.map((s) => {
      const r = 0.016 - 0.008 * s.u;
      const coreMat = mat.copper();
      coreMat.emissive = new THREE.Color(0x000000);
      const p = at(s.angle, R, o.bottom + s.length / 2);
      const core = new THREE.Mesh(softCylinder(r, r, s.length, 8), coreMat);
      core.position.copy(p);
      core.castShadow = true;
      const blurMat = mat.light(0x000000);
      const blur = fx(new THREE.Mesh(blurGeo, blurMat));
      blur.position.copy(p);
      blur.rotation.y = s.angle; // l'enveloppe s'élargit dans la direction du frottement
      blur.scale.set(0.001, s.length, 0.001);
      const peg = new THREE.Mesh(pegGeo, gold);
      peg.position.copy(at(s.angle, R, o.bottom));
      g.add(core, blur, peg);
      return { s, coreMat, blur, blurMat };
    });

    // Archets : chacun sur son anneau, à sa hauteur. Les anneaux sont portés du dehors, par des
    // consoles sous le rail : ni l'archet (dedans) ni son chariot (dessus) ne croise un montant.
    const ringR = R + o.ring;
    const postR = ringR + 0.17;
    const topRing = Math.max(...model.bows.map((b) => b.y)) + 0.1;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      g.add(rod(at(a, postR, 0), at(a, postR, topRing + 0.04), 0.02, dark, 10));
      const foot = new THREE.Mesh(softCylinder(0.06, 0.075, 0.03, 18), dark);
      foot.position.copy(at(a, postR, 0.015));
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.034, 14, 10), gold);
      knob.position.copy(at(a, postR, topRing + 0.05));
      g.add(foot, knob);
      for (const b of model.bows) g.add(rod(at(a, postR, b.y + 0.065), at(a, ringR, b.y + 0.08), 0.013, dark, 8));
    }
    this.bowViews = model.bows.map((b) => {
      const rail = new THREE.Mesh(softTorus(ringR, 0.022, 8, 96), mat.steel());
      rail.rotation.x = Math.PI / 2;
      rail.position.y = b.y + 0.1;
      g.add(rail);
      const carriage = new THREE.Group();
      // Le chariot roule sur le rail (deux galets) ; une patte descend dedans jusqu'au bras.
      const body = roundedBox(0.2, 0.1, 0.13, 0.03, mat.shell());
      body.position.set(0, b.y + 0.2, ringR);
      for (const x of [-0.065, 0.065]) {
        const roller = new THREE.Mesh(softCylinder(0.024, 0.024, 0.05, 16), chrome);
        roller.rotation.x = Math.PI / 2;
        roller.position.set(x, b.y + 0.152, ringR);
        carriage.add(roller);
      }
      const hanger = roundedBox(0.07, 0.17, 0.016, 0.005, dark);
      hanger.position.set(0, b.y + 0.11, ringR - 0.055);
      carriage.add(hanger);
      const eyeMat = mat.glow(0xff8a3d, 1.5);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.018, 0.01), eyeMat);
      eye.position.set(0, b.y + 0.21, ringR + 0.068);
      carriage.add(body, eye);
      // Bras télescopique vers la cage (se rallonge pour poser l'archet).
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 10), chrome); // géométrie unité mise à l'échelle : un congé y serait déformé
      arm.rotation.x = Math.PI / 2;
      const holder = roundedBox(0.12, 0.08, 0.06, 0.015, dark);
      carriage.add(arm, holder);
      // L'archet glisse dans son support, le long de la tangente (axe x local).
      const bow = new THREE.Group();
      const L = o.bowLength;
      const stick = new THREE.Mesh(softCylinder(0.015, 0.019, L, 10), mat.wood(0x5a2410));
      stick.rotation.z = Math.PI / 2;
      stick.position.z = 0.03;
      const hairMat = mat.glow(0xffffff, 0);
      hairMat.color.set(0xd8d2c0);
      const hair = new THREE.Mesh(new THREE.BoxGeometry(L * 0.94, 0.022, 0.008), hairMat);
      const frog = roundedBox(0.08, 0.05, 0.04, 0.01, mat.ebony());
      frog.position.set(-L / 2 + 0.06, 0, 0.02);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), mat.ivory());
      tip.position.set(L / 2, 0, 0.03);
      bow.add(stick, hair, frog, tip);
      carriage.add(bow);
      g.add(carriage);
      return { b, carriage, arm, holder, bow, hairMat, eyeMat };
    });

    if (model.ride) {
      const track = model.bows.find((b) => b.strokes.length)?.strokes[0].track;
      buildRide(model.ride, g, ridePaint(trackColors, track));
    }

    this.lamp = lamp(0xffffff, 0, 8, 1.6);
    this.lamp.position.set(0, 1.6, R + 0.6);
    g.add(this.lamp);
    this._c = new THREE.Color();
  }

  update(t) {
    const m = this.model;
    const R = m.radius;
    let glow = 0;
    for (const v of this.stringViews) {
      const { amp, track, vibrato } = bowedString(m, v.s, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      const on = amp > 0.003;
      v.blur.visible = on;
      if (on) {
        // Frottement : enveloppe large et régulière ; le vibrato la fait respirer.
        const w = amp * (0.045 + 0.01 * Math.sin(t * 90 + v.s.index) + 0.02 * vibrato * Math.sin(t * 34));
        v.blur.scale.set(w, v.s.length, w * 0.35);
        if (color) v.blurMat.color.copy(color).multiplyScalar(0.8 * amp);
      }
      if (color) v.coreMat.emissive.copy(color);
      v.coreMat.emissiveIntensity = amp * 2.5;
      if (amp > glow && color) {
        glow = amp;
        this._c.copy(color);
        this._lit = color;
      }
    }
    for (const v of this.bowViews) {
      const { angle, press, stroke, playing, track } = bowPose(m, v.b, t);
      v.carriage.rotation.y = angle;
      // Archet posé contre la corde (rayon R) ou écarté de 15 cm.
      const z = R + 0.03 + (1 - press) * 0.15;
      const y = v.b.y;
      v.bow.position.set(stroke, y, z);
      v.holder.position.set(0, y, z + 0.05);
      const reach = R + m.options.ring - 0.05 - (z + 0.08);
      v.arm.position.set(0, y + 0.05, z + 0.08 + reach / 2);
      v.arm.scale.y = Math.max(0.01, reach);
      const color = track >= 0 ? this.trackColors[track] : null;
      if (color) {
        v.hairMat.emissive.copy(color);
        v.eyeMat.emissive.copy(color);
      }
      v.hairMat.emissiveIntensity = 2.5 * playing * press;
      v.eyeMat.emissiveIntensity = 0.3 + 3 * playing;
    }
    this.lamp.color.copy(this._c);
    this.lamp.intensity = 7 * glow;
    this.ledMat.emissiveIntensity = 0.25 + 3 * glow;
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    if (this._lit) this.ledMat.emissive.copy(this._lit);
  }
}
