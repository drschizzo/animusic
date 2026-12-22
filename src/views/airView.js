import * as THREE from 'three';
import { mat, fx } from '../render/materials.js';
import { fillet } from '../models/ballistics.js';
import { tankPressure, airWaves, compressorRate, along, nearestOnRect } from '../models/air.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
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
/**
 * Réseau d'air comprimé (voir air.js) : compresseurs des salles des machines, montées et
 * collecteur le long du mur du fond, trois cuves de zone au pied du mur, rainures vitrées
 * sous le plancher jusqu'aux blocs de soupapes des consommateurs. À chaque tir : les poussoirs
 * du bloc claquent, l'aiguille de son manomètre baisse, une lueur file dans la rainure depuis
 * la cuve ; une onde descend du collecteur dans la cuve.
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

    const gaugeGeo = new THREE.CylinderGeometry(1, 1, 1, 24); // géométrie unité mise à l'échelle : un congé y serait déformé
    const needleGeo = new THREE.BoxGeometry(0.008, 1, 0.006);
    needleGeo.translate(0, 0.5, 0);
    // Manomètre au point p, cadran tourné vers `look`, de rayon r : renvoie l'aiguille et sa pose de repos.
    const gauge = (p, look, r) => {
      const gq = new THREE.Quaternion().setFromUnitVectors(UP, look);
      const dial = add(new THREE.Mesh(gaugeGeo, dark), false);
      dial.position.copy(p);
      dial.quaternion.copy(gq);
      dial.scale.set(r, 0.05 * r * 10, r);
      const card = add(new THREE.Mesh(gaugeGeo, face), false);
      card.position.copy(p).addScaledVector(look, 0.26 * r);
      card.quaternion.copy(gq);
      card.scale.set(r * 0.85, 0.004, r * 0.85);
      const needle = add(new THREE.Mesh(needleGeo, red), false);
      needle.name = 'aiguille';
      needle.position.copy(p).addScaledVector(look, 0.32 * r);
      needle.scale.set(r * 10, r * 0.75, 1);
      const needleBase = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), look.clone().negate(), UP));
      return { needle, needleBase };
    };

    // Cuves de zone : au pied du mur, sous leur descente du collecteur.
    this.tanks = [];
    for (const z of air.zones ?? []) {
      const P = z.drop;
      pipe(P, o.branchR, copper);
      flange(V(...P[0]).setY(P[0][1] - 0.25), UP, o.branchR);
      flange(V(...P[1]).setY(P[1][1] + 0.02), UP, o.branchR);
      // Vanne à volant sur la descente, sous le collecteur.
      const wheel = add(new THREE.Mesh(softTorus(0.16, 0.018, 6, 20), red), false);
      wheel.position.set(P[0][0], P[0][1] - 0.6, P[0][2]);
      const [tx, tz] = z.tank;
      const R = o.tankR;
      const H = o.tankH;
      // Corps cylindrique à fonds bombés, sur trois pieds ; cerclages de laiton.
      const body = lathe([[0, 0], [R * 0.7, 0.03], [R, 0.16], [R, H - 0.16], [R * 0.7, H - 0.03], [o.branchR * 1.3, H], [0, H]], 32, green);
      body.position.set(tx, 0.12, tz);
      add(body);
      for (const f of [0.15, 0.5, 0.85]) {
        const hoop = add(new THREE.Mesh(softTorus(R + 0.006, 0.014, 6, 32), brass), false);
        hoop.rotation.x = Math.PI / 2;
        hoop.position.set(tx, 0.12 + H * f, tz);
      }
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + 0.5;
        group.add(rod(V(tx + Math.cos(a) * R * 0.6, 0, tz + Math.sin(a) * R * 0.6), V(tx + Math.cos(a) * R * 0.6, 0.18, tz + Math.sin(a) * R * 0.6), 0.025, dark, 6));
      }
      // Manomètre, tourné vers le centre du plateau ; collier lumineux de la zone, sous lui.
      const look = V(-tx, 0, -tz).normalize();
      const at = V(tx, 0.12 + H * 0.68, tz);
      const g = gauge(at.clone().addScaledVector(look, R + 0.05), look, 0.13);
      // Piquage du manomètre : un manchon de laiton vissé dans la cuve.
      add(rod(at.clone().addScaledVector(look, R - 0.03), at.clone().addScaledVector(look, R + 0.04), 0.024, brass, 18));
      flange(at.clone().addScaledVector(look, R + 0.004), look, 0.03);
      const bandMat = mat.glow(0xffffff, 0.6);
      const band = add(new THREE.Mesh(softTorus(R + 0.01, 0.018, 6, 32), bandMat), false);
      band.name = 'bague';
      band.rotation.x = Math.PI / 2;
      band.position.set(tx, 0.12 + H * 0.33, tz);
      // Départ des conduites : une boîte de distribution au pied de la cuve, côté plateau.
      const box = add(new THREE.Mesh(softBox(0.36, 0.14, 0.2), dark));
      box.position.set(tx, 0.07, tz).addScaledVector(look, R + 0.06);
      box.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), look);
      this.tanks.push({ z, ...g, bandMat, color: z.consumers[0]?.track ?? 0 });
    }

    // Consommateurs : rainure vitrée sous le plancher depuis la cuve, puis bloc de soupapes
    // contre l'estrade (rampe de la batterie, moyeu de la tourelle).
    this.items = [];
    const slots = [];
    const edges = [];
    for (const c of air.consumers) {
      if (!c.path) continue;
      const zone = air.zones[c.zone];
      const [tx, tz] = zone.tank;
      const look = V(-tx, 0, -tz).normalize();
      const start = V(tx, 0, tz).addScaledVector(look, o.tankR + 0.16);
      let pins = [];
      let ledMat = null;
      let needle = null;
      let needleBase = null;
      let end;
      if (c.kind === 'tower') {
        end = V(0, 0, 0);
        // Moyeu au centre du plateau, et un rayon vers le pied de chaque canon.
        const hub = add(new THREE.Mesh(softCylinder(0.15, 0.17, 0.14, 24), dark));
        hub.position.set(0, TOWER_DECK + 0.07, 0);
        for (const [sx, sz] of c.spokes ?? []) {
          const r = Math.hypot(sx, sz);
          const u = [sx / r, sz / r];
          pipe([[u[0] * 0.14, TOWER_DECK + 0.08, u[1] * 0.14], [u[0] * (r - 0.19), TOWER_DECK + 0.08, u[1] * (r - 0.19)]], 0.032, copper);
          flange(V(u[0] * (r - 0.2), TOWER_DECK + 0.08, u[1] * (r - 0.2)), V(u[0], 0, u[1]), 0.032);
        }
      } else if (c.kind === 'battery') {
        // Piquage : du plancher à la rampe d'air de la batterie.
        const [px, pz] = c.entry;
        const n = V(c.normal[0], 0, c.normal[1]);
        end = V(px, 0, pz).addScaledVector(n, 0.12);
        pipe([[end.x, 0.01, end.z], [end.x, TUBE_MANIFOLD_Y, end.z], [px, TUBE_MANIFOLD_Y, pz]], 0.03, copper, 0.06);
        flange(V(end.x, 0.012, end.z), UP, 0.04);
      } else {
        // Face réelle de l'estrade la plus proche de la cuve ; le bloc de soupapes plaqué contre elle.
        const g = blocks?.[c.instrument] ?? c.rect;
        const [px, pz, nx, nz] = nearestOnRect(g, tx, tz);
        const normal = V(nx, 0, nz);
        const y = Math.min(0.32, Math.max(0.16, (g.top ?? 0.6) - 0.12));
        const at = V(px, y, pz).addScaledVector(normal, o.valveOut);
        end = at.clone().setY(0);
        const block = add(new THREE.Mesh(softBox(0.24, 0.2, 0.26), dark));
        block.position.copy(at);
        block.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
        // Colonne du plancher au bloc.
        pipe([[at.x, 0.01, at.z], [at.x, y - 0.1, at.z]], 0.03, copper, 0.02);
        flange(V(at.x, 0.012, at.z), UP, 0.04);
        const side = V(-nz, 0, nx);
        for (let k = -1; k <= 1; k++) {
          const pin = add(new THREE.Mesh(softCylinder(0.018, 0.018, 0.1, 8), chrome), false);
          pin.name = 'soupape';
          pin.position.copy(at).addScaledVector(side, k * 0.07).addScaledVector(normal, 0.03).setY(y + 0.12);
          pins.push({ mesh: pin, y: y + 0.12 });
        }
        ({ needle, needleBase } = gauge(at.clone().addScaledVector(normal, 0.13).setY(y + 0.02), normal, 0.06));
        ledMat = mat.glow(0xffffff, 0);
        const led = add(new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), ledMat), false);
        led.name = 'voyant';
        led.position.copy(at).addScaledVector(normal, 0.13).addScaledVector(side, 0.09).setY(y + 0.06);
      }
      // Rainure : du pied de la cuve au point d'arrivée, au ras du plancher.
      const route = [start.toArray(), end.toArray()];
      const L = start.distanceTo(end);
      if (L > 0.05) {
        // Couvercle sombre, bordé de deux cornières de laiton.
        const m = new THREE.Matrix4().compose(start, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), end.clone().sub(start).normalize()), new THREE.Vector3(1, 1, 1));
        slots.push(new THREE.BoxGeometry(o.slotW, 0.004, L).translate(0, 0.002, L / 2).applyMatrix4(m).toNonIndexed());
        for (const side of [-1, 1]) edges.push(new THREE.BoxGeometry(0.012, 0.006, L).translate((side * (o.slotW + 0.012)) / 2, 0.003, L / 2).applyMatrix4(m).toNonIndexed());
      }
      this.items.push({ c, needle, needleBase, pins, ledMat, route });
    }
    if (slots.length) {
      const slot = add(new THREE.Mesh(mergeGeometries(slots), dark), false);
      slot.name = "rainures d'air";
      add(new THREE.Mesh(mergeGeometries(edges), brass), false).name = "cornières des rainures d'air";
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

    // Onde dans une descente : un anneau de lumière qui glisse sur la conduite (il la serre, sans la cacher).
    this.waves = fx(new THREE.InstancedMesh(softTorus(1, 0.16, 6, 18), mat.light(0xffffff), 200));
    this.waves.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(200 * 3), 3);
    this.waves.frustumCulled = false;
    this.waves.count = 0;
    group.add(this.waves);
    // Onde sous le plancher : une lueur allongée qui file dans la rainure.
    this.dashes = fx(new THREE.InstancedMesh(new THREE.BoxGeometry(o.slotW * 0.7, 0.003, 0.3).translate(0, 0.0055, 0), mat.light(0xffffff), 400));
    this.dashes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(400 * 3), 3);
    this.dashes.frustumCulled = false;
    this.dashes.count = 0;
    group.add(this.dashes);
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
    const turn = (needle, base, p) => needle.quaternion.copy(base).multiply(this._q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (p - 0.5) * 2 * 2.35));
    // Lueur en route sur la polyligne `path`, à la part f : instance n de `mesh`, à l'échelle s.
    const place = (mesh, n, path, f, scale, color) => {
      along(path, f, this._p);
      along(path, Math.min(1, f + 0.002), this._t);
      this._a.set(this._t[0] - this._p[0], this._t[1] - this._p[1], this._t[2] - this._p[2]);
      if (this._a.lengthSq() < 1e-12) this._a.set(0, 1, 0);
      this._q.setFromUnitVectors(Z, this._a.normalize());
      mesh.setMatrixAt(n, this._m.compose(this._v.set(...this._p), this._q, scale));
      mesh.setColorAt(n, color);
    };
    let n = 0;
    const max = this.dashes.instanceMatrix.count;
    const last = new Map(); // zone → [instant du dernier tir, piste]
    for (const it of this.items) {
      const c = it.c;
      const color = this.trackColors[c.track] ?? this.trackColors[0];
      // Manomètre du bloc : de −135° (vide) à +135° (plein).
      const p = tankPressure(c, t, o);
      if (it.needle) turn(it.needle, it.needleBase, p);
      // Soupapes : elles claquent au tir.
      const i = lowerBound(c.shots, t + 1e-9) - 1;
      const kick = i >= 0 ? Math.exp(-(t - c.shots[i]) * 14) : 0;
      it.pins.forEach((pin, k) => (pin.mesh.position.y = pin.y - 0.05 * kick * (k === (i + 3) % 3 ? 1 : 0.4)));
      if (it.ledMat) {
        it.ledMat.emissive.copy(color);
        it.ledMat.emissiveIntensity = 0.2 + 4 * kick;
      }
      if (i >= 0 && !(last.get(c.zone)?.[0] >= c.shots[i])) last.set(c.zone, [c.shots[i], c.track]);
      airWaves(c, t, o, (f) => {
        if (n >= max) return;
        // Vive au départ de la cuve, elle s'éteint en arrivant au bloc.
        place(this.dashes, n++, it.route, f, this._s.set(1, 1, 1), this._col.copy(color).multiplyScalar(2.5 * (1 - 0.6 * f)));
      });
    }
    this.dashes.count = n;
    this.dashes.instanceMatrix.needsUpdate = true;
    this.dashes.instanceColor.needsUpdate = true;
    n = 0;
    for (const tk of this.tanks) {
      const z = tk.z;
      const p = tankPressure(z, t, o);
      turn(tk.needle, tk.needleBase, p);
      const [when, track] = last.get(this.air.zones.indexOf(z)) ?? [-Infinity, tk.color];
      tk.bandMat.emissive.copy(this.trackColors[track] ?? this.trackColors[0]);
      tk.bandMat.emissiveIntensity = 0.3 + 2 * Math.exp(-(t - when) * 4);
      airWaves(z, t, o, (f) => {
        if (n >= this.waves.instanceMatrix.count) return;
        const s = o.branchR * 1.12;
        place(this.waves, n++, z.drop, f, this._s.set(s, s, s), this._col.setRGB(0.6, 0.7, 0.8).multiplyScalar(1 - 0.6 * f));
      });
    }
    this.waves.count = n;
    this.waves.instanceMatrix.needsUpdate = true;
    this.waves.instanceColor.needsUpdate = true;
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
