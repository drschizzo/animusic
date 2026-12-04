import * as THREE from 'three';
import { launcherPose } from '../models/choreography.js';
import { BallPool } from './ballPool.js';
import { mat } from '../render/materials.js';
import { lathe, roundedBox, rod, V } from './parts.js';
import { batteryDeploy, TUBE_MANIFOLD_Y, SHEAF_HUB } from '../models/passes.js';
import { fillet } from '../models/ballistics.js';
import { sweepGeometry } from './trunksView.js';
import { upperBound } from '../core/util.js';
import { softCylinder, softTorus } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Batteries (voir passes.js) : devant chaque rang du fond, des gerbes de tubes, un tube par
 * cible de l'instrument, chacun pointé une fois pour toutes sur sa cible : un mât planté dans
 * une trappe du plancher, un nœud, et une tige courbe par tube jusqu'à sa rotule. Les sommets
 * descendent du grave à l'aigu, comme les tuyaux d'un orgue. La
 * batterie sort du sol avec son instrument. À chaque tir, le fût recule et sa bague s'allume
 * dans la couleur de l'instrument ; la bille vole dans le repère de la scène.
 */
export class PassesView {
  constructor(passes, trackColors, lifts, content) {
    this.passes = passes;
    this.trackColors = trackColors;
    const dark = mat.gunmetal();
    const steel = mat.steel();
    const chrome = mat.chrome();
    const brass = mat.brass();
    const bore = mat.bore();
    this.aim = { options: { aimWindow: passes.options.aimWindow } };
    this._dir = new THREE.Vector3();
    this.barrels = new Set(); // maillages des fûts (la bille en sort : exclus du contrôle des collisions)
    this.pools = passes.cannons.map((c) => ({ c, pool: new BallPool(content, c.ballRadius, c.maxBalls, { comet: true }) }));
    this.batteries = passes.batteries.map((b) => {
      const tubes = b.launchers.map((i) => passes.cannons[i]);
      // Au pied de chaque tube, une platine ronde boulonnée au plancher, cerclée d'un liseré à la
      // couleur de l'instrument joué ; la rampe d'air serpente de l'une à l'autre, côté marimba,
      // avec un piquage vers chaque tube (la conduite de la cuve d'air s'y raccorde, voir airView.js).
      const hatch = new THREE.Group();
      const stripMat = mat.glow(0xffffff, 0);
      const plateGeo = new THREE.CylinderGeometry(1, 1.06, 1, 28); // géométrie unité mise à l'échelle : un congé y serait déformé
      const rimGeo = softTorus(1, 0.06, 6, 28);
      const yawQ = new THREE.Quaternion().setFromAxisAngle(UP, b.yaw);
      const local = (x, z) => new THREE.Vector3(x, 0, z).applyQuaternion(yawQ);
      const sheaves = b.sheaves ?? tubes.map((c, i) => ({ foot: [c.pivot[0], c.pivot[2]], launchers: [b.launchers[i]], stems: null }));
      for (const sh of sheaves) {
        const r = SHEAF_HUB.radius + 0.06;
        const plate = new THREE.Mesh(plateGeo, dark);
        plate.scale.set(r, 0.05, r);
        plate.position.set(sh.foot[0], 0.025, sh.foot[1]);
        plate.receiveShadow = true;
        const rim = new THREE.Mesh(rimGeo, stripMat);
        rim.scale.set(r - 0.01, r - 0.01, r - 0.01);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(sh.foot[0], 0.052, sh.foot[1]);
        hatch.add(plate, rim);
      }
      const M = (b.manifold ?? []).map(([x, z]) => new THREE.Vector3(x, TUBE_MANIFOLD_Y, z));
      if (M.length >= 2) {
        const pts = fillet(M.map((p) => p.toArray()), 0.08);
        hatch.add(new THREE.Mesh(sweepGeometry(pts, 0.035, 12), brass));
      }
      M.forEach((p, i) => {
        const sh = sheaves[i];
        // Piquage : de la rampe au pied du mât.
        const foot = new THREE.Vector3(sh.foot[0], TUBE_MANIFOLD_Y, sh.foot[1]).addScaledVector(local(0, 1), SHEAF_HUB.mast + 0.01);
        hatch.add(rod(p, foot, 0.016, brass, 8));
      });
      for (const p of [M[0], M[M.length - 1]].filter(Boolean)) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), dark);
        cap.position.copy(p);
        hatch.add(cap);
      }
      content.add(hatch);
      // Les tubes : leur groupe s'enfonce sous le plancher quand l'instrument n'est pas en scène.
      const group = new THREE.Group();
      content.add(group);
      const sink = Math.max(...tubes.map((c) => c.pivot[1] + c.barrel)) + 0.3;
      const kit = { dark, steel, chrome, brass, bore };
      for (const sh of sheaves) if (sh.stems) this.makeSheaf(sh, group, kit, stripMat);
      const views = tubes.map((c, i) => this.makeTube(c, group, kit, !sheaves.some((sh) => sh.stems && sh.launchers.includes(b.launchers[i]))));
      return { b, hatch, group, sink, stripMat, tubes: views };
    });
  }

  /**
   * Une gerbe : mât planté dans sa platine (bagues de laiton à pas irrégulier), nœud en tambour
   * cerclé d'un liseré à la couleur de l'instrument, et de son dessus une tige courbe par tube,
   * qui s'écarte puis se redresse sous sa rotule.
   */
  makeSheaf(sh, group, { dark, brass, chrome }, stripMat) {
    const [fx, fz] = sh.foot;
    const R = SHEAF_HUB.mast;
    const top = sh.hubY;
    const mast = lathe(
      [
        [0, -0.1],
        [R + 0.03, -0.1],
        [R + 0.03, 0.1],
        [R, 0.14],
        [R, top - 0.04],
        [R + 0.02, top],
        [0, top],
      ],
      18,
      dark,
    );
    mast.position.set(fx, 0, fz);
    mast.castShadow = true;
    group.add(mast);
    const bandGeo = softTorus(R + 0.003, 0.008, 6, 18);
    for (let y = 0.28 + 0.07 * ((fx * 7.3 + fz * 3.1) % 1 + 1), k = 0; y < top - 0.12; y += 0.2 + 0.09 * (k++ % 3)) {
      const band = new THREE.Mesh(bandGeo, brass);
      band.rotation.x = Math.PI / 2;
      band.position.set(fx, y, fz);
      group.add(band);
    }
    const { radius: Rh, height: Hh } = SHEAF_HUB;
    const hub = lathe(
      [
        [0, 0],
        [Rh - 0.03, 0],
        [Rh, 0.03],
        [Rh, Hh - 0.03],
        [Rh - 0.03, Hh],
        [0, Hh],
      ],
      28,
      brass,
    );
    hub.position.set(fx, top, fz);
    hub.castShadow = true;
    group.add(hub);
    const glow = new THREE.Mesh(softTorus(Rh + 0.004, 0.01, 6, 28), stripMat);
    glow.rotation.x = Math.PI / 2;
    glow.position.set(fx, top + Hh / 2, fz);
    group.add(glow);
    const collarGeo = softTorus(SHEAF_HUB.stem + 0.006, 0.01, 6, 14);
    for (const pts of sh.stems) {
      const stem = new THREE.Mesh(sweepGeometry(pts, SHEAF_HUB.stem, 12), dark);
      stem.castShadow = true;
      group.add(stem);
      // Collerette de départ, sur le nœud, et bague sous la rotule.
      for (const [p, q] of [[pts[0], pts[1]], [pts[pts.length - 3], pts[pts.length - 1]]]) {
        const collar = new THREE.Mesh(collarGeo, chrome);
        collar.position.set(...p);
        collar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize());
        group.add(collar);
      }
    }
  }

  /** Un tube : tige de la trappe à la rotule (bagues de laiton) s'il n'est pas sur une gerbe, rotule, fût fin pointé sur sa cible. */
  makeTube(c, group, { dark, steel, chrome, brass, bore }, standing = true) {
    const [px, py, pz] = c.pivot;
    const rb = c.ballRadius;
    const rs = standing ? rb + 0.02 : SHEAF_HUB.stem + 0.012; // tige
    if (standing) this.makeStem(c, group, { dark, brass }, rs);
    const joint = new THREE.Mesh(new THREE.SphereGeometry(rs + 0.012, 16, 10), chrome);
    joint.position.set(px, py, pz);
    group.add(joint);
    return this.makeBarrel(c, group, { steel, bore });
  }

  makeStem(c, group, { dark, brass }, rs) {
    const [px, py, pz] = c.pivot;
    const stem = lathe(
      [
        [0, -0.1],
        [rs + 0.012, -0.1],
        [rs + 0.012, 0.12],
        [rs, 0.14],
        [rs, py - 0.09],
        [rs + 0.01, py - 0.07],
        [0, py - 0.07],
      ],
      16,
      dark,
    );
    stem.position.set(px, 0, pz);
    stem.castShadow = true;
    group.add(stem);
    const bandGeo = softTorus(rs + 0.002, 0.006, 6, 16);
    for (let y = 0.4; y < py - 0.2; y += 0.35) {
      const band = new THREE.Mesh(bandGeo, brass);
      band.rotation.x = Math.PI / 2;
      band.position.set(px, y, pz);
      group.add(band);
    }
  }

  makeBarrel(c, group, { steel, bore }) {
    const [px, py, pz] = c.pivot;
    const rb = c.ballRadius;
    // Fût : la bille y naît, cachée, et sort par la bouche.
    const L = c.barrel;
    const r = rb + 0.012;
    const barrel = new THREE.Group();
    const tube = lathe(
      [
        [0, -0.06],
        [r + 0.02, -0.06],
        [r + 0.02, 0.03],
        [r + 0.012, 0.06],
        [r + 0.012, L - 0.06],
        [r + 0.02, L - 0.05],
        [r + 0.02, L],
        [r, L],
        [r, L - 0.25],
      ],
      18,
      steel,
    );
    const hole = new THREE.Mesh(new THREE.CircleGeometry(r, 14), bore);
    hole.rotation.x = -Math.PI / 2;
    hole.position.y = L - 0.25;
    const ringMat = mat.glow(0xffffff, 0);
    const ring = new THREE.Mesh(softTorus(r + 0.02, 0.008, 6, 18), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = L - 0.03;
    barrel.add(tube, hole, ring);
    barrel.position.set(px, py, pz);
    barrel.quaternion.setFromUnitVectors(UP, this._dir.set(...c.restDir));
    barrel.traverse((o) => this.barrels.add(o));
    group.add(barrel);
    return { c, barrel, ringMat, pivot: new THREE.Vector3(px, py, pz), launcher: { shots: c.launches, restDir: c.restDir } };
  }

  update(t) {
    for (const { c, pool } of this.pools) pool.drawStations(t, c.shots, c, this.trackColors);
    for (const v of this.batteries) {
      const up = batteryDeploy(v.b, t);
      v.group.visible = up > 0.001;
      v.group.position.y = -(1 - up) * v.sink;
      const color = this.trackColors[v.b.track] ?? this.trackColors[0];
      let busy = 0;
      if (v.group.visible)
        for (const tv of v.tubes) {
          const { dir, recoil } = launcherPose(this.aim, tv.launcher, t);
          this._dir.set(dir[0], dir[1], dir[2]);
          tv.barrel.quaternion.setFromUnitVectors(UP, this._dir);
          tv.barrel.position.copy(tv.pivot).addScaledVector(this._dir, -0.08 * recoil);
          tv.ringMat.emissive.copy(color);
          tv.ringMat.emissiveIntensity = 0.15 + 5 * recoil;
          busy = Math.max(busy, recoil);
        }
      // Liseré de la trappe : veilleuse tant que la batterie est dressée, plus vif quand elle tire.
      const k = upperBound(v.b.launchTimes ?? [], t) - 1;
      const recent = k >= 0 ? Math.exp(-(t - v.b.launchTimes[k]) * 3) : 0;
      v.stripMat.emissive.copy(color);
      v.stripMat.emissiveIntensity = up * (0.4 + 1.6 * Math.max(busy, recent));
    }
  }
}
