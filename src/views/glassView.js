import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { glassState, fingerPose, leverLift, bowlRadius } from '../models/glass.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { Kit, toX, cylinder, ring, spokedPulley, beltLoop, softBox, softCylinder, nut } from './machineKit.js';

const SPIN = 7.5; // rad/s : un peu plus d'un tour par seconde, l'allure d'un armonica joué au pied
const PULLEY = 0.13; // rayon de la poulie de l'axe
const MOTOR_PULLEY = 0.04;

/**
 * Rendu de l'harmonica de verre (voir glass.js) : une caisse de bois ouverte, l'axe et ses
 * bols de verre emboîtés à lèvre dorée, qui tournent entraînés par un moteur et une courroie
 * au bout grave ; au-dessus, un levier par bol, articulé sur une barre à l'avant, porte un
 * doigt de feutre au-dessus de la lèvre. Le levier est tiré vers le bas par l'arrière, par la
 * vergette de la coupelle (billes, rangée derrière l'instrument) ou par un petit vérin (sans billes) : le feutre se pose
 * sur le verre qui tourne, et le bol s'allume tant qu'il chante.
 */
export class GlassView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const brass = mat.brass();
    const steel = mat.steel();
    const dark = mat.gunmetal();
    const wood = mat.wood(0x3e2414);
    const baseH = 0.35;
    const base = plinth(model.width, 1.1, baseH, { color: 0x9ad8ff, mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);
    const floor = baseH + 0.027; // dessus du socle
    const { x0: left, x1: right, y: axisY } = model.axis;
    const rMax = o.rLow;

    // Caisse : fond, longs pans bas (on voit les bols), bouts montant jusqu'aux paliers.
    const halfZ = rMax + 0.06;
    const wallT = 0.025;
    const wallTop = axisY - 0.14;
    const caseKit = new Kit();
    const lenX = right - left;
    const midX = (left + right) / 2;
    caseKit.add(wood, softBox(lenX + wallT, 0.03, 2 * halfZ + wallT, 0.008).translate(midX, floor + 0.015, 0));
    for (const s of [-1, 1]) caseKit.add(wood, softBox(lenX + wallT, wallTop - floor, wallT, 0.008).translate(midX, (wallTop + floor) / 2, s * halfZ));
    for (const x of [left, right]) {
      caseKit.add(wood, softBox(wallT, axisY + 0.07 - floor, 2 * halfZ - wallT, 0.008).translate(x, (axisY + 0.07 + floor) / 2, 0));
      // Palier : bague de laiton de part et d'autre de la joue.
      caseKit.add(brass, toX(ring(0.034, 0.0125, wallT + 0.016)).translate(x, axisY, 0));
    }
    // Filets de laiton sur l'arête des longs pans.
    for (const s of [-1, 1]) caseKit.add(brass, toX(cylinder(0.007, lenX)).translate(midX, wallTop + 0.002, s * halfZ));
    // Pièces nommées (export, débogage), fusionnables quand même avec leurs semblables (freeze.js).
    const mergeable = (meshes) => meshes.forEach((m) => (m.userData.mergeable = true));
    mergeable(caseKit.build(g, 'caisse'));

    // Ce qui tourne : l'axe, les bols (verre, bouchons, filets d'or), la poulie.
    const px = left - 0.07; // plan de la courroie
    const spin = (this.spinner = new THREE.Group());
    spin.position.set(0, axisY, 0);
    g.add(spin);
    const k = new Kit();
    const glass = mat.bowlGlass();
    const gold = mat.gold();
    const cork = mat.paleWood();
    k.add(steel, toX(cylinder(0.012, right + 0.03 - (px - 0.03))).translate((right + 0.03 + px - 0.03) / 2, 0, 0));
    const steps = 18;
    for (const b of model.bowls) {
      // Profil (rayon, x) : goulot, paroi extérieure jusqu'à la lèvre arrondie, paroi intérieure
      // (verre vu d'une seule face : l'intérieur se voit par l'ouverture du bol).
      const pts = [];
      const back = b.depth + o.neckLen;
      pts.push([o.neck, -back]);
      for (let j = 0; j <= steps; j++) {
        const s = b.depth * (1 - j / steps);
        pts.push([bowlRadius(b, s, o), -s]);
      }
      pts.push([b.r - o.thick / 2, o.thick * 0.45]);
      for (let j = 0; j <= steps; j++) {
        const s = (b.depth - o.thick) * (j / steps);
        pts.push([Math.max(o.neck - o.thick, bowlRadius(b, s, o) - o.thick), -s]);
      }
      pts.push([o.neck - o.thick, -back]);
      k.add(glass, toX(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 64)).translate(b.x, 0, 0));
      // Filet d'or peint sur la lèvre, côté extérieur.
      const band = [];
      for (let j = 0; j <= 3; j++) {
        const s = 0.004 + (0.014 * j) / 3;
        band.push([bowlRadius(b, s, o) + 0.0008, -s]);
      }
      k.add(gold, toX(new THREE.LatheGeometry(band.reverse().map(([r, y]) => new THREE.Vector2(r, y)), 64)).translate(b.x, 0, 0));
      // Bouchon de liège dans le goulot, serré sur l'axe.
      k.add(cork, toX(ring(o.neck - o.thick - 0.001, 0.0125, o.neckLen - 0.004)).translate(b.x - b.depth - o.neckLen / 2, 0, 0));
    }
    const pulley = spokedPulley(PULLEY, 0.04, { spokes: 5 });
    k.add(dark, pulley.rim.translate(px, 0, 0));
    k.add(steel, pulley.hub.translate(px, 0, 0));
    k.add(steel, nut(0.012).rotateZ(Math.PI / 2).translate(px - 0.03, 0, 0));
    for (const mesh of k.build(spin, 'bols')) {
      if (mesh.material === glass) mesh.renderOrder = 2;
      else mesh.userData.mergeable = true;
    }

    // Lueur de chaque bol : une bande sur sa paroi intérieure, de la lèvre jusqu'à la lèvre du
    // bol qui le contient (la part du bol qu'on voit) ; couleurs par sommet, un seul maillage.
    const glowGeos = [];
    this.glowRanges = [];
    let offset = 0;
    for (const b of model.bowls) {
      const band = [];
      const reach = Math.min(b.depth * 0.6, model.spacing * 1.1);
      for (let j = 0; j <= 6; j++) {
        const s = 0.004 + (reach * j) / 6;
        band.push(new THREE.Vector2(bowlRadius(b, s, o) - o.thick - 0.0015, -s));
      }
      const geo = toX(new THREE.LatheGeometry(band, 48)).translate(b.x, axisY, 0);
      geo.deleteAttribute('uv');
      glowGeos.push(geo);
      this.glowRanges.push([offset, geo.attributes.position.count]);
      offset += geo.attributes.position.count;
    }
    const glowGeo = mergeAll(glowGeos);
    this.glowColors = new THREE.BufferAttribute(new Float32Array(offset * 3), 3);
    glowGeo.setAttribute('color', this.glowColors);
    const glow = fx(new THREE.Mesh(glowGeo, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
    glow.renderOrder = 3;
    g.add(glow);

    // Moteur, sous la poulie, et sa courroie.
    const motorY = floor + 0.085;
    const mk = new Kit();
    const paint = mat.enamel(0x24453a);
    mk.add(paint, toX(cylinder(0.072, 0.15, 0.01)).translate(px - 0.19, motorY, 0));
    for (let j = -3; j <= 3; j++) mk.add(paint, toX(ring(0.078, 0.07, 0.006, 0.002)).translate(px - 0.19 + j * 0.02, motorY, 0));
    for (const s of [-1, 1]) mk.add(dark, toX(cylinder(0.06, 0.012, 0.003)).translate(px - 0.19 + s * 0.08, motorY, 0));
    mk.add(dark, softBox(0.16, 0.012, 0.16, 0.004).translate(px - 0.19, floor + 0.006, 0)); // semelle
    for (const s of [-1, 1]) mk.add(dark, softBox(0.03, motorY - floor - 0.02, 0.1, 0.006).translate(px - 0.19 + s * 0.05, (motorY + floor) / 2 - 0.005, 0));
    mk.add(dark, softBox(0.05, 0.03, 0.04, 0.006).translate(px - 0.19, motorY + 0.085, 0)); // boîte à bornes
    mk.add(steel, toX(cylinder(0.008, 0.12)).translate(px - 0.06, motorY, 0)); // arbre
    mk.add(mat.rubber(), beltLoop(px, [motorY, 0], MOTOR_PULLEY + 0.004, [axisY, 0], PULLEY + 0.006, 0.014));
    mergeable(mk.build(g, 'moteur'));
    const mp = (this.motorPulley = new THREE.Group());
    mp.position.set(0, motorY, 0);
    g.add(mp);
    const sp = spokedPulley(MOTOR_PULLEY, 0.03, { spokes: 3 });
    const mpk = new Kit();
    mpk.add(dark, sp.rim.translate(px, 0, 0));
    mpk.add(steel, sp.hub.translate(px, 0, 0));
    mergeable(mpk.build(mp, 'poulie du moteur'));

    // Barre des leviers, à l'avant, sur deux montants.
    const bowls = model.bowls;
    const first = bowls[0];
    const last = bowls[bowls.length - 1];
    const slope = bowls.length > 1 ? (last.armY - first.armY) / (last.x - first.x) : 0;
    const railAt = (x) => first.armY + slope * (x - first.x);
    const xa = first.x - 0.08;
    const xb = last.x + 0.08;
    const zP = model.pivotZ;
    g.add(rod(V(xa, railAt(xa), zP), V(xb, railAt(xb), zP), 0.012, steel, 12));
    for (const x of [xa, xb]) {
      g.add(rod(V(x, floor, zP), V(x, railAt(x) - 0.014, zP), 0.02, dark, 12));
      const foot = new THREE.Mesh(softCylinder(0.05, 0.06, 0.025, 16), dark);
      foot.position.set(x, floor + 0.0125, zP);
      g.add(foot);
      const cap = new THREE.Mesh(softCylinder(0.024, 0.024, 0.05, 16), brass);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(x, railAt(x), zP);
      g.add(cap);
    }

    // Leviers : barre de bois de l'articulation jusqu'au bout avant, doigt à l'aplomb de la lèvre.
    const felt = mat.felt(0x8c1d22);
    const n = [Math.cos(o.touch), Math.sin(o.touch)]; // normale au point de contact (y, z)
    const knuckleGeo = toX(ring(0.022, 0.0125, 0.026));
    const feltGeo = softBox(0.03, o.felt, 0.032, 0.006);
    feltGeo.translate(0, -o.felt / 2, 0); // du sabot (y = 0) vers le verre (y < 0)
    const shoeGeo = softBox(0.036, 0.012, 0.04, 0.004);
    this.arms = bowls.map((b) => {
      const arm = new THREE.Group();
      arm.position.set(b.x, b.armY, zP);
      g.add(arm);
      const kn = new THREE.Mesh(knuckleGeo, brass);
      arm.add(kn);
      // Le levier part de l'articulation (à l'avant) vers l'arrière (−z).
      const bar = roundedBox(0.016, 0.022, model.lever - 0.01, 0.005, wood);
      bar.position.set(0, 0, -((model.lever + 0.01) / 2 + 0.005));
      arm.add(bar);
      // Œil du bout arrière, où s'accroche la vergette.
      const eye = new THREE.Mesh(toX(ring(0.014, 0.006, 0.02)), brass);
      eye.position.set(0, -0.014, -model.lever);
      arm.add(eye);
      // Doigt : tige le long de la normale, sabot de laiton, feutre (repère local : y le long de n).
      const hand = [0, b.hand[1] - zP]; // attache sur le levier (y = 0 : le levier est à la hauteur de la main)
      const finger = new THREE.Group();
      finger.position.set(0, hand[0], hand[1]);
      finger.rotation.x = o.touch;
      arm.add(finger);
      const stemLen = o.reach - o.felt - 0.012;
      const stem = new THREE.Mesh(softCylinder(0.007, 0.007, stemLen + 0.01, 10), brass);
      stem.position.y = -stemLen / 2 + 0.005;
      finger.add(stem);
      const shoe = new THREE.Mesh(shoeGeo, brass);
      shoe.position.y = -stemLen - 0.006;
      finger.add(shoe);
      const pad = new THREE.Mesh(feltGeo, felt);
      pad.position.y = -stemLen - 0.012;
      finger.add(pad);
      return { b, arm, pad };
    });

    // Avec les billes : la vergette de chaque coupelle monte jusqu'au bout avant de son levier.
    // Sans billes : un petit vérin par levier, sur le socle, tire ce bout vers le bas.
    const tailY = (b) => b.armY + model.rest * model.lever - 0.014;
    this.pistons = [];
    if (model.row) {
      this.attachRow();
      const paths = bowls.map((b, i) => {
        const [x, gy, gz] = this.rowView.cupGrip(model.row.stations[i]);
        // En éventail : de la coupelle (écart des coupelles) au bout du levier (écart des lèvres).
        return [[x, gy, gz], [x, gy, model.tailZ], [b.x, tailY(b), model.tailZ]];
      });
      this.rowView.linkCups(g, paths);
    } else {
      const bodyGeo = softCylinder(0.022, 0.022, 0.2, 14);
      const rodGeo = softCylinder(0.006, 0.006, 1, 8);
      for (const b of bowls) {
        const body = new THREE.Mesh(bodyGeo, brass);
        body.position.set(b.x, floor + 0.1, model.tailZ);
        g.add(body);
        const top = tailY(b);
        const piston = new THREE.Group();
        const r = new THREE.Mesh(rodGeo, steel);
        r.scale.y = top - (floor + 0.15);
        r.position.set(b.x, (top + floor + 0.15) / 2, model.tailZ);
        piston.add(r);
        g.add(piston);
        this.pistons.push(piston);
      }
    }

    this.lamp = lamp(0xffffff, 0, 10, 1.6);
    this.lamp.position.set(0, axisY + 0.5, 0.6);
    g.add(this.lamp);
    this._c = new THREE.Color();
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    this.spinner.rotation.x = -SPIN * t;
    this.motorPulley.rotation.x = (-SPIN * PULLEY * t) / MOTOR_PULLEY;
    const colors = this.glowColors.array;
    let total = 0;
    let best = 0;
    m.bowls.forEach((b, i) => {
      const lift = leverLift(m, i, t);
      const { angle, press } = fingerPose(m, b, lift);
      const a = this.arms[i];
      a.arm.rotation.x = angle;
      a.pad.scale.y = 1 - press / m.options.felt;
      if (this.pistons[i]) this.pistons[i].position.y = lift;
      const { level, track } = glassState(m, b, t);
      const [start, count] = this.glowRanges[i];
      const color = track >= 0 ? this.trackColors[track] : null;
      if (level > 0.003 && color) this._c.copy(color).lerp(WHITE, 0.1 * level).multiplyScalar(0.2 + 1.3 * level);
      else this._c.setRGB(0, 0, 0);
      // Vive à la lèvre que la bille fait chanter, éteinte vers le creux du bol.
      for (let v = 0; v < count; v++) {
        const f = 0.62 * (1 - (v % 7) / 6) ** 1.6;
        const q = (start + v) * 3;
        colors[q] = this._c.r * f;
        colors[q + 1] = this._c.g * f;
        colors[q + 2] = this._c.b * f;
      }
      total += level;
      if (level > best) {
        best = level;
        this._lit = color;
      }
    });
    this.glowColors.needsUpdate = true;
    const energy = Math.min(1, total / 2.5);
    if (best > 0 && this._lit) this.lamp.color.copy(this._lit);
    if (this._lit) this.led.emissive.copy(this._lit);
    this.lamp.intensity = 7 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}

const WHITE = new THREE.Color(1, 1, 1);

function mergeAll(geos) {
  const total = geos.reduce((a, g) => a + g.index.count, 0);
  const pos = [];
  const nor = [];
  const idx = new Uint32Array(total);
  let v = 0;
  let k = 0;
  for (const g of geos) {
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.index.count; i++) idx[k++] = g.index.getX(i) + v;
    v += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
