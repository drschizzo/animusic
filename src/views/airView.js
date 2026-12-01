import * as THREE from 'three';
import { mat, fx } from '../render/materials.js';
import { fillet } from '../models/ballistics.js';
import { tankPressure, airWaves, compressorRate, along } from '../models/air.js';
import { TUBE_MANIFOLD_Y } from '../models/passes.js';
import { sweepGeometry } from './trunksView.js';
import { lathe, rod, V } from './parts.js';
import { lowerBound } from '../core/util.js';
import { softCylinder, softBox, softTorus } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const TOWER_DECK = 0.2; // dessus du plateau de la tourelle, au centre (voir ballsView.js)
// Tige du compresseur : son pied reste dans la culasse (dessus à 1,25 m) sur toute la course.
const ROD_LENGTH = 0.64;
const ROD_STROKE = 0.12;
const ROD_CENTER = 1.25 - 0.14 + ROD_LENGTH / 2; // pied entre 0,99 et 1,23 m
/** Point du segment [a, b] le plus proche de p (au sol). */
function nearestOnSegment(a, b, p) {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const L2 = dx * dx + dz * dz || 1;
  const f = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
  return [a[0] + dx * f, a[1] + dz * f];
}

/** Point du bord d'un rectangle orienté le plus proche de (x, z), et la normale sortante de ce bord. */
function nearestOnRect(g, x, z) {
  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  const dx = x - g.center[0];
  const dz = z - g.center[1];
  let lx = Math.max(-g.halfW, Math.min(g.halfW, c * dx - s * dz));
  let lz = Math.max(-g.halfD, Math.min(g.halfD, s * dx + c * dz));
  let nx = 0;
  let nz = 0;
  // Sur le bord le plus proche du point (le point est dehors).
  const ox = Math.abs(c * dx - s * dz) - g.halfW;
  const oz = Math.abs(s * dx + c * dz) - g.halfD;
  if (ox > oz) {
    lx = Math.sign(c * dx - s * dz) * g.halfW;
    nx = Math.sign(lx);
  } else {
    lz = Math.sign(s * dx + c * dz) * g.halfD;
    nz = Math.sign(lz);
  }
  return [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz, c * nx + s * nz, -s * nx + c * nz];
}

/**
 * Réseau d'air comprimé (voir air.js) : compresseurs des salles des machines, montées et
 * collecteur le long du mur du fond, branches suspendues au gril au-dessus de la scène,
 * descentes, cuves à manomètre, conduites jusqu'aux blocs de soupapes des consommateurs.
 * À chaque tir : les poussoirs du bloc de soupapes claquent, l'aiguille du manomètre baisse,
 * une onde lumineuse descend la branche depuis le collecteur et remplit la cuve.
 */
export class AirView {
  /**
   * @param options ceiling hauteur du gril (suspentes) ; blocks emprise réelle de l'estrade de
   *   chaque instrument ({ center, yaw, halfW, halfD, top }) ; batteries (passes.batteries)
   */
  constructor(air, trackColors, parent, { ceiling = null, battens = null, blocks = null, batteries = null } = {}) {
    this.air = air;
    this.trackColors = trackColors;
    const o = air.options;
    const group = (this.group = new THREE.Group());
    group.name = "réseau d'air";
    parent.add(group);
    const steel = mat.steel();
    const copper = mat.copper();
    const dark = mat.gunmetal();
    const chrome = mat.chrome();
    const brass = mat.brass();
    const red = mat.enamel(0x8c2a22);
    const green = mat.enamel(0x24453a);
    const face = mat.enamel(0xe8e2d0);
    const add = (mesh, cast = true) => {
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    const pipe = (points, r, material, round = 0.35) => add(new THREE.Mesh(sweepGeometry(fillet(points, Math.min(round, 4 * r)), r, 14), material));
    const flangeGeo = new THREE.CylinderGeometry(1, 1, 1, 18); // géométrie unité mise à l'échelle : un congé y serait déformé
    const flange = (p, dir, r, material = dark) => {
      const m = add(new THREE.Mesh(flangeGeo, material), false);
      m.position.copy(p);
      m.quaternion.setFromUnitVectors(UP, dir);
      m.scale.set(r * 1.4, 0.05, r * 1.4);
    };
    const top = ceiling ?? air.headerY + 3;
    // Suspentes : du tuyau à la perche du gril qui passe au-dessus (les branches courent selon z,
    // les perches selon x) ; sans gril connu, tous les 3 m.
    const hangers = (a, b, r) => {
      const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const along = battens?.length
        ? battens.filter((z) => z > Math.min(a[2], b[2]) + 0.3 && z < Math.max(a[2], b[2]) - 0.3).map((z) => (L * (z - a[2])) / (b[2] - a[2] || 1))
        : Array.from({ length: Math.max(0, Math.floor((L - 1.8) / 3) + 1) }, (_, i) => 1.2 + 3 * i);
      for (const f of along) {
        const p = V(a[0] + ((b[0] - a[0]) * f) / L, a[1], a[2] + ((b[2] - a[2]) * f) / L);
        group.add(rod(p.clone().setY(p.y + r), p.clone().setY(top), 0.012, dark, 6));
        const clamp = add(new THREE.Mesh(softTorus(r + 0.012, 0.012, 6, 16), dark), false);
        clamp.position.copy(p);
        clamp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), V(b[0] - a[0], 0, b[2] - a[2]).normalize());
      }
    };

