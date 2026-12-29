import * as THREE from 'three';
import { mergeGeometries } from './merge.js';
import { sound, struck } from './strikes.js';
import { InstrumentView } from './instrumentView.js';
import { stringVibration, damperLift, DAMPER, STRING_FACE, stringRadius, harpFrame } from '../models/strings.js';
import { upperBound } from '../core/util.js';
import { springContact, springDent } from '../models/ballistics.js';
import { mat, fx } from '../render/materials.js';
import { strung } from '../render/nodes.js';
import { LUTHIER_WOODS, rod, plinth, roundedBox, lathe, V } from './parts.js';
import { CHUNK, Kit, rod as bar, softCylinder, softBox, softTorus, toZ, turn } from './machineKit.js';
import { blade, harpColumn, swell, curve, BLADE_V, BLADE_Z } from './luthier.js';

const GUT = new THREE.Color(0.8, 0.66, 0.46); // boyau : ambré, jamais blanc
const UP = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const VEIL = new THREE.Color(0xfff0dc); // une corde qui vibre garde sa teinte claire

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
/** Abscisses des colonnettes qui portent ce chevalet. */
const fanFeet = ({ bx0, bx1 }) => [bx0 + 0.3, (bx0 + bx1) / 2, bx1 - 0.3];
/** Pieds de colonne d'une harpe, dans son repère : ce que son socle doit porter (parts.js, `seats`). */
export function harpFeet(model) {
  const fan = (model.form ?? 'harp') === 'fan';
  return (fan ? fanFeet(fanBridge(model.strings)) : harpFrame(model).posts.map((p) => p.x)).map((x) => ({ x, z: 0, y: 0.1, half: fan ? 0.075 : 0.13 }));
}


// Corde en mouvement : assez lente pour que l'œil la suive (à la hauteur de la note, elle ne serait qu'un voile).
const SWING = { across: 0.021, deep: 0.014, hz: 13, turn: 0.86 }; // (m) amplitudes de face et en profondeur ; battements par seconde ; la seconde un peu plus lente : le plan tourne

