import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { carrierPose, stringVibration, damperLift, DAMPER, harpFrame, wheelPress, WHEEL } from '../models/strings.js';
import { mat, fx } from '../render/materials.js';
import { LUTHIER_WOODS, rod, plinth, roundedBox, lathe, V } from './parts.js';
import { Kit, softCylinder, softBox, softTorus } from './machineKit.js';
import { blade, harpColumn, swell, curve, BLADE_V } from './luthier.js';

/**
 * Fleuron tourné (tête des montants) : collet, bulbe, gorge et bouton, posé sur y = 0.
 * Une boule seule fait « pièce de quincaillerie » ; un profil tourné donne du caractère.
 */
const finialProfile = (k) => [[0.001, 0], [0.07, 0], [0.085, 0.025], [0.06, 0.05], [0.1, 0.11], [0.12, 0.18], [0.1, 0.25], [0.045, 0.3], [0.055, 0.33], [0.035, 0.37], [0.001, 0.39]].map(([r, y]) => [r * k, y * k]);

/**
 * Chevalet d'un éventail : bouts en x et hauteur `at(x)` de son axe, 5 cm sous le pied des
 * cordes ; il monte vers l'aigu (voir crownHeads).
 */
function fanBridge(strings) {
  const feet = strings.map((s) => s.ends[0]).sort((p, q) => p[0] - q[0]);
  const [a, b] = [feet[0], feet[feet.length - 1]];
  return { bx0: a[0], bx1: b[0], at: (x) => a[1] - 0.05 + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]) };
}

/** Rayon d'une corde : fine, plus forte dans le grave. */
const stringRadius = (s) => 0.017 - 0.008 * s.u;