    // Collecteur : le long du mur, à la hauteur de toutes les prises.
    const [s0, s1] = air.span;
    const header = [];
    for (let x = s0 - 0.8; x <= s1 + 0.8 + 1e-6; x += 0.5) header.push([x, air.headerY, -Math.sqrt(Math.max(1, air.inner * air.inner - x * x))]);
    if (header.length >= 2) {
      add(new THREE.Mesh(sweepGeometry(header, o.headerR, 18), steel));
      for (let i = 0; i < header.length; i += 4) {
        const p = V(...header[i]);
        const next = V(...header[Math.min(header.length - 1, i + 1)]);
        flange(p, next.clone().sub(p).normalize(), o.headerR);
        // Console scellée au mur.
        const out = V(p.x, 0, p.z).normalize();
        group.add(rod(p.clone().setY(p.y - o.headerR), p.clone().setY(p.y - o.headerR - 0.25).addScaledVector(out, o.wallInset), 0.025, dark, 6));
      }
      for (const end of [header[0], header[header.length - 1]]) {
        const cap = add(new THREE.Mesh(new THREE.SphereGeometry(o.headerR * 1.05, 16, 10), dark));
        cap.position.set(...end);
      }
    }

    // Consommateurs : branche, descente, cuve, conduite, bloc de soupapes.
    this.items = [];
    const gaugeGeo = new THREE.CylinderGeometry(1, 1, 1, 24); // géométrie unité mise à l'échelle : un congé y serait déformé
    const needleGeo = new THREE.BoxGeometry(0.008, 1, 0.006);
    needleGeo.translate(0, 0.5, 0);
    for (const c of air.consumers) {
      if (!c.path) continue;
      const P = c.path;
      pipe(P, o.branchR, copper);
      flange(V(...P[0]).setY(P[0][1] - 0.25), UP, o.branchR);
      hangers(P[1], P[2], o.branchR);
      // Vanne à volant sur la prise, contre le mur.
      const wheel = add(new THREE.Mesh(softTorus(0.16, 0.018, 6, 20), red), false);
      wheel.position.set(P[0][0], (P[0][1] + P[1][1]) / 2, P[0][2] + 0.22);
      // Bague à la couleur de l'instrument servi, au pied de la descente.
      const bandMat = mat.glow(0xffffff, 0.6);
      const band = add(new THREE.Mesh(softTorus(o.branchR + 0.01, 0.014, 6, 18), bandMat), false);
      band.name = 'bague';
      band.rotation.x = Math.PI / 2;
      band.position.set(P[3][0], P[3][1] + 0.35, P[3][2]);

      // Cuve : corps cylindrique à fonds bombés, deux cerclages de laiton, trois pieds (au sol).
      const [tx, tz] = c.tank;
      const y0 = c.tankY;
      const R = o.tankR;
      const H = o.tankH;
      const body = lathe(
        [
          [0, 0],
          [R * 0.7, 0.02],
          [R, 0.12],
          [R, H - 0.12],
          [R * 0.7, H - 0.02],
          [o.branchR * 1.2, H],
          [0, H],
        ],
        28,
        green,
      );
      body.position.set(tx, y0 + (c.kind === 'tower' ? 0 : 0.12), tz);
      add(body);
      for (const f of [0.22, 0.78]) {
        const hoop = add(new THREE.Mesh(softTorus(R + 0.006, 0.012, 6, 28), brass), false);
        hoop.rotation.x = Math.PI / 2;
        hoop.position.set(tx, body.position.y + H * f, tz);
      }
      if (c.kind !== 'tower')
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2;
          group.add(rod(V(tx + Math.cos(a) * R * 0.6, 0, tz + Math.sin(a) * R * 0.6), V(tx + Math.cos(a) * R * 0.6, 0.16, tz + Math.sin(a) * R * 0.6), 0.02, dark, 6));
        }
      // Manomètre, tourné vers l'avant-scène.
      const look = V(-tx, 0, 8 - tz).normalize();
      const gp = V(tx, body.position.y + H * 0.55, tz).addScaledVector(look, R + 0.04);
      const gq = new THREE.Quaternion().setFromUnitVectors(UP, look);
      const dial = add(new THREE.Mesh(gaugeGeo, dark), false);
      dial.position.copy(gp);
      dial.quaternion.copy(gq);
      dial.scale.set(0.1, 0.05, 0.1);
      const card = add(new THREE.Mesh(gaugeGeo, face), false);
      card.position.copy(gp).addScaledVector(look, 0.026);
      card.quaternion.copy(gq);
      card.scale.set(0.085, 0.004, 0.085);
      const needle = add(new THREE.Mesh(needleGeo, red), false);
      needle.name = 'aiguille';
      needle.position.copy(gp).addScaledVector(look, 0.032);
      needle.scale.set(1, 0.075, 1);
      const needleBase = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), look.clone().negate(), UP));

      // Conduite de la cuve au consommateur, raccordée à une vraie pièce : la face de son
      // estrade (bloc de soupapes plaqué contre elle), la rampe d'air de sa batterie, ou le
      // moyeu au centre du plateau de la tourelle.
      let pins = [];
      let ledMat = null;
      const fb = c.feed?.[1] ?? [tx, 0, tz];
      if (c.kind === 'tower') {
        pipe([[tx, y0, tz], [0, TOWER_DECK, 0]], o.branchR, copper);
        // Moyeu au centre du plateau, et un rayon vers le pied de chaque canon.
        const hub = add(new THREE.Mesh(softCylinder(0.15, 0.17, 0.14, 24), dark));
        hub.position.set(0, TOWER_DECK + 0.07, 0);
        for (const [sx, sz] of c.spokes ?? []) {
          const r = Math.hypot(sx, sz);
          const u = [sx / r, sz / r];
          pipe([[u[0] * 0.14, TOWER_DECK + 0.08, u[1] * 0.14], [u[0] * (r - 0.19), TOWER_DECK + 0.08, u[1] * (r - 0.19)]], 0.032, copper);
          flange(V(u[0] * (r - 0.2), TOWER_DECK + 0.08, u[1] * (r - 0.2)), V(u[0], 0, u[1]), 0.032);
        }
      } else {
        // Hauteur de la conduite : au ras du sol (rampe d'une batterie), ou à hauteur de soupapes ;
        // elle entre dans l'estrade à hauteur de son plateau si l'estrade est sur pieds.
        const blk = blocks?.[c.instrument];
        const feedY = c.kind === 'battery' ? TUBE_MANIFOLD_Y : Math.min(o.feedY, Math.max(0.16, (blk?.top ?? 0.6) - 0.1));
        const entryY = c.kind !== 'battery' && blk?.legs ? blk.top - 0.08 : feedY;
        // Arrivée : le point le plus proche de la pièce raccordée.
        let entry;
        let normal;
        if (c.kind === 'battery') {
          // Le point de la rampe d'air de la batterie le plus proche de la cuve.
          const M = batteries?.[c.battery]?.manifold ?? [[fb[0], fb[2]]];
          let best = M[0];
          for (let i = 1; i < M.length; i++) {
            const q = nearestOnSegment(M[i - 1], M[i], [tx, tz]);
            if (Math.hypot(q[0] - tx, q[1] - tz) < Math.hypot(best[0] - tx, best[1] - tz)) best = q;
          }
          const [px, pz] = best;
          entry = V(px, feedY, pz);
          normal = V(tx - px, 0, tz - pz).normalize();
        } else {
          const g = blocks?.[c.instrument] ?? c.rect;
          const [px, pz, nx, nz] = nearestOnRect(g, tx, tz);
          entry = V(px, entryY, pz);
          normal = V(nx, 0, nz);
        }
        const start = V(tx, feedY, tz).addScaledVector(V(entry.x - tx, 0, entry.z - tz).normalize(), R - 0.01);
        const end = entry.clone().addScaledVector(normal, c.kind === 'battery' ? 0 : -0.04);
        // Au pied de la face, puis le long d'elle jusqu'au plateau s'il le faut.
        const foot = entry.clone().addScaledVector(normal, 0.14).setY(feedY);
        const route = entryY > feedY + 0.05 ? [start.toArray(), foot.toArray(), foot.clone().setY(entryY).toArray(), end.toArray()] : [start.toArray(), end.toArray()];
        pipe(route, o.branchR * 0.75, copper, 0.1);
        flange(entry.clone().addScaledVector(normal, 0.02), normal.clone().negate(), o.branchR * 0.75);
        if (c.kind !== 'battery') {
          // Bloc de soupapes plaqué contre la face de l'estrade, la conduite y entre.
          const dir = normal.clone().negate();
          const at = entry.clone().addScaledVector(normal, 0.13);
          const block = add(new THREE.Mesh(softBox(0.24, 0.2, 0.32), dark));
          block.position.copy(at);
          block.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
          const side = V(-dir.z, 0, dir.x);
          for (let k = -1; k <= 1; k++) {
            const pin = add(new THREE.Mesh(softCylinder(0.018, 0.018, 0.1, 8), chrome), false);
            pin.name = 'soupape';
            pin.position.copy(at).addScaledVector(side, k * 0.09).setY(at.y + 0.12);
            pins.push({ mesh: pin, y: at.y + 0.12 });
          }
          ledMat = mat.glow(0xffffff, 0);
          const led = add(new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), ledMat), false);
          led.name = 'voyant';
          led.position.copy(at).addScaledVector(normal, 0.12).setY(at.y + 0.04);
        }
      }
      this.items.push({ c, needle, needleBase, pins, bandMat, ledMat });
    }

    // Compresseurs : corps, culasse, volant, piston ; leur montée jusqu'au collecteur.
    this.compressors = [];
    for (const k of air.compressors) {
      const [x, z] = k.at;
      // Raccord sur le flanc de la culasse, puis la montée jusqu'au collecteur.
      pipe([[x + k.side * 0.27, 1.12, z], ...k.path], o.branchR * 1.3, steel);
      hangers(k.path[1], k.path[2], o.branchR * 1.3);
      const body = add(
        lathe(
          [
            [0, 0],
            [0.36, 0],
            [0.36, 0.08],
            [0.28, 0.12],
            [0.28, 1.05],
            [0.33, 1.1],
            [0.33, 1.25],
            [0, 1.25],
          ],
          32,
          green,
        ),
      );
      body.position.set(x, 0, z);
      // Presse-étoupe : la tige en sort toujours, même en haut de course.
      const gland = add(lathe([[0, 0], [0.1, 0], [0.1, 0.03], [0.075, 0.06], [0, 0.06]], 20, dark), false);
      gland.position.set(x, 1.25, z);
      const rodMesh = add(new THREE.Mesh(softCylinder(0.05, 0.05, ROD_LENGTH, 12), chrome));
      rodMesh.name = 'piston';
      const wheel = add(new THREE.Mesh(softCylinder(0.42, 0.42, 0.07, 32), dark));
      wheel.name = 'volant';
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x - k.side * 0.48, 0.55, z);
      const spoke = add(new THREE.Mesh(softBox(0.075, 0.08, 0.8), steel), false);
      spoke.name = 'rayon du volant';
      wheel.add(spoke);
      spoke.rotation.x = Math.PI / 2;
      this.compressors.push({ k, rod: rodMesh, wheel, phase: 0, last: null, x, z });
    }

    // Ondes : une lueur par tir en route dans sa branche.
    // Onde : un anneau de lumière qui glisse sur la conduite (il la serre, sans la cacher).
    this.waves = fx(new THREE.InstancedMesh(softTorus(1, 0.16, 6, 18), mat.light(0xffffff), 400));
    this.waves.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(400 * 3), 3);
    this.waves.frustumCulled = false;
    this.waves.count = 0;
    group.add(this.waves);
    this._m = new THREE.Matrix4();
    this._p = [0, 0, 0];
    this._t = [0, 0, 0];
    this._a = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._col = new THREE.Color();
    this._q = new THREE.Quaternion();
    this.update(-1);
  }

  update(t) {
    const o = this.air.options;
    let n = 0;
    const max = this.waves.instanceMatrix.count;
    for (const it of this.items) {
      const c = it.c;
      const color = this.trackColors[c.track] ?? this.trackColors[0];
      // Manomètre : de −135° (vide) à +135° (plein).
      const p = tankPressure(c, t, o);
      it.needle.quaternion.copy(it.needleBase).multiply(this._q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (p - 0.5) * 2 * 2.35));
      // Soupapes : elles claquent au tir.
      const i = lowerBound(c.shots, t + 1e-9) - 1;
      const kick = i >= 0 ? Math.exp(-(t - c.shots[i]) * 14) : 0;
      it.pins.forEach((pin, k) => (pin.mesh.position.y = pin.y - 0.05 * kick * (k === (i + 3) % 3 ? 1 : 0.4)));
      if (it.ledMat) {
        it.ledMat.emissive.copy(color);
        it.ledMat.emissiveIntensity = 0.2 + 4 * kick;
      }
      it.bandMat.emissive.copy(color);
      it.bandMat.emissiveIntensity = 0.3 + 1.5 * (1 - p);
      airWaves(c, t, o, (f) => {
        if (n >= max) return;
        along(c.path, f, this._p);
        along(c.path, Math.min(1, f + 0.002), this._t);
        this._a.set(this._t[0] - this._p[0], this._t[1] - this._p[1], this._t[2] - this._p[2]);
        if (this._a.lengthSq() < 1e-12) this._a.set(0, 1, 0);
        this._q.setFromUnitVectors(Z, this._a.normalize());
        const s = o.branchR * 1.12;
        this.waves.setMatrixAt(n, this._m.compose(this._v.set(...this._p), this._q, this._s.set(s, s, s)));
        // Discrète : une lueur de la couleur de l'instrument, qui s'éteint en arrivant.
        this.waves.setColorAt(n, this._col.copy(color).multiplyScalar(0.9 * (1 - 0.6 * f)));
        n++;
      });
    }
    this.waves.count = n;
    this.waves.instanceMatrix.needsUpdate = true;
    if (this.waves.instanceColor) this.waves.instanceColor.needsUpdate = true;
    // Compresseurs : un coup de piston par tour de volant, d'autant plus vite que la machine tire.
    const rate = compressorRate(this.air, t);
    for (const k of this.compressors) {
      // Allure plafonnée (2 tours/s) et prise en douceur : plus vite, le volant tournerait de
      // plus de 12° par image et son flou de mouvement (une corde) sortirait du disque.
      const target = 0.4 + 1.6 * (1 - Math.exp(-rate / 8));
      const dt = k.last === null ? 0 : t - k.last;
      k.speed = dt > 0 && dt < 0.5 && k.speed !== undefined ? k.speed + (target - k.speed) * (1 - Math.exp(-dt * 1.5)) : target;
      const turns = Math.max(0, dt) * k.speed;
      k.last = t;
      k.phase = t < 0 ? 0 : k.phase + turns * Math.PI * 2;
      // Lecture à l'envers (recherche dans le morceau) : on repart de la phase courante.
      k.wheel.rotation.x = k.phase;
      k.rod.position.set(k.x, ROD_CENTER + ROD_STROKE * Math.sin(k.phase), k.z);
    }
  }
}
