import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { sinceNote, sound } from './strikes.js';
import { boxState, devicePose } from '../models/foley.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { Kit, softBox, softCylinder, turn } from './machineKit.js';

/**
 * Rendu du cabinet de bruitage (voir foley.js) : un meuble de théâtre en bois, une rangée de
 * casiers ouverts sur le public, une ampoule au plafond de chacun (elle s'allume tant que la
 * machine joue), une soupape par casier au dos du meuble. Dans chaque casier, la machine du
 * programme de la piste (voir BUILDERS).
 */
export class FoleyView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const M = (this.M = {
      wood: mat.wood(0x5a2e16),
      pale: mat.paleWood(),
      brass: mat.brass(),
      steel: mat.steel(),
      chrome: mat.chrome(),
      dark: mat.gunmetal(),
      felt: mat.felt(0x6b1d1d),
      cloth: mat.felt(0xd8ccb0),
      rubber: mat.rubber(),
      glass: mat.glass(),
    });
    const baseH = 0.35;
    const base = plinth(model.width, 0.9, baseH, { color: 0xffa95c, mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);
    const floor = baseH + 0.027;

    // Meuble : socle, plancher, plafond, cloisons, dos ; corniche dessus.
    const w = o.wall;
    const zb = -0.28; // dos intérieur
    const zf = zb + o.depth; // ouverture
    const zc = (zb + zf) / 2;
    const xs = model.boxes.map((b) => b.x);
    const x0 = xs[0] - model.spacing / 2;
    const x1 = xs[xs.length - 1] + model.spacing / 2;
    const width = x1 - x0 + w;
    const mid = (x0 + x1) / 2;
    const add = (mesh) => {
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    const plank = (sx, sy, sz, x, y, z, m = M.wood) => {
      const b = roundedBox(sx, sy, sz, Math.min(0.006, sx / 3, sy / 3, sz / 3), m);
      b.position.set(x, y, z);
      return add(b);
    };
    const yTop = o.floorY + o.height;
    plank(width, o.floorY - w - floor, o.depth + w, mid, (o.floorY - w + floor) / 2, zc - w / 2); // socle
    plank(width, w, o.depth + w, mid, o.floorY - w / 2, zc - w / 2); // plancher
    plank(width, w, o.depth + w, mid, yTop + w / 2, zc - w / 2); // plafond
    const kit = new Kit();
    // Corniche moulurée : doucine, listel et dessus plein, d'une seule pièce.
    const eave = new THREE.Shape([[zb - w, 0], [zf + 0.006, 0], [zf + 0.01, 0.006], [zf + 0.02, 0.009], [zf + 0.026, 0.017], [zf + 0.04, 0.022], [zf + 0.042, 0.033], [zf + 0.038, 0.037], [zb - w, 0.037]].map(([z, y]) => new THREE.Vector2(-z, y)));
    const eaveGeo = new THREE.ExtrudeGeometry(eave, { depth: width + 0.05, bevelEnabled: false });
    eaveGeo.userData.carved = true;
    kit.add(M.wood, eaveGeo.rotateY(Math.PI / 2).translate(mid - (width + 0.05) / 2, yTop + w, 0));
    plank(width, o.height + 2 * w, w, mid, o.floorY + o.height / 2, zb - w / 2); // dos
    for (let k = 0; k <= model.boxes.length; k++) plank(w, o.height, o.depth, x0 + k * model.spacing, o.floorY + o.height / 2, zc); // cloisons
    // Filet de laiton sur le bord avant du plafond et du plancher.
    for (const y of [o.floorY - w / 2, yTop + w / 2]) g.add(rod(V(x0 - w / 2, y, zf + 0.004), V(x1 + w / 2, y, zf + 0.004), 0.006, M.brass, 8));

    // Façade de petit théâtre : une arcade par casier, découpée dans une seule planche, un filet de laiton sur
    // chaque cintre et une clé ; entre deux loges, une colonnette tournée ; au fond, un ciel de nuit.
    const low = o.floorY;
    const spring = yTop - 0.15;
    const halfBay = model.spacing / 2 - 0.036;
    const arcade = new THREE.Shape([[x0 - w / 2, low], [x1 + w / 2, low], [x1 + w / 2, yTop], [x0 - w / 2, yTop]].map(([x, y]) => new THREE.Vector2(x, y)));
    const sky = mat.felt(0x0b1322);
    model.boxes.forEach((b, i) => {
      const arch = [];
      for (let k = 0; k <= 28; k++) {
        const a = (Math.PI * k) / 28;
        arch.push(new THREE.Vector2(b.x + halfBay * Math.cos(a), spring + (yTop - 0.022 - spring) * Math.sin(a)));
      }
      arcade.holes.push(new THREE.Path([new THREE.Vector2(b.x + halfBay, low + 0.012), ...arch, new THREE.Vector2(b.x - halfBay, low + 0.012)]));
      kit.add(M.brass, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arch.map((p) => new THREE.Vector3(p.x, p.y, zf + 0.0205))), 40, 0.0032, 6));
      kit.add(sky, new THREE.BoxGeometry(model.inner - 0.002, o.height - 0.002, 0.003).translate(b.x, low + o.height / 2, zb + 0.0015));
      for (let k = 0; k < 9; k++) {
        const u = (((i * 9 + k) * 0.618) % 1) - 0.5;
        const v = 0.42 + 0.5 * (((i * 5 + k) * 0.7549) % 1);
        kit.add(M.brass, new THREE.OctahedronGeometry(0.004 + 0.003 * (k % 3), 0).scale(1, 1, 0.3).translate(b.x + u * (model.inner - 0.05), low + v * o.height, zb + 0.004));
      }
    });
    const front = new THREE.ExtrudeGeometry(arcade, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelOffset: -0.003, bevelSegments: 2, curveSegments: 6 });
    front.userData.carved = true;
    kit.add(M.wood, front.translate(0, 0, zf + 0.004));
    const h = spring - low;
    const shaft = [[0, 0], [0.019, 0], [0.019, 0.012], [0.014, 0.018], [0.017, 0.026], [0.011, 0.036], [0.0085, 0.07], [0.012, h * 0.34], [0.0125, h * 0.42], [0.008, h * 0.52], [0.0105, h * 0.7], [0.008, h - 0.05], [0.0115, h - 0.045], [0.0085, h - 0.038]];
    const capital = [[0.0085, h - 0.038], [0.01, h - 0.026], [0.017, h - 0.01], [0.019, h - 0.008], [0.019, h], [0, h]];
    for (let k = 0; k <= model.boxes.length; k++) {
      const x = x0 + k * model.spacing;
      kit.add(mat.wood(0xa8703a), turn(shaft, { segments: 20 }).translate(x, low, zf + 0.036));
      kit.add(M.brass, turn(capital, { segments: 20 }).translate(x, low, zf + 0.036));
      // Console sous la colonnette, prise dans la façade.
      kit.add(M.brass, softBox(0.042, 0.014, 0.046, 0.003).translate(x, low - 0.007, zf + 0.034));
    }
    for (const m of kit.build(g, 'façade')) m.userData.mergeable = true;

    // Ampoules (une par casier), soupapes au dos.
    const n = model.boxes.length;
    this.bulbs = fx(new THREE.InstancedMesh(new THREE.SphereGeometry(0.028, 16, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n));
    this.bulbs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    const m4 = new THREE.Matrix4();
    const palletGeo = softBox(0.1, 0.09, 0.012);
    palletGeo.translate(0, -0.045, -0.006);
    const palletY = o.floorY + 0.2;
    this.pallets = model.boxes.map((b, i) => {
      this.bulbs.setMatrixAt(i, m4.makeTranslation(b.x, yTop - 0.05, zf - 0.1));
      const socket = new THREE.Mesh(softCylinder(0.018, 0.022, 0.03, 12), M.brass);
      socket.position.set(b.x, yTop - 0.015, zf - 0.1);
      g.add(socket);
      const hole = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.075).rotateY(Math.PI), mat.bore());
      hole.position.set(b.x, palletY - 0.045, zb - w - 0.001);
      const pallet = new THREE.Mesh(palletGeo, M.brass);
      pallet.position.set(b.x, palletY, zb - w - 0.002);
      g.add(hole, pallet);
      return pallet;
    });
    g.add(this.bulbs);

    // Machines.
    const build = BUILDERS[model.effect];
    this.devices = model.boxes.map((b) => {
      const root = new THREE.Group();
      root.position.set(b.x, o.floorY, zc);
      g.add(root);
      return build(root, M, model.inner, o);
    });

    this.attachRow();
    const z1 = zb - w - 0.06;
    const paths = model.boxes.map((b, i) => {
      const [x, gy, gz] = this.rowView.cupGrip(model.row.stations[i]);
      return [[x, gy, gz], [x, gy, z1], [x, palletY + 0.02, z1], [x, palletY + 0.02, zb - w - 0.03]];
    });
    this.rowView.linkCups(g, paths);

    this.lamp = lamp(0xffffff, 0, 8, 1.6);
    this.lamp.position.set(0, yTop - 0.1, zf + 0.5);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this.update(-100);
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let energy = 0;
    m.boxes.forEach((b, i) => {
      const { level, valve, track } = boxState(m, b, t);
      this.pallets[i].rotation.x = valve * 0.7;
      this.devices[i](devicePose(m, b, t), level);
      if (level > 0.003 && track >= 0) {
        this._c.copy(this.trackColors[track]).multiplyScalar(0.4 + 2.4 * level);
        this._lit = this.trackColors[track];
        sound(this.group, [b.x, m.options.floorY + 0.5 * m.options.height, 0.05], [b.x, m.options.floorY + 0.5 * m.options.height, 0.05], m.inner * 0.4, this._lit, level, sinceNote(b.notes, t), 0.5);
      } else this._c.setRGB(0.05, 0.04, 0.03);
      this.bulbs.setColorAt(i, this._c);
      energy += level;
    });
    this.bulbs.instanceColor.needsUpdate = true;
    if (this._lit) {
      this.lamp.color.copy(this._lit);
      this.led.emissive.copy(this._lit);
    }
    energy = Math.min(1, energy / 2);
    this.lamp.intensity = 7 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}

