import { aged, hornSegments, ribbed } from './style.js';
import * as THREE from 'three';
import { BallPool } from './ballPool.js';
import { StrikeLamp } from './strikes.js';
import { polyline, cupLift } from '../models/ballistics.js';
import { mat, fx, twoSided } from '../render/materials.js';
import { lathe, rod, roundedBox, V } from './parts.js';
import { upperBound, springSum } from '../core/util.js';
import { tone } from '../core/theme.js';
import { basic, dulled, wellColor } from '../render/nodes.js';
import { sweepGeometry } from './trunksView.js';
import { buildMachines, ridePaint } from './circuitView.js';
import { softCylinder, softTorus } from './machineKit.js';

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** Axe d'un tuyau (polyligne du modèle) vu comme une courbe Three. */
class PathCurve extends THREE.Curve {
  constructor(path) {
    super();
    this.path = path;
    this._p = [0, 0, 0];
  }

  getPoint(u, target = new THREE.Vector3()) {
    this.path.pointAt(this.path.length * u, this._p);
    return target.set(this._p[0], this._p[1], this._p[2]);
  }
}

/** Monte la rangée de billes d'un modèle sur sa vue : `view.rowView`, mis à jour par la vue. */
export function attachRow(view, model, trackColors, group, look) {
  view.rowView = new BallRowView(model.row, trackColors, group, look);
  view.balls = view.rowView.balls;
  view.trails = view.rowView.trails;
}

/**
 * Rendu d'une rangée de stations de billes (voir ballRow.js) : rampe et collecteur,
 * une buse et un cornet par cible, les billes, et l'éclat des bouches au tir et à la
 * capture. Les pièces sont ajoutées à `group` (repère local de l'instrument).
 * `look` : métaux du circuit (`pipe`) et des cornets (`horn`), noms de matériaux de `mat`,
 * accordés à la facture de l'instrument.
 */
