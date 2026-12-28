import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { sinceNote, sound } from './strikes.js';
import { pipeState, pipeCrest, PIPE_BASE } from '../models/pipes.js';
import { cupLift } from '../models/ballistics.js';
import { mat } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { upperBound } from '../core/util.js';
import { Kit, turn, ring, nut, toZ, rod as bar, softCylinder, softBox } from './machineKit.js';
import { blade, harpColumn, swell } from './luthier.js';
import { rimmed } from '../render/nodes.js';
import { flameGeometry, glowColumn, glowInstances } from './glows.js';

/**
 * Rendu des nappes (voir pipes.js) : un orgue à flammes (les « pyrophones » du XIXe siècle
 * chantaient ainsi). Sur un coffre à gaz, un brûleur de laiton par hauteur, coiffé d'une cheminée
 * de verre soufflé ; une veilleuse y dort. La bille posée dans sa coupelle tire une vergette, qui
 * tourne la clé du robinet : le gaz passe, la flamme bondit dans son verre et brûle tant que dure
 * la note, dans la couleur de la piste.
 */
export class PipesView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;

    const gold = mat.gold();
    const brass = mat.brass();
    const glass = mat.glass();
    if (glass.clearGlass) rimmed(glass, 0.7, true);
    const heel = mat.glass(); // le talon, épais : c'est lui qu'on voit posé dans la coupe
    heel.opacity = Math.max(heel.opacity, 0.5);
    const dark = mat.gunmetal();
    const iron = mat.castIron();
    const wood = mat.wood(0x5a2a14);
    const baseH = (this.baseH = PIPE_BASE);

    const base = plinth(model.width, 0.8, baseH, { color: 0x5cff8f, mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);

    // Sommier : coffre de bois cerclé de laiton, sur toute la longueur de la rangée.
    const half = model.width / 2 - 0.12;
    const chestH = 0.24;
    const chestD = 0.36;
    const chestTop = (this.chestTop = baseH + chestH);
    const chest = roundedBox(2 * half, chestH, chestD, 0.02, wood);
    chest.position.set(0, baseH + chestH / 2, 0);
    chest.castShadow = chest.receiveShadow = true;
    g.add(chest);
    for (const [y, z] of [
      [chestTop, chestD / 2],
      [chestTop, -chestD / 2],
      [baseH + 0.02, chestD / 2],
    ])
      g.add(rod(V(-half, y, z), V(half, y, z), 0.012, brass, 8));
    // Table du sommier : planche plus claire où sont percés les trous des pieds.
    const table = roundedBox(2 * half - 0.04, 0.02, chestD - 0.04, 0.006, mat.wood(0x9a5a28));
    table.position.set(0, chestTop + 0.01, 0);
    g.add(table);

    // Brûleurs et cheminées de verre. Tout ce qui ne bouge pas est fondu par matière.
    const r = model.spacing * 0.36;
    const kit = new Kit();
    const footH = 0.2;
    const tapY = baseH + chestH * 0.52;
    this.tapY = tapY;
    this.pipeViews = model.pipes.map((p) => {
      const y0 = chestTop + 0.02;
      const y1 = y0 + footH; // galerie : le verre s'y pose
      const H = Math.max(0.5, p.height + baseH - y1);
      const put = (geo, y = 0, z = 0) => geo.translate(p.x, y, z);
      // Brûleur tourné : semelle, nœud, coupe, et sa galerie ajourée qui serre le verre.
      kit.add(brass, put(turn([[0, 0], [r * 0.82, 0], [r * 0.86, 0.008], [r * 0.8, 0.018], [r * 0.42, 0.034], [r * 0.3, 0.055], [r * 0.34, 0.07], [r * 0.52, 0.082], [r * 0.52, 0.094], [r * 0.32, 0.106], [r * 0.34, 0.125], [r * 0.74, 0.16], [r * 0.82, 0.172], [r * 0.82, 0.182], [0, 0.182]], { segments: 30 }), y0));
      kit.add(gold, put(ring(r * 0.86, r * 0.72, 0.012, 0.003, 30), y1 - 0.012));
      // Douille : le verre y est enfoncé. (Nu dans sa galerie, son pied s'effaçait, et la cheminée semblait planer.)
      kit.add(brass, put(ring(r * 0.74, r * 0.66 + 0.0025, 0.017, 0.002, 36), y1));
      for (let k = 0; k < 8; k++) {
        const q = (k / 8) * Math.PI * 2;
        kit.add(gold, put(softBox(0.007, 0.05, 0.004, 0.0015).translate(0, 0.02, r * 0.79).rotateY(q), y1));
      }
      // Bec : une couronne de fer noir, percée, au milieu de la coupe.
      kit.add(iron, put(turn([[0, 0], [r * 0.3, 0], [r * 0.26, 0.03], [r * 0.32, 0.04], [r * 0.32, 0.05], [r * 0.16, 0.054], [r * 0.12, 0.046], [0, 0.046]], { segments: 22 }), y1 - 0.018));
      // Cheminée soufflée : un ventre autour de la flamme, un col, une lèvre qui s'ouvre.
      const h = Math.min(1, H / 0.9);
      const profile = [[0.66, 0], [0.66, 0.05], [0.8, 0.1], [0.97, 0.18], [1, 0.25], [0.95, 0.33], [0.8, 0.43], [0.69, 0.52], [0.65, 0.6]].map(([k, y]) => [k * r, y * h]);
      const lip = [[0.65, H - 0.2 * h], [0.68, H - 0.11 * h], [0.78, H - 0.05 * h], [0.92, H - 0.012], [0.95, H]].map(([k, y]) => [k * r, y]);
      kit.add(glass, put(new THREE.LatheGeometry([...profile, ...lip].map(([x, y]) => new THREE.Vector2(x, y)), 36), y1));
      // Talon : le verre descend jusqu'au fond de la coupe, à l'intérieur de la galerie, sous un bourrelet refondu.
      const q0 = r * 0.66;
      kit.add(heel, put(turn([[q0 - 0.002, -0.0175], [q0 + 0.002, -0.0175], [q0 + 0.002, 0.0175], [q0 + 0.0055, 0.022], [q0 + 0.0055, 0.026], [q0 + 0.002, 0.03], [q0 + 0.001, 0.034], [q0 - 0.002, 0.034], [q0 - 0.002, -0.0175]], { segments: 36 }), y1));
      const top = y1 + H;
      kit.add(gold, put(new THREE.TorusGeometry(r * 0.95, 0.006, 8, 40).rotateX(Math.PI / 2), top));
      // Colliers : au col, sous la lèvre, et à la planche de maintien.
      const neck = top - 0.2 * h;
      kit.add(brass, put(ring(r * 0.65 + 0.014, r * 0.65 + 0.002, 0.022, 0.003, 32), neck));
      // Robinet : boisseau dans la face du coffre, bride à deux vis ; la clé papillon tourne d'un quart de tour.
      const zf = chestD / 2;
      kit.add(brass, toZ(turn([[0, 0], [0.034, 0], [0.034, 0.005], [0.02, 0.009], [0.017, 0.022], [0, 0.022]], { segments: 22 })).translate(p.x, tapY, zf));
      for (const s of [-1, 1]) kit.add(iron, toZ(nut(0.0045)).translate(p.x + s * 0.0265, tapY, zf + 0.004));
      return { p, y1, H, top, neck, r, seed: p.index * 2.399 };
    });

    // Clés des robinets : toutes d'un seul dessin.
    const wing = new Kit();
    wing.add(gold, toZ(softCylinder(0.0075, 0.0075, 0.016, 12)));
    wing.add(gold, softBox(0.062, 0.014, 0.007, 0.003));
    const [key] = wing.build(new THREE.Group(), 'clé');
    this.keyZ = chestD / 2 + 0.029;
    this.keys = new THREE.InstancedMesh(key.geometry, gold, model.pipes.length);
    this.keys.userData.unfold = true;
    this.keys.frustumCulled = false;
    this.keys.castShadow = this.keys.receiveShadow = true;
    g.add(this.keys);

    // Planche de maintien, à mi-hauteur : une lisse moulurée derrière les verres, une bride par verre.
    const xs = model.pipes.map((p) => p.x);
    const [xa, xb] = [Math.min(...xs) - 0.2, Math.max(...xs) + 0.2];
    const cz = -r - 0.05;
    const rackY = chestTop + 0.22 + 0.62;
    kit.add(wood, softBox(xb - xa, 0.05, 0.03, 0.008).translate((xa + xb) / 2, rackY, cz));
    for (const v of this.pipeViews) {
      const y = Math.min(rackY, v.neck - 0.02);
      const rn = r * 0.66;
      if (y < v.y1 + 0.56 * Math.min(1, v.H / 0.9)) continue;
      kit.add(brass, ring(rn + 0.013, rn + 0.002, 0.018, 0.003, 32).translate(v.p.x, y, 0));
      kit.add(brass, softBox(0.018, 0.012, -cz - rn - 0.004, 0.003).translate(v.p.x, y, (cz - rn - 0.004) / 2 - 0.002));
    }
    // Couronnement : deux colonnes cannelées et une lame moulurée, enroulée aux deux bouts, qui suit les verres.
    const crest = pipeCrest(model, this.pipeViews.map((v) => v.top), { above: 0.04, over: 0.1 });
    const crown = new THREE.Group();
    crown.position.z = cz;
    crown.add(...blade(swell(crest), { wood, gold, from: { R: 0.07, turn: -1 }, to: { R: 0.055, turn: 1 } }));
    const yAt = (x) => {
      const i = Math.max(1, crest.findIndex((q) => q[0] >= x));
      const [p, q] = [crest[i - 1], crest[i]];
      return p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0] || 1);
    };
    for (const x of [xa + 0.06, xb - 0.06]) crown.add(...harpColumn(x, chestTop + 0.02, yAt(x), { wood, gold, r: 0.026, ringY: rackY }));
    // Les colonnes sont en retrait du coffre : un corbeau de bois, vissé à son dos, passe sous chacune.
    // (L'encoche laisse passer la baguette de laiton de l'arête.)
    for (const x of [xa + 0.06, xb - 0.06]) {
      const [face, back] = [-chestD / 2, cz - 0.05];
      for (const [y0, y1, z1] of [[chestTop - 0.12, chestTop - 0.014, face], [chestTop - 0.014, chestTop + 0.02, face - 0.013]]) {
        const block = roundedBox(0.1, y1 - y0, z1 - back, 0.004, wood);
        block.position.set(x, (y0 + y1) / 2, (z1 + back) / 2);
        block.castShadow = block.receiveShadow = true;
        g.add(block);
      }
    }
    g.add(crown);
    for (const v of this.pipeViews) {
      kit.add(gold, bar([v.p.x, v.top + 0.09, cz], [v.p.x, v.neck, cz], 0.0045, 8));
      kit.add(gold, bar([v.p.x, v.neck, cz], [v.p.x, v.neck, -r * 0.65 - 0.006], 0.0045, 8));
    }
    for (const m of kit.build(g, 'orgue à flammes')) {
      if (m.material === glass || m.material === heel) m.renderOrder = 2; // les verres, d'un seul maillage
      else m.userData.mergeable = true;
    }

    // Les flammes, et la clarté qu'elles mettent dans tout le verre.
    const n = model.pipes.length;
    this.shine = glowInstances(g, glowColumn(1.1), n);
    this.flames = glowInstances(g, flameGeometry(), n);
    this._m = new THREE.Matrix4();

    // De chaque coupelle à la clé de son robinet, une vergette que le poids de
    // la bille tire vers le bas.
    const row = model.row;
    this.attachRow();
    const b = row.ballRadius;
    this.trackers = row.stations.map((st, i) => {
      const v = this.pipeViews[i];
      const tapY = this.tapY;
      const [x, cy, cz] = st.hit;
      const grip = cy - b - 0.24; // bas de la tige du poussoir (voir buildCups)
      const tracker = new THREE.Group();
      const z1 = chestD / 2 + 0.06;
      const xk = x + 0.026; // au bout de l'aile de la clé
      const parts = [bar([x, grip, cz], [x, grip, z1], 0.0045, 8), bar([x, grip, z1], [xk, tapY, z1], 0.0045, 8), bar([xk, tapY, z1], [xk, tapY, chestD / 2 + 0.034], 0.004, 8)];
      const link = new Kit();
      for (const part of [...parts, new THREE.SphereGeometry(0.012, 10, 8).translate(x, grip, cz)]) link.add(dark, part);
      for (const q of link.build(tracker, 'vergette')) q.castShadow = false; // 4 mm : son ombre ne se voit pas, elle coûterait un appel par lumière
      g.add(tracker);
      return { st, tracker, v };
    });

    // La lumière des tuyaux éclaire réellement les alentours.
    this.lamp = lamp(0xffffff, 0, 12, 1.6);
    // (Au-dessus des ventres de verre : à hauteur des flammes, elle semait cinq points rouges sur chacun.)
    this.lamp.position.set(0, baseH + 1.3, 0.5);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this._f = new THREE.Color();
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    for (const { st, tracker } of this.trackers) {
      const k = upperBound(st.shots, t, (s) => s.time) - 1;
      const shot = st.shots[k];
      tracker.position.y = shot ? cupLift(st, t - shot.time, shot.hold, shot.hops) : 0;
    }
    let total = 0;
    let best = 0;
    for (const v of this.pipeViews) {
      const { level, valve, track } = pipeState(m, v.p, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      const i = v.p.index;
      sound(this.group, [v.p.x, v.y1 + 0.05, 0], [v.p.x, v.y1 + 0.9 * v.H, 0], v.r * 0.8, color, level, sinceNote(v.p.notes, t), 0.3);
      // La clé suit la vergette : le gaz s'ouvre.
      this.keys.setMatrixAt(i, this._m.makeRotationZ(-valve * 1.2).setPosition(v.p.x, this.tapY, this.keyZ));
      // Flamme : une veilleuse au repos ; la note la fait bondir, elle ondule et penche un peu.
      const w = t * 9 + v.seed;
      const flick = 1 + 0.07 * Math.sin(w * 1.9) + 0.05 * Math.sin(w * 3.7 + 1);
      const high = (0.035 + level * Math.min(0.62 * v.H, 0.34 + 0.16 * v.H)) * flick;
      const wide = v.r * (0.13 + 0.31 * Math.sqrt(level)) * (1 + 0.04 * Math.sin(w * 2.6));
      this._m.makeScale(wide, high, wide);
      this._m.elements[4] = 0.03 * high * Math.sin(w); // la pointe penche, le pied reste sur le bec
      this._m.elements[6] = 0.025 * high * Math.sin(w * 1.3 + 2);
      this._m.setPosition(v.p.x, v.y1 + 0.03, 0);
      this.flames.setMatrixAt(i, this._m);
      if (level > 0.003 && color) this._f.copy(color).lerp(WHITE, 0.18).multiplyScalar(0.7 + 1.1 * level);
      else this._f.setRGB(0.16, 0.24, 0.5);
      this.flames.setColorAt(i, this._f);
      this._m.makeScale(v.r * 0.6, Math.max(0.001, v.H * (0.35 + 0.6 * level)), v.r * 0.6).setPosition(v.p.x, v.y1 + 0.03, 0);
      this.shine.setMatrixAt(i, this._m);
      if (level > 0.003 && color) this._f.copy(color).multiplyScalar(0.17 * level * flick);
      else this._f.setRGB(0, 0, 0);
      this.shine.setColorAt(i, this._f);
      total += level;
      if (level > best) {
        best = level;
        this._c.copy(color);
        this._lit = color;
      }
    }
    this.keys.instanceMatrix.needsUpdate = true;
    for (const m of [this.flames, this.shine]) m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
    const energy = Math.min(1, total / 2.5);
    if (best > 0) this.lamp.color.copy(this._c);
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    if (this._lit) this.led.emissive.copy(this._lit);
    this.lamp.intensity = 6 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}

const WHITE = new THREE.Color(1, 1, 1);
