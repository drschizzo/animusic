import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { windState, pistonLift, WIND_DECK, PISTON } from '../models/winds.js';
import { mat, fx } from '../render/materials.js';
import { plinth, rod, lathe, V, lamp } from './parts.js';
import { nodes } from '../render/gpu.js';
import { Kit, between, turn, softCylinder, softTorus, rbox, ring, nut, toX, toZ, rod as bar } from './machineKit.js';
import { glowInstances } from './glows.js';
import { sinceNote, sound } from './strikes.js';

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

/** Lumière sur la paroi d'un pavillon (rayon et longueur 1) : vive à la gorge, éteinte au bord. */
function throatGlow() {
  const pts = Array.from({ length: 19 }, (_, i) => new THREE.Vector2(0.16 + 0.82 * (i / 18) ** 3, 0.02 + 0.97 * (i / 18)));
  const g = new THREE.LatheGeometry([new THREE.Vector2(1e-4, 0.02), ...pts], 40);
  const y = g.attributes.position;
  const c = new Float32Array(y.count * 3);
  for (let i = 0; i < y.count; i++) c.fill(0.95 * (1 - y.getY(i)) ** 1.5 + 0.03, i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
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
    // La palette renvoie la bille droit sur le piston du tuyau
    // (voir pistonPose, winds.js), en haut de sa colonne ; ni coupelle ni vergette.
    if (!tier) this.attachRow({ pipe: 'gunmetal', horn: 'gunmetal' }); // sombre : le métal vif est aux pavillons
    const ballR = model.row.ballRadius;
    // Cuvette du piston : même profil que les coupelles (la bille repose au fond).
    const Rc = 1.6 * ballR;
    const dishGeo = new THREE.LatheGeometry(Array.from({ length: 9 }, (_, i) => new THREE.Vector2(Math.max(1e-4, Rc * Math.sin((i / 8) * 0.87)), Rc * (1 - Math.cos((i / 8) * 0.87)))), 24);

    const plumeGeo = softCylinder(1, 1.9, 1, 28, 1, true); // de la bouche (bas) vers le large (haut)
    plumeGeo.translate(0, 0.5, 0);
    // Colonne d'air des pistons : unité, de haut (y = 0) en bas (géométrie mise à l'échelle).
    const airGeo = new THREE.CylinderGeometry(1, 1, 1, 14).translate(0, -0.5, 0);
    const airs = []; // (une seule série pour tout l'instrument, voir update)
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
      const air = { index: airs.length, at: new THREE.Vector3(foot[0], stand[1], foot[2]), r: rc * 0.62 };
      airs.push(air);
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
      g.add(piston, sleeve, saddle, glassTube, collar);
      Object.assign(v, { piston, pistonMat, rest: axis[1], air, airH: colH - 0.02 });
    };
    const kit = new Kit();
    // Garnitures d'un autre métal que le corps : maillechort sur le laiton, or sur le reste.
    const trim = finish === 0 && style === 'brass' ? mat.chrome() : mat.gold();
    if (style !== 'flute') this.shine = glowInstances(g, throatGlow(), model.pipes.length);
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
        // Pied tourné et bagues : le tuyau est une pièce montée, pas un bout de tube.
        kit.add(trim, turn([[0, 0], [r * 1.5, 0], [r * 1.56, 0.008], [r * 1.46, 0.018], [r * 1.12, 0.03], [r * 1.12, 0.05], [r * 1.24, 0.058], [r * 1.12, 0.068], [r * 0.98, 0.07]], { segments: 28 }).translate(p.x, deck, 0));
        for (const y of [L - 0.05, L - 0.062, L * 0.5 + 0.02, L * 0.5]) kit.add(trim, ring(r * 1.07, r * 0.99, 0.0075, 0.002, 28).translate(p.x, deck + y, 0));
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
        Object.assign(v, { nozzle, plume, plumeMat, glowMat, glow, tilt: -0.35, body: [[[p.x, deck + 0.05, 0], [p.x, deck + L, 0], r]] });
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
      const flareAt = (u) => r0 + (rb - r0) * u ** 3;
      const flare = [];
      for (let k = 0; k <= 22; k++) flare.push([flareAt(k / 22), tubeLen + (L - tubeLen) * (k / 22)]);
      const bellMetal = own?.bell ?? bellMat;
      // (Autant de pans au pavillon qu'à son jonc, et face à face : décalés, ils se croisaient en dents de scie.)
      const bell = lathe(flare, 64, bellMetal);
      const rim = new THREE.Mesh(softTorus(rb, 0.0095, 12, 64), trim);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = L;
      const parts = new Kit();
      // Guirlande : une bande d'un autre métal double le bord du pavillon, liserée d'un jonc.
      const band = [];
      for (let k = 0; k <= 5; k++) {
        const u = 0.86 + 0.028 * k;
        band.push([flareAt(u) + 0.0022, tubeLen + (L - tubeLen) * u - 0.0015]);
      }
      parts.add(trim, turn(band, { segments: 64, smooth: 60 }));
      parts.add(trim, new THREE.TorusGeometry(band[0][0], 0.0026, 6, 40).rotateX(Math.PI / 2).translate(0, band[0][1], 0));
      const mouth = new THREE.Mesh(softCylinder(r0 * 1.4, r0 * 0.8, 0.07, 14), chrome);
      mouth.position.y = -0.02;
      // Viroles aux raccords.
      const ferrule = (y, w = 0.026) => {
        parts.add(trim, ring(r0 + 0.0055, r0 - 0.001, w, 0.002, 26).translate(0, y, 0));
        for (const s of [-1, 1]) parts.add(trim, ring(r0 + 0.009, r0 - 0.001, 0.005, 0.0015, 26).translate(0, y + s * w * 0.5, 0));
      };
      ferrule(tubeLen - 0.006);
      ferrule(0.03);
      if ((p.style ?? style) === 'reed') {
        // Clétage : une tringle sur ses boules, et des plateaux ronds, chacun au bout de son bras.
        const [cx, cz] = [Math.SQRT1_2, -Math.SQRT1_2];
        const at = (d, y, side = 0) => [cx * d - cz * side, y, cz * d + cx * side];
        const from = tubeLen * 0.52;
        const to = tubeLen * 0.94;
        const off = r0 + 0.011;
        parts.add(chrome, bar(at(off, from, 0.012), at(off, to, 0.012), 0.0024, 8));
        for (const y of [from, (from + to) / 2, to]) parts.add(chrome, new THREE.SphereGeometry(0.0052, 12, 8).translate(...at(off - 0.004, y, 0.012)));
        const cups = Math.max(3, Math.round((to - from) / 0.055));
        for (let k = 0; k < cups; k++) {
          const y = from + ((to - from) * (k + 0.5)) / cups;
          const big = Math.min(0.0125, r0 * 0.62);
          parts.add(chrome, between(turn([[0, -0.004], [big, -0.004], [big, 0.001], [big * 0.8, 0.0035], [0, 0.002]], { segments: 20 }), at(r0 + 0.001, y, -0.004), at(r0 + 0.009, y, -0.004)));
          parts.add(chrome, bar(at(off, y, 0.012), at(off - 0.002, y, 0), 0.002, 6));
        }
        ferrule(tubeLen * 0.44, 0.016);
      } else {
        // Coulisse d'accord : un U sous le tube (son plan ne gêne pas les voisins), ses viroles, son entretoise.
        const rs = Math.max(0.0085, r0 * 0.44);
        const [y0, y1] = [tubeLen * 0.2, tubeLen * 0.78];
        const drop = r0 + 0.028 + rs * 2;
        const bend = Math.min(0.026, (y1 - y0) / 3);
        const path = new THREE.CurvePath();
        const P = (y, z) => new THREE.Vector3(0, y, z);
        path.add(new THREE.LineCurve3(P(y0, r0 * 0.5), P(y0, drop - bend)));
        path.add(new THREE.QuadraticBezierCurve3(P(y0, drop - bend), P(y0, drop), P(y0 + bend, drop)));
        path.add(new THREE.LineCurve3(P(y0 + bend, drop), P(y1 - bend, drop)));
        path.add(new THREE.QuadraticBezierCurve3(P(y1 - bend, drop), P(y1, drop), P(y1, drop - bend)));
        path.add(new THREE.LineCurve3(P(y1, drop - bend), P(y1, r0 * 0.5)));
        parts.add(own?.body ?? body, new THREE.TubeGeometry(path, 60, rs, 14));
        for (const y of [y0 + bend + 0.02, y1 - bend - 0.02]) parts.add(trim, ring(rs + 0.004, rs - 0.001, 0.02, 0.002, 20).translate(0, y, drop));
        for (const y of [y0, y1]) parts.add(trim, toZ(ring(rs + 0.005, rs - 0.001, 0.008, 0.002, 20)).translate(0, y, r0 + 0.004));
        parts.add(trim, bar([0, (y0 + y1) / 2, r0 - 0.002], [0, (y0 + y1) / 2, drop - rs + 0.002], 0.003, 10));
        parts.add(trim, new THREE.SphereGeometry(0.0065, 12, 9).translate(0, (y0 + y1) / 2, (r0 + drop - rs) / 2));
      }
      for (const m of parts.build(horn, 'garnitures')) m.userData.mergeable = true;
      keyColumn(v, p.key, r0, own?.bell ?? bellMat);
      // La note éclaire l'intérieur du pavillon depuis la gorge ; un souffle en sort.
      horn.updateMatrix();
      this.shine.setMatrixAt(p.index, horn.matrix.clone().multiply(new THREE.Matrix4().makeScale(rb * 0.985, L - tubeLen, rb * 0.985).setPosition(0, tubeLen, 0)));
      const plumeMat = plumeMaterial();
      const plume = fx(new THREE.Mesh(plumeGeo, plumeMat));
      plume.position.y = L;
      plume.scale.set(rb * 0.78, 0.45 + 0.25 * (1 - p.u), rb * 0.78); // sous la ligne des cuvettes
      horn.add(tube, bell, rim, mouth, plume);
      g.add(horn);
      // Alimentation : de la nourrice à l'embouchure.
      const mouthWorld = new THREE.Vector3(0, -0.05, 0).applyQuaternion(horn.quaternion).add(horn.position);
      g.add(rod(V(p.x, manifoldY, -0.38), mouthWorld, 0.012, dark, 8));
      // Ce qui s'éclaire : le tube sur sa longueur, puis le pavillon, bien plus large.
      const on = (y) => base.map((c, i) => c + dir[i] * y);
      Object.assign(v, { horn: true, plume, plumeMat, body: [[on(0), on(tubeLen), r0], [on(tubeLen + 0.55 * (L - tubeLen)), on(L), rb * 0.92]] });
      return v;
    });

    if (style === 'flute') {
      // Ligature : deux éclisses de bois derrière les tuyaux, liées à chacun par une bride.
      const xs = model.pipes.map((p) => p.x);
      const low = Math.min(...model.pipes.map((p) => p.length));
      const z = -Math.min(0.06, model.spacing * 0.3) - 0.014;
      const wood = mat.wood(0x4a2414);
      for (const y of [deck + low * 0.3, deck + low * 0.72]) {
        kit.add(wood, rbox(xs.at(-1) - xs[0] + 0.16, 0.03, 0.016, 0.004).translate((xs[0] + xs.at(-1)) / 2, y, z));
        for (const p of model.pipes) {
          const r = Math.min(0.06 - 0.018 * p.u, model.spacing * 0.3);
          kit.add(trim, ring(r * 1.06, r * 0.99, 0.012, 0.002, 26).translate(p.x, y, 0));
          kit.add(trim, bar([p.x, y, -r], [p.x, y, z], 0.004, 8));
        }
      }
    }
    for (const m of kit.build(g, 'garnitures')) m.userData.mergeable = true;

    this.lamp = lamp(0xffffff, 0, 8, 1.6);
    this.lamp.position.set(0, 1.4, 0.9);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this._f = new THREE.Color();
    this._m = new THREE.Matrix4();
    if (airs.length) {
      this.airs = fx(new THREE.InstancedMesh(airGeo, mat.light(0xffffff), airs.length));
      this.airs.instanceMatrix.array.fill(0);
      this.airs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(airs.length * 3), 3);
      this.airs.frustumCulled = false;
      g.add(this.airs);
    }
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
        v.glowMat?.color.copy(color).multiplyScalar(1.4 * breath);
      } else v.glowMat?.color.setRGB(0, 0, 0);
      if (v.horn) this.shine.setColorAt(v.p.index, color ? this._f.copy(color).multiplyScalar(2.2 * breath) : this._f.setRGB(0, 0, 0));
      if (level > 0.004 && color) for (const [p, r, radius] of v.body) sound(this.group, p, r, radius, color, breath, sinceNote(v.p.notes, t));
      v.plumeMat.uniforms.uLevel.value = 0.25 * breath;
      v.plumeMat.uniforms.uTime.value = t;
      // Effets additifs éteints : rien à ajouter à l'image, pas d'appel de rendu.
      v.plume.visible = breath > 0.003;
      if (v.nozzle) {
        // La buse s'abaisse sur le bord du tuyau avant la note.
        v.nozzle.rotation.x = v.tilt * (1 - valve) + 0.35 * valve;
        v.glow.visible = level > 0.003;
      }
      if (v.piston) {
        v.piston.position.y = v.rest + pistonLift(m, v.p.index, t);
        if (v.air) {
          const { index, at, r } = v.air;
          const high = valve > 0.02 && color ? Math.max(0.001, v.airH * Math.min(1, valve * 1.4)) : 0;
          this.airs.setMatrixAt(index, this._m.makeScale(high && r, high, high && r).setPosition(at));
          if (high) this.airs.setColorAt(index, this._f.copy(color).multiplyScalar(1.6 * valve));
          this.airs.instanceMatrix.needsUpdate = this.airs.instanceColor.needsUpdate = true;
        }
        if (color) v.pistonMat.emissive.copy(color);
        v.pistonMat.emissiveIntensity = 2.5 * valve;
      }
      energy += level;
      if (level > best && color) {
        best = level;
        this._c.copy(color);
        this._lit = color;
      }
    }
    if (this.shine) this.shine.instanceColor.needsUpdate = true;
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
