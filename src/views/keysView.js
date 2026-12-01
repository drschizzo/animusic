import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { keyDepth, keyHammerAngle, tineVibration, sustainPedal } from '../models/keys.js';
import { mat, instanceGlow } from '../render/materials.js';
import { themedColor } from '../core/theme.js';
import { rod, roundedBox, lathe, Piston, V } from './parts.js';
import { softCylinder } from './machineKit.js';

const KEY_TOP = 0.92; // hauteur du dessus des touches blanches
const WHITE_LEN = 0.62;
const BLACK_LEN = 0.39;
const TRAVEL = 0.055; // rotation (rad) d'une touche enfoncée

const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _s = new THREE.Matrix4();
const _c = new THREE.Color();

/**
 * Pièces identiques d'un clavier (touches, lames, marteaux) en un seul maillage
 * instancié : un appel de rendu pour toutes au lieu d'un par pièce. Chaque instance a sa
 * matrice et sa lueur (couleur × intensité, voir instanceGlow).
 */
function instanced(geometry, material, count, { cast = false, receive = false } = {}) {
  const mesh = new THREE.InstancedMesh(geometry.clone(), instanceGlow(material), count);
  mesh.geometry.setAttribute('instanceGlow', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3));
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  mesh.frustumCulled = false; // les instances bougent : la sphère englobante de la géométrie ne vaut rien
  // Pièces solides : l'export glTF et le contrôle des collisions les déplient en pièces.
  mesh.userData.unfold = true;
  return mesh;
}

/** Lueur d'une instance (attribut instanceGlow). */
function glowAt(mesh, i, color, intensity) {
  const a = mesh.geometry.attributes.instanceGlow;
  a.setXYZ(i, color.r * intensity, color.g * intensity, color.b * intensity);
}