/**
 * Fabriques des machines : chacune bâtit sa machine dans `root` (origine au milieu du plancher
 * du casier ; x de ±inner/2, y de 0 à la hauteur du casier, z de ±profondeur/2) et rend la
 * fonction qui la pose d'après devicePose.
 */
const mesh = (geo, m, parent, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  parent.add(o);
  return o;
};
const box = (sx, sy, sz, m, parent, x, y, z) => mesh(softBox(sx, sy, sz, Math.min(0.004, sx / 3, sy / 3, sz / 3)), m, parent, x, y, z);

const BUILDERS = {
  /** Corde tendue entre deux chevalets ; un bottleneck de verre glisse dessus, tenu par un coulisseau. */
  scrape(root, M, inner) {
    const half = inner / 2 - 0.04;
    const y = 0.3;
    for (const s of [-1, 1]) {
      box(0.03, y + 0.06, 0.06, M.pale, root, s * half, (y + 0.06) / 2, 0.04);
      mesh(softCylinder(0.008, 0.008, 0.03, 10).rotateX(Math.PI / 2), M.brass, root, s * half, y, 0.04 + 0.02);
    }
    root.add(rod(V(-half, y, 0.06), V(half, y, 0.06), 0.003, M.steel, 8, { exact: true }));
    // Rail du coulisseau, au-dessus de la corde, tenu au fond du casier.
    root.add(rod(V(-half, y + 0.15, -0.02), V(half, y + 0.15, -0.02), 0.008, M.dark, 10));
    for (const s of [-1, 1]) root.add(rod(V(s * half, y + 0.15, -0.02), V(s * half, y + 0.15, -0.2), 0.008, M.dark, 8));
    const slider = new THREE.Group();
    root.add(slider);
    mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.07, 18, 1, true).rotateZ(Math.PI / 2), M.glass, slider, 0, y, 0.06);
    mesh(softCylinder(0.016, 0.016, 0.012, 16).rotateZ(Math.PI / 2), M.brass, slider, 0.038, y, 0.06);
    slider.add(rod(V(0, y + 0.017, 0.06), V(0, y + 0.15, 0.06), 0.005, M.brass, 8));
    slider.add(rod(V(0, y + 0.15, 0.06), V(0, y + 0.15, -0.02), 0.005, M.brass, 8));
    mesh(softCylinder(0.016, 0.016, 0.04, 12).rotateZ(Math.PI / 2), M.brass, slider, 0, y + 0.15, -0.02);
    const span = 2 * half - 0.12;
    return (p) => (slider.position.x = (p.slide - 0.5) * span);
  },

  /** Soufflet : planche du bas fixe, planche du haut articulée au fond, plis de cuir entre elles, buse devant. */
  bellows(root, M) {
    const L = 0.3;
    box(0.26, 0.02, L, M.pale, root, 0, 0.04, 0);
    box(0.08, 0.03, 0.05, M.dark, root, 0, 0.015, -0.1);
    box(0.08, 0.03, 0.05, M.dark, root, 0, 0.015, 0.1);
    mesh(softCylinder(0.012, 0.02, 0.08, 12).rotateX(Math.PI / 2), M.brass, root, 0, 0.065, L / 2 + 0.04);
    const hinge = new THREE.Group();
    hinge.position.set(0, 0.06, -L / 2);
    root.add(hinge);
    box(0.26, 0.02, L, M.pale, hinge, 0, 0.012, L / 2);
    mesh(softCylinder(0.02, 0.02, 0.05, 12), M.brass, hinge, 0, 0.034, L / 2 + 0.03);
    const pleats = [1, 2, 3].map((k) => {
      const p = new THREE.Group();
      p.position.copy(hinge.position);
      root.add(p);
      box(0.24, 0.006, L - 0.02, M.felt, p, 0, -0.004, L / 2 - 0.01); // entre les deux planches
      return { p, k };
    });
    return (pose) => {
      hinge.rotation.x = -pose.open;
      for (const { p, k } of pleats) p.rotation.x = (-pose.open * k) / 4;
    };
  },

  /** Tambour océan couché sur un pivot : il bascule, ses perles roulent du côté bas sous la peau claire. */
  ocean(root, M) {
    const R = 0.17;
    root.add(rod(V(0, 0, 0), V(0, 0.2, 0), 0.016, M.dark, 10));
    box(0.06, 0.03, 0.08, M.dark, root, 0, 0.215, 0);
    const drum = new THREE.Group();
    drum.position.set(0, 0.26, 0);
    root.add(drum);
    mesh(new THREE.CylinderGeometry(R, R, 0.06, 40, 1, true), M.wood, drum);
    mesh(new THREE.CircleGeometry(R, 40).rotateX(-Math.PI / 2), M.pale, drum, 0, -0.03, 0); // fond, vu d'en haut à travers la peau
    const top = mesh(new THREE.CircleGeometry(R, 40).rotateX(-Math.PI / 2), M.glass, drum, 0, 0.03, 0); // peau claire
    top.renderOrder = 2;
    mesh(new THREE.TorusGeometry(R, 0.008, 8, 40).rotateX(Math.PI / 2), M.brass, drum, 0, 0.03, 0);
    const beads = Array.from({ length: 9 }, (_, k) => mesh(new THREE.SphereGeometry(0.011, 10, 8), M.steel, drum, 0, -0.03 + 0.012, 0));
    return (pose) => {
      drum.rotation.z = pose.tilt;
      // Les perles s'amassent du côté bas : la balance de la bascule les déplace en x.
      beads.forEach((b, k) => {
        const a = (k / 8) * Math.PI - Math.PI / 2;
        const spread = 0.05 + 0.02 * (k % 3);
        b.position.x = -pose.roll * 0.1 + Math.sin(a) * spread * 0.6;
        b.position.z = Math.cos(a * 2 + k) * spread;
      });
    };
  },

  /** Appeau : un oiseau de laiton sur son perchoir, une poire de caoutchouc qui souffle dedans. */
  bird(root, M) {
    root.add(rod(V(-0.12, 0, -0.05), V(-0.12, 0.28, -0.05), 0.01, M.dark, 8));
    root.add(rod(V(-0.12, 0.28, -0.05), V(0.06, 0.28, -0.05), 0.008, M.dark, 8));
    const body = new THREE.Group();
    body.position.set(0, 0.28, -0.05);
    root.add(body);
    const torso = mesh(new THREE.SphereGeometry(0.05, 20, 14), M.brass, body, 0, 0.055, 0);
    torso.scale.set(1.5, 1, 1);
    mesh(new THREE.SphereGeometry(0.032, 16, 12), M.brass, body, 0.075, 0.1, 0);
    mesh(softBox(0.08, 0.008, 0.05), M.brass, body, -0.1, 0.07, 0).rotation.z = 0.4;
    const beakTop = mesh(new THREE.ConeGeometry(0.012, 0.05, 10).rotateZ(-Math.PI / 2).translate(0.025, 0, 0), M.dark, body, 0.1, 0.104, 0);
    const beakLow = new THREE.Group();
    beakLow.position.set(0.1, 0.098, 0);
    body.add(beakLow);
    mesh(new THREE.ConeGeometry(0.009, 0.042, 10).rotateZ(-Math.PI / 2).translate(0.021, 0, 0), M.dark, beakLow);
    for (const s of [-1, 1]) mesh(new THREE.SphereGeometry(0.006, 8, 6), M.dark, body, 0.09, 0.112, s * 0.025);
    // Poire et tube.
    mesh(new THREE.SphereGeometry(0.04, 16, 12), M.rubber, root, 0.12, 0.04, 0.1);
    root.add(rod(V(0.12, 0.08, 0.1), V(0.04, 0.27, -0.05), 0.005, M.rubber, 8));
    beakTop.rotation.z = 0;
    return (pose) => {
      body.rotation.z = pose.bob;
      beakLow.rotation.z = -pose.beak;
    };
  },

  /** Sonnerie : deux timbres face à face, un marteau qui bat entre eux, la bobine au pied. */
  bell(root, M) {
    box(0.3, 0.05, 0.1, M.dark, root, 0, 0.025, 0);
    mesh(softCylinder(0.025, 0.025, 0.06, 14), M.brass, root, -0.05, 0.08, 0);
    mesh(softCylinder(0.025, 0.025, 0.06, 14), M.brass, root, 0.05, 0.08, 0);
    const pivotY = 0.13;
    const L = 0.2;
    // Timbres : calottes ouvertes vers le marteau, le bord à 6 cm de l'axe.
    for (const s of [-1, 1]) {
      const dome = new THREE.SphereGeometry(0.07, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ((-s * Math.PI) / 2); // bombé vers l'extérieur
      mesh(dome, M.chrome, root, s * 0.06, pivotY + L, 0).material.side = THREE.DoubleSide;
      root.add(rod(V(s * 0.13, pivotY + L, 0), V(s * 0.13, 0.05, 0), 0.008, M.dark, 8));
    }
    const arm = new THREE.Group();
    arm.position.set(0, pivotY, 0);
    root.add(arm);
    arm.add(rod(V(0, 0, 0), V(0, L - 0.012, 0), 0.004, M.steel, 8));
    mesh(new THREE.SphereGeometry(0.012, 12, 10), M.brass, arm, 0, L, 0);
    // Axe du marteau, porté par un montant derrière lui.
    mesh(softCylinder(0.01, 0.01, 0.06, 10).rotateX(Math.PI / 2), M.dark, root, 0, pivotY, -0.015);
    root.add(rod(V(0, 0.04, -0.035), V(0, pivotY + 0.012, -0.035), 0.008, M.dark, 8));
    return (pose) => (arm.rotation.z = pose.hammer);
  },

  /** Machine à vent : tambour de lattes sur deux joues, une toile tendue par-dessus. */
  wind(root, M) {
    const R = 0.12;
    const y = 0.2;
    const half = 0.15;
    for (const s of [-1, 1]) {
      box(0.02, y + 0.02, 0.2, M.pale, root, s * (half + 0.025), (y + 0.02) / 2, 0);
      mesh(softCylinder(0.014, 0.014, 0.03, 12).rotateZ(Math.PI / 2), M.brass, root, s * (half + 0.025), y, 0);
    }
    const drum = new THREE.Group();
    drum.position.set(0, y, 0);
    root.add(drum);
    for (const s of [-1, 1]) mesh(softCylinder(R, R, 0.015, 32).rotateZ(Math.PI / 2), M.wood, drum, s * (half - 0.008), 0, 0);
    mesh(softCylinder(0.008, 0.008, 2 * half + 0.04, 10).rotateZ(Math.PI / 2), M.steel, drum);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      box(2 * half - 0.03, 0.018, 0.02, M.pale, drum, 0, Math.cos(a) * (R - 0.01), Math.sin(a) * (R - 0.01)).rotation.x = a;
    }
    // Toile : une bande qui coiffe le haut du tambour, tenue par deux tringles derrière et devant.
    const cloth = new THREE.CylinderGeometry(R + 0.012, R + 0.012, 2 * half - 0.02, 32, 1, true, Math.PI / 2 - 1.3, 2.6).rotateZ(Math.PI / 2); // coiffe le haut
    const sheet = mesh(cloth, M.cloth, root, 0, y, 0);
    sheet.material.side = THREE.DoubleSide;
    for (const s of [-1, 1]) root.add(rod(V(-half, y + Math.cos(1.3) * (R + 0.012), s * Math.sin(1.3) * (R + 0.012)), V(half, y + Math.cos(1.3) * (R + 0.012), s * Math.sin(1.3) * (R + 0.012)), 0.005, M.brass, 8));
    return (pose) => {
      drum.rotation.x = pose.spin;
      sheet.position.y = y + pose.sway;
    };
  },

  /** Claquoirs : quatre paires de planchettes, la planchette du dessus articulée au fond. */
  clappers(root, M) {
    const pairs = [-1.5, -0.5, 0.5, 1.5].map((k, i) => {
      const x = k * 0.092;
      box(0.07, 0.02, 0.18, M.pale, root, x, 0.21, 0);
      root.add(rod(V(x, 0, -0.07), V(x, 0.2, -0.07), 0.008, M.dark, 8));
      const hinge = new THREE.Group();
      hinge.position.set(x, 0.222, -0.09);
      root.add(hinge);
      box(0.07, 0.02, 0.18, M.wood, hinge, 0, 0.01, 0.09);
      mesh(softCylinder(0.006, 0.006, 0.07, 8).rotateZ(Math.PI / 2), M.brass, root, x, 0.222, -0.09);
      return hinge;
    });
    return (pose) => pairs.forEach((h, k) => (h.rotation.x = -pose.open[k]));
  },

  /** Planche à claquer : planche du dessus articulée à gauche, ressort, planche du dessous fixe. */
  slapstick(root, M) {
    const L = 0.34;
    box(L, 0.025, 0.12, M.pale, root, 0, 0.17, 0);
    for (const s of [-1, 1]) root.add(rod(V(s * 0.12, 0, 0), V(s * 0.12, 0.157, 0), 0.012, M.dark, 8));
    const hinge = new THREE.Group();
    hinge.position.set(-L / 2, 0.1825, 0);
    root.add(hinge);
    box(L, 0.025, 0.12, M.wood, hinge, L / 2, 0.0125, 0);
    mesh(softCylinder(0.01, 0.01, 0.13, 10).rotateX(Math.PI / 2), M.brass, root, -L / 2, 0.1825, 0);
    mesh(softBox(0.03, 0.015, 0.02), M.dark, hinge, L - 0.03, 0.033, 0); // poignée
    return (pose) => (hinge.rotation.z = pose.open);
  },
};
