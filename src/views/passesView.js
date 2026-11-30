import * as THREE from 'three';
import { launcherPose } from '../models/choreography.js';
import { batteryDeploy, batteryFlash } from '../models/passes.js';
import { lowerBound } from '../core/util.js';
import { BallPool } from './ballPool.js';
import { mat, fx } from '../render/materials.js';
import { lathe, ringOf } from './parts.js';

const UP = new THREE.Vector3(0, 1, 0);
const boltGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.02, 8);

/**
 * Canons de passe (voir passes.js) : un mât derrière l'instrument qui tire, une rotule,
 * un fût qui vise la cible avant chaque tir, recule et tremble après. Le mât est monté
 * sur l'élévateur de son instrument (il sort du sol avec lui) ; les billes volent d'un
 * instrument à l'autre, donc dans le repère de la scène.
 *
 * Batteries du champ (passes.batteries) : une forêt de tubes télescopiques qui sort d'une
 * trappe ronde du plancher quand la batterie va jouer et y rentre après. Un rail lumineux
 * relie la trappe à l'estrade de l'instrument joué ; à chaque tir, une impulsion le parcourt
 * pendant le vol de la bille et arrive avec elle.
 */
export class PassesView {
  constructor(passes, trackColors, lifts, content) {
    this.passes = passes;
    this.trackColors = trackColors;
    const steel = mat.steel();
    const dark = mat.gunmetal();
    const chrome = mat.chrome();
    const gold = mat.gold();
    const bore = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.aim = { options: { aimWindow: passes.options.aimWindow } };
    this.barrels = new Set(); // maillages des fûts (la bille en sort : exclus du contrôle des collisions)
    // Batteries du champ : trappe au sol (fixe), forêt de tubes (qui sort du sol), rail lumineux.
    const brass = mat.brass();
    this.batteries = (passes.batteries ?? []).map((b) => this.makeBattery(b, content, { dark, chrome, brass }));
    const batteryOf = new Map();
    this.batteries.forEach((v) => v.b.launchers.forEach((i) => batteryOf.set(passes.cannons[i], v)));
    // Un mât par canon.
    const mounts = [...new Map(passes.cannons.map((c) => [c.mount, c])).values()];
    this.pools = passes.cannons.map((c) => ({ c, pool: new BallPool(content, c.ballRadius, c.maxBalls, { comet: true }) }));
    this.cannons = mounts.map((c) => {
      const battery = batteryOf.get(c);
      if (battery) {
        // Tube de la forêt : dans le groupe de sa batterie, qui monte et descend d'un bloc.
        const { ledMat } = this.makeFieldTube(c, battery.group, { dark, chrome, brass });
        const { barrel, ringMat, flashMat, flash } = this.makeBarrel(c, battery.group, { steel, gold, bore });
        const [px, py, pz] = c.pivot;
        return { c, barrel, ringMat, flashMat, flash, ledMat, pivot: new THREE.Vector3(px, py, pz), launcher: { shots: c.launches, restDir: c.restDir } };
      }
      // Lanceur du champ hors batterie (cas limite) : posé sur la scène.
      const lift = c.sender === null ? content : lifts[c.sender];
      const [px, py, pz] = c.pivot;
      // Mât : embase boulonnée, colonne effilée, collier lumineux dans la couleur de l'instrument qui tire.
      const mast = lathe(
        [
          [0.2, 0],
          [0.2, 0.05],
          [0.1, 0.12],
          [0.07, py - 0.5],
          [0.055, py - 0.12],
        ],
        20,
        dark,
      );
      mast.position.set(px, c.baseY, pz);
      mast.scale.y = (py - c.baseY) / py;
      const bolts = ringOf(6, 0.16, boltGeo, chrome, 0.06);
      bolts.position.set(px, c.baseY, pz);
      const ledMat = mat.glow(0xffc46b, 0.4);
      const led = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.012, 8, 28), ledMat);
      led.rotation.x = Math.PI / 2;
      led.position.set(px, py - 0.5, pz);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), chrome);
      joint.position.set(px, py, pz);
      joint.castShadow = true;
      lift.add(mast, bolts, led, joint);

      const { barrel, ringMat, flashMat, flash } = this.makeBarrel(c, lift, { steel, gold, bore });
      // Le mât n'est pas une pièce de l'instrument : hors de son encombrement déclaré.
      for (const o of [mast, bolts, led, joint]) o.traverse((x) => (x.userData.pass = true));

      return { c, barrel, ringMat, flashMat, flash, ledMat, pivot: new THREE.Vector3(px, py, pz), launcher: { shots: c.launches, restDir: c.restDir } };
    });
    this._dir = new THREE.Vector3();
    this._m4 = new THREE.Matrix4();
    this._col = new THREE.Color();
    this._h = new THREE.Vector3();
    this._axis = new THREE.Vector3();
    this._q = new THREE.Quaternion();
  }

  /**
   * Batterie du champ : trappe ronde au ras du plancher (fixe), groupe des tubes (qui sort du
   * sol), rail lumineux vers l'estrade de l'instrument joué et impulsions qui le parcourent.
   */
  makeBattery(b, content, { dark, chrome, brass }) {
    const [cx, cz] = b.center;
    const cannons = b.launchers.map((i) => this.passes.cannons[i]);
    // Trappe : disque d'acier sombre, collerette de laiton autour de chaque tube, boulons au bord.
    const hatch = new THREE.Group();
    const plate = lathe([[0, 0.055], [b.radius - 0.03, 0.055], [b.radius, 0.04], [b.radius + 0.04, 0]], 56, dark);
    plate.receiveShadow = true;
    hatch.add(plate);
    hatch.add(ringOf(Math.max(10, Math.round(b.radius * 14)), b.radius - 0.07, boltGeo, chrome, 0.06));
    const collarGeo = new THREE.TorusGeometry(1, 0.22, 8, 28);
    for (const c of cannons) {
      const r = c.ballRadius + 0.075;
      const collar = new THREE.Mesh(collarGeo, brass);
      collar.scale.set(r, r, r);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(c.pivot[0] - cx, 0.06, c.pivot[2] - cz);
      hatch.add(collar);
    }
    // Liseré lumineux au bord de la trappe, dans la couleur de l'instrument joué.
    const rimMat = mat.glow(0xffffff, 0);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(b.radius - 0.015, 0.012, 6, 64), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.05;
    hatch.add(rim);
    hatch.position.set(cx, 0, cz);
    content.add(hatch);
    hatch.traverse((x) => (x.userData.pass = true));

    // Rail lumineux au sol, du bord de la trappe à l'estrade de l'instrument joué.
    let railMat = null;
    let pulses = null;
    if (b.link) {
      const [[x0, z0], [x1, z1]] = b.link;
      const len = Math.hypot(x1 - x0, z1 - z0);
      const from = Math.min(len, b.radius + 0.06);
      if (len - from > 0.2) {
        const ux = (x1 - x0) / len;
        const uz = (z1 - z0) / len;
        railMat = mat.glow(0xffffff, 0);
        // Ruban à plat : le plan (longueur selon x) couché au sol, puis tourné vers l'estrade.
        const geo = new THREE.PlaneGeometry(len - from, 0.045);
        geo.rotateX(-Math.PI / 2);
        geo.rotateY(Math.atan2(-uz, ux));
        const rail = fx(new THREE.Mesh(geo, railMat));
        const mid = (from + len) / 2;
        rail.position.set(x0 + ux * mid, 0.007, z0 + uz * mid);
        content.add(rail);
        // Impulsions : une par bille en vol, du bord de la trappe à l'estrade.
        const shots = cannons
          .flatMap((c) => c.shots.map((s) => ({ launch: s.time - s.station.flightIn, time: s.time, track: s.track })))
          .sort((p, q) => p.launch - q.launch);
        const most = Math.min(64, Math.max(1, cannons.reduce((a, c) => a + (c.maxBalls ?? 1), 0)));
        const mesh = fx(new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 10, 6), mat.light(0xffffff), most));
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3);
        mesh.frustumCulled = false;
        mesh.count = 0;
        content.add(mesh);
        pulses = { mesh, shots, from: [x0 + ux * from, z0 + uz * from], to: [x1, z1], longest: Math.max(0, ...shots.map((p) => p.time - p.launch)) };
      }
    }
    // Les tubes : leur groupe s'enfonce sous le plancher quand la batterie est rentrée.
    const group = new THREE.Group();
    content.add(group);
    const sink = Math.max(...cannons.map((c) => c.pivot[1] + c.barrel)) + 0.3;
    return { b, group, sink, rimMat, railMat, pulses };
  }

  /** Tube télescopique d'un lanceur du champ : du plancher à la rotule, bagues de laiton, rotule, voyant. */
  makeFieldTube(c, group, { dark, chrome, brass }) {
    const [px, py, pz] = c.pivot;
    const r = c.ballRadius + 0.045;
    // Deux éléments : le fourreau (plus large, en bas) et la tige qui en sort, jusqu'à la rotule.
    const split = Math.max(0.35, py * 0.45);
    const tube = lathe(
      [
        [0, -0.1],
        [r + 0.025, -0.1],
        [r + 0.025, split - 0.04],
        [r + 0.04, split - 0.02],
        [r + 0.04, split],
        [r, split + 0.01],
        [r, py - 0.12],
        [r + 0.02, py - 0.1],
        [r + 0.02, py - 0.07],
        [0, py - 0.07],
      ],
      20,
      dark,
    );
    tube.position.set(px, 0, pz);
    tube.castShadow = true;
    group.add(tube);
    // Bagues de laiton régulières sur la tige.
    const bandGeo = new THREE.TorusGeometry(r + 0.004, 0.009, 6, 20);
    for (let y = split + 0.25; y < py - 0.25; y += 0.32) {
      const band = new THREE.Mesh(bandGeo, brass);
      band.rotation.x = Math.PI / 2;
      band.position.set(px, y, pz);
      group.add(band);
    }
    const joint = new THREE.Mesh(new THREE.SphereGeometry(r + 0.03, 20, 12), chrome);
    joint.position.set(px, py, pz);
    joint.castShadow = true;
    group.add(joint);
    // Voyant au sommet du fourreau : couleur de l'instrument joué, il s'allume au tir.
    const ledMat = mat.glow(0xffc46b, 0.4);
    const led = new THREE.Mesh(new THREE.TorusGeometry(r + 0.03, 0.011, 6, 24), ledMat);
    led.rotation.x = Math.PI / 2;
    led.position.set(px, split - 0.06, pz);
    group.add(led);
    group.traverse((x) => (x.userData.pass = true));
    return { ledMat };
  }

  /** Fût du canon (il vise, recule, tremble) : sur la rotule `c.pivot`, monté sur l'élévateur `lift` (ou la scène). */
  makeBarrel(c, lift, { steel, gold, bore }) {
    const [px, py, pz] = c.pivot;
    const L = c.barrel;
    const r = c.ballRadius + 0.02;
    const barrel = new THREE.Group();
    const tube = lathe(
      [
        [0, -0.14],
        [r + 0.035, -0.14],
        [r + 0.05, -0.1],
        [r + 0.05, 0.02],
        [r + 0.03, 0.06],
        [r + 0.022, L - 0.14],
        [r + 0.04, L - 0.12],
        [r + 0.04, L - 0.015],
        [r + 0.028, L],
        [r, L],
        [r, L - 0.4],
      ],
      24,
      steel,
    );
    const band = new THREE.Mesh(new THREE.TorusGeometry(r + 0.034, 0.012, 8, 24), gold);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.2;
    const ringMat = mat.glow(0xffffff, 0);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.03, 0.014, 8, 24), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = L - 0.07;
    const hole = new THREE.Mesh(new THREE.CircleGeometry(r, 16), bore);
    hole.rotation.x = -Math.PI / 2;
    hole.position.y = L - 0.39;
    const flashMat = mat.light(0x000000);
    const flash = fx(new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), flashMat));
    flash.position.y = L + 0.04;
    barrel.add(tube, band, ring, hole, flash);
    barrel.position.set(px, py, pz);
    barrel.traverse((o) => this.barrels.add(o));
    lift.add(barrel);
    barrel.traverse((x) => (x.userData.pass = true));
    return { barrel, ringMat, flashMat, flash };
  }

  update(t) {
    for (const { c, pool } of this.pools) pool.drawStations(t, c.shots, c, this.trackColors);
    for (const v of this.batteries) {
      const up = batteryDeploy(v.b, t, this.passes.options);
      const flash = batteryFlash(v.b, t);
      v.group.position.y = -(1 - up) * v.sink;
      v.group.visible = up > 0.001;
      const color = this.trackColors[v.b.track] ?? this.trackColors[0];
      v.rimMat.emissive.copy(color);
      v.rimMat.emissiveIntensity = up * (0.8 + 3 * flash);
      if (v.railMat) {
        v.railMat.emissive.copy(color);
        v.railMat.emissiveIntensity = up * (0.35 + 1.2 * flash);
      }
      if (v.pulses) {
        // Une impulsion par bille en vol : elle quitte la trappe au tir et touche l'estrade à la frappe.
        const p = v.pulses;
        const mesh = p.mesh;
        let n = 0;
        for (let i = lowerBound(p.shots, t - p.longest, (s) => s.launch); i < p.shots.length && p.shots[i].launch <= t; i++) {
          const s = p.shots[i];
          if (t >= s.time || n >= mesh.instanceMatrix.count) continue;
          const f = (t - s.launch) / (s.time - s.launch);
          this._m4.makeScale(1, 0.25, 1).setPosition(p.from[0] + (p.to[0] - p.from[0]) * f, 0.012, p.from[1] + (p.to[1] - p.from[1]) * f);
          mesh.setMatrixAt(n, this._m4);
          mesh.setColorAt(n, this._col.copy(this.trackColors[s.track] ?? color).multiplyScalar(1.5));
          n++;
        }
        mesh.count = n;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }

    for (const v of this.cannons) {
      const c = v.c;
      const { dir, recoil, shake } = launcherPose(this.aim, v.launcher, t);
      this._dir.set(dir[0], dir[1], dir[2]);
      v.barrel.quaternion.setFromUnitVectors(UP, this._dir);
      // Tremblement après le tir : petite rotation autour de l'axe horizontal du fût.
      this._h.set(this._dir.x, 0, this._dir.z);
      if (this._h.lengthSq() < 1e-8) this._h.set(1, 0, 0);
      this._h.normalize();
      this._axis.set(-this._h.z, 0, this._h.x);
      v.barrel.quaternion.premultiply(this._q.setFromAxisAngle(this._axis, shake));
      v.barrel.position.copy(v.pivot).addScaledVector(this._dir, -0.12 * recoil);
      v.ringMat.emissiveIntensity = 0.25 + 5 * recoil;
      v.flash.visible = recoil > 0.02;
      v.flashMat.color.setRGB(1, 0.8, 0.5).multiplyScalar(0.9 * recoil * recoil);
      v.flash.scale.setScalar(0.5 + recoil);
      v.ledMat.emissive.copy(this.trackColors[c.track] ?? this.trackColors[0]);
      v.ledMat.emissiveIntensity = 0.4 + 4 * recoil;
    }
  }
}
