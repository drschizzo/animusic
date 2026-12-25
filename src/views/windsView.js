import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { windState, pistonLift, WIND_DECK, PISTON } from '../models/winds.js';
import { mat, fx } from '../render/materials.js';
import { plinth, rod, lathe, V, lamp } from './parts.js';
import { nodes } from '../render/gpu.js';
import { Kit, softCylinder, softTorus, rbox, ring, nut, toX, toZ } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Souffle visible : cône lumineux additif, parcouru d'anneaux qui s'éloignent de la
 * bouche (l'air qui sort). uLevel = intensité du souffle, uTime = temps musical.
 */
function plumeMaterial() {
  const uniforms = { uColor: { value: new THREE.Color() }, uLevel: { value: 0 }, uTime: { value: 0 } };
  const options = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false };
  return nodes.plume(uniforms, options);
}

/** Rendu des vents (voir winds.js) : cors et anches à pavillon, ou flûte de Pan. */
export class WindsView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;

    const style = model.style;
    const riser = model.origin[1];
    const o = model.options;
    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    // Facture de l'instance (voir WIND_VARIANTS) : 0 laiton, 1 maillechort argenté,
    // 2 cuivre rouge ; les anches gardent leur corps noir (bois sombre en variante 2).
    const finish = o.finish ?? 0;
    const metal = [mat.brass, mat.chrome, mat.copper][finish]();
    metal.side = THREE.DoubleSide;
    const body = style === 'reed' ? (finish === 2 ? mat.wood(0x3a1a0c) : mat.ebony()) : style === 'flute' ? [mat.chrome, mat.brass, mat.copper][finish]() : metal;
    const bellMat = style === 'reed' ? (finish === 1 ? mat.brass() : chrome.clone()) : metal;
    bellMat.side = THREE.DoubleSide;
    // Facture de l'autre famille, pour les vents mêlés (cuivres et anches sur une même rangée).
    const reedBell = chrome.clone();
    reedBell.side = THREE.DoubleSide;
    const mixed = { reed: { body: finish === 2 ? mat.wood(0x3a1a0c) : mat.ebony(), bell: reedBell }, brass: { body: metal, bell: metal } };

    // Socle (jusqu'au sol s'il est sur estrade) et nourrice d'air commune à l'arrière.
    // (Étage d'une tour : le bâti porte la tablette et le circuit, voir windTowerView.js.)
    const tier = o.tier !== undefined;
    if (!tier) {
      const base = plinth(model.width, 1.1, riser + 0.14, { bottom: -riser, color: [0xffc46b, 0x49d8ff, 0xff4fa3][finish], mounted: model.mounted });
      this.led = base.led;
      g.add(base.group);
    }
    const deck = WIND_DECK;
    const half = o.halfWidth ?? model.width / 2 - 0.25;
    const manifoldY = deck + 0.12;
    g.add(rod(V(-half, manifoldY, -0.38), V(half, manifoldY, -0.38), 0.05, dark, 16));
    this.buildManifoldStands(g, { half, y: manifoldY, z: -0.38, dark, chrome, inlet: !tier });
    // Avec les billes : la palette renvoie la bille droit sur le piston du tuyau
    // (voir pistonPose, winds.js), en haut de sa colonne ; ni coupelle ni vergette.
    if (model.row && !tier) this.attachRow({ pipe: 'gunmetal', horn: 'gunmetal' }); // sombre : le métal vif est aux pavillons
    const ballR = model.row?.ballRadius ?? 0;
    // Cuvette du piston : même profil que les coupelles (la bille repose au fond).
    const Rc = 1.6 * ballR;
    const dishGeo = ballR
      ? new THREE.LatheGeometry(Array.from({ length: 9 }, (_, i) => new THREE.Vector2(Math.max(1e-4, Rc * Math.sin((i / 8) * 0.87)), Rc * (1 - Math.cos((i / 8) * 0.87)))), 24)
      : null;

    const plumeGeo = softCylinder(1, 1.9, 1, 28, 1, true); // de la bouche (bas) vers le large (haut)
    plumeGeo.translate(0, 0.5, 0);
    // Colonne d'air des pistons : unité, de haut (y = 0) en bas (géométrie mise à l'échelle).
    const airGeo = new THREE.CylinderGeometry(1, 1, 1, 14).translate(0, -0.5, 0);
    const pistonParts = () => {
      const pistonMat = mat.glow(0xffffff, 0);
      pistonMat.color.set(0xc0c4cc);
      pistonMat.metalness = 1;
      pistonMat.roughness = 0.25;
      const piston = new THREE.Group();
      const shaft = new THREE.Mesh(undefined, chrome);
      const cap = new THREE.Mesh(undefined, pistonMat);
      cap.position.y = 0.09;
      piston.add(shaft, cap);
      return { piston, pistonMat, shaft, cap };
    };
    // Aux billes : une colonne de verre porte le fourreau du piston, et tous les pistons
    // s'alignent au-dessus des tuyaux. La bille se pose dans la cuvette, la colonne s'emplit de
    // lumière sous elle, puis le tuyau sonne : on lit la cause et l'effet.
    const keyColumn = (v, { foot, stand, axis }, r0, trim) => {
      const { piston, pistonMat, shaft, cap } = pistonParts();
      const sleeveH = PISTON.sleeveDown + PISTON.sleeveUp;
      const sleeve = new THREE.Mesh(softCylinder(r0 * PISTON.sleeve, r0 * PISTON.sleeve, sleeveH, 14), dark);
      sleeve.position.set(stand[0], stand[1] + sleeveH / 2, stand[2]);
      const rc = Math.max(0.021, r0 * 0.85);
      const y0 = foot[1] + r0 * 0.7;
      const colH = stand[1] - y0;
      const saddle = lathe([[0.001, 0], [r0 * 1.35, 0], [r0 * 1.35, 0.02], [rc * 1.5, 0.036], [rc * 1.5, 0.05], [0.001, 0.05]], 20, trim);
      saddle.position.set(foot[0], y0, foot[2]);
      const glassTube = new THREE.Mesh(softCylinder(rc, rc, colH - 0.04, 20, 1, true), mat.glass());
      glassTube.position.set(foot[0], y0 + 0.04 + (colH - 0.04) / 2, foot[2]);
      glassTube.renderOrder = 2;
      const collar = lathe([[rc * 0.9, 0], [rc * 1.5, 0], [rc * 1.7, 0.012], [r0 * PISTON.sleeve * 1.15, 0.024], [rc * 0.9, 0.024]], 20, trim);
      collar.position.set(foot[0], stand[1] - 0.012, foot[2]);
      // Colonne d'air éclairée : elle descend du piston vers le tuyau (voir update).
      const airMat = mat.light(0x000000);
      const air = fx(new THREE.Mesh(airGeo, airMat));
      air.position.set(foot[0], stand[1], foot[2]);
      air.scale.set(rc * 0.62, colH, rc * 0.62);
      // Tige courte : enfoncée, elle reste dans son fourreau.
      shaft.geometry = softCylinder(r0 * 0.9, r0 * 0.9, 0.13, 12).translate(0, 0.015, 0);
      cap.geometry = softCylinder(Math.max(r0 * 1.5, 1.25 * ballR), Math.max(r0 * 1.5, 1.25 * ballR), 0.025, 16);
      const dish = new THREE.Mesh(dishGeo, chrome);
      dish.position.y = PISTON.capTop;
      // Jonc lumineux au bord de la cuvette : il s'allume sous le poids de la bille.
      const brim = new THREE.Mesh(softTorus(Rc * Math.sin(0.87) + 0.004, 0.007, 8, 28), pistonMat);
      brim.rotation.x = Math.PI / 2;
      brim.position.y = PISTON.capTop + Rc * (1 - Math.cos(0.87));
      // Ils portent la bille et s'enfoncent avec elle : comme les cuvettes des coupelles, le
      // contrôle des collisions (pose de repos) ne les compare pas à la bille posée.
      dish.userData.carrier = brim.userData.carrier = true;
      piston.add(dish, brim);
      piston.position.set(...axis);
      g.add(piston, sleeve, saddle, glassTube, collar, air);
      Object.assign(v, { piston, pistonMat, rest: axis[1], air, airMat, airH: colH - 0.02 });
    };
    this.pipeViews = model.pipes.map((p) => {
      const L = p.length;
      const v = { p };
      if (style === 'flute') {
        // Flûte de Pan : tuyau vertical ouvert, une buse vient souffler sur son bord.
        const r = Math.min(0.06 - 0.018 * p.u, model.spacing * 0.3);
        const tube = lathe([[r, 0], [r, L], [r * 0.82, L], [r * 0.82, 0.02]], 24, body);
        tube.position.set(p.x, deck, 0);
        // Bourrelet roulé au bord du tuyau : la lèvre où la buse souffle se lit, et prend la lumière.
        const lip = new THREE.Mesh(softTorus(r * 0.91, r * 0.09, 10, 28), body);
        lip.rotation.x = Math.PI / 2;
        lip.position.set(p.x, deck + L, 0);
        g.add(tube, lip);
        const top = deck + L;
        // Buse sur un bras articulé, qui s'abaisse vers le bord du tuyau.
        const nozzle = new THREE.Group();
        nozzle.position.set(p.x, top + 0.12, -0.16);
        const arm = new THREE.Mesh(softCylinder(0.012, 0.016, 0.16, 10), dark);
        arm.rotation.x = Math.PI / 2;
        arm.position.z = 0.08;
        const tip = new THREE.Mesh(softCylinder(0.008, 0.024, 0.06, 14), chrome);
        tip.rotation.x = Math.PI / 2;
        tip.position.z = 0.17;
        nozzle.add(arm, tip);
        g.add(nozzle, rod(V(p.x, manifoldY, -0.38), V(p.x, top + 0.12, -0.16), 0.012, dark, 8));
        // Souffle : jet de la buse, puis colonne d'air qui s'échappe par le haut du tuyau.
        const plumeMat = plumeMaterial();
        const plume = fx(new THREE.Mesh(plumeGeo, plumeMat));
        plume.position.set(p.x, top, 0);
        plume.scale.set(r * 0.9, 0.45, r * 0.9);
        const glowMat = mat.light(0x000000);
        const glow = fx(new THREE.Mesh(softCylinder(r * 0.7, r * 0.7, L * 0.96, 16, 1, true), glowMat));
        glow.position.set(p.x, deck + L / 2, 0);
        g.add(plume, glow);
        Object.assign(v, { nozzle, plume, plumeMat, glowMat, glow, tilt: -0.35 });
        if (p.key) {
          // Colonne à piston devant le tuyau, reliée à son pied.
          const [fx0, fy0, fz0] = p.key.foot;
          g.add(rod(V(fx0, fy0 + 0.05, fz0), V(fx0, fy0 + 0.05, r), 0.013, chrome, 12));
          keyColumn(v, p.key, 0.026, body);
        }
        return v;
      }
      // Cor ou anche : tube puis pavillon évasé, pointé vers le public et légèrement vers le haut,
      // ouvert en éventail ; pose et taille du pavillon calculées par le modèle (fitBells) pour
      // que deux pavillons voisins ne se touchent jamais.
      const { base, dir, tubeLen, r0, rb } = p.horn;
      const horn = new THREE.Group();
      horn.position.set(...base);
      horn.quaternion.setFromUnitVectors(UP, new THREE.Vector3(...dir));
      // Vents mêlés : chaque tuyau a sa facture (cuivre ou anche).
      const own = p.style && p.style !== style ? mixed[p.style] : null;
      const tube = new THREE.Mesh(softCylinder(r0, r0, tubeLen, 16), own?.body ?? body);
      tube.position.y = tubeLen / 2;
      tube.castShadow = true;
      const flare = [];
      for (let k = 0; k <= 12; k++) {
        const u = k / 12;
        flare.push([r0 + (rb - r0) * u ** 3, tubeLen + (L - tubeLen) * u]);
      }
      const bell = lathe(flare, 36, own?.bell ?? bellMat);
      const rim = new THREE.Mesh(softTorus(rb, 0.012, 8, 36), own?.bell ?? bellMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = L;
      const mouth = new THREE.Mesh(softCylinder(r0 * 1.4, r0 * 0.8, 0.07, 14), chrome);
      mouth.position.y = -0.02;
      if (p.key) keyColumn(v, p.key, r0, own?.bell ?? bellMat);
      else {
        // Sans billes : piston sur le dessus du tube (côté −z local, le cor est couché vers le
        // public), enfoncé pendant la note (l'air est dirigé vers ce tuyau).
        const { piston, pistonMat, shaft, cap } = pistonParts();
        shaft.geometry = softCylinder(r0 * 0.9, r0 * 0.9, 0.16, 12);
        cap.geometry = softCylinder(r0 * 1.5, r0 * 1.5, 0.025, 16);
        piston.position.set(0, tubeLen * 0.35, -(r0 + 0.05));
        piston.rotation.x = -Math.PI / 2;
        horn.add(piston);
        Object.assign(v, { piston, pistonMat, rest: piston.position.z });
      }
      // Disque lumineux au fond du pavillon et souffle qui en sort.
      const coreMat = mat.light(0x000000);
      const core = fx(new THREE.Mesh(new THREE.CircleGeometry(rb * 0.75, 28), coreMat));
      core.rotation.x = -Math.PI / 2;
      core.position.y = L - 0.03;
      const plumeMat = plumeMaterial();
      const plume = fx(new THREE.Mesh(plumeGeo, plumeMat));
      plume.position.y = L;
      plume.scale.set(rb * 0.78, 0.45 + 0.25 * (1 - p.u), rb * 0.78); // sous la ligne des cuvettes
      horn.add(tube, bell, rim, mouth, core, plume);
      g.add(horn);
      // Alimentation : de la nourrice à l'embouchure.
      const mouthWorld = new THREE.Vector3(0, -0.05, 0).applyQuaternion(horn.quaternion).add(horn.position);
      g.add(rod(V(p.x, manifoldY, -0.38), mouthWorld, 0.012, dark, 8));
      Object.assign(v, { bell, core, coreMat, plume, plumeMat });
      return v;
    });

    this.lamp = lamp(0xffffff, 0, 8, 1.6);
    this.lamp.position.set(0, 1.4, 0.9);
    g.add(this.lamp);
    this._c = new THREE.Color();
  }

  /**
   * Appuis de la nourrice : berceaux de fonte à semelle boulonnée sur le socle, chacun fermé par
   * un collier serré sur le tube ; à gauche, l'arrivée d'air sort du socle et s'y raccorde par
   * derrière, bride au pied.
   */
  buildManifoldStands(g, { half, y, z, dark, chrome, inlet = true }) {
    const k = new Kit();
    const top = WIND_DECK + 0.027; // dessus du parquet du socle (voir plinth, parts.js)
    const R = 0.065; // rayon de la nourrice (tige de 5 cm, épaissie par rod)
    const n = Math.min(5, Math.max(2, 1 + Math.ceil((2 * half) / 1.1)));
    const reach = half - 0.12;
    for (let i = 0; i < n; i++) {
      const x = -reach + (2 * reach * i) / (n - 1);
      k.add(dark, rbox(0.1, 0.02, 0.2, 0.006).translate(x, top + 0.008, z));
      k.add(dark, rbox(0.052, y - top - 0.02, 0.13, 0.012).translate(x, (y + top) / 2, z));
      k.add(dark, toX(ring(R + 0.013, R - 0.002, 0.04, 0.004)).translate(x, y, z));
      for (const s of [-1, 1]) {
        k.add(chrome, nut(0.009).translate(x, top + 0.017, z + s * 0.082));
        // Oreilles du collier, serrées par une vis de part et d'autre du tube.
        k.add(dark, rbox(0.034, 0.024, 0.026, 0.005).translate(x, y, z + s * (R + 0.018)));
        k.add(chrome, nut(0.007).translate(x, y + 0.011, z + s * (R + 0.02)));
      }
    }
    // Bouts de la nourrice : fonds bagués.
    for (const s of [-1, 1]) k.add(chrome, toX(ring(R + 0.009, R - 0.003, 0.022, 0.004)).translate(s * (half - 0.035), y, z));
    // Arrivée d'air : un tube sort du socle derrière la nourrice et s'y coude, bride au pied et
    // bague au raccord.
    if (!inlet) {
      for (const mesh of k.build(g, 'appuis de la nourrice')) mesh.userData.mergeable = true;
      return;
    }
    const xi = -reach + reach / (n - 1);
    const zi = z - 0.098;
    const bend = 0.055;
    const yi = y + 0.034;
    const elbow = new THREE.CurvePath();
    elbow.add(new THREE.LineCurve3(V(xi, top - 0.004, zi), V(xi, yi - bend, zi)));
    elbow.add(new THREE.QuadraticBezierCurve3(V(xi, yi - bend, zi), V(xi, yi, zi), V(xi, yi, zi + bend)));
    elbow.add(new THREE.LineCurve3(V(xi, yi, zi + bend), V(xi, yi, z - 0.03)));
    k.add(chrome, new THREE.TubeGeometry(elbow, 36, 0.024, 20));
    k.add(chrome, toZ(ring(0.032, 0.022, 0.014, 0.004)).translate(xi, yi, z - R + 0.004));
    k.add(dark, ring(0.04, 0.022, 0.014, 0.004).translate(xi, top + 0.006, zi));
    for (const mesh of k.build(g, 'appuis de la nourrice')) mesh.userData.mergeable = true;
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let energy = 0;
    let best = 0;
    for (const v of this.pipeViews) {
      const { level, valve, track, vibrato } = windState(m, v.p, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      const breath = level * (1 + 0.25 * vibrato * Math.sin(t * 36));
      if (color) {
        v.plumeMat.uniforms.uColor.value.copy(color);
        (v.coreMat ?? v.glowMat).color.copy(color).multiplyScalar(2.5 * breath);
      } else (v.coreMat ?? v.glowMat).color.setRGB(0, 0, 0);
      v.plumeMat.uniforms.uLevel.value = breath;
      v.plumeMat.uniforms.uTime.value = t;
      // Effets additifs éteints : rien à ajouter à l'image, pas d'appel de rendu.
      v.plume.visible = breath > 0.003;
      if (v.core) v.core.visible = breath > 0.003;
      if (v.nozzle) {
        // La buse s'abaisse sur le bord du tuyau avant la note.
        v.nozzle.rotation.x = v.tilt * (1 - valve) + 0.35 * valve;
        v.glow.visible = level > 0.003;
      }
      if (v.piston) {
        if (v.p.key) v.piston.position.y = v.rest + pistonLift(m, v.p.index, t);
        else v.piston.position.z = v.rest + 0.05 * valve;
        if (v.air) {
          v.air.visible = valve > 0.02;
          v.air.scale.y = Math.max(0.001, v.airH * Math.min(1, valve * 1.4));
          if (color) v.airMat.color.copy(color).multiplyScalar(1.6 * valve);
        }
        if (color) v.pistonMat.emissive.copy(color);
        v.pistonMat.emissiveIntensity = 2.5 * valve;
      }
      if (v.bell) {
        // Le pavillon vibre pendant la note.
        const s = 1 + 0.035 * level * Math.sin(t * 90 + v.p.index);
        v.bell.scale.set(s, 1, s);
      }
      energy += level;
      if (level > best && color) {
        best = level;
        this._c.copy(color);
        this._lit = color;
      }
    }
    energy = Math.min(1, energy / 2);
    this.lamp.color.copy(this._c);
    this.lamp.intensity = 8 * energy;
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    this.energy = energy;
    if (!this.led) return;
    if (this._lit) this.led.emissive.copy(this._lit);
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
