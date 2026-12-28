import * as THREE from 'three';
import { launcherPose } from '../models/choreography.js';
import { BallPool } from './ballPool.js';
import { mat, fx } from '../render/materials.js';
import { lathe, roundedBox, rod, V } from './parts.js';
import { batteryDeploy, bridgeHangers, TUBE_MANIFOLD_Y, SHEAF_HUB, BRIDGE, REVOLVER, RAMP, RELAY } from '../models/passes.js';
import { mergeGeometries } from './merge.js';
import { fillet } from '../models/ballistics.js';
import { sweepGeometry } from './trunksView.js';
import { upperBound } from '../core/util.js';

const easeOut = (x) => 1 - (1 - x) ** 3;
import { softCylinder, softTorus } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);

/** Géométrie d'une tige de a à c (scène), prête à fusionner. */
function rodGeo(a, c, radius, seg = 8) {
  const A = new THREE.Vector3(...a);
  const C = new THREE.Vector3(...c);
  const g = softCylinder(radius, radius, A.distanceTo(C), seg, 1, false, 0, Math.PI * 2, { round: radius * 0.5 });
  const m = new THREE.Matrix4().compose(A.clone().add(C).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(UP, C.clone().sub(A).normalize()), new THREE.Vector3(1, 1, 1));
  return g.applyMatrix4(m);
}

/** Un maillage de toutes ces géométries fusionnées (un seul appel de rendu). */
function merged(geos, material, shadow = true) {
  const mesh = new THREE.Mesh(
    mergeGeometries(
      geos.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        return g;
      }),
    ),
    material,
  );
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  return mesh;
}

/** Palette tournée : un bord franc, une gorge, un fond en cuvette et son téton, le tout dans l'épaisseur de la plaque. */
function paddleGeometry() {
  const [R, h] = [RELAY.paddle, RELAY.plate / 2];
  const face = [[0, 0.96], [0.1, 0.9], [0.14, 0.3], [0.34, 0.12], [0.62, 0.42], [0.74, 0.8], [0.77, 0.35], [0.81, 0.35], [0.84, 1], [0.96, 1], [1, 0.7]];
  const outline = [...face.map(([r, y]) => [r * R, -y * h]), ...face.map(([r, y]) => [r * R, y * h]).reverse()];
  return lathe(outline, 32).geometry;
}

/**
 * Batteries (voir passes.js) : devant chaque rang du fond, des gerbes de tubes, un tube par
 * cible de l'instrument, chacun pointé une fois pour toutes sur sa cible : un mât planté dans
 * une trappe du plancher, un nœud, et une tige courbe par tube jusqu'à sa rotule. Les sommets
 * descendent du grave à l'aigu, comme les tuyaux d'un orgue. La
 * batterie sort du sol avec son instrument. À chaque tir, le fût recule et sa bague s'allume
 * dans la couleur de l'instrument ; la bille vole dans le repère de la scène.
 */
