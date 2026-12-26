import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { zoneState, malletAngle, dishZ } from '../models/steelpan.js';
import { mat } from '../render/materials.js';
import { LUTHIER_WOODS, plinth, lamp, rod, V } from './parts.js';
import { blade, BLADE_V, curve, harpColumn } from './luthier.js';
import { Kit, turn, softBox, softCylinder, rod as bar } from './machineKit.js';
import { glowDisc, glowInstances } from './glows.js';

const SKIRTS = [0xb02a2a, 0x1f4f8f, 0xd09a1a, 0x24704a]; // jupes émaillées, d'un pan à l'autre

/**
 * Rendu des steelpans (voir steelpan.js) : un portique d'où pendent les pans, chacun par deux
 * tiges. Un pan : deux coques d'acier serrées par une ceinture roulée, l'arrière émaillée,
 * l'avant martelée de ses notes, méplats ovales dont le sommet affleure la face frappée.
 * Une zone frappée s'allume (un seul maillage instancié pour toutes). Sans billes, une
 * mailloche par zone, articulée sur une barre sous les pans.
 */
export class SteelpanView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const shell = mat.machined();
    const brass = mat.brass();
    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const baseH = 0.35;
    const base = plinth(model.width, 1.0, baseH, { color: 0xffd36b, mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);
    const floor = baseH + 0.027;

    // Portique : barre haute derrière la face des pans, deux montants aux bouts.
    const rMax = Math.max(...model.pans.map((p) => p.r));
    const topY = o.panY + rMax + 0.3;
    const zBar = -0.12;
    const xa = model.pans[0].x - model.pans[0].r - 0.12;
    const last = model.pans[model.pans.length - 1];
    const xb = last.x + last.r + 0.12;
    // Portique de bois : deux colonnes cannelées, une lame moulurée enroulée aux bouts.
    const gate = new THREE.Group();
    gate.position.z = zBar;
    const wood = mat.wood(LUTHIER_WOODS.walnut);
    const gold = mat.gold();
    const mid = (xa + xb) / 2;
    const beam = curve([[xa - 0.04, topY], [mid, topY + 0.05], [xb + 0.04, topY]], 24);
    gate.add(...blade(beam.map(([x, y]) => [x, y, 0.8]), { wood, gold, from: { R: 0.05, turn: -1 }, to: { R: 0.05, turn: 1 } }));
    for (const x of [xa, xb]) gate.add(...harpColumn(x, floor, topY + 0.008, { wood, gold, r: 0.032 }));
    g.add(gate);
    const under = (x) => beam.reduce((p, q) => (Math.abs(q[0] - x) < Math.abs(p[0] - x) ? q : p))[1] - 0.8 * BLADE_V;

    const kit = new Kit();
    for (const pan of model.pans) {
      const enamel = mat.enamel(SKIRTS[pan.index % SKIRTS.length]);
      const put = (geo) => geo.translate(pan.x, pan.y, 0);
      const zRim = dishZ(model, pan, pan.r);
      kit.add(shell, put(this.shellOf(pan)));
      // Coque arrière émaillée, son évent au centre, et la ceinture roulée qui serre les deux coques.
      const deep = 0.1 + 0.07 * (pan.r / rMax);
      const back = Array.from({ length: 15 }, (_, k) => {
        const a = (k / 14) * (Math.PI / 2 - 0.28) + 0.28;
        return [pan.r * Math.sin(a), -deep * Math.cos(a) ** 0.8];
      });
      kit.add(enamel, put(turn([[0.001, back[0][1] + 0.03], [back[0][0] * 0.72, back[0][1] + 0.012], ...back], { segments: 64, smooth: 60 }).rotateX(Math.PI / 2).translate(0, 0, zRim)));
      kit.add(chrome, put(new THREE.TorusGeometry(back[0][0], 0.006, 8, 40).translate(0, 0, zRim + back[0][1])));
      kit.add(chrome, put(new THREE.TorusGeometry(pan.r + 0.002, 0.011, 12, 72).translate(0, 0, zRim)));
      for (const s of [-1, 1]) kit.add(chrome, put(new THREE.TorusGeometry(pan.r - 0.004, 0.0045, 8, 64).translate(0, 0, zRim + s * 0.0135)));
      // Suspension : une patte rivée à la ceinture, un anneau, une tige jusqu'au crochet du portique.
      for (const s of [-1, 1]) {
        const a = s * 0.7;
        const [x, y] = [pan.r * Math.sin(a), pan.r * Math.cos(a)];
        const out = (k) => [pan.x + x * (1 + k / pan.r), pan.y + y * (1 + k / pan.r)];
        const [ex, ey] = out(0.034);
        kit.add(dark, put(softBox(0.034, 0.04, 0.006, 0.002).translate(0, pan.r + 0.012, zRim).rotateZ(-a)));
        kit.add(chrome, new THREE.TorusGeometry(0.014, 0.0035, 8, 20).rotateY(Math.PI / 2).translate(ex, ey + 0.006, zRim));
        const hx = pan.x + s * pan.r * 0.9;
        kit.add(chrome, bar([ex, ey + 0.018, zRim], [hx, under(hx) - 0.03, zBar], 0.0035, 10));
        kit.add(brass, new THREE.TorusGeometry(0.014, 0.0045, 8, 24).rotateY(Math.PI / 2).translate(hx, under(hx) - 0.016, zBar));
        kit.add(brass, softCylinder(0.007, 0.007, 0.05, 12).translate((ex + hx) / 2, (ey + under(hx)) / 2 - 0.006, (zRim + zBar) / 2)); // tendeur
      }
    }
    for (const m of kit.build(g, 'pans')) m.userData.mergeable = true;

    // Une note frappée s'allume par son contour, et un peu en son cœur : le métal reste lisible.
    const glow = (this.glow = glowInstances(g, glowDisc((r) => 0.16 * (1 - r) + Math.exp(-(((r - 0.9) / 0.075) ** 2)) + 0.5 * Math.exp(-((r / 0.24) ** 2)), (r) => 0.0016 - 0.006 * r * r, 16, 48), model.zones.length));
    const m4 = new THREE.Matrix4();
    model.zones.forEach((z, i) => glow.setMatrixAt(i, m4.compose(V(z.x, z.y, 0), new THREE.Quaternion(), V(z.rx * 1.04, z.ry * 1.04, 1))));

    // Sans billes : mailloches sur une barre commune sous les pans.
    this.mallets = [];
    if (model.row) this.attachRow();
    else {
      const pivotY = o.panY - o.zigzag - 0.34;
      const zc = 0.03;
      g.add(rod(V(xa + 0.05, pivotY, zc), V(xb - 0.05, pivotY, zc), 0.014, dark, 10));
      for (const x of [xa + 0.05, xb - 0.05]) g.add(rod(V(x, pivotY, zc), V(x, pivotY, zBar), 0.012, dark, 8));
      const head = new THREE.SphereGeometry(0.028, 18, 12);
      const wood = mat.paleWood();
      const rubber = mat.rubber();
      for (const z of model.zones) {
        const arm = new THREE.Group();
        arm.position.set(z.x, pivotY, zc);
        const L = z.y - pivotY;
        const shaft = new THREE.Mesh(softCylinder(0.006, 0.006, L, 8), wood);
        shaft.position.y = L / 2;
        const ball = new THREE.Mesh(head, rubber);
        ball.position.y = L;
        const hub = new THREE.Mesh(softCylinder(0.016, 0.016, 0.03, 12).rotateZ(Math.PI / 2), dark);
        arm.add(shaft, ball, hub);
        g.add(arm);
        this.mallets.push(arm);
      }
    }

    this.lamp = lamp(0xffffff, 0, 9, 1.6);
    this.lamp.position.set(0, o.panY + 0.3, 1.4);
    g.add(this.lamp);
    this._c = new THREE.Color();
  }

  /** Coque avant d'un pan : une calotte d'acier et ses notes, méplats ovales martelés, creusés d'un ombilic, cernés d'une gorge. */
  shellOf(pan) {
    const m = this.model;
    const zones = pan.zones;
    const smooth = (k) => k * k * (3 - 2 * k);
    const at = (x, y) => {
      let z = dishZ(m, pan, Math.hypot(x, y));
      for (const q of zones) {
        const e = Math.hypot((x + pan.x - q.x) / q.rx, (y + pan.y - q.y) / q.ry);
        if (e >= 1.5) continue;
        const top = -0.005 * Math.min(1, e) ** 2 - 0.004 * Math.exp(-((e / 0.26) ** 2));
        const k = smooth(Math.min(1, Math.max(0, (e - 0.92) / 0.58)));
        z = Math.max(z, top + (z - top) * k) - 0.0035 * Math.exp(-(((e - 1.02) / 0.07) ** 2));
      }
      return z;
    };
    const [R, S] = [64, 144];
    const pos = [];
    const uv = [];
    const idx = [];
    for (let j = 0; j <= R; j++)
      for (let i = 0; i <= S; i++) {
        const rho = pan.r * (j / R);
        const a = (i / S) * Math.PI * 2;
        const [x, y] = [rho * Math.cos(a), rho * Math.sin(a)];
        pos.push(x, y, at(x, y));
        uv.push(x, y);
        if (j < R && i < S) {
          const k = j * (S + 1) + i;
          idx.push(k, k + S + 1, k + 1, k + 1, k + S + 1, k + S + 2);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    let energy = 0;
    m.zones.forEach((z, i) => {
      const { pulse, track } = zoneState(m, z, t);
      if (pulse > 0.003 && track >= 0) {
        this._c.copy(this.trackColors[track]).multiplyScalar(2.2 * pulse);
        this._lit = this.trackColors[track];
      } else this._c.setRGB(0, 0, 0);
      this.glow.setColorAt(i, this._c);
      energy += pulse;
      // La mailloche s'écarte vers le public (rotation autour de x), revient frapper.
      if (this.mallets[i]) this.mallets[i].rotation.x = malletAngle(m, z, t);
    });
    this.glow.instanceColor.needsUpdate = true;
    if (this._lit) {
      this.lamp.color.copy(this._lit);
      this.led.emissive.copy(this._lit);
    }
    energy = Math.min(1, energy / 2);
    this.lamp.intensity = 8 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
