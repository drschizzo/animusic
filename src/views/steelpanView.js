import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { zoneState, malletAngle, dishZ } from '../models/steelpan.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, rod, V } from './parts.js';
import { softCylinder } from './machineKit.js';

const SKIRTS = [0xb02a2a, 0x1f4f8f, 0xd09a1a, 0x24704a]; // jupes émaillées, d'un pan à l'autre

/**
 * Rendu des steelpans (voir steelpan.js) : un portique d'où pendent les pans, chacun par deux
 * tiges. Un pan : jupe émaillée, bord roulé, table d'acier creusée en cuvette, et ses zones de
 * note, bosses ovales polies cerclées d'une rainure, dont le sommet affleure la face frappée.
 * Une zone frappée s'allume (un seul maillage instancié pour toutes). Sans billes, une
 * mailloche par zone, articulée sur une barre sous les pans.
 */
export class SteelpanView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    // Table d'acier, bosses de note polies : on lit les notes d'un coup d'œil.
    const steel = mat.steel();
    const polished = mat.chrome();
    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const groove = mat.bore();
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
    g.add(rod(V(xa, topY, zBar), V(xb, topY, zBar), 0.022, dark, 14));
    for (const x of [xa, xb]) {
      g.add(rod(V(x, floor, zBar), V(x, topY + 0.03, zBar), 0.03, dark, 14));
      const foot = new THREE.Mesh(softCylinder(0.09, 0.11, 0.035, 20), dark);
      foot.position.set(x, floor + 0.0175, zBar);
      g.add(foot);
    }

    for (const pan of model.pans) {
      const skirt = mat.enamel(SKIRTS[pan.index % SKIRTS.length]);
      skirt.side = THREE.DoubleSide;
      const depth = 0.12 + 0.1 * (pan.r / rMax);
      const jupe = new THREE.Mesh(new THREE.CylinderGeometry(pan.r, pan.r, depth, 48, 1, true).rotateX(Math.PI / 2), skirt);
      jupe.position.set(pan.x, pan.y, -0.008 - depth / 2);
      jupe.castShadow = true;
      // Table en cuvette, du bord (z = 0) au creux du centre.
      // Du bord vers le centre : la face éclairée regarde le public.
      const prof = [];
      for (let k = 16; k >= 0; k--) {
        const rho = (pan.r * k) / 16;
        prof.push(new THREE.Vector2(Math.max(1e-4, rho), dishZ(model, pan, rho) - 0.004));
      }
      const table = new THREE.Mesh(new THREE.LatheGeometry(prof, 48).rotateX(Math.PI / 2), steel);
      // Dos de la table, 3 mm derrière, tourné vers l'arrière : la tôle a une épaisseur, et
      // vu de derrière le pan montre le dos bombé de sa cuvette, peint comme la jupe (en acier
      // nu, il ne reflétait que l'intérieur sombre de la jupe et se lisait comme un trou).
      const backProf = prof.map((p) => new THREE.Vector2(p.x, p.y - 0.003)).reverse();
      const tableBack = new THREE.Mesh(new THREE.LatheGeometry(backProf, 48).rotateX(Math.PI / 2), skirt);
      tableBack.position.set(pan.x, pan.y, 0);
      tableBack.castShadow = tableBack.receiveShadow = true;
      table.position.set(pan.x, pan.y, 0);
      table.castShadow = table.receiveShadow = true;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(pan.r, 0.012, 10, 56), chrome);
      rim.position.set(pan.x, pan.y, -0.006);
      g.add(jupe, table, tableBack, rim);
      // Suspension : deux tiges du portique au bord haut du pan.
      for (const s of [-1, 1]) {
        const a = s * 0.7;
        const p = V(pan.x + pan.r * Math.sin(a), pan.y + pan.r * Math.cos(a), -0.05);
        g.add(rod(p, V(pan.x + s * pan.r * 0.9, topY - 0.02, zBar), 0.006, dark, 8));
        const eye = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.004, 6, 16), chrome);
        eye.position.copy(p);
        eye.rotation.y = Math.PI / 2;
        g.add(eye);
      }
    }

    // Zones : bosse ovale de la table jusqu'à la face (z = 0), rainure autour.
    const bossGeo = new THREE.CylinderGeometry(1, 1, 1, 40).rotateX(Math.PI / 2);
    const grooveGeo = new THREE.TorusGeometry(1, 0.05, 6, 40);
    for (const z of model.zones) {
      const pan = model.pans[z.pan];
      // Bosse : du plan frappé (z = 0) jusque dans l'épaisseur de la tôle, son fond épousant la
      // cuvette (plat, il ressortait derrière le pan là où la cuvette remonte).
      const geo = bossGeo.clone();
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const X = z.x + pos.getX(v) * z.rx;
        const Y = z.y + pos.getY(v) * z.ry;
        const Z = pos.getZ(v) > 0 ? 0 : dishZ(model, pan, Math.hypot(X - pan.x, Y - pan.y)) - 0.0055;
        pos.setXYZ(v, X, Y, Z);
      }
      geo.computeVertexNormals();
      const boss = new THREE.Mesh(geo, polished);
      boss.castShadow = boss.receiveShadow = true;
      // Rainure : elle aussi posée sur la cuvette, devant le dos de la tôle.
      const rg = grooveGeo.clone();
      const rp = rg.attributes.position;
      for (let v = 0; v < rp.count; v++) {
        const X = z.x + rp.getX(v) * (z.rx + 0.006);
        const Y = z.y + rp.getY(v) * (z.ry + 0.006);
        rp.setXYZ(v, X, Y, dishZ(model, pan, Math.hypot(X - pan.x, Y - pan.y)) - 0.002 + rp.getZ(v) * 0.05);
      }
      rg.computeVertexNormals();
      const ring = new THREE.Mesh(rg, groove);
      g.add(boss, ring);
    }
    const glowGeo = new THREE.CircleGeometry(1, 32);
    const glow = (this.glow = fx(new THREE.InstancedMesh(glowGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), model.zones.length)));
    glow.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(model.zones.length * 3), 3);
    glow.frustumCulled = false;
    const m4 = new THREE.Matrix4();
    model.zones.forEach((z, i) => glow.setMatrixAt(i, m4.compose(V(z.x, z.y, 0.002), new THREE.Quaternion(), V(z.rx * 0.9, z.ry * 0.9, 1))));
    g.add(glow);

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