export class PassesView {
  /** @param options ceiling hauteur du gril ; rig pont des projecteurs ({ at, y, cz }) ; air réseau d'air (voir air.js) : les suspentes des passerelles les évitent. */
  constructor(passes, trackColors, lifts, content, { ceiling = null, rig = null, air = null } = {}) {
    this.overhead = { ceiling, rig, air };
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
      // Pieds au plancher : les mâts des gerbes, la colonne d'une passerelle, les socles des tourelles, sinon chaque tube.
      const sheaves = b.sheaves ?? (b.ramp ? b.ramp.feet.map((foot) => ({ foot, launchers: [], stems: null })) : b.bridge ? [{ foot: b.bridge.column, launchers: [], stems: null }] : b.turrets ? b.turrets.map((t) => ({ foot: t.foot, launchers: [t.launcher], stems: null })) : tubes.map((c, i) => ({ foot: [c.pivot[0], c.pivot[2]], launchers: [b.launchers[i]], stems: null })));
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
      const sink = b.ramp ? b.ramp.H + 0.6 : Math.max(...tubes.map((c) => c.pivot[1] + c.barrel)) + 0.3;
      const kit = { dark, steel, chrome, brass, bore };
      for (const sh of sheaves) if (sh.stems) this.makeSheaf(sh, group, kit, stripMat);
      if (b.bridge) this.makeBridge(b, tubes, group, kit, stripMat);
      if (b.ramp) return { b, hatch, group, sink, stripMat, tubes: [], ramp: this.makeRamp(b, tubes, group, kit, stripMat) };
      const relay = b.relay ? this.makeRelay(b, group, kit, stripMat) : null;
      const views = tubes.map((c, i) => (c.revolver ? this.makeTurret(c, group, kit) : b.bridge ? this.makeHanging(c, group, kit, b.bridge.y) : this.makeTube(c, group, kit, !sheaves.some((sh) => sh.stems && sh.launchers.includes(b.launchers[i])))));
      return { b, hatch, group, sink: b.relay ? Math.max(...b.relay.chandeliers.map((c) => c.top)) + 0.3 : sink, stripMat, tubes: views, relay };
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

  /**
   * Passerelle : poutre en treillis (deux faces en V entre membrures hautes et basses), pendue
   * au gril par des suspentes qui évitent le pont des projecteurs et les conduites d'air ; à un
   * bout, la colonne de service qui descend au plancher ; sous la poutre, un liseré à la
   * couleur de l'instrument.
   */
  makeBridge(b, tubes, group, { dark, steel, brass }, stripMat) {
    const { y: Y, depth } = b.bridge;
    const [[ax, az], [bx, bz]] = b.bridge.ends;
    const L = Math.hypot(bx - ax, bz - az);
    const u = new THREE.Vector3((bx - ax) / L, 0, (bz - az) / L);
    const w = new THREE.Vector3(-u.z, 0, u.x);
    const hd = BRIDGE.halfD;
    const at = (s, side, y) => new THREE.Vector3(ax, y, az).addScaledVector(u, s).addScaledVector(w, side * hd);
    const ends = [-0.08, L + 0.08];
    for (const side of [-1, 1])
      for (const y of [Y, Y + depth]) group.add(rod(at(ends[0], side, y), at(ends[1], side, y), 0.022, dark, 10, { exact: true }));
    const bay = L / Math.max(2, Math.round(L / 0.42));
    for (let s = 0, k = 0; s <= L + 1e-6; s += bay, k++) {
      for (const y of [Y, Y + depth]) group.add(rod(at(s, -1, y), at(s, 1, y), 0.012, steel, 8, { exact: true }));
      if (s + bay > L + 1e-6) break;
      // Faces en V : de la membrure basse à la haute, à mi-travée, et retour.
      for (const side of [-1, 1]) {
        group.add(rod(at(s, side, Y), at(s + bay / 2, side, Y + depth), 0.011, steel, 8, { exact: true }));
        group.add(rod(at(s + bay / 2, side, Y + depth), at(s + bay, side, Y), 0.011, steel, 8, { exact: true }));
      }
    }
    // Liseré : sous la poutre, d'un bout à l'autre.
    group.add(rod(at(0, 0, Y - 0.018), at(L, 0, Y - 0.018), 0.01, stripMat, 8, { exact: true }));
    // Colonne de service : du plancher au-dessous de la poutre, bagues de laiton, chapiteau.
    const [cx, cz] = b.bridge.column;
    const R = BRIDGE.columnR;
    const col = lathe(
      [
        [0, -0.1],
        [R + 0.035, -0.1],
        [R + 0.035, 0.12],
        [R, 0.16],
        [R, Y - 0.1],
        [R + 0.05, Y - 0.02],
        [R + 0.05, Y],
        [0, Y],
      ],
      20,
      dark,
    );
    col.position.set(cx, 0, cz);
    col.castShadow = true;
    group.add(col);
    const bandGeo = softTorus(R + 0.003, 0.009, 6, 20);
    for (let y = 0.45, k = 0; y < Y - 0.3; y += 0.32 + 0.1 * (k++ % 3)) {
      const band = new THREE.Mesh(bandGeo, brass);
      band.rotation.x = Math.PI / 2;
      band.position.set(cx, y, cz);
      group.add(band);
    }
    // Suspentes : du milieu de chaque membrure haute au gril, aux points libres les plus proches
    // d'un pas régulier ; deux au moins.
    const top = this.overhead.ceiling ?? Y + 6;
    const { rig, air } = this.overhead;
    const rigAt = rig?.at ? (a) => [rig.at(a, 0, 0).x, rig.at(a, 0, 0).z + rig.cz] : null;
    const placed = bridgeHangers(b, { rigAt, air, cannons: this.passes.cannons }).map((h) => h.s);
    const shackle = new THREE.SphereGeometry(0.03, 10, 8);
    for (const s of placed)
      for (const side of [-1, 1]) {
        const p = at(s, side, Y + depth);
        const knot = new THREE.Mesh(shackle, brass);
        knot.position.copy(p);
        group.add(knot);
        group.add(rod(p, new THREE.Vector3(p.x, top, p.z), 0.007, steel, 6, { exact: true }));
      }
    b.bridge.hangers = placed.map((s) => [at(s, 0, 0).x, at(s, 0, 0).z]);
  }

  /** Un tube de passerelle : tige pendue à la poutre, derrière la rotule, et bras coudé jusqu'à elle ; fût sans culasse (la rotule la cache). */
  makeHanging(c, group, kit, Y) {
    const { steel, chrome, brass } = kit;
    const [px, py, pz] = c.pivot;
    // Derrière : à l'opposé de la cible (le lob part dans le plan vertical de sa cible).
    const back = new THREE.Vector3(-c.restDir[0], 0, -c.restDir[2]).normalize().multiplyScalar(BRIDGE.back);
    const elbow = new THREE.Vector3(px + back.x, py, pz + back.z);
    group.add(rod(new THREE.Vector3(elbow.x, Y, elbow.z), elbow, 0.016, steel, 10, { exact: true }));
    group.add(rod(elbow, new THREE.Vector3(px, py, pz), 0.016, steel, 10, { exact: true }));
    const knuckle = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 8), brass);
    knuckle.position.copy(elbow);
    const collar = new THREE.Mesh(softCylinder(0.03, 0.03, 0.05, 12), brass);
    collar.position.set(elbow.x, Y - 0.025, elbow.z);
    group.add(knuckle, collar);
    const joint = new THREE.Mesh(new THREE.SphereGeometry(c.ballRadius + 0.04, 16, 10), chrome);
    joint.position.set(px, py, pz);
    group.add(joint);
    const view = this.makeBarrel(c, group, kit, 0);
    view.recoil = 0.03;
    return view;
  }

  /**
   * Tourelle à barillet : socle planté dans sa platine, platine tournante et fourche (le cap),
   * berceau sur tourillons (le site), fût unique sur l'axe de tir et, derrière lui, le barillet
   * de chambres dont celle du haut s'aligne sur le fût ; il tourne d'un cran à chaque coup.
   */
  makeTurret(c, group, { dark, steel, chrome, brass, bore }) {
    const [px, py, pz] = c.pivot;
    const { yoke: Y0, rc, chambers } = REVOLVER.look;
    const base = py - Y0;
    const pedestal = lathe(
      [
        [0, -0.1],
        [REVOLVER.base, -0.1],
        [REVOLVER.base, 0.06],
        [REVOLVER.base - 0.04, 0.1],
        [0.12, 0.14],
        [0.12, base - 0.08],
        [0.17, base - 0.04],
        [0.17, base],
        [0, base],
      ],
      24,
      dark,
    );
    pedestal.position.set(px, 0, pz);
    pedestal.castShadow = true;
    group.add(pedestal);
    const bandGeo = softTorus(0.123, 0.009, 6, 20);
    for (let y = 0.3, k = 0; y < base - 0.25; y += 0.28 + 0.08 * (k++ % 2)) {
      const band = new THREE.Mesh(bandGeo, brass);
      band.rotation.x = Math.PI / 2;
      band.position.set(px, y, pz);
      group.add(band);
    }
    // Cap : platine tournante et fourche.
    const yaw = new THREE.Group();
    yaw.position.set(px, base, pz);
    group.add(yaw);
    const table = lathe(
      [
        [0, 0],
        [0.19, 0],
        [0.2, 0.02],
        [0.2, 0.05],
        [0.17, 0.07],
        [0, 0.07],
      ],
      28,
      brass,
    );
    yaw.add(table);
    const W = REVOLVER.look.fork;
    for (const side of [-1, 1]) {
      const arm = roundedBox(0.035, Y0 + 0.02, 0.13, 0.012, dark);
      arm.position.set(side * W, 0.06 + (Y0 + 0.02) / 2, 0);
      const cap = new THREE.Mesh(softCylinder(0.045, 0.045, 0.03, 16), chrome);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(side * (W + 0.03), Y0, 0);
      yaw.add(arm, cap);
    }
    // Site : berceau, l'axe des tourillons passe par la rotule (axe de tir).
    const pitch = new THREE.Group();
    pitch.position.set(0, Y0, 0);
    yaw.add(pitch);
    const axle = new THREE.Mesh(softCylinder(0.022, 0.022, 2 * W, 12), steel);
    axle.rotation.z = Math.PI / 2;
    pitch.add(axle);
    const frame = roundedBox(0.15, 0.12, rc + 0.12, 0.02, dark);
    frame.position.set(0, 0.0, rc / 2);
    pitch.add(frame);
    // Barillet : derrière le berceau, son axe sous l'axe de tir (+z local : vers le bas quand le fût est à l'horizontale).
    const spin = new THREE.Group();
    spin.position.set(0, -0.06, rc);
    pitch.add(spin);
    const R = rc + 0.05;
    const drum = lathe(
      [
        [0.02, 0],
        [R - 0.015, 0],
        [R, -0.015],
        [R, -0.2],
        [R - 0.015, -0.215],
        [0.02, -0.215],
      ],
      30,
      steel,
    );
    spin.add(drum);
    const capGeo = new THREE.CircleGeometry(c.ballRadius + 0.012, 14);
    const rimGeo = softTorus(c.ballRadius + 0.014, 0.006, 6, 14);
    for (let k = 0; k < chambers; k++) {
      const a = (k / chambers) * Math.PI * 2;
      const x = rc * Math.sin(a);
      const z = -rc * Math.cos(a);
      const hole = new THREE.Mesh(capGeo, bore);
      hole.rotation.x = Math.PI / 2;
      hole.position.set(x, -0.2155, z);
      const rim = new THREE.Mesh(rimGeo, brass);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(x, -0.216, z);
      spin.add(hole, rim);
    }
    const pin = new THREE.Mesh(softCylinder(0.03, 0.03, 0.26, 12), chrome);
    pin.position.y = -0.1;
    spin.add(pin);
    // Fût : devant le berceau, sur l'axe de tir.
    const view = this.makeBarrel(c, group, { steel, bore }, 0.06);
    group.remove(view.barrel);
    view.barrel.position.set(0, 0, 0);
    view.barrel.quaternion.identity();
    const slide = new THREE.Group();
    slide.add(view.barrel);
    pitch.add(slide);
    return { ...view, turret: true, yaw, pitch, spin, slide, launchTimes: c.launches.map((l) => l.time) };
  }

  /**
   * Tremplin (voir rampGeometry.js) : boîtier et tube de verre de l'ascenseur, mât et poteau
   * qui portent la poutre du rail, fils des pistes, quille sous les points bas et jambes de
   * force, molettes pinceuses sur les lèvres, aiguilles des aiguillages. Les pièces fixes de même
   * matière sont fusionnées ; molettes et aiguilles, mobiles, sont instanciées.
   */
  makeRamp(b, tubes, group, { dark, chrome, brass }, stripMat) {
    const R = b.ramp;
    const r = R.ballRadius;
    const add = (geos, material, shadow = true) => group.add(merged(geos, material, shadow));
    // Fils des pistes, et axes des molettes d'un bras de fourche à l'autre, boutons aux bouts.
    const axles = R.branches.flatMap((br) => {
      const [a, c] = [br.fork[0][0], br.fork[1][0]];
      return [rodGeo(a, c, 0.007, 10), ...[a, c].map((p) => new THREE.SphereGeometry(0.012, 12, 8).translate(...p))];
    });
    add([...R.wires.map((pts) => sweepGeometry(pts, RAMP.wire, 6)), ...axles], chrome);
    // Ascenseur : boîtier au pied (percé pour le tube), tube de verre, bagues de laiton.
    const foot = R.lift[0];
    const housing = lathe([[r + 0.02, 0], [0.16, 0], [0.175, 0.03], [0.175, 0.37], [0.155, 0.4], [r + 0.02, 0.4]], 28, dark);
    housing.position.set(foot[0], 0, foot[2]);
    group.add(housing);
    const glass = new THREE.Mesh(sweepGeometry(R.lift, r + 0.016, 18), mat.glass());
    glass.renderOrder = 2;
    group.add(glass);
    const rings = [];
    const struct = [];
    // Bagues autour du tube (l'ascenseur monte droit à l'aplomb du pied), colliers jusqu'au mât.
    for (const [m, g] of R.clamps) {
      rings.push(softTorus(r + 0.024, 0.009, 6, 20).rotateX(Math.PI / 2).translate(foot[0], g[1], foot[2]));
      struct.push(rodGeo(m, g, 0.012));
    }
    if (rings.length) add(rings, brass);
    // Charpente : mât, poteau du bout, poutre, bras, colliers, quille, jambes de force, poteaux.
    struct.push(rodGeo(...R.mast, 0.045, 12), rodGeo(...R.endPost, 0.04, 12), rodGeo(...R.beam, 0.04, 12));
    for (const [a, c] of R.arms) struct.push(rodGeo(a, c, RAMP.wire));
    struct.push(sweepGeometry(R.keel, 0.03, 10));
    for (const q of R.posts) struct.push(rodGeo([q[0], 0, q[2]], q, 0.04, 12));
    const off = (r + RAMP.wire + RAMP.play) * Math.SQRT1_2;
    for (const [bot, keel] of R.struts) {
      const lat = R.branches[0].along;
      const hub = [bot[0], bot[1] - r - 0.035, bot[2]];
      for (const side of [1, -1]) struct.push(rodGeo([bot[0] + side * lat[0] * off, bot[1] - off, bot[2] + side * lat[2] * off], hub, 0.006, 6));
      struct.push(rodGeo(hub, keel, 0.014));
    }
    // Fourches des molettes : deux bras et une traverse sous la piste.
    for (const br of R.branches) {
      for (const [a, c] of br.fork) struct.push(rodGeo(a, c, 0.006, 6));
      struct.push(rodGeo(br.fork[0][1], br.fork[1][1], 0.006, 6));
    }
    // Charnières des aiguilles : un gond debout au bord de la voie, sur une patte prise au fil du rail.
    for (const br of R.branches) {
      const [sx, sy, sz] = br.switch;
      const at = (d, y) => [sx - br.front[0] * d, y, sz - br.front[2] * d];
      const back = r + 0.014; // voir poseRamp
      struct.push(rodGeo(at(back, sy - off - 0.008), at(back, sy + 0.026), 0.0065, 10), rodGeo(at(back, sy - off), at(off, sy - off), 0.0065, 8));
    }
    add(struct, dark);
    // Liseré sous la poutre, à la couleur de l'instrument.
    const [ba, bb] = R.beam;
    group.add(new THREE.Mesh(sweepGeometry([[ba[0], ba[1] - 0.045, ba[2]], [bb[0], bb[1] - 0.045, bb[2]]], 0.012, 8), stripMat));
    // Molettes (disque et bandage) et aiguilles, instanciées.
    const n = R.branches.length;
    const wheelGeo = mergeGeometries([softCylinder(RAMP.wheel - 0.01, RAMP.wheel - 0.01, 0.026, 20).toNonIndexed(), softTorus(RAMP.wheel - 0.01, 0.011, 6, 20).rotateX(Math.PI / 2).toNonIndexed()].map((g) => {
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      return g;
    }));
    const wheels = new THREE.InstancedMesh(wheelGeo, chrome, n);
    const flaps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.035, 0.012).translate(0.08, 0, 0), brass, n);
    for (const m of [wheels, flaps]) {
      m.castShadow = true;
      m.traverse((o) => this.barrels.add(o));
      group.add(m);
    }
    const lips = R.branches.map((br, i) => {
      const c = tubes[i];
      return {
        br,
        axis: new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...br.axis)),
        pass: c.shots.map((s) => s.time - br.arrive),
        yaw: Math.atan2(-br.along[2], br.along[0]),
        side: Math.sign(br.along[0] * br.front[2] - br.along[2] * br.front[0]) || 1,
      };
    });
    return { wheels, flaps, lips };
  }

  /**
   * Relais en vol (voir relay.js) : potence plantée derrière la tourelle, bras et jambe de force,
   * moyeu de laiton cerclé d'un liseré ; de lui, un rayon par palette, et une tige qui descend à
   * l'attache de la palette. Les palettes, disques de laiton tournés vers la trajectoire, ont un
   * liseré qui s'allume à la couleur de la piste quand la bille les frappe.
   */
  makeRelay(b, group, { dark, steel, brass, chrome }, stripMat) {
    const struct = [];
    const fine = [];
    const gold = [];
    const rings = [];
    const all = [];
    for (const c of b.relay.chandeliers) {
      const [gx, , gz] = c.gallows;
      const top = c.armTop[1];
      // Potence : embase, fût, chapiteau.
      struct.push(lathe([[0, 0], [0.11, 0], [0.11, 0.05], [0.06, 0.09], [0.05, 0.14], [0.05, top - 0.03], [0.065, top], [0.065, top + 0.05], [0, top + 0.05]], 18).geometry.translate(gx, 0, gz));
      for (let y = 0.55, k = 0; y < top - 0.4; y += 0.5 + 0.13 * (k++ % 3)) gold.push(softTorus(0.053, 0.008, 6, 18).rotateX(Math.PI / 2).translate(gx, y, gz));
      struct.push(rodGeo(c.armTop, c.hubTop, 0.035, 12), rodGeo(...c.brace, 0.018, 8));
      // Moyeu : tambour sous le bras.
      const [hx, hy, hz] = c.hub;
      const H = c.hubTop[1] - hy;
      const R = RELAY.hubR;
      gold.push(lathe([[0, -0.04], [0.03, -0.04], [R - 0.02, 0], [R, 0.02], [R, H - 0.02], [R - 0.02, H], [0, H]], 24).geometry.translate(hx, hy, hz));
      rings.push(softTorus(R + 0.004, 0.009, 6, 24).rotateX(Math.PI / 2).translate(hx, hy + H * 0.55, hz));
      for (const p of c.paddles) {
        fine.push(rodGeo([hx, hy + 0.03, hz], p.spoke, 0.012, 8), rodGeo(p.spoke, p.plate.hook, 0.008, 6));
        gold.push(new THREE.SphereGeometry(0.02, 10, 8).translate(...p.spoke));
        // Attache : du bout de la tige au dos de la plaque.
        const back = p.plate.center.map((v, m) => v + p.plate.upIn[m] * (RELAY.paddle - 0.012) - p.normal[m] * (RELAY.plate / 2));
        fine.push(rodGeo(p.plate.hook, back, 0.008, 6));
        all.push(p);
      }
    }
    group.add(merged(struct, dark), merged(fine, steel), merged(gold, brass), merged(rings, stripMat, false));
    // Palettes : disque et liseré, instanciés. (Plates et chromées, elles renvoyaient les lampes en pastilles blanches.)
    const n = all.length;
    const plates = new THREE.InstancedMesh(paddleGeometry(), brass, n);
    const rims = fx(new THREE.InstancedMesh(softTorus(RELAY.paddle, 0.006, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n));
    rims.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    const m = new THREE.Matrix4();
    const one = new THREE.Vector3(1, 1, 1);
    all.forEach((p, i) => {
      m.compose(new THREE.Vector3(...p.plate.center), new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...p.normal)), one);
      plates.setMatrixAt(i, m);
      rims.setMatrixAt(i, m);
    });
    plates.castShadow = true;
    group.add(plates, rims);
    const cannon = (ci) => this.passes.cannons[b.relay.chandeliers[ci].launcher];
    // Instants de frappe de chaque palette.
    const hits = b.relay.chandeliers.flatMap((c, ci) =>
      c.paddles.map((p) => {
        const shots = cannon(ci).shots.filter((s) => s.index === p.index);
        return { times: shots.map((s) => s.time - s.station.flightIn), shots };
      }),
    );
    return { rims, hits, c: new THREE.Color(), idle: new THREE.Color(0.05, 0.05, 0.06) };
  }

  /** Liseré de chaque palette : vif au choc, puis s'éteint. */
  poseRelay(v, t) {
    v.hits.forEach((h, i) => {
      const k = upperBound(h.times, t) - 1;
      const dt = k >= 0 ? t - h.times[k] : Infinity;
      if (dt < 1) v.c.copy(this.trackColors[h.shots[k].track] ?? this.trackColors[0]).multiplyScalar(5 * Math.exp(-dt * 7) * (0.4 + 0.6 * h.shots[k].velocity)).add(v.idle);
      else v.c.copy(v.idle);
      v.rims.setColorAt(i, v.c);
    });
    v.rims.instanceColor.needsUpdate = true;
  }

  /** Molettes qui tournent ; aiguille de chaque piste ouverte au passage de sa bille. */
  poseRamp(v, t) {
    const m = this._m ??= new THREE.Matrix4();
    const q = this._q ??= new THREE.Quaternion();
    const spin = this._spin ??= new THREE.Quaternion();
    const pos = this._pos ??= new THREE.Vector3();
    const one = this._one ??= new THREE.Vector3(1, 1, 1);
    const r = this.batteries.find((x) => x.ramp === v).b.ramp.ballRadius;
    v.lips.forEach((lp, i) => {
      spin.setFromAxisAngle(UP, t * 30 + i);
      m.compose(pos.set(...lp.br.wheel), q.copy(lp.axis).multiply(spin), one);
      v.wheels.setMatrixAt(i, m);
      // Ouverte de 0,12 s avant le passage à 0,06 s après.
      const k = upperBound(lp.pass, t + 0.12) - 1;
      const dt = k >= 0 ? t - lp.pass[k] : 1;
      const open = dt < -0.12 || dt > 0.12 ? 0 : dt < -0.06 ? (dt + 0.12) / 0.06 : dt < 0.06 ? 1 : 1 - (dt - 0.06) / 0.06;
      const [sx, sy, sz] = lp.br.switch;
      const back = r + 0.014;
      // Charnière côté opposé à la piste ; l'aiguille pivote en travers du rail vers la piste.
      pos.set(sx - lp.br.front[0] * back, sy, sz - lp.br.front[2] * back);
      q.setFromAxisAngle(UP, lp.yaw + lp.side * 0.5 * easeOut(open));
      m.compose(pos, q, one);
      v.flaps.setMatrixAt(i, m);
    });
    v.wheels.instanceMatrix.needsUpdate = true;
    v.flaps.instanceMatrix.needsUpdate = true;
  }

  /** Cap et site de la tourelle pour la direction de tir `dir`, recul du fût, barillet tourné d'un cran par coup déjà tiré. */
  poseTurret(tv, dir, recoil, t) {
    const h = Math.hypot(dir[0], dir[2]);
    tv.yaw.rotation.y = Math.atan2(dir[0], dir[2]);
    tv.pitch.quaternion.setFromUnitVectors(UP, this._dir.set(0, dir[1], h).normalize());
    tv.slide.position.y = -0.04 * recoil;
    const k = upperBound(tv.launchTimes, t);
    const since = k > 0 ? t - tv.launchTimes[k - 1] : 1;
    const step = (2 * Math.PI) / REVOLVER.look.chambers;
    tv.spin.rotation.y = (k - 1 + easeOut(Math.min(1, since / 0.07))) * step;
  }

  /** Un tube : tige de la trappe à la rotule (bagues de laiton) s'il n'est pas sur une gerbe, rotule, fût fin pointé sur sa cible. */
  makeTube(c, group, { dark, steel, chrome, brass, bore }, standing = true) {
    const [px, py, pz] = c.pivot;
    const rb = c.ballRadius;
    const rs = standing ? rb + 0.02 : SHEAF_HUB.stem + 0.012; // tige
    if (standing) this.makeStem(c, group, { dark, brass }, rs);
    const joint = new THREE.Mesh(new THREE.SphereGeometry(Math.max(rs + 0.012, 0.076), 18, 12), chrome); // coiffe la tige, arrêtée 7 cm sous la rotule;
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

  makeBarrel(c, group, { steel, bore }, base = -0.06) {
    const [px, py, pz] = c.pivot;
    const rb = c.ballRadius;
    // Fût : la bille y naît, cachée, et sort par la bouche.
    const L = c.barrel;
    const r = rb + 0.012;
    const barrel = new THREE.Group();
    const tube = lathe(
      [
        [0, base],
        [r + 0.02, base],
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
      if (v.ramp && v.group.visible) this.poseRamp(v.ramp, t);
      if (v.relay && v.group.visible) this.poseRelay(v.relay, t);
      if (v.group.visible)
        for (const tv of v.tubes) {
          const { dir, recoil } = launcherPose(this.aim, tv.launcher, t);
          if (tv.turret) {
            this.poseTurret(tv, dir, recoil, t);
            tv.ringMat.emissive.copy(color);
            tv.ringMat.emissiveIntensity = 0.15 + 5 * recoil;
            busy = Math.max(busy, recoil);
            continue;
          }
          this._dir.set(dir[0], dir[1], dir[2]);
          tv.barrel.quaternion.setFromUnitVectors(UP, this._dir);
          tv.barrel.position.copy(tv.pivot).addScaledVector(this._dir, -(tv.recoil ?? 0.08) * recoil);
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
