import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { sinceNote, sound } from './strikes.js';
import { laserState, laserExpression } from '../models/laser.js';
import { mat, fx } from '../render/materials.js';
import { nodes, shared } from '../render/gpu.js';
import { rod, plinth, lathe, V, lamp } from './parts.js';
import { mergeGeometries } from './merge.js';
import { softCylinder, softBox, softTorus } from './machineKit.js';

const SHEATH = 0.085; // rayon de la gaine lumineuse du rayon, qui se fond dans l'air
const UP = new THREE.Vector3(0, 1, 0);

/** Rendu de la harpe laser (voir laser.js). */
export class LaserView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const o = model.options;
    const g = this.group;

    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const brass = mat.brass();
    const half = model.width / 2;
    const focus = (this.focusAt = new THREE.Vector3(...model.focus));
    const depth = model.ranks ? 1.2 + 2 * o.curve * half * half : 1.4 + o.curve * half * half;

    const base = plinth(model.width + (model.mounted ? 0.3 : 1.2), depth + 0.8, model.origin[1] + 0.001, { bottom: -model.origin[1], color: 0xff4fa3, mounted: model.mounted });
    this.led = base.led;
    base.group.position.z = focus.z + (model.ranks ? 0 : (o.curve * half * half) / 2);
    g.add(base.group);

    // Potence : deux mâts et un anneau qui porte le cristal.
    // (Deux rangs : les mâts sont entre eux, dans le plan du cristal.)
    const zm = focus.z - (model.ranks ? 0 : 0.45);
    for (const x of [-half, half]) {
      g.add(rod(V(x, 0, zm), V(x, focus.y + 0.2, zm), 0.055, dark));
      g.add(rod(V(x, focus.y + 0.2, zm), V(Math.sign(x) * (GIMBAL.outer + 0.012), focus.y, focus.z), 0.03, mat.steel()));
      const foot = new THREE.Mesh(softCylinder(0.14, 0.18, 0.06, 24), dark);
      foot.position.set(x, 0.03, zm);
      // Rotule en tête de mât, d'où part le bras : l'articulation se lit.
      const knuckle = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 14), chrome);
      knuckle.position.set(x, focus.y + 0.2, zm);
      knuckle.castShadow = true;
      g.add(foot, knuckle);
      // Mât télescopique : bagues de serrage en laiton, vis à oreilles, et le collet du pied.
      for (const u of [0.34, 0.67]) {
        const y = 0.06 + u * (focus.y + 0.14);
        const clamp = lathe([[0.056, -0.045], [0.068, -0.045], [0.074, -0.038], [0.074, 0.038], [0.068, 0.045], [0.056, 0.045]], 30, brass);
        clamp.position.set(x, y, zm);
        const screw = rod(V(x, y, zm + 0.08), V(x, y, zm + 0.13), 0.009, chrome, 10);
        const wing = new THREE.Mesh(softBox(0.05, 0.016, 0.01), brass);
        wing.position.set(x, y, zm + 0.128);
        g.add(clamp, screw, wing);
      }
      const collar = lathe([[0.071, 0.05], [0.13, 0.055], [0.12, 0.075], [0.085, 0.1], [0.082, 0.13], [0.071, 0.135]], 30, brass);
      collar.position.set(x, 0, zm);
      const cap = lathe([[0.03, 0.085], [0.05, 0.085], [0.052, 0.1], [0.024, 0.115], [0.03, 0.135], [0.016, 0.158], [0, 0.162]], 26, brass);
      cap.position.copy(knuckle.position);
      g.add(collar, cap);
    }
    // Cardan : l'anneau fixe porte, sur deux tourillons d'axe x, un anneau de chrome qui bascule ;
    // celui-ci porte, sur son axe y, l'anneau d'or ; et l'anneau d'or, sur le même axe, le cristal
    // serti par ses deux pointes. Chaque pivot est sur l'axe de rotation de ce qu'il porte.
    const { outer, middle, inner } = GIMBAL;
    const alongX = (geo) => geo.rotateZ(Math.PI / 2);
    const pair = (make) => [-1, 1].map(make);
    const ring = new THREE.Mesh(
      mergeGeometries([softTorus(outer, 0.03, 12, 72), ...pair((s) => alongX(softCylinder(0.026, 0.026, 0.03, 20)).translate(s * (outer - 0.034), 0, 0))]),
      chrome,
    );
    ring.position.copy(focus);
    ring.castShadow = true;
    this.gimbal = new THREE.Group();
    this.gimbal.position.copy(focus);
    const yoke = new THREE.Mesh(
      mergeGeometries([
        softTorus(middle, 0.015, 10, 64),
        ...pair((s) => alongX(softCylinder(0.011, 0.011, outer - middle, 12)).translate((s * (outer + middle)) / 2, 0, 0)), // tourillons
        ...pair((s) => softCylinder(0.02, 0.02, 0.026, 18).translate(0, s * (middle - 0.016), 0)), // bossages des pivots de l'anneau d'or
      ]),
      chrome,
    );
    const setting = [[0, 0.448], [0.019, 0.448], [0.019, 0.43], [0.031, 0.412], [0.034, 0.388], [0.029, 0.384], [0.013, 0.42], [0, 0.423]];
    this.gold = new THREE.Mesh(
      mergeGeometries([
        softTorus(inner, 0.018, 10, 60),
        ...pair((s) => softCylinder(0.009, 0.009, middle - inner, 12).translate(0, (s * (middle + inner)) / 2, 0)),
        ...pair((s) => new THREE.LatheGeometry(setting.map(([x, y]) => new THREE.Vector2(x, y)), 24).rotateX(s > 0 ? 0 : Math.PI)), // griffes du cristal
      ]),
      mat.gold(),
    );
    yoke.castShadow = this.gold.castShadow = true;
    this.gimbal.add(yoke, this.gold);
    g.add(ring, this.gimbal);

    this.crystalMat = new THREE.MeshPhysicalMaterial({
      // Cristal argenté : chaque facette est un miroir, plus ou moins sombre selon sa taille.
      color: 0xb9c8f2,
      vertexColors: true,
      roughness: 0.07,
      metalness: 0.88,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.5,
      emissive: 0xffffff,
      emissiveIntensity: 0.05,
      flatShading: true,
    });
    // Pierre taillée : table, couronne, ceinture et pavillon à neuf pans, tête-bêche ; ses pointes, à 42 cm du
    // centre, finissent dans les griffes. Un pan sur deux est décalé : ses facettes sont des losanges.
    const cut = [[0, -0.42], [0.075, -0.33], [0.17, -0.2], [0.245, -0.05], [0.25, 0.03], [0.2, 0.17], [0.13, 0.28], [0.06, 0.36], [0, 0.42]];
    const facets = [];
    const N = 9;
    const pt = (j, k) => {
      const a = ((k + (j % 2) / 2) / N) * Math.PI * 2;
      return [cut[j][0] * Math.cos(a), cut[j][1], cut[j][0] * Math.sin(a)];
    };
    for (let j = 0; j < cut.length - 1; j++)
      for (let k = 0; k < N; k++) {
        const odd = j % 2;
        const [a, b, c, d] = [pt(j, k), pt(j, k + 1), pt(j + 1, odd ? k + 1 : k), pt(j + 1, odd ? k + 2 : k + 1)];
        if (odd) facets.push(...a, ...c, ...b, ...b, ...c, ...d);
        else facets.push(...a, ...c, ...b, ...b, ...c, ...d);
      }
    const gem = new THREE.BufferGeometry();
    gem.setAttribute('position', new THREE.Float32BufferAttribute(facets, 3));
    const shades = [];
    for (let f = 0; f < facets.length / 9; f++) {
      const v = 0.28 + 0.72 * ((f * 0.618) % 1);
      for (let k = 0; k < 3; k++) shades.push(v * 0.92, v * 0.96, v);
    }
    gem.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
    gem.computeVertexNormals();
    this.crystal = new THREE.Mesh(gem, this.crystalMat);
    this.crystal.castShadow = true;
    this.gimbal.add(this.crystal);

    // Halo, faisceau vers le ciel et lumière réelle émise par le cristal.
    this.haloMat = mat.light(0x000000);
    this.halo = fx(new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), this.haloMat));
    this.halo.position.copy(focus);
    this.skyMat = nodes.rising(mat.light(0x000000));
    const sky = softCylinder(0.5, 0.04, 16, 24, 1, true);
    sky.translate(0, 8, 0);
    this.sky = fx(new THREE.Mesh(sky, this.skyMat));
    this.skyMat.side = THREE.DoubleSide;
    this.sky.position.copy(focus);
    this.lamp = lamp(0xffffff, 0, 14, 1.6);
    this.lamp.position.copy(focus);
    // Le rayon le plus fort éclaire aussi le plateau d'où il sort et les canons voisins.
    this.spill = lamp(0xffffff, 0, 2.6, 1.5);
    g.add(this.halo, this.sky, this.lamp, this.spill);
    this.attachRow();

    // Rayon subdivisé sur sa longueur : il se courbe avec le pitch bend et ondule avec la modulation.
    const beamGeo = softCylinder(1, 1, 1, 10, 32, true);
    beamGeo.translate(0, 0.5, 0);
    const bendable = (material) => {
      const u = (material.userData.uniforms = shared({ uBend: { value: 0 }, uWave: { value: 0 }, uTime: { value: 0 } }));
      return nodes.bendable(material, u);
    };
    // Canon : culasse, ailettes de refroidissement, fût, bague de mise au point moletée, pare-soleil.
    const turret = [[0.04, 0], [0.09, 0.004], [0.1, 0.016], [0.1, 0.05], [0.07, 0.07]];
    for (let k = 0; k < 6; k++) turret.push([0.066, 0.078 + k * 0.021], [0.094, 0.08 + k * 0.021], [0.094, 0.088 + k * 0.021], [0.066, 0.09 + k * 0.021]);
    turret.push([0.062, 0.21], [0.062, 0.25], [0.07, 0.3], [0.07, 0.315], [0.088, 0.33], [0.092, 0.4], [0.084, 0.402], [0.06, 0.345]);
    const barrel = [[0.071, 0.252], [0.083, 0.256], [0.083, 0.288], [0.071, 0.292]];
    this.emitterViews = model.emitters.map((e) => {
      const p = new THREE.Vector3(...e.position);
      const dir = focus.clone().sub(p);
      const len = dir.length();
      dir.normalize();
      const s = Math.min(1, model.spacing / 0.3);
      // Tourelle orientée vers le cristal, posée sur une rotule.
      const head = new THREE.Group();
      head.position.copy(p).addScaledVector(dir, -0.4 * s);
      head.quaternion.setFromUnitVectors(UP, dir);
      const body = lathe(turret, 20, dark);
      body.scale.setScalar(s);
      const focusRing = lathe(barrel, 28, brass);
      const lens = lathe([[0, 0.352], [0.03, 0.349], [0.06, 0.34]], 28, chrome);
      const breech = lathe([[0.101, 0.02], [0.1055, 0.023], [0.1055, 0.043], [0.101, 0.046]], 28, brass);
      for (const q of [focusRing, lens, breech]) q.scale.setScalar(s);
      head.add(focusRing, lens, breech);
      const irisMat = mat.glow(0xffffff, 0);
      const iris = new THREE.Mesh(softTorus(0.07 * s, 0.014 * s, 8, 24), irisMat);
      iris.rotation.x = Math.PI / 2;
      iris.position.y = 0.4 * s;
      head.add(body, iris);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.09 * s, 16, 12), chrome);
      ball.position.copy(head.position);
      const stem = rod(V(p.x, 0, p.z - 0.05 * (e.rank ?? 1)), head.position, 0.03 * s, chrome, 10);
      g.add(head, ball, stem);

      const coreMat = bendable(mat.light(0x000000));
      const sheathMat = nodes.sheathed(bendable(mat.light(0x000000)));
      const core = fx(new THREE.Mesh(beamGeo, coreMat));
      const sheath = fx(new THREE.Mesh(beamGeo, sheathMat));
      // Le rayon écrit sa profondeur : sans elle, l'eau ou la brume l'absorbait comme s'il était au fond, et il
      // changeait de couleur selon ce qui passait derrière. (Le cœur d'abord, la gaine l'enveloppe.)
      coreMat.depthWrite = true; // (la gaine, non : tout ce qui relit la profondeur, ombres et teintes, en découpait les bords)
      sheath.renderOrder = core.renderOrder + 1;
      for (const b of [core, sheath]) {
        b.position.copy(p);
        b.quaternion.copy(head.quaternion);
        b.visible = false;
        g.add(b);
      }
      core.scale.set(0.0065, len, 0.0065);
      sheath.scale.set(SHEATH, len, SHEATH);
      return { e, irisMat, core, sheath, coreMat, sheathMat, len, p, s };
    });
    // La tige de chaque coupelle tire une vergette jusqu'au déclencheur de son
    // émetteur (un boîtier sur la tourelle) ; la bille posée, l'iris s'ouvre.
    const trig = softBox(0.05, 0.07, 0.04);
    const paths = this.emitterViews.map((v, i) => {
      const st = model.row.stations[i];
      const [x, gy, gz] = this.rowView.cupGrip(st);
      const side = v.e.rank ?? 1; // rang du fond : tout est tourné vers l'arrière
      const zt = v.p.z + side * (0.12 * v.s + 0.02);
      const box = new THREE.Mesh(trig, dark);
      box.position.set(v.p.x, 0.4, zt - side * 0.02);
      // Console : du fût incliné de la tourelle au boîtier.
      const ty = v.p.y - 0.4;
      const slope = (this.focusAt.z - v.p.z) / (this.focusAt.y - v.p.y);
      const lean = (this.focusAt.x - v.p.x) / (this.focusAt.y - v.p.y);
      g.add(box, rod(V(v.p.x - lean * ty, 0.4, v.p.z - slope * ty), V(v.p.x, 0.4, zt - side * 0.03), 0.009, dark, 10));
      return [[x, gy, gz], [x, gy, zt + side * 0.05], [x, 0.43, zt + side * 0.05], [x, 0.43, zt]];
    });
    this.rowView.linkCups(g, paths);
    this._c = new THREE.Color();
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let energy = 0;
    let best = 0;
    this._c.setRGB(0, 0, 0);
    for (const v of this.emitterViews) {
      const { level, valve, track } = laserState(m, v.e, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      if (color) v.irisMat.emissive.copy(color);
      v.irisMat.emissiveIntensity = valve * 2.5;
      const on = level > 0.004;
      v.core.visible = v.sheath.visible = on;
      if (on) {
        // Léger scintillement : le rayon « vit » pendant la note.
        const flicker = 0.9 + 0.1 * Math.sin(t * 47 + v.e.index * 1.7);
        v.coreMat.color.copy(color).lerp(WHITE, 0.42).multiplyScalar(6 * level * flicker);
        v.sheathMat.color.copy(color).multiplyScalar(0.55 * level * flicker);
        // (Le rayon se voit déjà : il ne lui manquait que d'éclairer ce qu'il longe.)
        sound(this.spill.parent, v.p.toArray(), this.focusAt.toArray(), 0.03, color, level * flicker, sinceNote(v.e.notes, t), 0.01);
        const w = 0.6 + 0.4 * level;
        v.sheath.scale.set(SHEATH * w, v.len, SHEATH * w);
        // Courbure (en mètres, au milieu du rayon) ramenée à l'échelle locale de chaque gaine.
        const { bend, mod } = laserExpression(m, track, t);
        const arc = bend * 0.45;
        const wave = mod * 0.05;
        for (const [mesh, material] of [[v.core, v.coreMat], [v.sheath, v.sheathMat]]) {
          const u = material.userData.uniforms;
          u.uBend.value = arc / mesh.scale.x;
          u.uWave.value = wave / mesh.scale.x;
          u.uTime.value = t;
        }
        v.irisMat.emissiveIntensity += 1.5 * Math.abs(bend);
      }
      energy += level;
      if (level > best) {
        best = level;
        this.spill.position.copy(v.p).lerp(this.focusAt, 0.14);
        this._c.copy(color);
        this._lit = color;
      }
    }
    energy = Math.min(1, energy);
    this.crystal.rotation.y = t * 0.7;
    this.gimbal.rotation.x = t * 0.9;
    this.gold.rotation.y = t * 0.5;
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    if (this._lit) this.crystalMat.emissive.copy(this._lit);
    this.crystalMat.emissiveIntensity = 0.03 + 0.32 * energy;
    this.haloMat.color.copy(this._c).multiplyScalar(0.07 * energy);
    this.halo.visible = this.sky.visible = energy > 0.004;
    this.skyMat.color.copy(this._c).multiplyScalar(0.04 * energy);
    this.lamp.color.copy(best > 0 ? this._c : WHITE);
    this.spill.color.copy(this.lamp.color);
    this.spill.intensity = 11 * best;
    this.lamp.intensity = 14 * energy; // (le cristal éclaire ce qui l'entoure)
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}

/** Rayons des trois anneaux du cardan (m) : aucun ne touche le suivant, dans aucune position. */
const GIMBAL = { outer: 0.6, middle: 0.525, inner: 0.455 };

const WHITE = new THREE.Color(1, 1, 1);
