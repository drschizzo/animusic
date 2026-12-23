// Grande réaction en chaîne (voir models/chain.js) : balancier, dominos, bascule-catapulte, anneau,
// gong et entonnoir. Pièces fixes dans le lot du réseau, pièces mobiles posées à chaque image.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { chainClock } from '../models/chain.js';
import { buildBowl, ridePaint } from './circuitView.js';
import { sweepGeometry } from './trunksView.js';
import { turn, cylinder, rbox, nut, rod, toZ, boltCircle } from './machineKit.js';
import { mat } from '../render/materials.js';
import { voicedColor } from '../core/voices.js';

const WHITE = new THREE.Color(1, 1, 1);
/** Vitesse du repère de la machine à celui de la scène. */
const turned = (m, [x, y, z]) => [Math.cos(m.yaw) * x + Math.sin(m.yaw) * z, y, Math.cos(m.yaw) * z - Math.sin(m.yaw) * x];

export class ChainView {
  constructor(parent, chains, kit, M, trackColors, shared) {
    this.shared = shared;
    this._c = new THREE.Color();
    this.trackColors = trackColors;
    this._m = new THREE.Matrix4();
    this._r = new THREE.Matrix4();
    this._s = new THREE.Vector3();
    this.items = (chains ?? []).map((m) => this.build(parent, m, kit, M));
  }

