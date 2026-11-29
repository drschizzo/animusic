import * as THREE from 'three';
import { launcherPose } from '../models/choreography.js';
import { BallPool } from './ballPool.js';
import { mat, fx } from '../render/materials.js';
import { lathe, ringOf, rod, V } from './parts.js';
import { lowerBound } from '../core/util.js';
import { Kit } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);
const AMBER = new THREE.Color(1, 0.77, 0.42);
const boltGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.02, 8);

/**
 * Canons de passe (voir passes.js) : un mât derrière l'instrument qui tire, une rotule,
 * un fût qui vise la cible avant chaque tir, recule et tremble après. Le mât est monté
 * sur l'élévateur de son instrument (il sort du sol avec lui) ; les billes volent d'un
 * instrument à l'autre, donc dans le repère de la scène.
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
    // Un mât par canon : celui de la tourelle du marimba sert plusieurs instruments.
    const mounts = [...new Map(passes.cannons.map((c) => [c.mount, c])).values()];
    this.pools = passes.cannons.map((c) => ({ c, pool: new BallPool(content, c.ballRadius, c.maxBalls, { comet: true }) }));
    this.cannons = mounts.map((c) => {
      const lift = lifts[c.sender];
      const [px, py, pz] = c.pivot;
      // Canon central : une colonne de verre où montent ses billes, le repère de toute la machine.
      if (c.mount === 'hub') return this.hubColumn(c, lift, content, { steel, dark, chrome, gold, bore });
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
    this._h = new THREE.Vector3();
    this._axis = new THREE.Vector3();
    this._q = new THREE.Quaternion();
  }

  /** Fût du canon (il vise, recule, tremble) : sur la rotule `c.pivot`, monté sur l'élévateur `lift`. */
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

  /**
   * Canon central, sur la tourelle du marimba : une haute colonne de verre dans une cage
   * d'acier, où chaque bille monte avant d'entrer dans la rotule, puis le fût la lance d'un
   * bout à l'autre de la scène. Le seul élément haut au centre de la machine : on le voit
   * de partout, et le rythme des passes se lit d'avance dans la colonne.
   */
  hubColumn(c, lift, content, { steel, dark, chrome, gold, bore }) {
    const [px, py, pz] = c.pivot;
    const hub = this.passes.cannons.filter((k) => k.mount === 'hub');
    const maxR = Math.max(...hub.map((k) => k.ballRadius));
    const rin = maxR + 0.014; // âme du tube de verre
    const y0 = c.baseY + 0.26; // bas du tube : les billes y entrent
    const y1 = py - 0.2; // bas de la tête : elles en sortent dans la rotule
    // Pièces fixes fusionnées par matière (un appel de rendu par matière, pas par pièce).
    const kit = new Kit();
    const put = (mesh) => {
      mesh.updateMatrix();
      kit.add(mesh.material, mesh.geometry, mesh.matrix);
    };
    // Embase large, boulonnée sur le plateau de la tourelle.
    const base = lathe([[0.36, 0], [0.36, 0.06], [0.28, 0.12], [0.26, 0.16], [rin + 0.03, 0.16]], 32, dark);
    base.position.set(px, c.baseY, pz);
    put(base);
    const bolts = ringOf(8, 0.31, boltGeo, chrome, 0.06);
    bolts.position.set(px, c.baseY, pz);
    // Tube de verre au centre d'un pylône à treillis : quatre montants, des colliers tous les
    // 80 cm environ (une couronne dorée et un anneau lumineux, qui s'allume quand une bille
    // le traverse), des rayons qui tiennent le tube et une diagonale par face et par travée.
    const glass = fx(new THREE.Mesh(new THREE.CylinderGeometry(rin + 0.006, rin + 0.006, y1 - y0, 28, 1, true), mat.glass()));
    glass.position.set(px, (y0 + y1) / 2, pz);
    const cageR = 0.2;
    const corner = (i, y, r = cageR) => {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      return V(px + Math.cos(a) * r, y, pz + Math.sin(a) * r);
    };
    const n = Math.max(2, Math.round((y1 - y0) / 0.8));
    const levels = Array.from({ length: n + 1 }, (_, i) => y0 + ((y1 - y0) * i) / n);
    for (let i = 0; i < 4; i++) put(rod(corner(i, y0 - 0.1), corner(i, y1), 0.018, steel, 8));
    for (let j = 0; j < n; j++)
      for (let i = 0; i < 4; i++) {
        const [a, b] = j % 2 ? [i, (i + 1) % 4] : [(i + 1) % 4, i];
        put(rod(corner(a, levels[j]), corner(b, levels[j + 1]), 0.008, steel, 6));
      }
    for (const y of levels) for (let i = 0; i < 4; i++) put(rod(corner(i, y, rin + 0.008), corner(i, y), 0.007, steel, 6));
    for (const y of levels) {
      const collar = new THREE.Mesh(new THREE.TorusGeometry(cageR, 0.024, 8, 40), gold);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(px, y, pz);
      put(collar);
    }
    // Anneaux lumineux : un seul maillage, une couleur par anneau (voir update).
    const rings = fx(new THREE.InstancedMesh(new THREE.TorusGeometry(cageR - 0.03, 0.011, 8, 40), mat.light(0xffffff), levels.length));
    rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(levels.length * 3), 3);
    const ringMatrix = new THREE.Matrix4();
    levels.forEach((y, i) => rings.setMatrixAt(i, ringMatrix.makeRotationX(Math.PI / 2).setPosition(px, y + 0.03, pz)));
    this.liftRings = rings;
    this.liftLights = levels.map((y) => ({ y, color: new THREE.Color() }));
    // Tête : elle porte la rotule.
    const head = lathe([[cageR + 0.03, 0], [cageR + 0.03, 0.05], [0.1, 0.13], [0.06, 0.2]], 28, dark);
    head.position.set(px, y1, pz);
    put(head);
    const ledMat = mat.glow(0xffc46b, 0.4);
    const led = new THREE.Mesh(new THREE.TorusGeometry(cageR + 0.035, 0.014, 8, 40), ledMat);
    led.rotation.x = Math.PI / 2;
    led.position.set(px, y1 + 0.025, pz);
    const joint = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), chrome);
    joint.position.set(px, py, pz);
    joint.castShadow = true;
    const frame = new THREE.Group();
    kit.build(frame, 'pylône central');
    const parts = [frame, bolts, glass, rings, led, joint];
    lift.add(...parts);
    for (const o of parts) o.traverse((x) => (x.userData.pass = true));

    // Montée des billes : chacune parcourt la colonne à vitesse constante et entre dans la
    // rotule à l'instant où elle apparaît dans le fût (voir stationBall).
    const speed = this.passes.options.liftSpeed;
    const rise = (y1 - y0 - 2 * maxR) / speed;
    this.liftBalls = hub
      .flatMap((k) => k.shots.map((s) => ({ end: s.time - s.station.before, track: s.track, scale: k.ballRadius / maxR })))
      .sort((a, b) => a.end - b.end);
    this.liftSpan = { rise, y0: y0 + maxR, y1: y1 - maxR, x: px, z: pz, speed };
    this.liftPool = new BallPool(content, maxR, Math.ceil(rise / this.passes.options.cannonGap) + 2);

    const { barrel, ringMat, flashMat, flash } = this.makeBarrel(c, lift, { steel, gold, bore });
    return { c, barrel, ringMat, flashMat, flash, ledMat, pivot: new THREE.Vector3(px, py, pz), launcher: { shots: c.launches, restDir: c.restDir } };
  }

  update(t) {
    for (const { c, pool } of this.pools) pool.drawStations(t, c.shots, c, this.trackColors);
    if (this.liftPool) {
      const { rise, y0, y1, x, z, speed } = this.liftSpan;
      const balls = this.liftBalls;
      const pool = this.liftPool;
      pool.begin();
      const p = [x, 0, z];
      const v = [0, speed, 0];
      for (const l of this.liftLights) l.color.setRGB(0, 0, 0);
      for (let i = lowerBound(balls, t, (b) => b.end); i < balls.length && balls[i].end - rise <= t; i++) {
        const b = balls[i];
        p[1] = y1 - (b.end - t) * speed;
        if (p[1] < y0) continue;
        const color = this.trackColors[b.track] ?? this.trackColors[0];
        pool.add(p, v, color, b.scale);
        // Les anneaux s'allument au passage de la bille, dans sa couleur : une montée de lumière
        // le long du pylône annonce chaque passe.
        for (const l of this.liftLights) {
          const d = (p[1] - l.y) / 0.22;
          if (d * d >= 9) continue;
          const w = Math.exp(-d * d);
          l.color.r += color.r * w;
          l.color.g += color.g * w;
          l.color.b += color.b * w;
        }
      }
      pool.end();
      this.liftLights.forEach((l, i) => {
        const k = Math.min(1, Math.max(l.color.r, l.color.g, l.color.b));
        if (k > 0) l.color.multiplyScalar(1 / Math.max(l.color.r, l.color.g, l.color.b));
        // Veilleuse ambrée au repos, couleur de la bille et pleine lumière à son passage.
        l.color.lerpColors(AMBER, l.color, k).multiplyScalar(0.25 + 3 * k);
        this.liftRings.setColorAt(i, l.color);
      });
      this.liftRings.instanceColor.needsUpdate = true;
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