/** Rendu du clavier mécanique (voir keys.js). */
export class KeysView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;

    const kw = model.keyWidth;
    const half = model.width / 2;
    // Facture de l'instance (voir KEY_VARIANTS) : 0 laque noire sur piètement en X chromé,
    // 1 noyer et laiton façon clavecin, touches inversées, quatre pieds tournés,
    // 2 laque crème à joues pleines, comme un piano électrique de scène.
    const finish = (model.variant ?? 0) % 3;
    const chrome = finish === 1 ? mat.brass() : mat.steel();
    const dark = finish === 1 ? mat.castIron() : mat.gunmetal();
    const body = finish === 1 ? mat.wood(0x5a2a14) : finish === 2 ? mat.lacquer(0xd9d0bf, 0.05) : mat.lacquer(0x0a0a0d, 0.2);

    // Meuble : sommier sous les touches, joues, bandeau arrière qui porte les lames.
    const bed = roundedBox(model.width, 0.14, WHITE_LEN + 0.5, 0.055, body);
    bed.position.set(0, KEY_TOP - 0.13, -0.2);
    g.add(bed);
    for (const x of [-half + 0.09, half - 0.09]) {
      const cheek = roundedBox(0.16, 0.2, WHITE_LEN + 0.12, 0.07, body);
      cheek.position.set(x, KEY_TOP - 0.02, 0.05);
      g.add(cheek);
    }
    const combY = KEY_TOP + 0.1;
    const combZ = -0.42;
    const comb = roundedBox(model.width, 0.1, 0.12, 0.04, dark);
    comb.position.set(0, combY - 0.05, combZ);
    this.ledMat = mat.glow([0x49d8ff, 0xffc46b, 0xff4fa3][finish], 1.5);
    const led = new THREE.Mesh(new THREE.BoxGeometry(model.width - 0.4, 0.014, 0.014), this.ledMat);
    led.position.set(0, KEY_TOP - 0.2, WHITE_LEN / 2 + 0.055);
    g.add(comb, led);
    if (finish === 1) {
      // Quatre pieds tournés sous les joues, bagués de laiton, et une barre d'entretoise.
      for (const x of [-half + 0.09, half - 0.09]) {
        for (const z of [-0.42, 0.12]) {
          // Pied tourné galbé : boule au sol, fût renflé, collet sous la joue.
          const leg = lathe([[0.001, 0], [0.03, 0], [0.045, 0.035], [0.04, 0.07], [0.026, 0.12], [0.032, 0.3], [0.05, 0.5], [0.044, 0.6], [0.036, KEY_TOP - 0.26], [0.046, KEY_TOP - 0.23], [0.04, KEY_TOP - 0.21], [0.001, KEY_TOP - 0.21]], 20, body);
          leg.position.set(x, 0, z);
          g.add(leg);
        }
        g.add(rod(V(x, 0.16, -0.42), V(x, 0.16, 0.12), 0.014, chrome));
      }
      g.add(rod(V(-half + 0.09, 0.16, -0.15), V(half - 0.09, 0.16, -0.15), 0.014, chrome));
    } else if (finish === 2) {
      // Joues pleines jusqu'au sol, reliées par une traverse basse.
      for (const x of [-half * 0.72, half * 0.72]) {
        const panel = roundedBox(0.06, KEY_TOP - 0.2, 0.5, 0.028, body);
        panel.position.set(x, (KEY_TOP - 0.2) / 2, -0.2);
        const shoe = roundedBox(0.11, 0.05, 0.62, 0.024, dark);
        shoe.position.set(x, 0.02, -0.2);
        g.add(panel, shoe);
      }
      g.add(rod(V(-half * 0.72, 0.22, -0.4), V(half * 0.72, 0.22, -0.4), 0.02, chrome));
    } else {
      // Piètement en X.
      // Piètement en X : rotule au croisement, patins de caoutchouc au sol.
      const hub = new THREE.SphereGeometry(0.052, 20, 14);
      const pad = softCylinder(0.05, 0.056, 0.035, 20);
      for (const x of [-half * 0.72, half * 0.72]) {
        g.add(rod(V(x, 0.03, -0.5), V(x, KEY_TOP - 0.2, 0.2), 0.028, chrome));
        g.add(rod(V(x, 0.03, 0.3), V(x, KEY_TOP - 0.2, -0.4), 0.028, chrome));
        const joint = new THREE.Mesh(hub, dark);
        joint.position.set(x, (KEY_TOP - 0.2) * (0.8 / 1.4), -0.1);
        joint.castShadow = true;
        g.add(joint);
        for (const z of [-0.5, 0.3]) {
          const foot = new THREE.Mesh(pad, mat.rubber());
          foot.position.set(x, 0.0175, z);
          foot.castShadow = foot.receiveShadow = true;
          g.add(foot);
        }
      }
      g.add(rod(V(-half * 0.72, 0.35, -0.11), V(half * 0.72, 0.35, -0.11), 0.02, chrome));
    }

    if (model.form === 'upright') this.buildUpright(g, model, { body, dark, chrome });

    const whiteGeo = roundedBox(kw * 0.93, 0.05, WHITE_LEN, 0.012).geometry;
    whiteGeo.translate(0, -0.025, WHITE_LEN / 2);
    const blackGeo = roundedBox(kw * 0.56, 0.085, BLACK_LEN, 0.02).geometry;
    blackGeo.translate(0, 0.0, BLACK_LEN / 2);
    const tineW = Math.max(0.018, kw * 0.42);
    const hammerZ = -0.14; // axe des marteaux, entre le fond des touches et les lames

    // Touches (blanches, noires), lames et leurs têtes, bras et feutres des marteaux : un
    // maillage instancié par sorte de pièce. Mêmes formes et mêmes places qu'une pièce par
    // maillage ; les touches jouées s'allument par leur lueur d'instance.
    const whites = model.keys.filter((k) => !k.black);
    const blacks = model.keys.filter((k) => k.black);
    const played = model.keys.filter((k) => k.hits.length > 0);
    // Clavecin : naturelles en ébène, feintes en ivoire.
    const [naturals, sharps] = finish === 1 ? [mat.ebony(), mat.ivory()] : [mat.ivory(), mat.ebony()];
    this.whiteKeys = instanced(whiteGeo, naturals, whites.length, { cast: true, receive: true });
    this.blackKeys = instanced(blackGeo, sharps, blacks.length, { cast: true, receive: true });
    const tineMat = mat.steel();
    tineMat.emissive = new THREE.Color(0x000000);
    const tineGeo = new THREE.BoxGeometry(tineW, 1, 0.012);
    tineGeo.translate(0, 0.5, 0); // hauteur 1, mise à la longueur de chaque lame par l'instance
    this.tines = instanced(tineGeo, tineMat, played.length, { cast: true });
    const tipMat = mat.steel();
    tipMat.emissive = new THREE.Color(0x000000);
    this.tips = instanced(new THREE.SphereGeometry(tineW * 0.62, 12, 8), tipMat, played.length);
    const headR = Math.min(0.026, tineW * 0.9);
    const armLen = hammerZ - combZ - 0.006 - headR;
    // Bras couché le long de -z, feutre au bout : posés dans la géométrie, l'instance ne
    // porte que la position et l'angle du marteau.
    const armGeo = softCylinder(0.009, 0.009, armLen, 8);
    armGeo.rotateX(Math.PI / 2);
    armGeo.translate(0, 0, -armLen / 2);
    const headGeo = new THREE.SphereGeometry(headR, 16, 12);
    headGeo.translate(0, 0, -armLen);
    this.arms = instanced(armGeo, mat.steel(), played.length);
    this.heads = instanced(headGeo, mat.felt(0xe8dcc4), played.length, { cast: true });
    g.add(this.whiteKeys, this.blackKeys, this.tines, this.tips, this.arms, this.heads);

    const slot = new Map([...whites.map((k, i) => [k, i]), ...blacks.map((k, i) => [k, i])]);
    this.keyViews = model.keys.map((k) => {
      const v = { k, keys: k.black ? this.blackKeys : this.whiteKeys, key: slot.get(k), at: new THREE.Vector3(k.x, KEY_TOP, -WHITE_LEN / 2 + 0.05) };
      if (k.hits.length > 0) {
        v.slot = played.indexOf(k);
        v.tineAt = new THREE.Vector3(k.x, combY, combZ);
        v.hammerAt = new THREE.Vector3(k.x, combY + Math.min(0.14, k.tine * 0.3), hammerZ);
      }
      return v;
    });
    this.pose(0, true);
    g.add(rod(V(-half + 0.2, combY + 0.04, hammerZ), V(half - 0.2, combY + 0.04, hammerZ), 0.012, dark, 8));

    // Pédale de sustain : la pédale au sol tire, par une tringle, la barre d'étouffoirs
    // (feutre) qui s'écarte des lames tant qu'elle est enfoncée.
    const tineTop = Math.min(...model.played.map((k) => k.tine));
    this.damperY = combY + Math.min(0.32, tineTop * 0.6);
    this.damperZ = combZ - 0.035;
    const damper = new THREE.Group();
    const felt2 = roundedBox(model.width - 0.5, 0.05, 0.04, 0.012, mat.rubber());
    felt2.material = themedColor(mat.felt(0x6b1420), 0x6b1420);
    const bar = roundedBox(model.width - 0.45, 0.03, 0.03, 0.01, chrome);
    bar.position.z = -0.03;
    damper.add(felt2, bar);
    damper.position.set(0, this.damperY, this.damperZ);
    this.damper = damper;
    this.damperLed = mat.glow(0xff4fa3, 0);
    const damperLed = new THREE.Mesh(new THREE.BoxGeometry(model.width - 0.6, 0.008, 0.008), this.damperLed);
    damperLed.position.set(0, 0.03, 0);
    damper.add(damperLed);
    g.add(damper);
    const pedal = new THREE.Group();
    const plate = roundedBox(0.14, 0.03, 0.32, 0.014, mat.brass());
    plate.position.z = 0.16;
    pedal.add(plate);
    pedal.position.set(0.25, 0.09, 0.12);
    const pedalBox = roundedBox(0.5, 0.08, 0.32, 0.035, dark);
    pedalBox.position.set(0.25, 0.04, 0.0);
    this.pedal = pedal;
    g.add(pedal, pedalBox);
    this.linkage = new Piston(g, { radius: 0.014, body: 0.5, bodyMat: dark });
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this.attachRow([{}, { pipe: 'brass', horn: 'brass' }, { pipe: 'gunmetal', horn: 'chrome' }][finish]);
  }

  /**
   * Piano droit : une caisse haute derrière les lames (deux joues jusqu'au sol, un fond, un
   * couvercle qui déborde), et contre le fond un cadre doré où les lames se détachent, comme
   * les cordes d'un piano. Derrière la course des étouffoirs ; la rampe des buses, devant,
   * reste dégagée.
   */
  buildUpright(g, model, { body, dark, chrome }) {
    const half = model.width / 2;
    const zFront = -0.6; // devant de la caisse (les étouffoirs reculent jusqu'à −0,55)
    const zBack = -0.92;
    const tineTop = KEY_TOP + 0.1 + Math.max(...model.played.map((k) => k.tine), 0.6);
    const top = tineTop + 0.25;
    const D = zFront - zBack;
    for (const x of [-half + 0.04, half - 0.04]) {
      const cheek = roundedBox(0.09, top, D + 0.04, 0.04, body);
      cheek.position.set(x, top / 2, (zFront + zBack) / 2);
      g.add(cheek);
    }
    const back = roundedBox(model.width, top - 0.1, 0.05, 0.015, body);
    back.position.set(0, (top - 0.1) / 2 + 0.05, zBack + 0.025);
    const lid = roundedBox(model.width + 0.1, 0.07, D + 0.12, 0.034, body);
    lid.position.set(0, top + 0.03, (zFront + zBack) / 2 + 0.03);
    const plinthBox = roundedBox(model.width - 0.1, 0.12, D, 0.02, dark);
    plinthBox.position.set(0, 0.06, (zFront + zBack) / 2);
    g.add(back, lid, plinthBox);
    // Cadre doré ajouré : un panneau et ses barres de renfort en éventail.
    const gold = mat.gold();
    const frame = roundedBox(model.width - 0.24, top - KEY_TOP - 0.15, 0.02, 0.01, gold);
    frame.position.set(0, (top + KEY_TOP) / 2 - 0.02, zBack + 0.06);
    g.add(frame);
    for (const f of [-0.6, -0.2, 0.2, 0.6]) g.add(rod(V(f * half, KEY_TOP + 0.05, zBack + 0.08), V(f * half * 0.7, top - 0.12, zBack + 0.08), 0.018, chrome, 8));
  }

  /**
   * Pose les instances à l'instant t (au repos si `rest`) : touches enfoncées, marteaux,
   * lames qui vibrent et leurs lueurs. Rend l'amplitude de la lame la plus vive.
   */
  pose(t, rest = false) {
    const m = this.model;
    let glow = 0;
    for (const v of this.keyViews) {
      const depth = rest || v.slot === undefined ? 0 : keyDepth(m, v.k, t);
      v.keys.setMatrixAt(v.key, _m.makeRotationX(depth * TRAVEL).setPosition(v.at));
      if (v.slot === undefined) continue;
      const hammer = rest ? 0 : keyHammerAngle(m, v.k, t);
      const { amp, since, track } = rest ? { amp: 0, since: 0, track: -1 } : tineVibration(m, v.k, t);
      if (track >= 0) v.color = this.trackColors[track];
      const color = v.color ?? _c.setRGB(0, 0, 0);
      glowAt(v.keys, v.key, color, depth * (v.k.black ? 1.2 : 0.5));
      glowAt(this.tines, v.slot, color, amp * 2.6);
      glowAt(this.tips, v.slot, color, amp * 2.6);
      // Lame : dressée à sa longueur, elle bat autour de son pied ; sa tête la suit.
      _r.makeRotationX(amp > 0.002 ? amp * 0.05 * Math.sin(since * 75) : 0).setPosition(v.tineAt);
      this.tines.setMatrixAt(v.slot, _m.multiplyMatrices(_r, _s.makeScale(1, v.k.tine, 1)));
      this.tips.setMatrixAt(v.slot, _m.multiplyMatrices(_r, _s.makeTranslation(0, v.k.tine, 0)));
      _m.makeRotationX(hammer).setPosition(v.hammerAt);
      this.arms.setMatrixAt(v.slot, _m);
      this.heads.setMatrixAt(v.slot, _m);
      glow = Math.max(glow, amp);
    }
    for (const mesh of [this.whiteKeys, this.blackKeys, this.tines, this.tips, this.arms, this.heads]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.attributes.instanceGlow.needsUpdate = true;
    }
    return glow;
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    const glow = this.pose(t);
    this.ledMat.emissiveIntensity = 0.25 + 3 * glow;
    const p = sustainPedal(m, t);
    this.pedal.rotation.x = 0.16 * p; // l'avant de la pédale s'enfonce
    this.damper.position.z = this.damperZ - 0.09 * p;
    this.damper.position.y = this.damperY + 0.04 * p;
    this.damperLed.emissiveIntensity = 3 * p;
    this.linkage.update(this._a.set(0.25, 0.1, 0.0), this._b.set(0.25, this.damper.position.y - 0.02, this.damper.position.z - 0.03));
  }
}