/** Rendu de la basse à cordes pincées (voir strings.js). */
export class StringsView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const o = model.options;
    const g = this.group;

    // Basse : châssis laqué sombre ; cordes pincées (guitare, shamisen, harpe) : bois clair.
    // Facture de l'instance (voir STRING_VARIANTS) : 1 acier brossé, laiton et cordes filées
    // d'acier ; 2 bois sombre, garnitures chromées.
    const finish = (model.variant ?? 0) % 3;
    const plucked = model.style === 'plucked';
    const bowed = !!o.bowed;
    const frame = bowed ? mat.wood([0x8f3a14, 0x6f2410, 0xa35a1c][finish]) : model.mounted ? mat.wood((plucked ? [LUTHIER_WOODS.maple, LUTHIER_WOODS.mahogany, LUTHIER_WOODS.honey] : [LUTHIER_WOODS.mahogany, LUTHIER_WOODS.honey, LUTHIER_WOODS.walnut])[finish]) : [plucked ? mat.wood(0x6a3414) : mat.lacquer(0x2a1216, 0.3), mat.lacquer(0x10161f, 0.4), mat.wood(plucked ? 0x43200e : 0x6b2a12)][finish];
    const chrome = mat.chrome();
    const gold = [mat.gold(), mat.brass(), mat.chrome()][finish];
    const stringMat = finish === 1 ? mat.machined : mat.copper;
    const dark = mat.gunmetal();
    const strings = model.strings;
    const x0 = strings[0].x - 0.3;
    const x1 = strings[strings.length - 1].x + 0.3;

    // Avec les billes, le socle s'avance jusque sous la rampe des buses.
    const row = model.row;
    const front = row?.extent ? row.extent.maxZ + 0.25 : 0.95;
    // Avec les billes, le socle s'arrête aux montants : les machines de bout de rangée sont à côté.
    const baseW = row ? x1 - x0 + 0.1 : model.width + 0.5;
    // (Gradin d'une machine à étages : le bâti porte le socle et le circuit, voir stringTowerView.js.)
    const tier = o.tier !== undefined;
    if (!tier) {
      const base = plinth(baseW, front + 0.55, 0.12, { color: [0x3dc6ff, 0x8f7bff, 0x49d8ff][finish], mounted: model.mounted });
      base.group.position.x = row ? (x0 + x1) / 2 : 0;
      base.group.position.z = (front - 0.55) / 2;
      this.led = base.led;
      g.add(base.group);
    }

    const form = model.form ?? 'harp';
    if (form === 'fan') this.buildFan(g, strings, { frame, gold });
    else this.buildFrame(g, strings, { frame, gold, x0, x1, form });

    // Cordes : âme métallique + enveloppe floue qui s'élargit quand la corde vibre.
    const blurGeo = new THREE.LatheGeometry(
      Array.from({ length: 17 }, (_, i) => new THREE.Vector2(Math.sin((Math.PI * i) / 16), i / 16 - 0.5)),
      16,
    );
    const pegGeo = new THREE.SphereGeometry(0.035, 12, 8);
    const eyeletGeo = softTorus(0.03, 0.008, 6, 14);
    const pinGeo = softCylinder(0.008, 0.008, 0.13, 8);
    const keyGeo = softBox(0.05, 0.022, 0.02);
    // Cordes debout jouées par des billes (pied sur la table d'harmonie, voir strings.js).
    const upright = (s) => row && s.span !== undefined && !s.fan && !s.flat && s.type !== 'bell';
    this.stringViews = strings.map((s) => {
      const r = stringRadius(s);
      // Cordes pincées (boyau, nylon) : comme sur une harpe, les Do en rouge et les Fa en bleu nuit,
      // repères de l'octave ; les autres, et les cordes filées de la basse, en métal.
      const gut = ((model.mixed ? s.family === 'plucked' : plucked) || bowed) && row;
      const mark = gut && !bowed ? { 0: 0xb3241c, 5: 0x1d2c66 }[s.midi % 12] : undefined;
      const coreMat = mark !== undefined ? mat.plastic(mark, 0.38) : gut ? mat.ivory() : stringMat();
      coreMat.emissive = new THREE.Color(0x000000);
      if (s.type === 'bell') return this.addBell(g, s, gold);
      // La corde va d'un bout à l'autre (verticale, ou inclinée dans l'éventail).
      const [a, b] = (s.ends ?? [[s.x, o.bottom], [s.x, o.bottom + s.length]]).map(([x, y]) => V(x, y));
      const len = a.distanceTo(b);
      const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      const core = new THREE.Mesh(softCylinder(r, r, len, 10), coreMat);
      core.position.copy(a).add(b).multiplyScalar(0.5);
      core.quaternion.copy(tilt);
      const blurMat = mat.light(0x000000);
      const blur = fx(new THREE.Mesh(blurGeo, blurMat));
      blur.position.copy(core.position);
      blur.quaternion.copy(tilt);
      blur.scale.set(0.001, len, 0.001);
      core.castShadow = true;
      g.add(core, blur);
      if (upright(s)) {
        // Pied : un œillet sur la table d'harmonie ; tête : une cheville d'accord qui traverse la console.
        const eyelet = new THREE.Mesh(eyeletGeo, gold);
        eyelet.rotation.x = Math.PI / 2;
        eyelet.position.copy(a);
        const pin = new THREE.Mesh(pinGeo, chrome);
        pin.rotation.x = Math.PI / 2;
        pin.position.set(b.x, b.y + 0.035, -0.01);
        const key = new THREE.Mesh(keyGeo, dark);
        key.position.set(b.x, b.y + 0.035, -0.08);
        g.add(eyelet, pin, key);
      } else
        for (const p of [a, b]) {
          const peg = new THREE.Mesh(pegGeo, gold);
          peg.position.copy(p);
          g.add(peg);
        }
      return { s, coreMat, blur, blurMat };
    });
    if (row) {
      this.buildSoundboxes(g, strings.filter(upright), { frame, gold, spacing: model.spacing });
      if (bowed) this.buildWheels(g, strings.filter(upright), model, { dark, spacing: model.spacing });
      else this.buildDampers(g, strings.filter(upright), model, { dark, spacing: model.spacing });
    }

    this._c = new THREE.Color();
    if (row) {
      this.carrierViews = [];
      if (!tier) this.attachRow([{}, { pipe: 'gunmetal', horn: 'chrome' }, { pipe: 'copper', horn: 'brass' }][finish]);
      return;
    }

    // Rail des chariots, devant les cordes (côté +z).
    const railZ = 0.45;
    g.add(rod(V(x0, o.pickY, railZ), V(x1, o.pickY, railZ), 0.035, mat.steel()));
    g.add(rod(V(x0, 0.1, railZ), V(x0, o.pickY, railZ), 0.03, dark));
    g.add(rod(V(x1, 0.1, railZ), V(x1, o.pickY, railZ), 0.03, dark));

    this.carrierViews = model.carriers.map(() => {
      const c = new THREE.Group();
      const body = roundedBox(0.22, 0.17, 0.17, 0.035, mat.shell());
      body.position.z = railZ;
      const eyeMat = mat.glow(0x3dc6ff, 2);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.012), eyeMat);
      eye.position.set(0, 0.03, railZ + 0.085);
      const armLen = railZ - 0.05;
      const arm = new THREE.Mesh(softCylinder(0.015, 0.015, armLen, 8), chrome);
      arm.rotation.x = Math.PI / 2;
      arm.position.z = railZ - armLen / 2;
      const pickMat = mat.glow(0xffffff, 0.2);
      const pick = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.1, 3), pickMat);
      pick.rotation.x = -Math.PI / 2; // pointe vers les cordes
      pick.scale.z = 0.3;
      c.add(body, eye, arm, pick);
      c.position.y = o.pickY;
      g.add(c);
      return { c, pickMat, eyeMat };
    });
    this._c = new THREE.Color();
  }

  /**
   * Table d'harmonie : sous chaque groupe de cordes debout voisines, une caisse dont le dessus
   * suit le pied des cordes (en biais : chaque corde est frappée vers 40 % de sa longueur),
   * posée sur le chevalet bas ; une ou deux ouïes cerclées sur sa face avant.
   */
  buildSoundboxes(g, strings, { frame, gold, spacing }) {
    const o = this.model.options;
    const base = o.bottom - 0.05;
    const groups = [];
    for (const s of [...strings].sort((p, q) => p.x - q.x)) {
      const last = groups[groups.length - 1];
      const prev = last?.[last.length - 1];
      if (prev && s.x - prev.x < spacing * 1.6 && s.segment === prev.segment) last.push(s);
      else groups.push([s]);
    }
    // Les cloches pendues coupent un groupe : la caisse ne passe pas sous elles.
    const bells = this.model.strings.filter((s) => s.type === 'bell' && !s.bell.flat).map((s) => s.x);
    const split = groups.flatMap((grp) => {
      const out = [[]];
      for (const s of grp) {
        const cur = out[out.length - 1];
        if (cur.length && bells.some((x) => x > cur[cur.length - 1].x && x < s.x)) out.push([s]);
        else cur.push(s);
      }
      return out;
    });
    const holeMat = mat.plastic(0x060607, 0.9);
    const pad = Math.min(0.1, spacing * 0.45);
    for (const grp of split) {
      const feet = grp.map((s) => [s.ends[0][0], s.ends[0][1] - 0.022]);
      const shape = new THREE.Shape();
      shape.moveTo(feet[0][0] - pad, base);
      shape.lineTo(feet[0][0] - pad, feet[0][1]);
      for (const [x, y] of feet) shape.lineTo(x, y);
      shape.lineTo(feet[feet.length - 1][0] + pad, feet[feet.length - 1][1]);
      shape.lineTo(feet[feet.length - 1][0] + pad, base);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 2 });
      const box = new THREE.Mesh(geo, frame);
      box.position.z = -0.085; // face avant à z ≈ 0,037 : devant, la bille frappe et retombe dans son cornet
      box.castShadow = box.receiveShadow = true;
      g.add(box);
      // Ouïes : là où la caisse est assez haute, une ou deux le long du groupe.
      const x0 = feet[0][0];
      const x1 = feet[feet.length - 1][0];
      const n = Math.max(1, Math.round((x1 - x0) / 1.2));
      const footAt = (x) => {
        let y = feet[0][1];
        for (let i = 1; i < feet.length; i++) if (x >= feet[i - 1][0]) y = feet[i - 1][1] + ((feet[i][1] - feet[i - 1][1]) * (x - feet[i - 1][0])) / (feet[i][0] - feet[i - 1][0] || 1);
        return Math.min(y, ...feet.map((f) => f[1]).filter((_, i) => Math.abs(feet[i][0] - x) < 0.15));
      };
      for (let k = 0; k < n; k++) {
        const x = n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * (k + 0.5)) / n;
        const h = footAt(x) - base;
        if (h < 0.3) continue;
        const r = Math.min(0.085, h * 0.22);
        const y = base + h * 0.5;
        if (o.bowed) continue; // (cachées par les cornets)
        const hole = new THREE.Mesh(new THREE.CircleGeometry(r, 24), holeMat);
        hole.position.set(x, y, 0.039);
        const ring = new THREE.Mesh(softTorus(r, 0.011, 6, 28), gold);
        ring.position.set(x, y, 0.039);
        g.add(hole, ring);
      }
    }
  }

  /**
   * Étouffoirs : derrière les cordes debout, une barre ; sur elle, un levier par corde dont le
   * feutre appuie sur la corde. Il se lève juste avant la frappe et retombe à la fin de la note
   * (voir damperLift) : on voit combien de temps chaque note sonne.
   */
  buildDampers(g, strings, model, { dark, spacing }) {
    this.dampers = [];
    if (!strings.length) return;
    const y = model.strikeY + DAMPER.above;
    const zRail = -0.17;
    const felt = mat.felt(0xd9cfbd);
    const block = mat.wood(0x3a1c0e);
    const lever = mat.gunmetal();
    const w = Math.min(0.07, spacing * 0.75);
    const feltGeo = softBox(w, 0.1, 0.026);
    const blockGeo = softBox(w, 0.13, 0.04);
    const armGeo = softBox(0.014, 0.014, -zRail - 0.07);
    // Une barre par groupe de cordes voisines, portée par deux montants sur le socle.
    const sorted = [...strings].sort((p, q) => p.x - q.x);
    const runs = [];
    for (const s of sorted) {
      const last = runs[runs.length - 1];
      if (last && s.x - last[last.length - 1].x < spacing * 1.6 && s.segment === last[last.length - 1].segment) last.push(s);
      else runs.push([s]);
    }
    for (const run of runs) {
      const xa = run[0].x - spacing * 0.5;
      const xb = run[run.length - 1].x + spacing * 0.5;
      g.add(rod(V(xa, y, zRail), V(xb, y, zRail), 0.018, dark, 10));
      for (const x of [xa, xb]) g.add(rod(V(x, 0.12, zRail), V(x, y, zRail), 0.016, dark, 10));
    }
    for (const s of strings) {
      // Levier articulé sur la barre ; le feutre au bout, contre le dos de la corde.
      const pivot = new THREE.Group();
      pivot.position.set(s.x, y, zRail);
      const arm = new THREE.Mesh(armGeo, lever);
      arm.position.z = (-zRail - 0.07) / 2;
      // Tête : un bloc de bois, et le feutre clair qui appuie au dos de la corde.
      const pad = new THREE.Mesh(feltGeo, felt);
      pad.position.z = -zRail - 0.013 - stringRadius(s) - 0.001;
      const head = new THREE.Mesh(blockGeo, block);
      head.position.z = pad.position.z - 0.013 - 0.02;
      pivot.add(arm, head, pad);
      g.add(pivot);
      this.dampers.push({ s, pivot });
    }
  }

  /** Roues-archets (vielle à roue, voir WHEEL) : un arbre derrière les cordes ; à lui pendent un levier par corde et sa roue couchée. */
  buildWheels(g, strings, model, { dark, spacing }) {
    this.wheels = [];
    if (!strings.length) return;
    const y = model.strikeY + WHEEL.above + WHEEL.arm;
    const R = Math.min(WHEEL.r, spacing * 0.42);
    const xs = strings.map((s) => s.x);
    const [xa, xb] = [Math.min(...xs) - spacing * 0.5, Math.max(...xs) + spacing * 0.5];
    // Levier d'aplomb, la roue touche juste le dos de sa corde.
    const zOf = (s) => -stringRadius(s) - R - 0.001;
    const z = zOf(strings[0]);
    g.add(rod(V(xa, y, z), V(xb, y, z), 0.016, mat.steel(), 12));
    for (const x of [xa, xb]) g.add(rod(V(x, 0.12, z), V(x, y, z), 0.018, dark, 10));
    const n = strings.length;
    const inst = (geo, material) => {
      const mesh = new THREE.InstancedMesh(geo, material, n);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      g.add(mesh);
      return mesh;
    };
    const h = 0.07;
    // La jante : du crin clair, et dix entailles sombres qui défilent quand elle tourne.
    this.rims = inst(softCylinder(R, R, h, 28), mat.ivory());
    this.discs = inst(this.notches(R, h), mat.wood(0x4a2410));
    this.arms = inst(softBox(0.018, WHEEL.arm - h / 2, 0.018).translate(0, -(WHEEL.arm - h / 2) / 2, 0), dark);
    this.ivory = new THREE.Color(0xffffff);
    for (let i = 0; i < n; i++) this.rims.setColorAt(i, this.ivory);
    this.wheels = strings.map((s) => ({ s, x: s.x, y, z, dz: zOf(s) - z, phase: s.x * 7 }));
    this._m = new THREE.Matrix4();
    this._r = new THREE.Matrix4();
  }

  /** Dix barrettes sur la jante d'une roue, et ses deux joues. */
  notches(R, h) {
    const kit = new Kit();
    const m = mat.gunmetal();
    for (let k = 0; k < 10; k++) kit.add(m, new THREE.BoxGeometry(0.004, h * 0.86, R * 0.2).translate(R - 0.001, 0, 0).rotateY((k * Math.PI) / 5));
    for (const q of [-1, 1]) kit.add(m, new THREE.CylinderGeometry(R * 0.86, R * 0.86, 0.008, 20).translate(0, q * (h / 2 + 0.003), 0));
    return kit.build(new THREE.Group(), 'roue')[0].geometry;
  }

  updateWheels(t) {
    this.wheels.forEach(({ s, x, y, z, dz, phase }, i) => {
      const press = wheelPress(s, t);
      // Au repos, le levier penche en arrière ; il revient d'aplomb et la roue touche la corde.
      const lean = WHEEL.away * (1 - press) - Math.asin(dz / WHEEL.arm);
      const pivot = this._m.makeRotationX(lean).setPosition(x, y, z);
      this.arms.setMatrixAt(i, pivot);
      this._r.makeRotationY((phase + WHEEL.spin * t) % (2 * Math.PI)).setPosition(0, -WHEEL.arm, 0).premultiply(pivot);
      this.discs.setMatrixAt(i, this._r);
      this.rims.setMatrixAt(i, this._r);
      const { track } = stringVibration(this.model, s, t);
      this.rims.setColorAt(i, track < 0 ? this.ivory : this._c.copy(this.trackColors[track]).multiplyScalar(1.6).lerp(this.ivory, 1 - 0.8 * press));
    });
    for (const m of [this.discs, this.rims, this.arms]) m.instanceMatrix.needsUpdate = true;
    this.rims.instanceColor.needsUpdate = true;
  }

  /**
   * Cloche couchée (section couchée d'une machine fusionnée) : tube doré horizontal, tenu à
   * gauche par le chevalet en biais et à droite par le montant, chacun par une broche.
   */
  addFlatBell(g, s, gold) {
    const b = s.bell;
    const tubeMat = mat.gold();
    tubeMat.side = THREE.DoubleSide;
    tubeMat.emissive = new THREE.Color(0x000000);
    const len = b.x1 - b.x0;
    const tube = new THREE.Mesh(softCylinder(b.radius, b.radius, len, 24, 1, true), tubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.set((b.x0 + b.x1) / 2, b.y, b.z);
    tube.castShadow = true;
    g.add(tube);
    for (const x of [b.x0, b.x1]) {
      const rim = new THREE.Mesh(softTorus(b.radius, 0.007, 6, 24), gold);
      rim.rotation.y = Math.PI / 2;
      rim.position.set(x, b.y, b.z);
      g.add(rim);
    }
    // Broches : du tube (près de chaque bout) vers l'arrière, jusqu'au chevalet ou au montant.
    for (const x of [b.x0 + 0.03, b.x1 - 0.03]) g.add(rod(V(x, b.y, b.z - b.radius), V(x, b.y, -0.06), 0.006, mat.gunmetal(), 6));
    return { s, coreMat: tubeMat, bell: true };
  }

  /** Cloche de la harpe-carillon : tube doré suspendu au joug par un cordon, frappé de face. */
  addBell(g, s, gold) {
    const b = s.bell;
    if (b.flat) return this.addFlatBell(g, s, gold);
    const tubeMat = mat.gold();
    tubeMat.side = THREE.DoubleSide;
    tubeMat.emissive = new THREE.Color(0x000000);
    const tube = new THREE.Mesh(softCylinder(b.radius, b.radius, b.top - b.bottom, 24, 1, true), tubeMat);
    tube.position.set(s.x, (b.top + b.bottom) / 2, b.z);
    tube.castShadow = true;
    g.add(tube);
    for (const y of [b.top, b.bottom]) {
      const rim = new THREE.Mesh(softTorus(b.radius, 0.008, 6, 24), gold);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(s.x, y, b.z);
      g.add(rim);
    }
    // Couronne : un capuchon bombé ferme le haut du tube, le cordon s'y accroche.
    const r = b.radius;
    const crown = lathe([[0, 0.022], [r * 0.5, 0.02], [r * 0.92, 0.01], [r + 0.006, 0]], 24, gold);
    crown.position.set(s.x, b.top, b.z);
    g.add(crown, rod(V(s.x, b.top + 0.018, b.z), V(s.x, b.hang, 0), 0.006, mat.gunmetal(), 6));
    return { s, coreMat: tubeMat, bell: true };
  }

  /**
   * Cadre de la harpe et de la lyre : chevalet bas mouluré, consoles en lame qui passent au-dessus
   * de la tête des cordes ; aux bouts, deux colonnes cannelées et la console finit en volute
   * (harpe), ou deux bras cintrés qui s'enroulent vers le dehors (lyre).
   */
  buildFrame(g, strings, { frame, gold, x0, x1, form }) {
    const model = this.model;
    const yb = model.options.bottom - 0.05;
    const harp = harpFrame(model);
    const look = { wood: frame, gold };
    g.add(...blade([[x0, yb], [(x0 + x1) / 2, yb], [x1, yb]], look));
    const lyre = form === 'lyre';
    const last = harp.necks.length - 1;
    harp.necks.forEach((pts, i) => {
      const ends = [i === 0 && !lyre ? 0.3 : 0, i === last && !lyre ? 0.1 : 0];
      const scroll = (R, turn) => (lyre ? undefined : { R, turn });
      // Les volutes montent : à gauche la lame est parcourue à rebours, le côté s'inverse.
      g.add(...blade(swell(pts, ends), { ...look, from: i === 0 ? scroll(0.115, -1) : undefined, to: i === last ? scroll(0.09, 1) : undefined }));
    });
    harp.posts.forEach(({ x, top }, i) => {
      const end = i === 0 || i === harp.posts.length - 1;
      if (end && lyre) return;
      g.add(...harpColumn(x, 0.1, top, { ...look, r: end ? 0.062 : 0.05, ringY: yb }));
      if (end) return;
      // Machine fusionnée : entre deux sections, la colonne porte un fleuron.
      const cap = lathe(finialProfile(0.5), 28, gold);
      cap.position.set(x, top + BLADE_V * 0.9, 0);
      g.add(cap);
    });
    if (lyre)
      for (const [x, top, s] of [[x0, harp.posts[0].top, 1], [x1, harp.posts.at(-1).top, -1]]) {
        // Bras de lyre : il s'évase au pied, se creuse vers les cordes, puis s'ouvre en volute.
        const h = top - 0.1;
        const arm = curve([[x + s * 0.03, 0.1, 1.5], [x - s * 0.03, 0.1 + 0.16 * h, 1.35], [x - s * 0.045, 0.1 + 0.34 * h, 1.15], [x + s * 0.02, 0.1 + 0.62 * h, 0.95], [x + s * 0.05, 0.1 + 0.82 * h, 0.85], [x + s * 0.01, top + 0.03, 0.8]]);
        g.add(...blade(arm, { ...look, to: { R: 0.075, turn: s } }));
        const foot = roundedBox(0.24, 0.04, 0.15, 0.012, gold);
        foot.position.set(x + s * 0.03, 0.12, 0);
        const rosette = lathe([[0.001, -0.04], [0.03, -0.036], [0.036, -0.026], [0.036, 0.026], [0.03, 0.036], [0.001, 0.04]], 24, gold);
        rosette.rotation.x = Math.PI / 2;
        rosette.position.set(x, top, 0);
        g.add(foot, rosette);
      }
    // Section couchée : un chevalet en biais tient le bout gauche des cordes empilées, et
    // s'appuie sur le chevalet bas ; à droite, elles sont tendues sur une colonne.
    for (const sec of model.sections ?? []) {
      const own = strings.filter((s) => s.x >= sec.x0 - 1e-6 && s.x <= sec.x1 + 1e-6);
      if (sec.orient === 'fan') {
        // Éventail : un chevalet juste sous la frappe, sur deux colonnettes posées sur le chevalet bas.
        const { bx0, bx1, at } = fanBridge(own);
        g.add(...blade([[bx0, at(bx0)], [bx1, at(bx1)]].map(([x, y]) => [x, y - 0.012, 0.8]), look));
        for (const xc of [bx0 + 0.12, bx1 - 0.12]) g.add(rod(V(xc, yb, 0), V(xc, at(xc) - 0.02, 0), 0.018, gold, 12));
      } else if (sec.orient === 'flat') {
        const lo = V(...own[0].ends[0], -0.06);
        const hi = V(...own[own.length - 1].ends[0], -0.06);
        g.add(rod(lo.clone().setY(yb), lo, 0.03, frame, 14));
        g.add(rod(lo, hi.clone().setY(hi.y + 0.12), 0.028, frame, 14));
      }
    }
  }

  /**
   * Éventail : un chevalet juste sous le point de frappe, sur trois colonnettes, et une couronne
   * cintrée, volutes aux bouts, qui tient les têtes des cordes. Deux haubans de laiton, derrière
   * le plan des cordes (les billes frappent devant), la portent.
   */
  buildFan(g, strings, { frame, gold }) {
    const look = { wood: frame, gold };
    const tops = strings.map((s) => s.ends[1]);
    const { bx0, bx1, at } = fanBridge(strings);
    // Le chevalet ne déborde pas des cordes, ses colonnettes sont en retrait des bouts : les
    // machines de la rangée sont juste au-delà.
    g.add(...blade([bx0, (bx0 + bx1) / 2, bx1].map((x) => [x, at(x) - 0.004, 1]), look));
    for (const x of [bx0 + 0.3, (bx0 + bx1) / 2, bx1 - 0.3]) g.add(...harpColumn(x, 0.1, at(x), { ...look, r: 0.036 }));
    const crown = curve([...tops].sort((p, q) => p[0] - q[0]).map(([x, y]) => [x, y + 0.05, 1]), 90);
    g.add(...blade(crown, { ...look, from: { R: 0.1, turn: -1 }, to: { R: 0.1, turn: 1 } }));
    const mid = (bx0 + bx1) / 2;
    const foot = V(mid, at(mid), -0.12);
    for (const u of [0.3, 0.7]) {
      const [x, y] = crown[Math.round(u * (crown.length - 1))];
      g.add(rod(foot, V(x, y, -0.12), 0.016, gold, 12), rod(V(x, y, -0.13), V(x, y, 0), 0.014, gold, 10));
    }
    g.add(rod(V(mid, at(mid), -0.135), V(mid, at(mid), 0), 0.022, gold, 12));
  }

  update(t) {
    const m = this.model;
    let glow = 0;
    for (const v of this.stringViews) {
      const { amp, since, track } = stringVibration(m, v.s, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      if (v.bell) {
        // Cloche : elle s'illumine au coup et s'éteint lentement.
        if (color) v.coreMat.emissive.copy(color);
        v.coreMat.emissiveIntensity = amp * 2.2;
        glow = Math.max(glow, amp);
        continue;
      }
      // Vibration visible : l'enveloppe « flou de mouvement » oscille légèrement en largeur.
      const width = amp > 0.002 ? amp * (0.07 + 0.015 * Math.sin(since * 90)) : 0.001;
      v.blur.scale.x = v.blur.scale.z = width;
      v.blur.visible = amp > 0.002;
      if (color) {
        v.blurMat.color.copy(color).multiplyScalar(Math.min(0.9, amp * 0.9));
        v.coreMat.emissive.copy(color);
        if (amp > glow) this._lit = color;
      }
      v.coreMat.emissiveIntensity = amp * 3;
      glow = Math.max(glow, amp);
    }
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    this.energy = glow;
    if (this.led) {
      if (this._lit) this.led.emissive.copy(this._lit);
      this.led.emissiveIntensity = 0.25 + 3 * glow;
    }
    this.rowView?.update(t);
    if (this.wheels?.length) this.updateWheels(t);
    // Étouffoirs : levés (bascule vers l'arrière, le feutre quitte la corde) pendant la note.
    for (const d of this.dampers ?? []) d.pivot.rotation.x = -0.8 * damperLift(d.s, t);
    m.carriers.forEach((c, i) => {
      const { x, z, sway, tilt } = carrierPose(m, c, t);
      const view = this.carrierViews[i];
      view.c.position.x = x;
      view.c.position.z = z;
      // Balancement en s'arrêtant, à-coup du médiator au pincement.
      view.c.rotation.z = -sway;
      view.c.rotation.x = tilt;
      // Le médiator s'illumine au moment du pincement.
      const strike = Math.max(0, 1 - Math.abs(z) / m.options.pickOffset) ** 4;
      view.pickMat.emissiveIntensity = 0.2 + 4 * strike;
      view.eyeMat.emissiveIntensity = 0.3 + 4 * strike;
    });
  }
}