  build(parent, m, kit, M) {
    const o = m.options;
    const root = new THREE.Group();
    root.name = 'réaction en chaîne';
    root.rotation.y = m.yaw;
    root.position.set(...m.toWorld([0, 0, 0]));
    root.updateMatrix();
    parent.add(root);
    const W = root.matrix.clone();
    const fix = (mat, g) => kit.add(mat, g, W);
    const moving = (g, material, to = root) => {
      const mesh = new THREE.Mesh(g, material);
      mesh.castShadow = mesh.receiveShadow = true;
      to.add(mesh);
      return mesh;
    };
    const hue = (i) => ridePaint(this.trackColors, i % Math.max(1, this.trackColors.length));
    const steel = mat.steel();
    const brass = mat.brass();
    const foot = (x, z, r = 0.05) => {
      fix(M.iron, turn([[0, 0], [r, 0], [r, 0.008], [r * 0.5, 0.016], [0, 0.016]], { segments: 24 }).translate(x, 0, z));
      fix(M.steel, boltCircle(4, r * 0.74, 0.01, 0.004).translate(x, 0, z));
    };

    // --- Balancier -----------------------------------------------------------------------------
    const [pu, py] = o.pivot;
    for (const s of [-1, 1]) {
      for (const k of [-1, 1]) {
        fix(M.paint, rod([pu + k * 0.48, 0.01, s * 0.46], [pu + k * 0.02, py, s * 0.36], 0.017, 14));
        foot(pu + k * 0.48, s * 0.46);
      }
      fix(M.iron, rod([pu - 0.3, 0.62, s * 0.424], [pu + 0.3, 0.62, s * 0.424], 0.01, 10));
      fix(M.brass, toZ(cylinder(0.05, 0.05, 0.006, 28)).translate(pu, py, s * 0.36));
      fix(M.steel, toZ(nut(0.014)).translate(pu, py, s * 0.39));
    }
    fix(M.steel, toZ(cylinder(0.016, 0.72, 0.002, 20)).translate(pu, py, 0));
    // Motoréducteur : il remonte le balancier.
    fix(M.iron, rbox(0.12, 0.12, 0.1, 0.012).translate(pu, py, -0.43));
    fix(M.iron, toZ(cylinder(0.045, 0.14, 0.006, 24)).translate(pu, py, -0.54));
    // Électro-aimant qui le retient, armé.
    const bobAt = [pu - o.rod * Math.sin(o.cocked), py - o.rod * Math.cos(o.cocked)];
    const mx = bobAt[0] - o.bob;
    fix(M.iron, rod([mx - 0.09, 0.01, 0], [mx - 0.09, bobAt[1] + 0.07, 0], 0.018, 14));
    foot(mx - 0.09, 0, 0.08);
    fix(M.brass, cylinder(0.05, 0.06, 0.006, 28).rotateZ(Math.PI / 2).translate(mx - 0.045, bobAt[1], 0));
    fix(M.steel, cylinder(0.034, 0.014, 0.003, 24).rotateZ(Math.PI / 2).translate(mx - 0.009, bobAt[1], 0));
    const bob = new THREE.Group();
    bob.position.set(pu, py, 0);
    root.add(bob);
    moving(toZ(cylinder(0.036, 0.1, 0.006, 28)), brass, bob);
    moving(rod([0, -0.02, 0], [0, -o.rod + o.bob - 0.01, 0], 0.011, 14), steel, bob);
    moving(new THREE.SphereGeometry(o.bob, 40, 24).translate(0, -o.rod, 0), hue(0), bob);
    moving(new THREE.TorusGeometry(o.bob + 0.001, 0.008, 10, 48).rotateY(Math.PI / 2).rotateZ(Math.PI / 2).translate(0, -o.rod, 0), brass, bob);
    moving(turn([[0.013, 0], [0.034, 0], [0.028, 0.03], [0.013, 0.05]], { segments: 24 }).translate(0, -o.rod + o.bob - 0.006, 0), brass, bob);

    // --- Dominos : un seul maillage instancié, une charnière de laiton par domino ----------------
    const n = m.dominoes.length;
    const enamel = mat.enamel(0xffffff).clone();
    const dominoes = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 3, 0.05), enamel, n);
    dominoes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    dominoes.castShadow = dominoes.receiveShadow = true;
    dominoes.frustumCulled = false;
    dominoes.name = 'dominos';
    root.add(dominoes);
    for (const d of m.dominoes) {
      const at = new THREE.Matrix4().makeRotationY(-d.yaw).setPosition(d.at[0], 0, d.at[2]);
      const put = (material, g) => fix(material, g.applyMatrix4(at));
      put(M.iron, rbox(0.05, 0.008, d.w + 0.05, 0.002).translate(-0.004, 0.004, 0));
      for (const s of [-1, 1]) {
        put(M.brass, toZ(cylinder(0.009, 0.014, 0.002, 14)).translate(0, 0.014, s * (d.w / 2 + 0.01)));
        put(M.brass, rbox(0.016, 0.014, 0.012, 0.002).translate(0, 0.011, s * (d.w / 2 + 0.01)));
      }
    }
    // Le plus grand porte le moteur qui relève toute la file.
    const big = m.dominoes[n - 1];
    fix(M.iron, rbox(0.11, 0.1, 0.09, 0.01).translate(big.at[0], 0.05, big.at[2] + big.w / 2 + 0.075));
    fix(M.brass, toZ(cylinder(0.03, 0.03, 0.004, 24)).translate(big.at[0], 0.05, big.at[2] + big.w / 2 + 0.13));

    // --- Bascule -------------------------------------------------------------------------------
    const [su, sy, sv] = m.seesaw.at;
    for (const s of [-1, 1]) {
      const g = new THREE.Shape();
      g.moveTo(-0.14, 0);
      g.lineTo(0.14, 0);
      g.lineTo(0.03, sy + 0.02);
      g.absarc(0, sy, 0.034, 0.5, Math.PI - 0.5, false);
      g.lineTo(-0.14, 0);
      fix(M.paint, new THREE.ExtrudeGeometry(g, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 18 }).translate(su, 0.002, sv + s * 0.155 - 0.007));
      fix(M.brass, toZ(cylinder(0.022, 0.02, 0.003, 20)).translate(su, sy, sv + s * 0.177));
      // Butées de caoutchouc, sous les deux bouts.
      for (const k of [-1, 1]) fix(M.iron, cylinder(0.022, 0.07, 0.006, 18).translate(su + k * 0.42, 0.035, sv + s * 0.085));
    }
    fix(M.steel, toZ(cylinder(0.011, 0.36, 0.002, 16)).translate(su, sy, sv));
    const plank = new THREE.Group();
    plank.position.set(su, sy, sv);
    root.add(plank);
    moving(rbox(2 * o.plank, 0.036, 0.25, 0.008), mat.wood(0x8a5a2e), plank);
    for (const k of [-1, 1]) moving(rbox(0.05, 0.042, 0.256, 0.006).translate(k * (o.plank - 0.026), 0, 0), brass, plank);
    moving(new THREE.TorusGeometry(0.045, 0.005, 8, 32).rotateX(Math.PI / 2).translate(o.plank - 0.06, 0.021, 0), steel, plank);
    // Rechargement : la bille remonte par un tube de verre et roule jusqu'au creux.
    const tubes = [sweepGeometry(m.reload.filter((p) => p[2] > sv + 0.17), o.ball + 0.012, 20)];
    const [cx, , cz] = m.reload[0];
    fix(M.brass, turn([[o.ball + 0.013, 0], [o.ball + 0.05, 0], [o.ball + 0.05, 0.01], [o.ball + 0.02, 0.018], [o.ball + 0.02, 0.05], [o.ball + 0.013, 0.05]], { segments: 32 }).translate(cx, 0, cz));

    // --- Anneau au sommet du vol -----------------------------------------------------------------
    const [ru, ry, rv] = m.ring.at;
    fix(M.brass, new THREE.TorusGeometry(o.ringR, 0.013, 12, 56).rotateY(Math.PI / 2).translate(ru, ry, rv));
    fix(M.iron, rod([ru, 0.01, rv], [ru, ry - o.ringR - 0.008, rv], 0.014, 14));
    foot(ru, rv, 0.12);
    const halo = this.shared.ring(W.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(ru, ry, rv)), o.ringR - 0.02);

    // --- Gong, sur un axe entre deux montants ------------------------------------------------------
    const [gu, gy, gv] = m.gong.at;
    const G = o.gongR;
    for (const s of [-1, 1]) {
      fix(M.paint, rod([gu + 0.02, 0.01, gv + s * (G + 0.1)], [gu + 0.02, gy + 0.05, gv + s * (G + 0.1)], 0.02, 16));
      fix(M.paint, rod([gu + 0.36, 0.01, gv + s * (G + 0.1)], [gu + 0.03, gy * 0.62, gv + s * (G + 0.1)], 0.013, 12));
      foot(gu + 0.02, gv + s * (G + 0.1), 0.07);
      foot(gu + 0.36, gv + s * (G + 0.1), 0.05);
      fix(M.brass, new THREE.SphereGeometry(0.032, 20, 14).translate(gu + 0.02, gy + 0.07, gv + s * (G + 0.1)));
      fix(M.steel, rod([gu, gy, gv + s * (G - 0.01)], [gu, gy, gv + s * (G + 0.1)], 0.009, 12));
    }
    fix(M.iron, rod([gu + 0.02, 0.14, gv - G - 0.1], [gu + 0.02, 0.14, gv + G + 0.1], 0.013, 12));
    const gong = new THREE.Group();
    gong.position.set(gu, gy, gv);
    root.add(gong);
    const bronze = mat.brass().clone();
    bronze.emissive = new THREE.Color(0xff9a3c);
    bronze.emissiveIntensity = 0;
    // Profil : dôme central, plateau martelé, bord rabattu ; axe = normale, du côté de la bille.
    moving(turn([[0, 0.012], [0.09, 0.008], [0.11, -0.002], [G - 0.05, -0.004], [G - 0.012, -0.012], [G, -0.03], [G, -0.075], [G - 0.012, -0.075], [G - 0.014, -0.03], [G - 0.05, -0.016], [0.11, -0.014], [0.09, -0.004], [0, 0]], { segments: 72, smooth: 40 }), bronze, gong);

    // --- Entonnoir -----------------------------------------------------------------------------
    const f = m.funnel;
    const stand = new THREE.Group();
    root.add(stand);
    buildBowl(stand, { at: f.at, y: f.y, lip: f.lip, profile: f.profile, neck: f.neck, side: 1, legs: [Math.PI / 2, -Math.PI / 2, Math.PI] }, { metal: mat.steel(), dark: M.iron, chrome: hue(1) });
    tubes.push(sweepGeometry([[f.at[0], 0.004, f.at[2]], [f.at[0], f.y + f.profile[0][1] - 0.02, f.at[2]]], f.neck, 20));
    fix(M.iron, turn([[f.neck + 0.002, 0], [f.neck + 0.045, 0], [f.neck + 0.045, 0.008], [f.neck + 0.014, 0.018], [f.neck + 0.014, 0.05], [f.neck + 0.002, 0.05]], { segments: 32 }).translate(f.at[0], 0, f.at[2]));
    for (const g of tubes) this.shared.glass.push(g.applyMatrix4(W));
    return { m, root, bob, dominoes, plank, halo, gong, bronze, phi: new Array(n), pool: this.shared.balls(o.ball, 1) };
  }

  update(t) {
    const p = [0, 0, 0];
    const v = [0, 0, 0];
    const colors = this.trackColors;
    for (const { m, bob, dominoes, plank, halo, gong, bronze, phi, pool } of this.items) {
      const s = chainClock(m, t);
      bob.rotation.z = m.pendulum(s);
      m.lean(s, phi);
      m.dominoes.forEach((d, i) => {
        // Pivot sur l'arête avant, au sommet de sa charnière.
        this._m.makeRotationY(-d.yaw).setPosition(d.at[0], 0.014, d.at[2]);
        this._m.multiply(this._r.makeRotationZ(-phi[i]));
        this._m.multiply(this._r.makeTranslation(-d.th / 2, d.h / 2, 0));
        this._m.scale(this._s.set(d.th, d.h, d.w));
        dominoes.setMatrixAt(i, this._m);
        const c = colors[i % Math.max(1, colors.length)];
        // Debout, il est sourd ; il prend sa couleur en tombant.
        if (c) dominoes.setColorAt(i, voicedColor(this._c, c, Math.min(1, Math.abs(phi[i]) * 2.5)));
      });
      dominoes.instanceMatrix.needsUpdate = dominoes.instanceColor.needsUpdate = true;
      const tau = m.tip(s, phi[phi.length - 1]);
      plank.rotation.z = -tau;
      const ring = s >= 0 ? Math.exp(-s * 1.6) : 0;
      gong.rotation.z = Math.PI / 2 - m.gong.tilt - (s >= 0 ? 0.16 * Math.exp(-1.1 * s) * Math.sin(8 * s) : 0);
      bronze.emissiveIntensity = 1.8 * ring;
      const past = s - m.times.launch - m.crest;
      this.shared.lit(halo, this._c.copy(colors[0] ?? WHITE).multiplyScalar(0.12 + (past >= 0 ? 2.4 * Math.exp(-past * 5) : 0)));
      if (m.ball(s, p, v, tau)) pool().add(m.toWorld(p), turned(m, v), colors[1 % Math.max(1, colors.length)] ?? WHITE, 1, null, { id: m.gong.tilt + 0.4, grounded: true, free: 0, glad: 0.9 }, t);
    }
  }
}
