import * as THREE from 'three';
import { launcherPose } from '../models/choreography.js';
import { batteryDeploy } from '../models/passes.js';
import { BallPool } from './ballPool.js';
import { mat } from '../render/materials.js';
import { lathe, roundedBox, rod, V } from './parts.js';
import { BATTERY_MANIFOLD_Y, BATTERY_MANIFOLD_Z } from './airView.js';
import { upperBound } from '../core/util.js';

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
      // Trappe : longue plaque d'acier sombre au ras du plancher, liseré lumineux devant.
      const hatch = new THREE.Group();
      const plate = roundedBox(2 * b.halfW, 0.05, 2 * b.halfD, 0.02, dark);
      plate.position.y = 0.025;
      plate.receiveShadow = true;
      const stripMat = mat.glow(0xffffff, 0);
      const strip = roundedBox(2 * b.halfW - 0.08, 0.012, 0.025, 0.005, stripMat);
      strip.position.set(0, 0.052, b.halfD - 0.04);
      hatch.add(plate, strip);
      // Rampe d'air au pied des tubes (côté marimba), un piquage vers chacun ; la conduite de la
      // cuve d'air de la batterie s'y raccorde (voir airView.js).
      const mw = b.halfW - 0.06;
      const manifold = rod(V(-mw, BATTERY_MANIFOLD_Y, BATTERY_MANIFOLD_Z), V(mw, BATTERY_MANIFOLD_Y, BATTERY_MANIFOLD_Z), 0.035, brass, 12);
      hatch.add(manifold);
      const c0 = Math.cos(b.yaw);
      const s0 = Math.sin(b.yaw);
      for (const tube of tubes) {
        // Position du tube dans le repère de la trappe.
        const dx = tube.pivot[0] - b.center[0];
        const dz = tube.pivot[2] - b.center[1];
        const lx = c0 * dx - s0 * dz;
        const lz = s0 * dx + c0 * dz;
        hatch.add(rod(V(lx, BATTERY_MANIFOLD_Y, BATTERY_MANIFOLD_Z), V(lx, BATTERY_MANIFOLD_Y, lz + tube.ballRadius + 0.035), 0.016, brass, 8));
      }
      for (const x of [-mw, mw]) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), dark);
        cap.position.set(x, BATTERY_MANIFOLD_Y, BATTERY_MANIFOLD_Z);
        hatch.add(cap);
      }
      hatch.position.set(b.center[0], 0, b.center[1]);
      hatch.rotation.y = b.yaw;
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
    const bandGeo = new THREE.TorusGeometry(rs + 0.002, 0.006, 6, 16);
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
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.02, 0.008, 6, 18), ringMat);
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