/** Rendu des cordes frappées ou pincées (voir strings.js). */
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
    const frame = mat.wood((plucked ? [LUTHIER_WOODS.maple, LUTHIER_WOODS.mahogany, LUTHIER_WOODS.honey] : [LUTHIER_WOODS.mahogany, LUTHIER_WOODS.honey, LUTHIER_WOODS.walnut])[finish]);
    // Une harpe n'est pas d'un seul bois : ce qui porte (chevalets, caisse) est plus sombre que ce qui se voit (console, colonnes).
    const under = mat.wood(0x4b3422);
    const chrome = mat.chrome();
    const gold = [mat.gold(), mat.brass(), mat.chrome()][finish];
    const stringMat = finish === 1 ? mat.machined : mat.copper;
    const dark = mat.gunmetal();
    const strings = model.strings;
    const x0 = strings[0].x - 0.3;
    const x1 = strings[strings.length - 1].x + 0.3;

    // Le socle s'avance jusque sous la rampe des buses.
    const front = (model.row.extent?.maxZ ?? 0) + 0.25;
    // Le socle s'arrête aux montants : les machines de bout de rangée sont à côté.
    const baseW = x1 - x0 + 0.1;
    // (Gradin d'une machine à étages : le bâti porte le socle et le circuit, voir stringTowerView.js.)
    const tier = o.tier !== undefined;
    if (!tier) {
      const cx = (x0 + x1) / 2;
      const cz = (front - 0.55) / 2;
      const feet = harpFeet(model).map((f) => ({ ...f, x: f.x - cx, z: -cz }));
      const base = plinth(baseW, front + 0.55, 0.12, { seats: feet, color: [0x3dc6ff, 0x8f7bff, 0x49d8ff][finish], mounted: model.mounted });
      base.group.position.x = cx;
      base.group.position.z = cz;
      this.led = base.led;
      g.add(base.group);
    }

    const form = model.form ?? 'harp';
    if (form === 'fan') this.buildFan(g, strings, { frame, under, gold });
    else this.buildFrame(g, strings, { frame, under, gold, x0, x1, form });

    // Cordes : âme métallique + enveloppe floue qui s'élargit quand la corde vibre.
    const blurGeo = new THREE.LatheGeometry(
      Array.from({ length: 17 }, (_, i) => new THREE.Vector2(Math.sin((Math.PI * i) / 16), i / 16 - 0.5)),
      16,
    );
    // Chevilles, guipures de soie aux deux bouts : ce qui se répète est fondu par matière.
    const fittings = new Kit();
    const silk = mat.felt(plucked ? 0x2c4a6e : 0x7a1f24);
    const eyeletGeo = softTorus(0.03, 0.008, 6, 14);
    const pinGeo = softCylinder(0.008, 0.008, 0.13, 8);
    const keyGeo = softBox(0.05, 0.022, 0.02);
    // Cordes debout (pied sur la table d'harmonie, voir strings.js).
    const upright = (s) => s.span !== undefined && !s.fan && !s.flat && s.type !== 'bell';
    this.stringViews = strings.map((s) => {
      const r = stringRadius(s);
      // Cordes pincées (boyau, nylon) : comme sur une harpe, les Do en rouge et les Fa en bleu nuit,
      // repères de l'octave ; les autres, et les cordes filées de la basse, en métal.
      const gut = model.mixed ? s.family === 'plucked' : plucked;
      const mark = gut ? { 0: 0xb3241c, 5: 0x1d2c66 }[s.midi % 12] : undefined;
      const coreMat = mark !== undefined ? mat.plastic(mark, 0.38) : gut ? mat.ivory() : stringMat();
      if (gut && mark === undefined) coreMat.color.multiply(GUT);
      coreMat.emissive = new THREE.Color(0x000000);
      if (s.type === 'bell') return this.addBell(g, s, gold);
      strung(coreMat);
      // La corde va d'un bout à l'autre (verticale, ou inclinée dans l'éventail).
      const [a, b] = (s.ends ?? [[s.x, o.bottom], [s.x, o.bottom + s.length]]).map(([x, y]) => V(x, y));
      const len = a.distanceTo(b);
      const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      // En quatre brins bout à bout, dont un joint au point frappé : elle plie sous la bille, puis ondule.
      const along = b.clone().sub(a).normalize();
      const hitAt = Math.min(0.94, Math.max(0.06, V(s.x, s.hitY ?? model.strikeY).sub(a).dot(along) / len));
      const joints = [0, hitAt / 2, hitAt, (1 + hitAt) / 2, 1];
      const axis = STRING_FACE - r;
      const core = joints.slice(1).map((u, i) => {
        const strand = new THREE.Mesh(new THREE.CylinderGeometry(r, r, (u - joints[i]) * len, 10, 1, true), coreMat);
        strand.userData.yields = true; // elle cède sous la bille (voir tools/collide.mjs)
        strand.castShadow = true;
        strand.quaternion.copy(tilt);
        strand.position.copy(a).addScaledVector(along, ((u + joints[i]) / 2) * len).setZ(axis);
        return strand;
      });
      const blurMat = mat.sway();
      const blur = fx(new THREE.Mesh(blurGeo, blurMat));
      blur.position.copy(a).add(b).multiplyScalar(0.5).setZ(axis);
      blur.quaternion.copy(tilt);
      blur.scale.set(0.001, len, 0.001);
      g.add(...core, blur);
      for (const [p, s1] of [[a, 1], [b, -1]]) {
        const from = p.clone().addScaledVector(along, s1 * 0.045);
        const to = p.clone().addScaledVector(along, s1 * (0.045 + Math.min(0.09, len * 0.08)));
        fittings.add(silk, bar(from.toArray(), to.toArray(), (r + 0.0016) / CHUNK, 10));
      }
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
          // Cheville tournée qui traverse la lame ; la corde s'y enroule de trois tours, devant.
          const at = (geo) => geo.translate(p.x, p.y, 0);
          fittings.add(gold, at(toZ(turn([[0, -0.05], [0.011, -0.05], [0.0125, -0.046], [0.0125, 0.034], [0.019, 0.037], [0.021, 0.041], [0.019, 0.046], [0.0095, 0.049], [0.0095, 0.066], [0.0155, 0.069], [0.0165, 0.074], [0.012, 0.081], [0, 0.083]], { segments: 22 }))));
          for (let k = 0; k < 3; k++) fittings.add(dark, at(new THREE.TorusGeometry(0.0115, 0.0022, 6, 20).translate(0, 0, 0.0525 + k * 0.0045)));
        }
      return { s, coreMat, blur, blurMat, core, joints, foot: a, along, len, axis, tilt, station: model.row.stations.find((st) => st.target === s), still: true };
    });
    for (const m of fittings.build(g, 'chevilles')) m.userData.mergeable = true;
    this.buildSoundboxes(g, strings.filter(upright), { frame: under, gold, spacing: model.spacing });
    this.buildDampers(g, strings.filter(upright), model, { dark, spacing: model.spacing });
    if (!tier) this.attachRow([{}, { pipe: 'gunmetal', horn: 'chrome' }, { pipe: 'copper', horn: 'brass' }][finish]);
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
    const felt = mat.felt(0x9c8f7a);
    const block = mat.wood(0x3a1c0e);
    const lever = mat.gunmetal();
    const w = Math.min(0.07, spacing * 0.75);
    const feltGeo = softBox(w * 0.74, 0.1, 0.026);
    const blockGeo = softBox(w, 0.17, 0.04);
    // Le bras tient le bloc par une vis au-dessus du feutre et une autre dessous (dans la pièce du bras : aucun objet de plus).
    const screws = [-1, 1].map((e) => softCylinder(0.0085, 0.0085, 0.008, 12).toNonIndexed().rotateX(Math.PI / 2).translate(0, e * 0.068, 0));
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
      // Tête : un bloc de bois, et le feutre clair qui appuie au dos de la corde.
      const pad = new THREE.Mesh(feltGeo, felt);
      pad.position.z = -zRail - 0.013 - 0.001 + STRING_FACE - 2 * stringRadius(s);
      const head = new THREE.Mesh(blockGeo, block);
      head.position.z = pad.position.z - 0.013 - 0.02;
      const long = head.position.z - 0.02;
      const arm = new THREE.Mesh(mergeGeometries([softBox(0.014, 0.014, long).toNonIndexed().translate(0, 0, long / 2), ...screws.map((q) => q.clone().translate(0, 0, head.position.z + 0.022))]), lever);
      pivot.add(arm, head, pad);
      g.add(pivot);
      this.dampers.push({ s, pivot });
    }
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
  buildFrame(g, strings, { frame, under, gold, x0, x1, form }) {
    const model = this.model;
    const yb = model.options.bottom - 0.05;
    const harp = harpFrame(model);
    const look = { wood: frame, gold };
    const low = { wood: under, gold };
    g.add(...blade([[x0, yb], [(x0 + x1) / 2, yb], [x1, yb]], low));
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
      // Une douille coiffe le joint des deux consoles et porte le fleuron ; elles sont coupées en biais à cet
      // endroit, et il restait entre lui et la colonne un jour où il flottait.
      const joint = roundedBox(0.1, BLADE_V * 2.1, BLADE_Z * 2 + 0.026, 0.01, gold);
      joint.position.set(x, top - BLADE_V * 0.1, 0);
      g.add(cap, joint);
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
        g.add(...blade([[bx0, at(bx0)], [bx1, at(bx1)]].map(([x, y]) => [x, y - 0.012, 0.8]), low));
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
   * cintrée, volutes aux bouts, qui tient les têtes des cordes. Deux bras de bois, derrière
   * le plan des cordes (les billes frappent devant), la portent.
   */
  buildFan(g, strings, { frame, under, gold }) {
    const look = { wood: frame, gold };
    const tops = strings.map((s) => s.ends[1]);
    const { bx0, bx1, at } = fanBridge(strings);
    // Le chevalet ne déborde pas des cordes, ses colonnettes sont en retrait des bouts : les
    // machines de la rangée sont juste au-delà.
    g.add(...blade([bx0, (bx0 + bx1) / 2, bx1].map((x) => [x, at(x) - 0.004, 1]), { wood: under, gold }));
    for (const x of fanFeet({ bx0, bx1 })) g.add(...harpColumn(x, 0.1, at(x), { ...look, r: 0.036 }));
    const crown = curve([...tops].sort((p, q) => p[0] - q[0]).map(([x, y]) => [x, y + 0.05, 1]), 90);
    g.add(...blade(crown, { ...look, from: { R: 0.1, turn: -1 }, to: { R: 0.1, turn: 1 } }));
    const mid = (bx0 + bx1) / 2;
    const foot = V(mid, at(mid), -0.12);
    for (const u of [0.3, 0.7]) {
      const [x, y] = crown[Math.round(u * (crown.length - 1))];
      // Deux bras de bois moulurés, évasés au pied : c'est eux qui portent la couronne, et cela se voit.
      // (En tiges, ils passaient pour des cordes croisées, et la couronne semblait flotter.)
      const s = u < 0.5 ? -1 : 1;
      const x0 = mid + s * 0.075;
      const arm = new THREE.Group();
      arm.add(...blade(curve([[x0, foot.y - 0.03, 0.95], [x0 + (x - x0) * 0.16, foot.y + (y - foot.y) * 0.3, 0.72], [x0 + (x - x0) * 0.52, foot.y + (y - foot.y) * 0.68, 0.6], [x, y, 0.7]], 40), look));
      arm.position.z = foot.z;
      g.add(arm, rod(V(x, y, -0.13), V(x, y, 0), 0.02, gold, 12));
    }
    // Semelle : les deux bras y sont enchâssés, deux broches la tiennent au chevalet.
    const shoe = roundedBox(0.32, 0.1, 0.085, 0.012, gold);
    shoe.position.set(mid, foot.y - 0.02, foot.z);
    g.add(shoe);
    for (const s of [-1, 1]) g.add(rod(V(mid + s * 0.1, at(mid) - 0.02, foot.z), V(mid + s * 0.1, at(mid + s * 0.1) - 0.02, 0), 0.02, gold, 12));
  }

  /**
   * Pose des brins d'une corde. Tant que la bille la touche, elle fait un coude au point de contact, qui descend avec
   * elle ; la bille partie, elle ondule. `amp` : ce qui reste de la vibration.
   */
  bendString(v, amp, since, t) {
    const shots = v.station?.shots;
    const shot = shots?.[upperBound(shots, t, (q) => q.time) - 1];
    const st = shot?.by ?? v.station; // (jouée de loin : la bille n'arrive pas comme celle de la buse)
    const dent = shot ? springDent(st, t - shot.time, shot.hold) : null;
    const free = shot ? Math.max(0, t - shot.time - (st.spring ? springContact(st, shot.hold ?? 0) : 0)) : since;
    const swing = dent || amp < 0.004 ? 0 : (0.45 + 0.55 * amp) * Math.min(1, amp * 4);
    if (!dent && !swing) {
      if (v.still) return;
      v.still = true;
    } else v.still = false;
    // (Jamais jouée, `free` vaut Infinity : sin(∞) = NaN, et la corde disparaissait jusqu'à sa première note.)
    const angle = swing ? 2 * Math.PI * SWING.hz * free : 0;
    const across = swing * SWING.across * Math.sin(angle);
    const deep = dent ? -dent.depth : swing * SWING.deep * Math.sin(SWING.turn * angle);
    const [u0, u1] = [v.joints[2], Math.min(0.96, Math.max(0.04, v.joints[2] + (dent?.rise ?? 0) / v.len))];
    let from = null;
    for (let i = 0; i <= 4; i++) {
      const u = i === 2 ? u1 : i < 2 ? (v.joints[i] * u1) / u0 : 1 - ((1 - v.joints[i]) * (1 - u1)) / (1 - u0);
      const w = dent ? Math.min(u / u1, (1 - u) / (1 - u1)) : Math.sin(Math.PI * u);
      const p = (this._joints ??= Array.from({ length: 5 }, () => new THREE.Vector3()))[i].copy(v.foot).addScaledVector(v.along, u * v.len);
      p.set(p.x + across * w * v.along.y, p.y - across * w * v.along.x, v.axis + deep * w);
      if (from) {
        const strand = v.core[i - 1];
        const reach = _d.subVectors(p, from).length();
        strand.position.addVectors(from, p).multiplyScalar(0.5);
        strand.quaternion.setFromUnitVectors(UP, _d.divideScalar(reach));
        strand.scale.y = reach / ((v.joints[i] - v.joints[i - 1]) * v.len);
      }
      from = p;
    }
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
        v.coreMat.emissiveIntensity = amp * 2.2 * struck();
        const b = v.s.bell;
        const ends = b.flat ? [[b.x0, b.y, b.z], [b.x1, b.y, b.z]] : [[v.s.x, b.bottom, b.z], [v.s.x, b.top, b.z]];
        sound(this.group, ends[0], ends[1], b.radius, color, amp, since);
        glow = Math.max(glow, amp);
        continue;
      }
      // Vibration visible : le voile d'une corde trop rapide pour l'œil, à peine teinté ; il oscille un peu en largeur.
      this.bendString(v, amp, since, t);
      v.ends ??= [0.04, 0.96].map((u) => [v.foot.x + v.along.x * u * v.len, v.foot.y + v.along.y * u * v.len, v.axis]);
      sound(this.group, v.ends[0], v.ends[1], 0.008, color, amp, since);
      const width = amp > 0.002 ? amp * (0.034 + 0.006 * Math.sin(since * 90)) : 0.001;
      v.blur.scale.x = v.blur.scale.z = width;
      v.blur.visible = amp > 0.002;
      if (color) {
        v.blurMat.color.copy(color).lerp(VEIL, 0.45).multiplyScalar(Math.min(0.6, amp * 0.65));
        v.coreMat.emissive.copy(color);
        if (amp > glow) this._lit = color;
      }
      v.coreMat.emissiveIntensity = amp * 0.7 * struck(); // (au-delà, un tube de néon : c'est la bille et sa lampe qui montrent la note)
      glow = Math.max(glow, amp);
    }
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    this.energy = glow;
    if (this.led) {
      if (this._lit) this.led.emissive.copy(this._lit);
      this.led.emissiveIntensity = 0.25 + 3 * glow;
    }
    this.rowView?.update(t);
    // Étouffoirs : levés (bascule vers l'arrière, le feutre quitte la corde) pendant la note.
    for (const d of this.dampers ?? []) d.pivot.rotation.x = -0.8 * damperLift(d.s, t);
  }
}
