import * as THREE from 'three';
import { launcherPose } from '../models/choreography.js';
import { BallPool } from './ballPool.js';
import { mat } from '../render/materials.js';
import { lathe, roundedBox, rod, V } from './parts.js';
import { batteryDeploy, TUBE_MANIFOLD_Y } from '../models/passes.js';
import { fillet } from '../models/ballistics.js';
import { sweepGeometry } from './trunksView.js';
import { upperBound } from '../core/util.js';
import { softCylinder, softTorus } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Batteries (voir passes.js) : devant chaque rang du fond, une ligne de tubes plantés dans
 * une trappe du plancher, un par cible de l'instrument, chacun pointé une fois pour toutes
 * sur sa cible. Les sommets descendent du grave à l'aigu, comme les tuyaux d'un orgue. La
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
    const bore = new THREE.MeshBasicMaterial({ color: 0x000000 });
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
      for (const tube of tubes) {
        const r = tube.ballRadius + 0.13;
        const plate = new THREE.Mesh(plateGeo, dark);
        plate.scale.set(r, 0.05, r);
        plate.position.set(tube.pivot[0], 0.025, tube.pivot[2]);
        plate.receiveShadow = true;
        const rim = new THREE.Mesh(rimGeo, stripMat);
        rim.scale.set(r - 0.01, r - 0.01, r - 0.01);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(tube.pivot[0], 0.052, tube.pivot[2]);
        hatch.add(plate, rim);
      }
      const M = (b.manifold ?? []).map(([x, z]) => new THREE.Vector3(x, TUBE_MANIFOLD_Y, z));
      if (M.length >= 2) {
        const pts = fillet(M.map((p) => p.toArray()), 0.08);
        hatch.add(new THREE.Mesh(sweepGeometry(pts, 0.035, 12), brass));
      }
      M.forEach((p, i) => {
        const tube = tubes[i];
        // Piquage : de la rampe au pied du tube.
        const foot = new THREE.Vector3(tube.pivot[0], TUBE_MANIFOLD_Y, tube.pivot[2]).addScaledVector(local(0, 1), tube.ballRadius + 0.035);
        hatch.add(rod(p, foot, 0.016, brass, 8));
      });
      for (const p of [M[0], M[M.length - 1]].filter(Boolean)) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), dark);
        cap.position.copy(p);
        hatch.add(cap);
      }
      content.add(hatch);
      hatch.traverse((x) => (x.userData.pass = true));
      // Les tubes : leur groupe s'enfonce sous le plancher quand l'instrument n'est pas en scène.
      const group = new THREE.Group();
      content.add(group);
      const sink = Math.max(...tubes.map((c) => c.pivot[1] + c.barrel)) + 0.3;
      const views = tubes.map((c) => this.makeTube(c, group, { dark, steel, chrome, brass, bore }));
      return { b, group, sink, stripMat, tubes: views };
    });
  }

  /** Un tube : tige de la trappe à la rotule (bagues de laiton), rotule, fût fin pointé sur sa cible. */
  makeTube(c, group, { dark, steel, chrome, brass, bore }) {
    const [px, py, pz] = c.pivot;
    const rb = c.ballRadius;
    const rs = rb + 0.02; // tige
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
    const joint = new THREE.Mesh(new THREE.SphereGeometry(rs + 0.012, 16, 10), chrome);
    joint.position.set(px, py, pz);
    group.add(joint);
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
    group.traverse((x) => (x.userData.pass = true));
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