export class BallRowView {
  constructor(row, trackColors, group, { pipe: pipeMetal = 'steel', horn: hornMetal = 'brass' } = {}) {
    this.row = row;
    this.trackColors = trackColors;
    const o = row.options;
    const R = o.pipeRadius;
    const r = row.tubeRadius;
    const steel = twoSided(mat[pipeMetal]());
    const brass = twoSided(mat[hornMetal]());
    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const bore = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });

    // Circuit : collecteur, coude, rampe ; bouchons aux deux bouts.
    const path = polyline(row.loop);
    // De verre : on y voit rouler les billes, de la machine à leur buse et du cornet à la sortie
    // (dessinées avec le réseau, voir lineBalls).
    const glass = mat.glass();
    const pipe = new THREE.Mesh(new THREE.TubeGeometry(new PathCurve(path), Math.ceil(path.length / 0.04), R, 20), glass);
    pipe.renderOrder = 2;
    group.add(pipe);
    // Bagues de laiton, régulières : elles disent la forme du verre.
    const bands = row.gated ? 0 : Math.max(2, Math.round(path.length / 0.55)); // (trappes : les brides des cornets suffisent)
    const bandGeo = softTorus(R + 0.003, 0.006, 8, 32);
    for (let i = 1; i < bands; i++) {
      const band = new THREE.Mesh(bandGeo, brass);
      // (Entre deux billes : au droit d'une cible, les mains d'une billote la frôleraient.)
      const mid = (path.length * i) / bands;
      const room = (s) => Math.min(0.09, ...row.stations.map((st) => Math.abs(st.hit[0] - path.pointAt(s)[0])));
      const s = [0, 0.03, -0.03, 0.06, -0.06, 0.09, -0.09, 0.12, -0.12].map((d) => mid + d).reduce((a, b) => (room(b) > room(a) + 0.01 ? b : a));
      band.position.set(...path.pointAt(s));
      band.quaternion.setFromUnitVectors(Z, V(...path.tangentAt(s)));
      group.add(band);
    }
    // Bouchons aux deux bouts ; rangée jouée de loin : le collecteur s'ouvre côté retour, un seul bouchon.
    // … et une bague ouverte au bout de la rampe, par où entrent les billes.
    const mouthRing = (p) => {
      const ring = new THREE.Mesh(softTorus(R + 0.004, 0.011, 10, 32), chrome);
      ring.position.set(...p);
      ring.quaternion.setFromUnitVectors(Z, V(1, 0, 0));
      group.add(ring);
    };
    if (!row.remote) mouthRing(row.loop[row.loop.length - 1]);
    for (const p of [row.loop[0]]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(R * 1.02, 16, 10), chrome);
      cap.position.set(...p);
      group.add(cap);
    }
    // Collecteurs supplémentaires (touches noires) : droits, bouchés à gauche, raccordés au coude à droite.
    for (const [a, b] of row.pipes ?? []) {
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(V(...a), V(...b)), 1, R, 20), glass);
      tube.renderOrder = 2;
      group.add(tube);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(R * 1.02, 16, 10), chrome);
      cap.position.set(...a);
      group.add(cap);
    }
    // Machines d'alimentation et de retour, aux deux bouts de la rangée (voir circuitView.js).
    if (row.machines) {
      // Poutre du parcours de retour : peinte à la couleur de la piste qui joue le plus.
      const played = new Map();
      // (Jouée de loin, la rangée n'a plus de tirs à elle : ses cibles gardent leurs notes.)
      const notes = row.shots.length ? row.shots : row.stations.flatMap((st) => st.target?.hits ?? st.target?.notes ?? []);
      for (const s of notes) played.set(s.track, (played.get(s.track) ?? 0) + 1);
      const track = [...played].sort((a, b) => b[1] - a[1])[0]?.[0];
      this.machines = buildMachines(row, group, { metal: steel, dark, chrome, paint: ridePaint(trackColors, track) });
    }
    // (Trappes de la machine unique : le bâti porte la rangée.)
    for (const [x, y, z] of row.gated ? [] : row.posts) {
      group.add(rod(V(x, 0, z), V(x, y, z), 0.04, dark, 12));
      const foot = new THREE.Mesh(softCylinder(0.12, 0.15, 0.05, 20), dark);
      foot.position.set(x, 0.025, z);
      group.add(foot);
    }
    if (!row.gated && row.posts.length) this.buildCradles(group, { brass, dark });
    if (row.strut) group.add(rod(V(...row.strut[0]), V(...row.strut[1]), 0.03, dark, 10));

    // Buses et cornets : mêmes pièces pour toutes les cibles.
    const reach = o.reach;
    // Buses et cornets s'arrêtent à la paroi du tuyau de verre (et le recul des buses n'y entre pas).
    const stop = R + 0.026;
    const nozzleGeo = softCylinder(r, r, reach - stop, 16, 1, true);
    nozzleGeo.translate(0, -(reach - stop) / 2, 0); // de la bouche (origine) vers la rampe (−y)
    const hornProfile = (length) => [
      [r, -length],
      [r, -0.13],
      // Pavillon repoussé au tour : galbe continu, bord roulé sur un jonc.
      ...Array.from({ length: 9 }, (_, k) => [r + (row.hornRadius - r) * ((k + 1) / 9) ** 2.1, -0.13 + (0.128 * (k + 1)) / 9]),
      [row.hornRadius + 0.004, 0.004],
      [row.hornRadius + 0.009, 0.004],
      [row.hornRadius + 0.011, -0.001],
      [row.hornRadius + 0.009, -0.006],
      [row.hornRadius + 0.004, -0.006],
    ];
    const discGeo = new THREE.CircleGeometry(r * 0.97, 14);
    const collarGeo = softTorus(r + 0.004, 0.007, 6, 20);
    const count = row.stations.length;
    // Anneaux lumineux, instanciés : couleur de la piste, vive au tir et à la capture.
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const rings = (radius, tube) => {
      const mesh = fx(new THREE.InstancedMesh(softTorus(radius, tube, 6, 44), ringMat, count));
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    };
    this.nozzleRings = rings(r + 0.005, 0.009);
    this.catchRings = rings(row.hornRadius - 0.004, 0.0028); // un filet, juste sous le bord roulé
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    // Rangée jouée de loin (voir remoteRow) : ni rampe ni buses, seulement les cornets.
    if (row.remote) this.nozzleRings.visible = false;
    // Gouttière commune (claviers « piano droit ») au lieu des cornets.
    if (row.catchStyle === 'trough') this.buildTrough(group, { brass, dark });
    // Buses et colliers de toute la rangée : deux maillages instanciés (voir updateNozzles).
    this.nozzleRest = [];
    this.catchRest = [];
    if (!row.remote) {
      this.nozzles = new THREE.InstancedMesh(nozzleGeo, steel, count);
      this.collars = new THREE.InstancedMesh(collarGeo, chrome, count);
      for (const mesh of [this.nozzles, this.collars]) {
        mesh.castShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.unfold = true; // pièces solides : l'export et le contrôle des collisions les déplient
        group.add(mesh);
      }
    }
    // Fourreaux : fixés au tuyau de verre, les buses y coulissent au recul (sans eux, un jour de 26 mm les en séparait).
    const guides = row.remote ? null : new THREE.InstancedMesh(
      new THREE.LatheGeometry([[r + 0.002, 0], [r + 0.017, 0], [r + 0.017, 0.006], [r + 0.009, 0.008], [r + 0.009, 0.048], [r + 0.007, 0.05], [r + 0.002, 0.05], [r + 0.002, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 24),
      brass, count);
    if (guides) {
      guides.castShadow = guides.receiveShadow = true;
      guides.frustumCulled = false;
      guides.userData.unfold = true;
      group.add(guides);
    }
    row.stations.forEach((st, i) => {
      if (row.remote) {
        this.addHorn(st, i, group, { hornProfile, brass, bore, discGeo, m, q, one });
        return;
      }
      // Bouche de la buse : celle du tir, ou, avec renvoi, celle qui tire à la verticale vers la palette.
      const mouth = V(...(st.kick ? st.kick.from : st.mouth));
      const out = V(...st.feed.tangentAt(st.feed.length)); // sens de sortie de la bille
      // Buse et collier : instanciés, posés à chaque image (recul au tir, voir updateNozzles).
      // La buse est plus longue ou plus courte selon la frappe (hors de la hauteur commune).
      this.nozzleRest[i] = { mouth, out, up: new THREE.Quaternion().setFromUnitVectors(UP, out), z: new THREE.Quaternion().setFromUnitVectors(Z, out), sy: (st.feed.length - stop) / (reach - stop) };
      guides.setMatrixAt(i, m.compose(mouth.clone().addScaledVector(out, R + 0.002 - st.feed.length), this.nozzleRest[i].up, one));
      const back = new THREE.Mesh(discGeo, bore);
      back.position.copy(mouth).addScaledVector(out, -(st.feed.length - stop));
      back.quaternion.setFromUnitVectors(Z, out);
      this.nozzleRings.setMatrixAt(i, m.compose(mouth, q.setFromUnitVectors(Z, out), one));

      group.add(back);
      this.addHorn(st, i, group, { hornProfile, brass, bore, discGeo, m, q, one });
    });

    if (!row.remote && row.stations.some((st) => st.kick)) this.buildPaddles(group, { brass, dark, chrome });
    if (row.kind === 'cups' && !row.ownCups) this.buildCups(group, { brass, chrome, dark }); // ownCups : l'instrument porte ses cuvettes (pistons des cors)
    this.pool = new BallPool(group, row.ballRadius, row.maxBalls, { plays: true });
    // (Des cordes serrées : à pleine force, la lampe en allumait cinq pour une seule note.)
    this.strikeLamp = new StrikeLamp(group, row.shots, this.trackColors, row.stations.some((st) => st.target?.span !== undefined) ? 0.35 : 1);
    this.balls = this.pool.balls;
    this.trails = this.pool.trails;
    this._c = new THREE.Color();
    this._idle = new THREE.Color();
    this._idle.setHex(tone(0xffc46b)).multiplyScalar(0.12);
    if (this.paddle) this.updatePaddles(-100);
  }

  /**
   * Palettes de renvoi (voir withKick, ballistics.js) : au-dessus de chaque buse, une palette de
   * laiton portée par une fourche plantée sur la buse (deux tiges de part et d'autre du passage
   * de la bille) et articulée sur une broche. La bille monte, frappe sa face inférieure et part
   * vers sa cible ; la palette encaisse le choc (elle bascule un instant) et son liseré
   * s'allume dans la couleur de la piste.
   */
  buildPaddles(group, { brass, dark, chrome }) {
    const row = this.row;
    const b = row.ballRadius;
    const sts = row.stations.filter((st) => st.kick);
    const n = row.stations.length;
    // Rangée serrée (harpe de 34 cordes) : palette et fourche tiennent dans l'écart entre deux
    // stations, sans toucher la palette ni la bille d'à côté.
    const xs = row.stations.map((st) => st.hit[0]).sort((p, q) => p - q);
    const gap = Math.min(Infinity, ...xs.slice(1).map((x, i) => x - xs[i]).filter((d) => d > 0.02));
    const pr = Math.min(b * 1.9, gap / 2 - 0.003); // rayon de la palette
    const a = Math.min(b + 0.03, gap - b - 0.012); // demi-écart de la fourche
    const plateGeo = softCylinder(pr, pr * 0.92, 0.014, 28);
    const rimGeo = softTorus(pr * 0.97, 0.006, 6, 28);
    rimGeo.rotateX(Math.PI / 2);
    rimGeo.translate(0, -0.008, 0);
    const unit = new THREE.CylinderGeometry(1, 1, 1, 8); // géométrie unité mise à l'échelle : un congé y serait déformé
    unit.translate(0, 0.5, 0);
    const plates = new THREE.InstancedMesh(plateGeo, brass, n);
    const rims = fx(new THREE.InstancedMesh(rimGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n));
    rims.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    const arms = new THREE.InstancedMesh(unit, dark, 4 * n);
    const pins = new THREE.InstancedMesh(softCylinder(0.011, 0.011, 2 * a + 0.03, 10).rotateZ(Math.PI / 2), chrome, n);
    for (const mesh of [plates, rims, arms, pins]) {
      mesh.frustumCulled = false;
      mesh.count = n;
      mesh.userData.unfold = true; // contrôle des collisions : chaque instance est une pièce
    }
    arms.count = 4 * n;
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    this.paddle = row.stations.map((st, i) => {
      if (!st.kick) {
        for (const mesh of [plates, rims, pins]) mesh.setMatrixAt(i, hidden);
        for (let k = 0; k < 4; k++) arms.setMatrixAt(4 * i + k, hidden);
        return null;
      }
      const nrm = V(...st.kick.normal);
      const D = V(...st.kick.at);
      // Palette : sa face inférieure tangente à la bille au point de renvoi.
      const P = D.clone().addScaledVector(nrm, -(b + 0.007 + 0.002));
      // Broche : derrière la palette, décalée dans son plan (la poussée de la bille la fait basculer).
      const side = new THREE.Vector3(1, 0, 0).cross(nrm).normalize();
      const S = P.clone().addScaledVector(nrm, -0.035).addScaledVector(side, side.y > 0 ? pr * 0.8 : -pr * 0.8);
      const from = V(...st.kick.from);
      // Fourche : de la bouche de la buse à la broche, de part et d'autre du passage de la bille.
      const rt = row.tubeRadius;
      [-a, a].forEach((dx, k) => {
        const A = from.clone().add(V(dx, -0.06, 0));
        const B = S.clone().add(V(dx, 0, 0));
        const dir = B.clone().sub(A);
        arms.setMatrixAt(4 * i + k, m.compose(A, q.setFromUnitVectors(UP, dir.clone().normalize()), new THREE.Vector3(0.007, dir.length(), 0.007)));
        // Patte : de la paroi de la buse au pied de la tige.
        const w = V(Math.sign(dx), 0, 0);
        arms.setMatrixAt(4 * i + 2 + k, m.compose(from.clone().add(V(Math.sign(dx) * (rt - 0.002), -0.06, 0)), q.setFromUnitVectors(UP, w), new THREE.Vector3(0.008, Math.max(0.004, a - rt + 0.006), 0.008)));
      });
      pins.setMatrixAt(i, m.makeTranslation(S.x, S.y, S.z));
      const rest = new THREE.Quaternion().setFromUnitVectors(UP, nrm.clone().negate()); // face inférieure (−y local) vers la bille
      return { st, S, offset: P.clone().sub(S), rest, swing: side.y > 0 ? 1 : -1 };
    });
    group.add(plates, rims, arms, pins);
    Object.assign(this, { plates, rims });
    this._pq = new THREE.Quaternion();
    this._pv = new THREE.Vector3();
  }

  /** Basculement des palettes au choc, et liseré à la couleur de la piste. */
  updatePaddles(t) {
    const m = this._m ?? (this._m = new THREE.Matrix4());
    const X = new THREE.Vector3(1, 0, 0);
    const one = new THREE.Vector3(1, 1, 1);
    this.paddle.forEach((p, i) => {
      if (!p) return;
      const st = p.st;
      const k = upperBound(st.shots, t + st.flightIn, (s) => s.time) - 1;
      const shot = k >= 0 && !st.shots[k].pass ? st.shots[k] : null;
      const dt = shot ? t - (shot.time - st.flightIn) : Infinity;
      const kickA = dt < 1 ? 0.3 * (0.5 + 0.5 * shot.velocity) * Math.exp(-dt * 9) * Math.sin(dt * 30) : 0;
      this._pq.setFromAxisAngle(X, p.swing * kickA);
      this._pv.copy(p.offset).applyQuaternion(this._pq).add(p.S);
      const q = this._pq.clone().multiply(p.rest);
      m.compose(this._pv, q, one);
      this.plates.setMatrixAt(i, m);
      this.rims.setMatrixAt(i, m);
      const level = dt < 1 ? Math.exp(-dt * 7) * (0.4 + 0.6 * shot.velocity) : 0;
      if (shot) this._c.copy(this.trackColors[shot.track]).multiplyScalar(5 * level).add(this._idle);
      else this._c.copy(this._idle);
      this.rims.setColorAt(i, this._c);
    });
    this.plates.instanceMatrix.needsUpdate = true;
    this.rims.instanceMatrix.needsUpdate = true;
    this.rims.instanceColor.needsUpdate = true;
  }

  /**
   * Gouttière : un bac ouvert qui couvre toutes les arrivées (les deux rangées d'un clavier),
   * à fond plat, où la bille tombe avant de filer par le trou de sa touche.
   */
  buildTrough(group, { brass, dark }) {
    const row = this.row;
    const r = row.ballRadius;
    const xs = row.stations.map((st) => st.catch[0]);
    const zs = row.stations.map((st) => st.catch[2]);
    const y = row.stations[0].catch[1];
    const x0 = Math.min(...xs) - 0.12;
    const x1 = Math.max(...xs) + 0.12;
    const z0 = Math.min(...zs) - row.hornRadius - 0.02;
    const z1 = Math.max(...zs) + row.hornRadius + 0.02;
    const bottom = y - row.troughDepth; // dessus du fond
    const lip = y + 0.015;
    const t = 0.012;
    const floor = roundedBox(x1 - x0, t, z1 - z0, 0.004, mat.basin());
    floor.position.set((x0 + x1) / 2, bottom - t / 2, (z0 + z1) / 2);
    group.add(floor);
    for (const z of [z0, z1]) {
      const wall = roundedBox(x1 - x0, lip - bottom + t, t, 0.004, brass);
      wall.position.set((x0 + x1) / 2, (lip + bottom - t) / 2, z);
      group.add(wall);
    }
    for (const x of [x0, x1]) {
      const end = roundedBox(t, lip - bottom + t, z1 - z0, 0.004, brass);
      end.position.set(x, (lip + bottom - t) / 2, (z0 + z1) / 2);
      group.add(end);
    }
    // Lèvres roulées en haut des longs bords.
    for (const z of [z0, z1]) group.add(rod(V(x0, lip, z), V(x1, lip, z), 0.012, brass, 8));
    this.troughGeo = { bottom, r };
  }

  /**
   * Chandelles sous les collecteurs : à mi-chemin de deux cornets, tous les 80 cm environ, un pied, une tige et
   * une fourche de laiton où repose le verre. Sans elles, trois mètres de tube tiennent par les deux bouts.
   */
  buildCradles(group, { brass, dark }) {
    const row = this.row;
    const R = row.options.pipeRadius;
    const xs = row.stations.map((st) => st.drain.points.at(-1)[0]).sort((a, b) => a - b);
    const [a, b] = row.loop;
    for (const [p, q] of [[a, b], ...(row.pipes ?? [])]) {
      const [y, z] = [p[1], p[2]];
      const [lo, hi] = [Math.min(p[0], q[0]) + 0.3, Math.max(p[0], q[0]) - 0.3];
      if (y - R < 0.09 || hi - lo < 0.3) continue;
      const gaps = xs.slice(1).map((x, i) => ({ x: (x + xs[i]) / 2, w: x - xs[i] })).filter((g) => g.x > lo && g.x < hi && g.w > 0.05);
      const n = Math.max(1, Math.round((hi - lo) / 0.8));
      const used = new Set();
      for (let i = 0; i < n; i++) {
        const want = lo + ((hi - lo) * (i + 0.5)) / n;
        const g = gaps.reduce((m, c) => (!m || Math.abs(c.x - want) < Math.abs(m.x - want) ? c : m), null);
        if (!g || used.has(g.x)) continue;
        used.add(g.x);
        const top = y - R - 0.002;
        group.add(rod(V(g.x, 0, z), V(g.x, top - 0.012, z), 0.011, dark, 10));
        group.add(lathe([[0.001, 0], [0.05, 0], [0.05, 0.006], [0.02, 0.014], [0.014, 0.03], [0.011, 0.03]], 20, dark).translateX(g.x).translateZ(z));
        // Berceau : une demi-bague sous le tube.
        const cradle = new THREE.Mesh(new THREE.TorusGeometry(R + 0.007, 0.006, 8, 20, Math.PI), brass);
        cradle.rotation.set(0, Math.PI / 2, 0);
        cradle.rotation.x = Math.PI;
        cradle.position.set(g.x, y, z);
        cradle.castShadow = true;
        group.add(cradle);
      }
    }
  }

  /** Cornet d'une cible : il reçoit la bille après la frappe et la verse au collecteur. */
  addHorn(target, i, group, { hornProfile, brass, bore, discGeo, m, q, one }) {
    // Cible jouée de loin : le cornet choisi pour les lobs (voir steeperStation, passes.js).
    const st = target.passHorn ?? target;
    const caught = V(...st.catch);
    const into = V(...st.drain.tangentAt(0)); // sens d'entrée de la bille
    if (this.row.catchStyle === 'trough') {
      // Trou au fond du bac, et descente jusqu'au collecteur.
      const { bottom } = this.troughGeo;
      const end = V(...st.drain.points[st.drain.points.length - 1]);
      end.y += this.row.options.pipeRadius - 0.004;
      const hole = new THREE.Mesh(discGeo, this.well ??= Object.assign(basic({ color: 0xffffff }), { colorNode: wellColor() }));
      hole.position.set(caught.x, bottom + 0.002, caught.z);
      hole.rotation.x = -Math.PI / 2;
      hole.scale.setScalar(1.15);
      group.add(hole, rod(V(caught.x, bottom - 0.012, caught.z), end, this.row.tubeRadius, brass, 12, { exact: true }));
      this.catchRest[i] = { p: V(caught.x, bottom + 0.004, caught.z), q: q.clone().setFromUnitVectors(Z, into) };
      this.catchRings.setMatrixAt(i, m.compose(this.catchRest[i].p, this.catchRest[i].q, one));
      return;
    }
    const horn = lathe(hornProfile(st.drain.length - this.row.options.pipeRadius + 0.004), hornSegments(40), (this.hornMat ??= dulled(Object.assign(brass.clone(), { vertexColors: true }))));
    ribbed(horn.geometry, this.row.tubeRadius * 1.1, this.row.hornRadius);
    aged(horn.geometry, i + 5 * this.row.stations.length, this.row.tubeRadius, this.row.hornRadius);
    horn.position.copy(caught);
    horn.quaternion.setFromUnitVectors(UP, into.clone().negate());
    const bottom = new THREE.Mesh(discGeo, bore);
    bottom.position.copy(caught).addScaledVector(into, Math.min(st.hideOut + 0.06, st.drain.length - this.row.options.pipeRadius));
    bottom.quaternion.setFromUnitVectors(Z, into);
    this.catchRest[i] = { p: caught.clone().addScaledVector(into, -0.008), q: q.clone().setFromUnitVectors(Z, into) };
    this.catchRings.setMatrixAt(i, m.compose(this.catchRest[i].p, this.catchRest[i].q, one));
    group.add(horn);
    if (!this.row.gated) group.add(bottom);
    {
      // Té du collecteur : un épaulement au pied du cornet, une bride autour du verre.
      const R = this.row.options.pipeRadius;
      const rt = this.row.tubeRadius;
      const foot = lathe([[rt + 0.001, 0.03], [rt + 0.006, 0.03], [rt + 0.007, 0.012], [rt + 0.013, 0.004], [rt + 0.013, -0.012], [rt + 0.001, -0.012]], 24, brass);
      const end = V(...st.drain.points.at(-1));
      foot.position.copy(end).addScaledVector(into, -R);
      foot.quaternion.copy(horn.quaternion);
      const strap = new THREE.Mesh(softTorus(R + 0.003, 0.0045, 8, 28), brass);
      strap.position.copy(end);
      strap.quaternion.setFromUnitVectors(Z, V(1, 0, 0));
      group.add(foot, strap);
    }
  }

  /**
   * Coupelles à poussoir : une cuvette de laiton sur une tige qui coulisse dans un
   * fourreau, porté par une traverse. La cuvette et sa tige bougent (instanciées) ; une
   * bague s'allume tant que la bille tient la note.
   */
  buildCups(group, { brass, chrome, dark }) {
    const row = this.row;
    const b = row.ballRadius;
    const count = row.stations.length;
    const Rc = 1.6 * b; // rayon de courbure de la cuvette : la bille repose au fond
    const dishGeo = new THREE.LatheGeometry(
      Array.from({ length: 9 }, (_, i) => {
        const a = (i / 8) * 0.87;
        return new THREE.Vector2(Math.max(1e-4, Rc * Math.sin(a)), Rc * (1 - Math.cos(a)));
      }),
      24,
    );
    const rodLen = 0.24;
    const rodGeo = softCylinder(0.011, 0.011, rodLen, 8);
    rodGeo.translate(0, -rodLen / 2, 0);
    const instanced = (geometry, material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    };
    this.dishes = instanced(dishGeo, brass);
    this.rods = instanced(rodGeo, chrome);
    this.holdRings = fx(new THREE.InstancedMesh(softTorus(0.03, 0.008, 6, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), count));
    this.holdRings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.holdRings.frustumCulled = false;
    group.add(this.holdRings);
    const sleeveGeo = softCylinder(0.022, 0.026, 0.12, 12);
    const m = new THREE.Matrix4();
    const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    row.stations.forEach((st, i) => {
      const [, y0, z0] = st.hit;
      const railY = y0 - b - 0.2;
      const sleeve = new THREE.Mesh(sleeveGeo, dark);
      sleeve.position.set(st.hit[0], railY + 0.04, z0);
      group.add(sleeve);
      this.holdRings.setMatrixAt(i, m.compose(new THREE.Vector3(st.hit[0], railY + 0.11, z0), flat, new THREE.Vector3(1, 1, 1)));
    });
    // Traverse des fourreaux, sur deux pieds (une par rang).
    for (const rank of new Set(row.stations.map((st) => st.tier ?? 0))) this.buildCupRail(group, row.stations.filter((st) => (st.tier ?? 0) === rank), dark);
    this._m = new THREE.Matrix4();
  }

  buildCupRail(group, stations, dark) {
    const row = this.row;
    const [, y0, z0] = stations[0].hit;
    const railY = y0 - row.ballRadius - 0.2;
    const ends = [row.loop[0][0], row.posts[1][0]];
    const x0 = Math.min(...ends) + 0.12;
    const x1 = Math.max(...ends) - 0.12;
    // La traverse va jusqu'au dernier fourreau, même s'il est au-delà des pieds.
    const xs = stations.map((st) => st.hit[0]);
    group.add(rod(V(Math.min(x0, ...xs.map((x) => x - 0.05)), railY, z0), V(Math.max(x1, ...xs.map((x) => x + 0.05)), railY, z0), 0.028, dark, 12));
    for (const x of [x0, x1]) {
      group.add(rod(V(x, 0, z0), V(x, railY, z0), 0.03, dark, 12));
      const foot = new THREE.Mesh(softCylinder(0.09, 0.11, 0.04, 16), dark);
      foot.position.set(x, 0.02, z0);
      group.add(foot);
    }
  }

  /** Bas de la tige du poussoir d'une coupelle (repère de l'instrument) : là où s'accroche une vergette. */
  cupGrip(st) {
    return [st.hit[0], st.hit[1] - this.row.ballRadius - 0.24, st.hit[2]];
  }

  /**
   * Vergettes : de la tige de chaque coupelle à l'organe qu'elle actionne (soupape, déclencheur…).
   * `paths[i]` : polyligne qui part du bas de la tige (voir cupGrip), ou null. La vergette
   * descend avec la coupelle quand la bille l'enfonce.
   */
  linkCups(group, paths, { rodMat = mat.gunmetal(), knobMat = mat.brass() } = {}) {
    const knobGeo = new THREE.SphereGeometry(0.012, 10, 8);
    this.links = paths.map((pts) => {
      if (!pts) return null;
      const link = new THREE.Group();
      for (let k = 1; k < pts.length; k++) link.add(rod(V(...pts[k - 1]), V(...pts[k]), 0.006, rodMat, 6));
      for (const p of [pts[0], pts[pts.length - 1]]) {
        const knob = new THREE.Mesh(knobGeo, knobMat);
        knob.position.set(...p);
        link.add(knob);
      }
      group.add(link);
      return link;
    });
  }

  updateCups(t) {
    const row = this.row;
    const b = row.ballRadius;
    row.stations.forEach((st, i) => {
      const k = upperBound(st.shots, t, (s) => s.time) - 1;
      const shot = st.shots[k];
      const lift = shot ? cupLift(st, t - shot.time, shot.hold, shot.hops) : 0;
      if (this.links?.[i]) this.links[i].position.y = lift;
      const held = shot && t - shot.time < shot.hold;
      this._m.makeTranslation(st.hit[0], st.hit[1] - b + lift, st.hit[2]);
      this.dishes.setMatrixAt(i, this._m);
      this.rods.setMatrixAt(i, this._m);
      if (held) this._c.copy(this.trackColors[shot.track]).multiplyScalar(2.5 + 2.5 * shot.velocity);
      else this._c.copy(this._idle);
      this.holdRings.setColorAt(i, this._c);
    });
    this.dishes.instanceMatrix.needsUpdate = true;
    this.rods.instanceMatrix.needsUpdate = true;
    this.holdRings.instanceColor.needsUpdate = true;
  }

  /**
   * Mouvement secondaire des buses : au tir, la bouffée d'air gonfle la buse un instant et
   * la fait reculer le long de son axe ; elle revient en oscillant (ressort amorti, un ou deux
   * centimètres pour une note forte). Le recul rentre dans la rampe : rien ne dépasse.
   */
  updateNozzles(t) {
    const m = (this._m ??= new THREE.Matrix4());
    const s = this._sv ??= new THREE.Vector3();
    const p = this._pv ??= new THREE.Vector3();
    this.row.stations.forEach((st, i) => {
      const rest = this.nozzleRest[i];
      if (!rest) return;
      const kT = st.kick ? st.kick.T : 0;
      // Une note servie par un canon de passe ne passe pas par la buse.
      st._fires ??= st.shots.filter((h) => !h.pass).map((h) => ({ time: h.time - st.flightIn - kT, velocity: h.velocity ?? 1 }));
      const kick = springSum(st._fires, t, { omega: 34, zeta: 0.22, amp: (e) => 0.024 * (0.4 + 0.6 * e.velocity) });
      const k = upperBound(st._fires, t, (e) => e.time) - 1;
      const since = k >= 0 ? t - st._fires[k].time : Infinity;
      const puff = since < 0.25 ? 0.22 * st._fires[k].velocity * Math.exp(-since * 22) : 0;
      // Recul franc vers la rampe, rebond vers l'avant retenu (la bouche ne s'avance que de peu).
      p.copy(rest.mouth).addScaledVector(rest.out, kick > 0 ? -kick : -0.35 * kick);
      this.nozzles.setMatrixAt(i, m.compose(p, rest.up, s.set(1 + puff, rest.sy, 1 + puff)));
      this.collars.setMatrixAt(i, m.compose(p.addScaledVector(rest.out, -0.06), rest.z, s.set(1 + puff, 1 + puff, 1)));
      this.nozzleRings.setMatrixAt(i, m.compose(p.addScaledVector(rest.out, 0.06), rest.z, s.set(1 + puff * 0.6, 1 + puff * 0.6, 1)));
    });
    this.nozzles.instanceMatrix.needsUpdate = true;
    this.collars.instanceMatrix.needsUpdate = true;
    this.nozzleRings.instanceMatrix.needsUpdate = true;
  }

  /**
   * Anneau du cornet : il sursaute quand la bille y tombe (il s'élargit d'un coup puis revient
   * en oscillant). Instancié : rien ne coûte de plus que la pose des matrices.
   */
  updateCatchRings(t) {
    const m = (this._m ??= new THREE.Matrix4());
    const s = (this._sv ??= new THREE.Vector3());
    this.row.stations.forEach((st, i) => {
      const rest = this.catchRest[i];
      if (!rest) return;
      // Même instant que l'éclat de l'anneau (voir update) : capture après le vol et la tenue.
      const flightOut = (st.passHorn ?? st).flightOut;
      const k = upperBound(st.shots, t, (h) => h.time + flightOut + (h.hold ?? 0)) - 1;
      const h = st.shots[k];
      const since = h ? t - (h.time + flightOut + (h.hold ?? 0)) : Infinity;
      const pop = since < 0.4 ? 0.3 * (0.4 + 0.6 * (h.velocity ?? 1)) * Math.exp(-since * 11) * Math.cos(since * 38) : 0;
      this.catchRings.setMatrixAt(i, m.compose(rest.p, rest.q, s.set(1 + pop, 1 + pop, 1 + pop * 0.5)));
    });
    this.catchRings.instanceMatrix.needsUpdate = true;
  }

  update(t) {
    const row = this.row;
    this.machines?.update(t);
    if (this.nozzles) this.updateNozzles(t);
    this.updateCatchRings(t);
    if (this.dishes) this.updateCups(t);
    this.pool.drawStations(t, row.shots, row, this.trackColors);
    this.strikeLamp.update(t);
    row.stations.forEach((st, i) => {
      const glow = (mesh, offset) => {
        const k = upperBound(st.shots, t - offset, (s) => s.time) - 1;
        // Une note servie par un canon de passe n'allume pas la buse.
        const fired = k >= 0 && !(st.shots[k].pass && mesh === this.nozzleRings);
        const level = fired ? (0.4 + 0.6 * st.shots[k].velocity) * Math.exp(-(t - offset - st.shots[k].time) * 11) : 0;
        if (k >= 0) this._c.copy(this.trackColors[st.shots[k].track]).multiplyScalar(5 * level).add(this._idle);
        else this._c.copy(this._idle);
        mesh.setColorAt(i, this._c);
      };
      glow(this.nozzleRings, -st.flightIn - (st.kick?.T ?? 0));
      // Coupelles : le cornet s'allume quand la bille éjectée y tombe, après la tenue de la note.
      const k = upperBound(st.shots, t, (s) => s.time + (s.hold ?? 0)) - 1;
      glow(this.catchRings, (st.passHorn ?? st).flightOut + (k >= 0 ? st.shots[k].hold ?? 0 : 0));
    });
    this.nozzleRings.instanceColor.needsUpdate = true;
    this.catchRings.instanceColor.needsUpdate = true;
    if (this.paddle) this.updatePaddles(t);
  }
}
