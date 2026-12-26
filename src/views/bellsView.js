import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { hammerAngle, bellState } from '../models/bells.js';
import { mat, glassy } from '../render/materials.js';
import { LUTHIER_WOODS, rod, plinth, lathe, V } from './parts.js';
import { Kit, softCylinder, softTorus } from './machineKit.js';
import { blade, BLADE_V, harpColumn } from './luthier.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Rendu du carillon de cloches tubulaires (voir bells.js). */
export class BellsView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const o = model.options;
    const g = this.group;

    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const post = mat.wood(LUTHIER_WOODS.mahogany); // un portique d'acajou
    const felt = mat.felt(0x4a2c26);
    const gold = mat.gold();
    const half = model.width / 2;
    const top = o.top;

    // Estrade (jusqu'au sol) et portique.
    // Avec les billes, l'estrade s'avance jusque sous la rampe des buses.
    const row = model.row;
    const front = row ? row.extent.maxZ + 0.25 : 1.1;
    const base = plinth(model.width + (model.mounted ? 0.3 : 1.2), front + 1.1, model.origin[1] + 0.001, { bottom: -model.origin[1], color: 0xffc46b, mounted: model.mounted });
    base.group.position.z = (front - 1.1) / 2;
    this.led = base.led;
    g.add(base.group);
    this.attachRow();
    for (const x of [-half, half]) {
      g.add(...harpColumn(x, 0, top + 0.24 + BLADE_V, { wood: post, gold, r: 0.062, ringY: top * 0.52 }));
      g.add(rod(V(x, 0, -0.42), V(x, top - 0.1, -0.42), 0.045, post));
      g.add(rod(V(x, top + 0.25, 0), V(x, top - 0.1, -0.42), 0.035, post));
    }
    g.add(rod(V(-half, top, 0), V(half, top, 0), 0.05, mat.steel(), 20));
    // Couronnement : une seconde traverse au-dessus, reliée à la première par des balustres, et
    // un fronton cintré, lame moulurée qui s'enroule au-dessus des colonnes.
    g.add(rod(V(-half, top + 0.2, 0), V(half, top + 0.2, 0), 0.03, post, 16));
    const nb = Math.max(2, Math.round((2 * half) / 0.45));
    for (let i = 0; i <= nb; i++) {
      const x = -half + (2 * half * i) / nb;
      const spindle = lathe([[0, 0], [0.022, 0], [0.03, 0.04], [0.016, 0.09], [0.028, 0.15], [0.021, 0.2], [0, 0.2]], 16, mat.brass());
      spindle.position.set(x, top, 0);
      g.add(spindle);
    }
    const arch = new THREE.CatmullRomCurve3([V(-half, top + 0.27), V(-half * 0.5, top + 0.38), V(0, top + 0.43), V(half * 0.5, top + 0.38), V(half, top + 0.27)]);
    g.add(...blade(arch.getSpacedPoints(60).map((p) => [p.x, p.y, 0.9]), { wood: post, gold, from: { R: 0.09, turn: -1 }, to: { R: 0.09, turn: 1 } }));
    for (let i = 1; i < nb; i++) {
      const x = -half + (2 * half * i) / nb;
      const y = arch.getPoint(0.5 + x / (2 * half)).y;
      if (y > top + 0.25) g.add(rod(V(x, top + 0.2, 0), V(x, y, 0), 0.008, gold, 6));
    }
    // Rail des marteaux, derrière les cloches.
    const railZ = -0.36;
    const railY = top - o.cord - 0.1;
    if (!row) g.add(rod(V(-half, railY, railZ - 0.06), V(half, railY, railZ - 0.06), 0.03, dark));

    this.bellViews = model.bells.map((b) => {
      const r = model.radius;
      const tubeMat = glassy(mat.gold(), 'bells'); // cristal sous certains thèmes (Verre et cristal)
      tubeMat.emissive = new THREE.Color(0x000000);
      const pivot = new THREE.Group();
      pivot.position.set(b.x, top, 0);
      const cord = new THREE.Mesh(softCylinder(0.006, 0.006, o.cord, 6), felt);
      cord.position.y = -o.cord / 2;
      const tube = new THREE.Mesh(softCylinder(r, r, b.length, 28, 1, true), tubeMat);
      tubeMat.side = THREE.DoubleSide;
      tube.position.y = -o.cord - b.length / 2;
      const rimTop = new THREE.Mesh(softTorus(r, 0.012, 8, 28), chrome);
      rimTop.rotation.x = Math.PI / 2;
      rimTop.position.y = -o.cord;
      const rimBottom = rimTop.clone();
      rimBottom.position.y = -o.cord - b.length;
      tube.castShadow = true;
      // Couronne bombée (capuchon renforcé) et son anneau d'attache ; crochet sur la traverse.
      const crown = lathe([[0, 0.03], [r * 0.5, 0.028], [r * 0.95, 0.012], [r + 0.012, 0], [r + 0.012, -0.05], [r * 0.98, -0.055]], 28, chrome);
      crown.position.y = -o.cord;
      const eye = new THREE.Mesh(softTorus(0.018, 0.005, 6, 14), chrome);
      eye.position.y = -o.cord + 0.045;
      const hook = new THREE.Mesh(softTorus(0.03, 0.007, 6, 14, Math.PI * 1.3), mat.gunmetal());
      hook.position.y = -0.03;
      hook.rotation.z = -Math.PI * 0.15;
      // Bague de frappe : là où la bille (ou le marteau) touche le tube.
      const band = new THREE.Mesh(softCylinder(r + 0.003, r + 0.003, 0.03, 28, 1, true), chrome);
      band.position.y = -o.cord - 0.175; // juste sous le point de frappe (y = −cord − 0.1)
      // Bagues gravées : trois filets sous la frappe, trois au-dessus de la bouche, un renflement au bord.
      const rings = [0.21, 0.222, 0.234, b.length - 0.075, b.length - 0.063, b.length - 0.051].map((y) => new THREE.TorusGeometry(r + 0.001, 0.0028, 6, 32).rotateX(Math.PI / 2).translate(0, -o.cord - y, 0));
      const engraved = new THREE.Mesh(mergeGeometries(rings), chrome);
      const mouth = lathe([[r + 0.001, 0.045], [r + 0.004, 0.035], [r + 0.012, 0.008], [r + 0.014, 0]], 32, chrome);
      mouth.position.y = -o.cord - b.length;
      pivot.add(cord, tube, hook);
      // Tout le chrome d'une cloche se balance d'un bloc : un seul maillage.
      const trim = new Kit();
      for (const q of [rimTop, rimBottom, crown, eye, band, engraved, mouth]) {
        q.updateMatrix();
        trim.add(chrome, q.geometry.clone().applyMatrix4(q.matrix));
      }
      trim.build(pivot, 'bagues');
      g.add(pivot);
      if (row) return { b, pivot, tubeMat };

      // Marteau : bras horizontal au contact, tête en feutre contre le haut du tube.
      const hammer = new THREE.Group();
      hammer.position.set(b.x, railY, railZ);
      const headR = Math.min(0.04, r * 0.7);
      const armLen = -railZ - r - headR;
      const arm = new THREE.Mesh(softCylinder(0.008, 0.008, armLen, 8), chrome);
      arm.rotation.x = Math.PI / 2;
      arm.position.z = armLen / 2;
      const head = new THREE.Mesh(new THREE.SphereGeometry(headR, 14, 10), felt);
      head.position.z = armLen;
      const hinge = new THREE.Mesh(softCylinder(0.022, 0.022, Math.min(0.1, model.spacing * 0.6), 12), dark);
      hinge.rotation.z = Math.PI / 2;
      head.castShadow = true;
      hammer.add(arm, head, hinge);
      g.add(hammer);
      return { b, pivot, hammer, tubeMat };
    });
  }

  update(t) {
    const m = this.model;
    let glow = 0;
    for (const v of this.bellViews) {
      if (v.hammer) v.hammer.rotation.x = -hammerAngle(m, v.b, t);
      const { angle, pulse, track } = bellState(m, v.b, t);
      // Le marteau frappe par l'arrière, la bille par l'avant : la cloche part à l'opposé.
      v.pivot.rotation.x = v.hammer ? -angle : angle;
      if (track >= 0) v.tubeMat.emissive.copy(this.trackColors[track]);
      v.tubeMat.emissiveIntensity = pulse * 0.55;
      glow = Math.max(glow, pulse);
    }
    this.led.emissiveIntensity = 0.25 + 3 * glow;
    this.rowView?.update(t);
  }
}
