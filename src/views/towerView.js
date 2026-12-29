import { wheelHoles } from './style.js';
import { still } from './weld.js';
import { buildCarcass, STOUT } from './carcass.js';
import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeGeometries } from './merge.js';
import { mat, mechanismMaterial, scoreMaterial, wheelMaterial } from '../render/materials.js';
import { beamOf } from '../models/stays.js';
import { towerBalls, towerCrowd, combAt, NOTE, STAR, starWay } from '../models/tower.js';
import { mintBalls, mintCrowd } from '../models/mint.js';
import { plateAt } from '../models/sorter.js';
import { pullAt } from '../models/command.js';
import { frameOf } from '../models/passes.js';
import { polyline } from '../models/ballistics.js';
import { sweepGeometry } from './trunksView.js';
import { railPair, ridePaint } from './circuitView.js';
import { between, hewn, Kit, nut, rod, rbox, cylinder, ring, softCylinder, toX, toZ, turn } from './machineKit.js';
import { MACHINE_WOOD } from './parts.js';
import { BallPool } from './ballPool.js';
import { RAW } from './strikes.js';
import { DropView } from './dropView.js';
import { overgrow } from './overgrowth.js';
import { theme } from '../core/theme.js';
import { clamp, lerp, lowerBound, smoothstep, upperBound } from '../core/util.js';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** Trappe d'une goulotte, de côté 1 : une palette ronde du bas, chanfreinée, un ajour, et le canon de sa charnière. */
function flapGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.46, -0.03);
  shape.lineTo(0.46, -0.03);
  shape.lineTo(0.46, -0.5);
  shape.absarc(0, -0.5, 0.46, 0, -Math.PI, true);
  shape.lineTo(-0.46, -0.03);
  shape.holes.push(new THREE.Path().absarc(0, -0.5, 0.17, 0, 2 * Math.PI, false));
  const blade = new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.02, bevelSegments: 2, curveSegments: 14 }).translate(0, 0, -0.015);
  return mergeGeometries([blade, new THREE.CylinderGeometry(0.045, 0.045, 0.96, 12).rotateZ(Math.PI / 2)].map((g) => (g.index ? g.toNonIndexed() : g)));
}

const laneSituation = { id: 0, grounded: true, free: 0 };
/** Situation d'une billote dans la machine (voir mood, models/creature.js) : toujours portée, sans bras ni houppe. */
function laneMood(b) {
  laneSituation.id = b.time + b.track * 0.37;
  return laneSituation;
}

/**
 * Vue de la machine unique (voir tower.js) : châssis de chêne fumé, élévateur à godets, cylindre à picots,
 * engrenages, voies, goulottes et leurs trappes. Tout ce qui bouge est une fonction de t.
 */
export class TowerView {
  constructor(ensemble, trackColors, parent, lifts = []) {
    const tower = (this.tower = ensemble.tower);
    this.ensemble = ensemble;
    this.colors = trackColors;
    this.group = new THREE.Group();
    this._d = new THREE.Vector3();
    this.group.name = 'Machine unique';
    parent.add(this.group);
    // Le châssis est ciré, pas verni : il n'accroche pas la lumière à la place des instruments.
    const waxed = (color) => Object.assign(mat.wood(color), { clearcoat: 0.08, roughness: 0.75, envMapIntensity: 0.6 });
    const wood = waxed(MACHINE_WOOD);
    // Les grands montants, au fond, ne voient presque aucune lampe : du bois sombre y devenait un trait noir. Plus clairs et
    // plus satinés, ils gardent des faces en plan large. De près, ils reprennent leur teinte sombre (`setWide`) : clairs,
    // ils disputeraient l'image à l'instrument.
    const post = waxed(MACHINE_WOOD);
    const near = post.color.clone();
    const world = theme().world;
    this.posts = { material: post, near, far: world === 'atelier' ? new THREE.Color(0xa5805a) : near.clone().multiplyScalar({ papier: 1, neon: 1.8 }[world] ?? 1.7) };
    const look = (this.look = { wood, post, pale: waxed(0x6a5542), deep: waxed(0x43352a), trim: mat.wood(0xc48a4e), steel: mat.steel(), mast: mat.gunmetal(), brace: mat.brass(), glass: mat.glass(), rubber: mat.rubber(), belt: waxed(0x8a5c36) });
    const kit = new Kit();
    for (const b of tower.frame.bars) kit.add(look[b.look], rod(b.a, b.b, b.r, b.r > 0.03 ? 14 : 8));
    for (const b of tower.frame.boards) this.buildBoard(kit, b);
    if (STOUT) buildCarcass(kit, tower, look);
    this.buildClamps(kit);
    this.buildDecks(kit);
    this.buildVat(kit);
    this.flaps = [];
    this.jaws = [];
    for (const lane of tower.lanes) {
      // Les rails d'une voie ont la couleur de son instrument : on la suit des yeux, d'un bout à l'autre.
      const ins = ensemble.instruments[lane.instrument];
      const rail = ridePaint(trackColors, ins.mainTrack ?? ins.tracks[0]);
      this.buildLane(kit, rail, lane);
      if (ins.model.row?.gated) this.buildGates(kit, rail, lane, ins);
    }
    this.buildLift(kit);
    this.buildSlings(kit);
    this.buildDrum(kit);
    this.buildMint(kit);
    this.buildCommand(kit);
    this.buildSorter(kit);
    this.buildDuos(kit);
    this.buildGears(kit);
    this.buildCrown(kit);
    // Fixes : réunies aux pièces de même matière des instruments (freeze.js), sauf les montants, dont la teinte suit le
    // plan, et les rails, dont la peinture ne s'éteint pas quand leur piste se tait.
    this.fixed = kit.build(this.group, 'machine').filter(({ material: m }) => m !== post && !m.userData.tinted);
    for (const mesh of this.fixed) mesh.userData.mergeable = true;
    for (const d of tower.frame.decks) overgrow(this.group, d, [this.group, ...lifts.slice(d.instrument, d.instrument + 1)]);
    this.mountFlaps();

    // Une réserve de billes par rayon.
    const crowd = towerCrowd(tower);
    const radii = [...new Set(tower.lanes.map((l) => l.ballRadius))];
    this.pools = radii.map((r) => ({ lanes: tower.lanes.filter((l) => l.ballRadius === r), pool: new BallPool(this.group, r, crowd, { limbs: false }) }));
    this.mintPool = new BallPool(this.group, tower.mint.radius, mintCrowd(tower.mint), { limbs: false });
    this.drops = new DropView(this.group, tower, trackColors);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._one = new THREE.Vector3(1, 1, 1);
  }

  instanced(geometry, material, count, name) {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count));
    mesh.count = count;
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  /**
   * Longue pièce de charpente, faite de plusieurs bois mis bout à bout (`pitch` : longueur moyenne d'un bois) : personne
   * n'a scié un tel madrier d'un seul tenant. Chaque joint a son éclisse sur la face avant et ses quatre boulons ; les bois n'ont ni tout à fait la même longueur ni la même section.
   */
  spliced(kit, material, size, c, pitch) {
    const { look } = this;
    const up = size[1] > size[0];
    const long = up ? size[1] : size[0];
    const n = Math.max(1, Math.round(long / pitch));
    const odd = (k) => {
      const v = Math.sin((c[0] * 3.1 + c[1] * 7.7 + c[2] * 1.9 + k) * 127.1) * 43758.5453;
      return v - Math.floor(v) - 0.5;
    };
    const cuts = [-long / 2, ...Array.from({ length: n - 1 }, (_, k) => -long / 2 + (long * (k + 1 + 0.4 * odd(k))) / n), long / 2];
    const [wide, deep] = [up ? size[0] : size[1], size[2]];
    const place = (g, s, a, z) => g.translate(...(up ? [c[0] + a, c[1] + s, c[2] + z] : [c[0] + s, c[1] + a, c[2] + z]));
    for (let k = 0; k < n; k++) {
      const [a, b] = [cuts[k] + (k ? 0.0012 : 0), cuts[k + 1] - (k < n - 1 ? 0.0012 : 0)];
      const less = n > 1 ? 0.0035 * (odd(k + 20) + 0.5) : 0; // (en retrait, jamais en saillie)
      kit.add(material, place(up ? hewn(wide - less, b - a, deep - less, 0.008) : hewn(b - a, wide - less, deep - less, 0.008), (a + b) / 2, 0, -less / 2));
      if (!k) continue;
      const [s, half] = [cuts[k], Math.min(0.085, 0.045 + wide * 0.45)];
      const plate = (w, h, d) => rbox(...(up ? [h, w, d] : [w, h, d]), 0.0012);
      // (Du laiton ; acier là où le laiton est un tube allumé.)
      kit.add(theme().world === 'neon' ? look.steel : look.brace, place(plate(2 * half, wide * 0.56, 0.004), s, 0, deep / 2 + 0.0012));
      for (const q of [-0.72, -0.3, 0.3, 0.72]) kit.add(look.steel, place(toZ(cylinder(Math.min(0.0085, wide * 0.13), 0.006, 0.0015, 6)), s + q * half, (Math.abs(q) > 0.5 ? 1 : -1) * wide * 0.13, deep / 2 + 0.0055));
    }
  }

  buildBoard(kit, { c, size, gusset, rib, lintel, front }) {
    const { look } = this;
    const [w, h, d] = size;
    if (gusset) {
      // Gousset : plein contre le montant, effilé vers l'avant, le dessous cintré.
      const s = new THREE.Shape();
      s.moveTo(-d / 2, h / 2).lineTo(d / 2, h / 2).lineTo(d / 2, h / 2 - 0.05);
      s.quadraticCurveTo(-d * 0.12, h / 2 - 0.06, -d / 2, -h / 2);
      s.closePath();
      kit.add(look.pale, new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -w / 2).rotateY(-Math.PI / 2).translate(...c));
      return;
    }
    if (rib && h > 2.4) this.spliced(kit, look.post, size, c, 2.1);
    else if (w > 2.4 && (lintel || front)) this.spliced(kit, look.deep, size, c, 2.3);
    else kit.add(lintel || front ? look.deep : look.wood, hewn(w, h, d, 0.012).translate(...c));
    // Semelle d'acier boulonnée au sol, au pied de chaque montant.
    if (h > 1 && c[1] - h / 2 < 0.02 && w < 0.3 && d < 0.3) {
      kit.add(look.mast, rbox(w + 0.07, 0.012, d + 0.07, 0.003).translate(c[0], 0.006, c[2]));
      for (const x of [-1, 1]) for (const z of [-1, 1]) kit.add(look.steel, cylinder(0.008, 0.012, 0.002, 6).translate(c[0] + x * (w / 2 + 0.02), 0.018, c[2] + z * (d / 2 + 0.02)));
    }
    if (rib && h > 1)
      // Boulons de laiton, sur le chant qu'on voit.
      for (let y = 0.5; y < h - 0.15; y += 0.75) kit.add(look.brace, toZ(cylinder(0.02, 0.014, 0.004, 8)).translate(c[0], y, c[2] + d / 2 + 0.005));
  }

  /** Plancher de la batterie : l'établi au pied de la machine, percé là où passe un tuyau. */
  buildDecks(kit) {
    const { look } = this;
    const wood = mat.deck(undefined, true);
    let serial = 0;
    for (const d of this.tower.frame.decks) {
      const w = d.x1 - d.x0;
      const holes = this.kitHoles(d);
      // Des planches de largeurs à peine inégales, mises bout à bout à des endroits qui ne s'alignent pas d'une rangée à l'autre.
      const odd = (k) => {
        const v = Math.sin((k + 1.7) * 127.1) * 43758.5453;
        return v - Math.floor(v);
      };
      const widths = Array.from({ length: Math.max(1, Math.round((d.z1 - d.z0) / 0.16)) }, (_, i) => 0.92 + 0.16 * odd(i));
      const unit = (d.z1 - d.z0) / widths.reduce((a, b) => a + b, 0);
      let near = d.z0;
      d.seams = []; // les joints, où l'eau reste (overgrowth.js)
      widths.forEach((share, i) => {
        const pitch = share * unit;
        const z = near + pitch / 2;
        near += pitch;
        if (near < d.z1 - 0.02) d.seams.push({ x0: d.x0, x1: d.x1, z0: near, z1: near });
        const joints = [];
        for (let x = d.x0 + 0.8 + 1.6 * ((i * 0.382 + 0.1 * odd(i + 40)) % 1), k = 0; x < d.x1 - 0.7; x += 1.8 + 0.6 * odd(7 * i + k++ + 80)) joints.push([x - 0.0015, x + 0.0015]);
        for (const [x] of joints) d.seams.push({ x0: x, x1: x, z0: z - pitch / 2, z1: z + pitch / 2 });
        // Une planche va d'un joint au suivant ; percée, ses morceaux gardent son numéro, donc sa teinte et son fil.
        const first = serial;
        serial += joints.length + 1;
        const sunk = 0.0014 * odd(i + 60); // deux planches voisines n'affleurent jamais tout à fait
        // Deux vis noircies à chaque bout.
        for (const x of [d.x0, ...joints.map(([a]) => a + 0.0015), d.x1])
          for (const e of [-0.045, 0.045]) {
            if (x + e < d.x0 || x + e > d.x1 || holes.some((h) => Math.hypot(h[0] - x - e, h[1] - z) < (h[2] ?? 0.08) + 0.09)) continue;
            for (const q of [-0.3, 0.3]) kit.add(look.mast, cylinder(0.0055, 0.002, 0.0004, 8).translate(x + e, d.y - sunk - 0.0006, z + q * pitch));
          }
        const lay = (geometry, x) => {
          geometry.translate(0, -sunk, 0);
          geometry.userData.board = [first + joints.filter(([a]) => a < x).length, z];
          kit.add(wood, geometry);
        };
        const cut = holes.filter((h) => Math.abs(h[1] - z) < pitch / 2 + (h[2] ?? 0.075)).map((h) => [h[0] - (h[2] ?? 0.08), h[0] + (h[2] ?? 0.08)]);
        // Autour d'un trou, la planche est chantournée en rond, au ras de la bague. (Coupée d'équerre, elle laissait voir un
        // carré noir sous un anneau rond, qui semblait flotter.)
        const wide = pitch - 0.006 - 0.004 * odd(i + 20);
        for (const h of holes) {
          const half = h[2] ?? 0.08;
          if (Math.abs(h[1] - z) >= pitch / 2 + (h[2] ?? 0.075)) continue;
          for (const side of [-1, 1]) lay(scalloped(half, half - 0.004, wide, z - h[1], side).translate(h[0], d.y - 0.026, h[1]), h[0] + side * half);
        }
        let from = d.x0;
        for (const [a, b] of [...cut, ...joints, [d.x1, d.x1]].sort((p, q) => p[0] - q[0])) {
          if (a - from > 0.02) lay(rbox(a - from, 0.026, wide, 0.004).translate((from + a) / 2, d.y - 0.013, z), (from + a) / 2);
          from = Math.max(from, b);
        }
      });
      for (const [x, z, bare] of holes) if (!bare) kit.add(look.brace, ring(0.1, 0.069, 0.012, 0.003, 28).translate(x, d.y, z));
      kit.add(look.wood, hewn(w, 0.08, 0.06, 0.008).translate((d.x0 + d.x1) / 2, d.y - 0.066, d.z0 + 0.03));
      // Ceinture haute devant et sur les côtés : de loin, le plateau a l'épaisseur d'un établi, pas celle d'une feuille.
      const belt = 0.17;
      kit.add(look.wood, hewn(w, belt, 0.06, 0.008).translate((d.x0 + d.x1) / 2, d.y - 0.026 - belt / 2, d.z1 - 0.03));
      for (const x of [d.x0 + 0.03, d.x1 - 0.03]) kit.add(look.wood, hewn(0.06, belt, d.z1 - d.z0 - 0.06, 0.008).translate(x, d.y - 0.026 - belt / 2, (d.z0 + d.z1 - 0.06) / 2));
      // Entretoise entre les pieds de devant, et deux aisseliers sous la ceinture.
      const [xa, xb, zf] = [d.x0 + 0.1, d.x1 - 0.1, d.z1 - 0.1];
      kit.add(look.wood, hewn(xb - xa - 0.1, 0.075, 0.05, 0.008).translate((xa + xb) / 2, 0.16, zf));
      for (const [x, s] of [[xa, 1], [xb, -1]]) kit.add(look.wood, between(hewn(0.05, 0.3, 0.045, 0.006), [x + s * 0.05, d.y - 0.42, zf], [x + s * 0.26, d.y - 0.2, zf]));
    }
  }

  /** Points [x, z] où une voie de la batterie traverse son plancher. */
  kitHoles(d) {
    const out = [];
    for (const l of this.tower.lanes) {
      if (!l.kit) continue;
      for (const path of [l.feed, l.back]) {
        path.points.forEach((p, i) => {
          const q = path.points[i - 1];
          if (p[2] < d.z0) return;
          if ((q && (q[1] - d.y) * (p[1] - d.y) < 0) || (Math.abs(p[1] - d.y) < 1e-6 && (i === 0 || i === path.points.length - 1 || Math.abs(q[1] - p[1]) > 0.004))) out.push([p[0], p[2]]);
        });
      }
    }
    // Puits de la grosse caisse et des blocs (voir drumsView.js) : ils ont leur propre bague, le plancher s'ouvre dessous.
    return d.wells.concat(out).filter((p, i, all) => all.findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05) === i);
  }

  /** La cuve commune : une trémie de bois ouverte, où plongent les chaînes ; chaque retour y a sa bride. */
  buildVat(kit) {
    const { look } = this;
    const v = this.tower.vat;
    const w = 2 * v.half;
    const zm = (v.z0 + v.z1) / 2;
    const t = 0.05;
    for (const z of [v.z0 + t / 2, v.z1 - t / 2]) kit.add(look.deep, hewn(w, v.top, t, 0.01).translate(0, v.top / 2, z));
    for (const x of [-v.half + t / 2, v.half - t / 2]) kit.add(look.deep, hewn(t, v.top, v.z1 - v.z0, 0.01).translate(x, v.top / 2, zm));
    for (const z of [v.z0 - 0.004, v.z1 + 0.004]) kit.add(look.brace, rbox(w + 0.03, 0.03, 0.03, 0.006).translate(0, v.top - 0.04, z));
    for (const l of this.tower.lanes) {
      const p = l.back.points[l.back.points.length - 1];
      kit.add(look.brace, toZ(ring(l.tube + 0.03, l.tube + 0.002, 0.03, 0.005, 24)).translate(p[0], p[1], v.z1 + 0.015));
    }
  }

  buildLane(kit, rail, lane) {
    const { look } = this;
    const b = lane.ballRadius;
    const R = lane.tube;
    for (const path of [lane.feed, lane.back]) {
      for (const p of path.pieces) {
        if (p.look === 'glass') {
          const joins = this.tower.duos.filter((d) => d.from === lane || d.to === lane);
          const tube = (points, r) => (joins.length ? opened(sweepGeometry(points, r, 12), joins.map((d) => d.path), R) : sweepGeometry(points, r, 12));
          kit.add(look.glass, tube(p.points, R));
          // Un raccord à chaque bout ; il s'évase en entonnoir là où la bille y entre en quittant ses rails.
          const k = path.pieces.indexOf(p);
          const loose = (q) => q && q.look !== 'glass';
          this.fitting(kit, p.points, R, p.horn ? path.pieces[k - 1]?.look === 'air' && p.horn : loose(path.pieces[k - 1]) && 0.034);
          this.fitting(kit, [...p.points].reverse(), R, false);
          this.bands(kit, p.points, R);
        } else if (p.look === 'rails') {
          const pair = railPair(p.points, b + (p.slack ?? 0), 0.0115);
          for (const pts of pair) kit.add(rail, sweepGeometry(pts, 0.0115, 8));
          this.ties(kit, p.points, pair, b + (p.slack ?? 0));
        }
      }
      for (const [x, y, z, foot] of path.pads) {
        if (foot !== undefined) {
          // Enclume du socle : un disque d'acier trempé, sur un pied boulonné au plateau.
          kit.add(look.steel, cylinder(0.052, 0.024, 0.004, 24).translate(x, y - 0.012, z));
          kit.add(look.mast, cylinder(0.02, y - 0.02 - foot, 0.003, 14).translate(x, (y - 0.02 + foot) / 2, z));
          kit.add(look.mast, cylinder(0.045, 0.012, 0.003, 18).translate(x, foot + 0.007, z));
          continue;
        }
        kit.add(look.brace, cylinder(0.055, 0.02, 0.005, 14).translate(x, y - 0.02, z));
        kit.add(look.mast, rod([x, y - 0.02, z], [x, y - 0.06, z], 0.008, 8));
        kit.add(look.mast, rod([x, y - 0.055, z], [x, y - 0.055, z - 0.13], 0.008, 8));
      }
    }
    // Raccord de laiton là où le retour quitte le collecteur, à travers son coude.
    if (!lane.kit) {
      const [p, q] = lane.back.points;
      const d = Math.sign(q[0] - p[0]);
      kit.add(look.brace, ring(R + 0.014, R + 0.001, 0.12, 0.005, 24).rotateZ(-Math.PI / 2).translate(p[0] - 0.02 * d, p[1], p[2]));
    }
  }

  /** Traverses : un étrier de laiton brasé sous les deux rails, tous les demi-mètres ; il passe au large de la bille. */
  ties(kit, points, [A, B], ball) {
    let walked = 0;
    let next = 0.2;
    const total = points.reduce((q, p, i) => (i ? q + Math.hypot(...p.map((v, k) => v - points[i - 1][k])) : 0), 0);
    for (let i = 1; i < points.length; i++) {
      const long = Math.hypot(...points[i].map((v, k) => v - points[i - 1][k]));
      for (; next <= walked + long && next < total - 0.15; next += 0.5) {
        const t = (next - walked) / long;
        const mix = (L) => L[i - 1].map((v, k) => v + (L[i][k] - v) * t);
        const [p, a, c] = [mix(points), mix(A), mix(B)];
        const mid = a.map((v, k) => (v + c[k]) / 2);
        const drop = Math.hypot(...mid.map((v, k) => v - p[k])) || 1;
        const low = (q, share) => q.map((v, k) => v + (mid[k] - v) * share + ((mid[k] - p[k]) / drop) * (ball + 0.022 - drop));
        kit.add(this.look.brace, sweepGeometry([a, low(a, 0.25), low(c, 0.25), c], 0.0062, 6));
      }
      walked += long;
    }
  }

  /** Goulotte à rails d'un instrument, sur sa poutre de bois ; sous elle, une goulotte et une trappe par cible. */
  buildGates(kit, rail, lane, ins) {
    const { look } = this;
    const { row } = ins.model;
    const { toWorld } = frameOf(ins);
    const b = row.ballRadius;
    const In = row.ports.feed[0];
    const Out = row.ports.back[0];
    row.ramps.forEach(([y, z], k) => {
      const beam = beamOf(row, y, z);
      // Les rails s'interrompent au-dessus de chaque cible : deux mâchoires y ferment le passage, et s'écartent pour la bille qui doit tomber là.
      const sts = row.stations.filter((q) => q.shots.length && Math.abs(q.feed.points[0][1] - y) < 1e-3 && Math.abs(q.feed.points[0][2] - z) < 1e-3);
      const xs = sts.map((q) => q.feed.points[0][0]).sort((p, q) => p - q);
      const half = Math.min(1.5 * b, ...xs.slice(1).map((x, i) => (x - xs[i]) / 2));
      let from = Math.min(In, Out);
      for (const x of [...xs, Infinity]) {
        const to = Math.min(Math.max(In, Out), x - half);
        if (to - from > 0.004) for (const pts of railPair([toWorld([from, y, z]), toWorld([to, y, z])], b, 0.0115)) kit.add(rail, sweepGeometry(pts, 0.0115, 8));
        from = x + half;
      }
      const drops = lane.feeding.filter((q) => sts.includes(q.station)).map((q) => ({ x: q.station.feed.points[0][0], time: q.time + (q.run.length - (q.station.feed.length - q.station.hideIn)) / lane.run }));
      const [[p]] = railPair([[0, 0, 0], [1, 0, 0]], b, 0.0115);
      for (const x of xs) this.jaws.push({ at: toWorld([x, y, z]), half: half - 0.002, y: p[1], z: Math.abs(p[2]), open: b + 0.0135 - Math.abs(p[2]), times: drops.filter((q) => Math.abs(q.x - x) < half + b).map((q) => q.time).sort((p, q) => p - q) });
      const [, ya, za] = toWorld([In, y, z]);
      const [bx, by, bz] = toWorld([(beam.x0 + beam.x1) / 2, beam.y, beam.z]);
      this.spliced(kit, look.pale, [beam.x1 - beam.x0, beam.high, beam.deep], [bx, by, bz], 1.25);
      kit.add(look.brace, toX(cylinder(0.03, 0.02, 0.004, 18)).translate(toWorld([Out, 0, 0])[0] + Math.sign(Out - In) * 0.05, ya, za));
      if (k) {
        const E = row.ports.feed;
        kit.add(look.glass, sweepGeometry([toWorld(E), toWorld([In, y, z])], lane.tube, 12));
      }
    });
    for (const st of row.stations) {
      if (!st.shots.length) continue;
      const neck = st.feed.length - st.hideIn;
      const pts = [];
      for (let s = b + 0.012; s < neck - b - 0.012; s += 0.02) pts.push(toWorld(st.feed.pointAt(s)));
      if (pts.length > 2) kit.add(look.glass, sweepGeometry(pts, b + 0.013, 10));
      const lip = [];
      for (let s = Math.max(0, neck - b); s <= st.feed.length + 1e-6; s += 0.015) lip.push(toWorld(st.feed.pointAt(s)));
      if (lip.length > 1) for (const q of railPair(lip, b, 0.005)) kit.add(look.brace, sweepGeometry(q, 0.005, 6));
      const t = st.feed.tangentAt(neck);
      const way = Math.sign(t[2]) || 1;
      const at = toWorld(st.feed.pointAt(Math.min(st.feed.length, neck + b + 0.008)));
      this.flaps.push({ instrument: lane.instrument, at, r: b, way, rest: Math.atan2(-t[1] * way, t[2] * way), times: st.shots.map((h) => h.time - st.before).sort((p, q) => p - q) });
    }
  }

  mountFlaps() {
    const n = this.flaps.length;
    const jaw = new THREE.CapsuleGeometry(0.0115, 1, 3, 10).rotateZ(Math.PI / 2);
    // (Tige à bouts ronds, mise à sa longueur par ses sommets : les bouts ne se déforment pas.)
    const long = this.jaws.length ? Math.min(...this.jaws.map((j) => j.half)) : 0.05;
    const pos = jaw.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) - Math.sign(pos.getX(i)) * (0.5 - (long - 0.0115)));
    this.jawMesh = this.instanced(jaw, this.look.brace, 2 * this.jaws.length, 'mâchoires');
    this.jawLong = long;
    this.flapMesh = this.instanced(flapGeometry(), this.look.brace, n, 'trappes');
  }

  /** Une trappe s'ouvre d'un coup sec quand vient la note, et retombe devant la bille suivante. */
  updateFlaps(t) {
    const s = (this._s ??= new THREE.Vector3());
    this.flaps.forEach((f, i) => {
      const k = upperBound(f.times, t + 0.02, (v) => v) - 1;
      const dt = k >= 0 ? t + 0.02 - f.times[k] : 9;
      const open = dt < 0.02 ? dt / 0.02 : Math.max(0, 1 - (dt - 0.05) / 0.06);
      const a = f.rest - f.way * 1.45 * Math.min(1, open);
      const h = f.r + 0.012;
      this._q.setFromAxisAngle(X, f.rest);
      this._p.set(0, h, 0).applyQuaternion(this._q);
      this._p.x += f.at[0];
      this._p.y += f.at[1];
      this._p.z += f.at[2];
      this.flapMesh.setMatrixAt(i, this._m.compose(this._p, this._q.setFromAxisAngle(X, a), s.setScalar(1.7 * f.r)));
    });
    this.flapMesh.instanceMatrix.needsUpdate = true;
    this.jaws.forEach((j, i) => {
      const k = lowerBound(j.times, t - 0.12, (v) => v);
      const d = k < j.times.length ? t - j.times[k] : -9;
      const u = d < -0.05 ? 0 : d < -0.01 ? (d + 0.05) / 0.04 : Math.max(0, 1 - Math.max(0, d - 0.05) / 0.06);
      const out = j.z + j.open * u * u * (3 - 2 * u);
      for (const q of [-1, 1]) this.jawMesh.setMatrixAt(2 * i + (q + 1) / 2, this._m.compose(this._p.set(j.at[0], j.at[1] + j.y, j.at[2] + q * out), this._q.identity(), s.set(j.half / this.jawLong, 1, 1)));
    });
    this.jawMesh.instanceMatrix.needsUpdate = true;
  }

  /** Élévateurs (voir LIFTS, tower.js) : chacun son mécanisme, tous au même pas ; la bille est posée, poussée, pincée ou relayée. */
  buildLift(kit) {
    const { look } = this;
    const { options: o, zl, vat, lanes } = this.tower;
    const R = o.sprocket;
    const zb = zl + 0.075; // plan des billes
    // (Des milliers de petites pièces, redessinées dans chaque ombre : des tôles à arêtes vives.)
    const sheet = (...size) => new THREE.BoxGeometry(...size);
    const of = (kind) => lanes.filter((l) => l.chain.kind === kind);
    const holder = new THREE.Group();
    const merged = (build) => {
      const k = new Kit();
      build(k);
      return k.build(holder, 'élévateur')[0].geometry;
    };
    // Boucles sans fin : godets et chapelets.
    this.chains = [...of('cups'), ...of('discs')].map((l) => {
      const v = o.lift * l.pace;
      const { top, x, kind } = l.chain;
      const n = Math.ceil((2 * (top - 0.36) + 2 * Math.PI * R) / l.pitch);
      const L = n * l.pitch;
      const low = top - (L / 2 - Math.PI * R);
      if (kind === 'cups') {
        for (const z of [zl - 0.004, zl - 2 * R + 0.004]) kit.add(look.belt, rbox(0.05, top - low, 0.006, 0.002).translate(x, (top + low) / 2, z));
        kit.add(look.pale, rbox(0.03, top - low - 0.3, 2 * R - 0.07, 0.006).translate(x, (top + low) / 2, zl - R));
      } else {
        // Un câble au milieu des disques, et le tube de verre où ils poussent les billes.
        kit.add(look.mast, rod([x, low, zl - 2 * R - 0.075], [x, top, zl - 2 * R - 0.075], 0.004, 5));
        kit.add(look.glass, sweepGeometry([[x, vat.top - 0.1, zb], [x, top - 0.14, zb]], l.ballRadius + 0.016, 14));
        for (let y = vat.top + 0.25; y < top - 0.2; y += 1.3) kit.add(look.brace, ring(l.ballRadius + 0.024, l.ballRadius + 0.017, 0.03, 0.003, 18).translate(x, y, zb));
      }
      return { x, v, top, low, n, L, pitch: l.pitch, s0: vat.top - low, dy: l.ballRadius, kind };
    });
    // Le palier du haut revient au linteau par une jambe de bois.
    for (const { chain: { x, top, kind } } of lanes) {
      const post = zl - 2 * R - 0.1;
      // (Des étoiles, la dernière porte sa bille par derrière : la jambe s'arrête au poteau, deux joues la prolongent.)
      const end = kind === 'stars' ? post : zl - 2 * R + 0.01;
      kit.add(look.wood, hewn(0.04, 0.05, end - o.wall + 0.01, 0.006).translate(x, top - 0.28, (end + o.wall - 0.01) / 2));
      kit.add(look.wood, hewn(0.05, 0.34, 0.03, 0.006).translate(x, top - 0.14, post));
      if (kind === 'stars') {
        kit.add(look.pale, rbox(0.134, 0.05, 0.012, 0.003).translate(x, top - 0.28, post + 0.02));
        for (const s of [-1, 1]) kit.add(look.pale, sheet(0.01, 0.05, zl + STAR.back - post - 0.02).translate(x + s * 0.062, top - 0.28, (zl + STAR.back + post + 0.02) / 2));
      }
    }
    const w = 0.125;
    const cup = merged((k) => {
      k.add(look.brace, sheet(w, 0.01, 0.115).translate(0, -0.006, 0));
      k.add(look.brace, sheet(w, 0.075, 0.008).translate(0, 0.03, -0.058));
      k.add(look.brace, sheet(w, 0.026, 0.008).translate(0, 0.004, 0.055));
      for (const s of [-1, 1]) k.add(look.brace, sheet(0.007, 0.032, 0.115).translate((s * w) / 2, 0.006, 0));
    });
    const disc = merged((k) => k.add(look.brace, new THREE.CylinderGeometry(0.044, 0.044, 0.012, 14).translate(0, -0.007, 0)));
    const crowd = (kind) => this.chains.reduce((q, c) => q + (c.kind === kind ? c.n : 0), 0);
    this.loops = {
      cups: this.instanced(cup, mechanismMaterial(0xb08a4e), crowd('cups'), 'godets'),
      discs: this.instanced(disc, mechanismMaterial(0xb8603e), crowd('discs'), 'chapelets'),
    };
    const wheel = merged((k) => {
      k.add(look.steel, toX(ring(R - 0.004, R * 0.62, 0.06, 0.006, 24)));
      k.add(look.steel, toX(cylinder(R * 0.3, 0.1, 0.006, 16)));
      for (let q = 0; q < 4; q++) k.add(look.steel, rbox(0.03, 2 * R * 0.8, 0.018, 0.003).rotateX((q * Math.PI) / 4));
    });
    this.sprockets = this.instanced(wheel, look.steel, 2 * this.chains.length, 'pignons');

    // Vis d'Archimède : un filet à deux entrées. Une hélice qui tourne et une hélice qui monte sont la même image ;
    // celle-ci monte, par quarts de tour, si bien que chaque morceau reste le même d'une image à l'autre.
    const lead = 2 * o.pitch;
    const D = 0.082; // de l'axe de la vis à la bille
    this.screws = of('screw').map((l) => {
      const { x, top } = l.chain;
      const [from, to] = [vat.top - lead, top - 0.13];
      const turns = Math.ceil((to - from) / lead);
      const axis = zb - D;
      kit.add(look.steel, rod([x, to - turns * lead, axis], [x, to + 0.03, axis], 0.02, 14));
      kit.add(look.brace, cylinder(0.03, 0.03, 0.005, 18).translate(x, to + 0.02, axis));
      // Deux guides retiennent la bille, qui ne peut que monter.
      for (const s of [-1, 1]) kit.add(look.steel, rod([x + s * 0.03, vat.top - 0.1, zb + l.ballRadius * 0.9], [x + s * 0.03, top - 0.2, zb + l.ballRadius * 0.9], 0.005, 6));
      for (let y = to - 0.12; y > vat.top; y -= 1.1) for (const s of [-1, 1]) kit.add(look.mast, sweepGeometry([[x + s * 0.03, y, zb + l.ballRadius * 0.9], [x + s * 0.09, y, zb], [x + s * 0.09, y, axis - 0.1], [x, y, axis - 0.13]], 0.005, 5));
      return { x, v: o.lift * l.pace, n: 4 * turns, low: to - turns * lead, H: turns * lead, axis, y0: vat.top - l.ballRadius - 0.004 };
    });
    this.threads = this.instanced(threadGeometry(lead, 0.018, D + 0.022, 2, 4), mechanismMaterial(0xa07a3c), this.screws.reduce((q, c) => q + c.n, 0), 'vis');

    // Courroies jumelles : la bille monte, pincée entre leurs brins intérieurs.
    this.belts2 = of('belts').map((l) => {
      const { x, top } = l.chain;
      const r = 0.018;
      const [low, high] = [vat.top - 0.2, top - 0.13];
      const c = l.ballRadius + 0.008 + r;
      const n = Math.round((2 * (high - low) + 2 * Math.PI * r) / 0.07);
      for (const s of [-1, 1]) {
        for (const q of [-1, 1]) kit.add(look.belt, sheet(0.004, high - low, 0.045).translate(x + s * (c + q * r), (low + high) / 2, zb));
        for (const y of [low, high]) kit.add(look.steel, cylinder(r - 0.001, 0.05, 0.003, 14).rotateX(Math.PI / 2).translate(x + s * c, y, zb));
        kit.add(look.pale, sheet(0.016, high - low - 0.06, 0.02).translate(x + s * c, (low + high) / 2, zb));
      }
      for (let y = high - 0.1; y > vat.top; y -= 1.4) kit.add(look.mast, sheet(2 * c + 0.03, 0.02, 0.012).translate(x, y, zb - 0.05));
      return { x, c, r, low, high, n, L: 2 * (high - low) + 2 * Math.PI * r, v: o.lift * l.pace };
    });
    this.cleats = this.instanced(sheet(0.006, 0.02, 0.05), mechanismMaterial(0x7d9aa2), this.belts2.reduce((q, c) => q + 2 * c.n, 0), 'taquets');

    // Étoiles : chacune prend la bille au bas de sa course et la rend en haut à la suivante, qui tourne à l'envers.
    this.starAt = of('stars').flatMap((l) => Array.from({ length: l.chain.stars }, (_, k) => {
      const { x, top, stars: n } = l.chain;
      return { x, y: top - 0.09 - 2 * STAR.r * (n - k - 0.5), z: zl + STAR.back, way: starWay(n, k), omega: (o.lift * l.pace * Math.PI) / (2 * STAR.r) };
    }));
    for (const l of of('stars')) for (const s of [-1, 1]) kit.add(look.pale, sheet(0.01, l.chain.top - vat.top + 0.05, 0.05).translate(l.chain.x + s * 0.057, (l.chain.top + vat.top) / 2 - 0.12, zl + STAR.back));
    this.stars = this.instanced(starGeometry(STAR), mechanismMaterial(0x8d7a9c), this.starAt.length, 'étoiles');
  }

  updateLift(t) {
    const { zl, options: o } = this.tower;
    const R = o.sprocket;
    const at = { cups: 0, discs: 0 };
    this.chains.forEach((c, k) => {
      const H = c.top - c.low;
      const arc = Math.PI * R;
      for (let j = 0; j < c.n; j++) {
        let s = (c.s0 + c.v * t + j * c.pitch) % c.L;
        if (s < 0) s += c.L;
        // Montée devant, demi-tour en haut, descente derrière, demi-tour dans la cuve.
        let a = 0;
        let y;
        if (s < H) y = c.low + s;
        else if (s < H + arc) (a = (s - H) / R), (y = c.top);
        else if (s < 2 * H + arc) (a = Math.PI), (y = c.top - (s - H - arc));
        else (a = Math.PI + (s - 2 * H - arc) / R), (y = c.low);
        // (0 : le godet est devant l'axe, sa bille à 7,5 cm de la bande.)
        const d = R + 0.075;
        const e = -c.dy;
        this._p.set(c.x, y + Math.sin(a) * d + Math.cos(a) * e, zl - R + Math.cos(a) * d - Math.sin(a) * e);
        this.loops[c.kind].setMatrixAt(at[c.kind]++, this._m.compose(this._p, this._q.setFromAxisAngle(X, -a), this._one));
      }
      const turn = this._q.setFromAxisAngle(X, -((c.v * t) / R) % (2 * Math.PI));
      this.sprockets.setMatrixAt(2 * k, this._m.compose(this._p.set(c.x, c.top, zl - R), turn, this._one));
      this.sprockets.setMatrixAt(2 * k + 1, this._m.compose(this._p.set(c.x, c.low, zl - R), turn, this._one));
    });
    let i = 0;
    for (const c of this.screws) {
      const step = o.pitch / 2; // (un quart de tour du filet)
      for (let j = 0; j < c.n; j++) {
        // Il passe à l'aplomb de la bille à la hauteur où elle est posée.
        let s = (c.y0 - c.low + c.v * t + j * step) % c.H;
        if (s < 0) s += c.H;
        this.threads.setMatrixAt(i++, this._m.compose(this._p.set(c.x, c.low + s, c.axis), this._q.setFromAxisAngle(Y, (j * Math.PI) / 2), this._one));
      }
    }
    i = 0;
    for (const c of this.belts2) {
      const H = c.high - c.low;
      const arc = Math.PI * c.r;
      for (const side of [-1, 1])
        for (let j = 0; j < c.n; j++) {
          let s = (c.v * t + (j * c.L) / c.n) % c.L;
          if (s < 0) s += c.L;
          let a = 0;
          let y;
          if (s < H) y = c.low + s;
          else if (s < H + arc) (a = (s - H) / c.r), (y = c.high);
          else if (s < 2 * H + arc) (a = Math.PI), (y = c.high - (s - H - arc));
          else (a = Math.PI + (s - 2 * H - arc) / c.r), (y = c.low);
          const d = c.r + 0.001;
          this._p.set(c.x + side * (c.c - Math.cos(a) * d), y + Math.sin(a) * d, zl + 0.075);
          this.cleats.setMatrixAt(i++, this._m.compose(this._p, this._q.setFromAxisAngle(Z, -side * a), this._one));
        }
    }
    this.starAt.forEach((s, k) => this.stars.setMatrixAt(k, this._m.compose(this._p.set(s.x, s.y, s.z), this._q.setFromAxisAngle(X, (-s.way * s.omega * t) % (2 * Math.PI)), this._one)));
    for (const mesh of [this.loops.cups, this.loops.discs, this.sprockets, this.threads, this.cleats, this.stars]) mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Cylindre : la partition enroulée sur un tambour de noyer (voir scoreOf). Les notes y descendent vers la ligne de
   * lecture ; chacune soulève le doigt de sa hauteur et s'allume, juste quand on l'entend.
   */
  buildDrum(kit) {
    const { look } = this;
    const { drum: d, score } = this.tower;
    this.omega = (2 * Math.PI) / d.turn;
    const g = (this.drum = new THREE.Group());
    g.position.set(0, d.y, d.z);
    this.group.add(g);
    const body = new Kit();
    const staves = 28;
    const walnut = mat.wood(0x4a3222);
    for (let k = 0; k < staves; k++) {
      const w = 2 * d.r * Math.tan(Math.PI / staves) - 0.004;
      body.add(walnut, rbox(2 * d.half, 0.03, w, 0.003).translate(0, d.r * Math.cos(Math.PI / staves) - 0.019, 0).rotateX((k / staves) * 2 * Math.PI));
    }
    for (const x of score.lines) body.add(look.brace, toX(ring(d.r + 0.003, d.r - 0.02, 0.007, 0.001, 72)).translate(x, 0, 0));
    for (const s of [-1, 1]) {
      body.add(look.brace, toX(ring(d.r + 0.012, d.r - 0.05, 0.03, 0.005, 72)).translate(s * (d.half - 0.012), 0, 0));
      for (let k = 0; k < 6; k++) body.add(look.trim, rbox(0.03, d.r - 0.04, 0.09, 0.006).translate(s * (d.half - 0.05), (d.r - 0.04) / 2, 0).rotateX((k / 6) * 2 * Math.PI));
    }
    body.add(look.steel, toX(cylinder(0.04, 2 * d.half + 0.3, 0.006, 20)));
    body.build(g, 'cylindre');
    // Seules existent les notes du tour en cours ; elles se posent et s'effacent derrière, hors de vue.
    this.ahead = d.turn * 0.55;
    this.behind = d.turn * 0.36;
    const { pins } = score;
    let most = 1;
    for (let i = 0, j = 0; i < pins.length; i++) {
      while (pins[j].time < pins[i].time - this.ahead - this.behind) j++;
      most = Math.max(most, i - j + 1);
    }
    // Chaque note garde son rang (son numéro modulo la réserve) tant qu'elle est là : l'anticrénelage compare une
    // instance à elle-même, d'une image à l'autre. Décalées d'un rang, toutes baveraient.
    this.slots = most + 1;
    const bar = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(this.slots), 1);
    bar.setAttribute('instanceGlow', this.glow);
    this.pinMesh = this.instanced(bar, scoreMaterial(), this.slots, 'notes');
    this.pinMesh.castShadow = false;
    this.pinMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.slots * 3).fill(1), 3);
    // Peigne : un doigt par hauteur, articulé sur la barre, posé sur la ligne de lecture.
    this.levers = this.instanced(rbox(1, 0.012, 1, 0.003).translate(0, 0.006, 0.5), look.brace, score.comb.length, 'peigne');
    // Au bout de chacun, une panne de cuivre chauffée, comme celle d'un fer à souder : c'est elle qui fait fondre la note.
    const tip = turn([[0.0015, -0.007], [0.006, -0.002], [0.009, 0.006], [0.009, 0.026], [0.0015, 0.028]], { segments: 10, smooth: 40 }).scale(1, 1, 1);
    tip.computeBoundingBox();
    tip.scale(1 / (tip.boundingBox.max.x - tip.boundingBox.min.x), 1, 1);
    this.tipGlow = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, score.comb.length)), 1);
    tip.setAttribute('instanceGlow', this.tipGlow);
    this.tips = this.instanced(tip, scoreMaterial(), score.comb.length, 'pannes du peigne');
    this.tips.castShadow = false;
    for (let i = 0; i < score.comb.length; i++) this.tips.setColorAt(i, EMBER);
    const [y, z] = combAt(d);
    kit.add(look.deep, hewn(2 * d.half + 0.16, 0.045, 0.045, 0.01).translate(0, y + 0.03, z));
  }

  updateDrum(t) {
    const { drum: d, score } = this.tower;
    const { pins, comb } = score;
    this.drum.rotation.x = (this.omega * t) % (2 * Math.PI);
    const c = (this._c ??= new THREE.Color());
    const s = (this._s ??= new THREE.Vector3());
    const { pinMesh, slots, glow } = this;
    const used = (this._used ??= new Uint8Array(slots));
    used.fill(0);
    for (let i = lowerBound(pins, t - this.behind, (p) => p.time); i < pins.length && pins[i].time < t + this.ahead; i++) {
      const p = pins[i];
      const k = i % slots;
      used[k] = 1;
      // Le début de la barre arrive le premier à la ligne.
      // La dent la fait fondre : passé la ligne de lecture, il n'en reste qu'un film, qui rougeoie, noircit et s'écaille.
      const gone = clamp((t - p.time) / p.len, 0, 1);
      const past = t - p.time - p.len;
      const film = gone >= 1;
      const from = film ? 0 : gone;
      const a = d.read - this.omega * (p.time + (p.len * (1 + from)) / 2 - t);
      this._p.set(p.x, d.y + Math.cos(a) * (d.r - 0.006), d.z + Math.sin(a) * (d.r - 0.006));
      // (L'attaque, massive, fait la bille ; la tenue n'est qu'une lame mince.)
      const high = film ? 0.0072 : p.time - p.on < 0.28 ? NOTE : 0.016;
      const thin = film ? 0.5 - 0.5 * smoothstep(clamp((past - 0.5) / 1.4, 0, 1)) : 1;
      if (thin <= 0) pinMesh.setMatrixAt(k, NOWHERE);
      else pinMesh.setMatrixAt(k, this._m.compose(this._p, this._q.setFromAxisAngle(X, a), s.set(p.w * thin, high, p.len * (1 - from) * this.omega * d.r * thin + 0.001)));
      // Elle chauffe en approchant de la dent.
      const near = smoothstep(clamp(1 - (p.time - t) / 0.16, 0, 1));
      glow.array[k] = film ? 1.6 * Math.exp(-past * 16) : 0.12 + 2.6 * near * near;
      c.copy(this.colors[p.track]);
      if (film) c.lerp(SPENT, 1 - 0.6 * Math.exp(-past * 12)).lerp(EMBER, Math.exp(-past * 7) * 0.7);
      else c.lerp(EMBER, near * near * 0.35);
      pinMesh.setColorAt(k, c);
    }
    for (let k = 0; k < slots; k++) if (!used[k]) pinMesh.setMatrixAt(k, NOWHERE);
    pinMesh.instanceMatrix.needsUpdate = pinMesh.instanceColor.needsUpdate = glow.needsUpdate = true;
    const [y, z] = combAt(d);
    comb.forEach((k, i) => {
      const j = upperBound(k.notes, t, (v) => v[0]) - 1;
      const since = j >= 0 ? t - k.notes[j][0] : 9;
      const past = j >= 0 ? t - k.notes[j][1] : 9;
      // La note bute contre la dent, qui plie un peu, et mord dedans tant qu'il en reste.
      const press = since < 0.5 ? Math.exp(-since / 0.07) * Math.sin(Math.min(1, since / 0.02) * 1.57) : 0;
      const r = d.r + 0.008 + 0.006 * press;
      // Sa pointe, chauffée : rouge sombre au repos, à blanc quand elle fond une note.
      const melt = past < 0 ? 0.55 + 0.45 * Math.exp(-since * 4) : Math.exp(-past * 3.2);
      this.tipGlow.array[i] = 0.5 + 6.5 * melt * melt;
      const at = [d.y + r * Math.cos(d.read), d.z + r * Math.sin(d.read)];
      this.tips.setMatrixAt(i, this._m.compose(this._p.set(k.x, at[0], at[1] + 0.006), this._q.identity(), s.set(k.w * 1.15, 1, 1)));
      const dy = d.y + r * Math.cos(d.read) - y;
      const dz = d.z + r * Math.sin(d.read) - z;
      this.levers.setMatrixAt(i, this._m.compose(this._p.set(k.x, y, z), this._q.setFromAxisAngle(X, Math.atan2(-dy, dz)), s.set(k.w, 1, Math.hypot(dy, dz))));
    });
    this.levers.instanceMatrix.needsUpdate = this.tips.instanceMatrix.needsUpdate = this.tipGlow.needsUpdate = true;
  }

  /** La commande : une tringle par instrument, ses renvois, ses olives de couleur et sa touche au bout du cylindre (voir command.js). */
  buildCommand(kit) {
    const { look } = this;
    const { command } = this.tower;
    const n = command.reduce((q, c) => q + c.beads.length + 2, 0);
    for (const c of command) {
      kit.add(look.steel, sweepGeometry(c.points, 0.0045, 5));
      c.points.slice(1, -1).forEach((p) => kit.add(look.brace, ring(0.022, 0.006, 0.02, 0.004, 14).translate(...p)));
      // La touche pivote sur le bras du peigne.
      kit.add(look.steel, toX(cylinder(0.007, 0.07, 0.002, 10)).translate(c.key[0] - c.side * 0.025, c.key[1] - 0.024, c.key[2]));
    }
    // (Tournées, percées au bout et émaillées : en cylindre plat qui luit, elles passaient pour des tirets d'interface.)
    const bead = new THREE.LatheGeometry([[0.2, -0.44], [0.24, -0.5], [0.34, -0.47], [0.45, -0.34], [0.5, -0.1], [0.5, 0.1], [0.45, 0.34], [0.34, 0.47], [0.24, 0.5], [0.2, 0.44]].map(([x, y]) => new THREE.Vector2(x, y)), 14).rotateX(Math.PI / 2);
    this.pull = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n)), 1);
    bead.setAttribute('instanceGlow', this.pull);
    this.beads = this.instanced(bead, Object.assign(scoreMaterial(), { roughness: 0.24 }), n, 'olives');
    this.beads.castShadow = false;
    let i = 0;
    for (const c of command) {
      const ins = this.ensemble.instruments[c.instrument];
      const color = new THREE.Color().copy(this.colors[ins.mainTrack ?? ins.tracks[0]]).multiplyScalar(0.6);
      for (let k = 0; k < c.beads.length + 2; k++) this.beads.setColorAt(i++, color);
    }
  }

  updateCommand(t) {
    const s = (this._s ??= new THREE.Vector3());
    let i = 0;
    const put = (glow) => {
      this.pull.array[i] = 0.015 + 2.6 * glow;
      this.beads.setMatrixAt(i++, this._m.compose(this._p, this._q, s));
    };
    for (const c of this.tower.command) {
      for (const at of c.beads) {
        const pull = pullAt(c, at, t);
        // L'olive avance d'un cran vers le cylindre, puis le ressort la ramène.
        const d = Math.max(0, at - 0.05 * pull);
        const p = c.path.pointAt(d);
        const u = c.path.tangentAt(d);
        this._q.setFromUnitVectors(Z, this._p.set(...u));
        this._p.set(...p);
        s.set(0.026 + 0.012 * pull, 0.026 + 0.012 * pull, 0.085);
        put(pull);
      }
      // La touche, puis le levier de la trappe, à l'autre bout.
      const down = pullAt(c, 0, t);
      this._q.setFromAxisAngle(X, 0.5 * down);
      this._p.set(c.key[0], c.key[1], c.key[2] + 0.04);
      put(down, s.set(0.03, 0.02, 0.15));
      const end = c.points[c.points.length - 1];
      const open = pullAt(c, c.path.length, t);
      this._q.setFromAxisAngle(X, -0.7 * open);
      this._p.set(end[0], end[1], end[2]);
      put(open, s.set(0.03, 0.12, 0.03));
    }
    this.beads.instanceMatrix.needsUpdate = this.pull.needsUpdate = true;
  }

  /** Passages d'un instrument à son voisin (voir duo.js) : un tube, et l'aiguille qui l'ouvre à la bille qui doit y plonger. */
  buildDuos(kit) {
    const { look } = this;
    const { duos } = this.tower;
    for (const { path, from, to } of duos) {
      const R = from.tube;
      const pts = [];
      for (let s = 0.08; s <= path.length - 0.08; s += 0.025) pts.push(path.pointAt(s));
      kit.add(look.glass, opened(sweepGeometry(pts, R, 12), [from.back, to.feed], R));
    }
    this.points = this.instanced(rbox(0.022, 0.16, 0.012, 0.004).translate(0, 0.08, 0), scoreMaterial(), duos.length, 'aiguilles');
    this.points.geometry.setAttribute('instanceGlow', (this.pointed = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, duos.length)), 1)));
    this.duoTimes = duos.map(({ from, to, path }, i) => {
      const ins = this.ensemble.instruments[to.instrument];
      this.points.setColorAt(i, this.colors[ins.mainTrack ?? ins.tracks[0]]);
      const [x, y, z] = path.pointAt(0.1);
      kit.add(look.steel, toZ(cylinder(0.02, 0.03, 0.004, 14)).translate(x, y + from.tube + 0.03, z));
      return { at: [x, y + from.tube + 0.03, z + 0.02], side: from.side, times: to.feeding.filter((b) => b.duo).map((b) => b.time - path.span) };
    });
  }

  updateDuos(t) {
    this.duoTimes.forEach(({ at, side, times }, i) => {
      // Elle bascule juste avant la bille, et revient derrière elle.
      const k = lowerBound(times, t - 0.12, (v) => v);
      const u = k < times.length ? Math.max(0, 1 - Math.max(0, Math.abs(t - times[k]) - 0.06) / 0.06) : 0;
      this.pointed.array[i] = 0.12 + 2 * u;
      this.points.setMatrixAt(i, this._m.compose(this._p.set(at[0], at[1], at[2]), this._q.setFromAxisAngle(Z, side * (0.6 - 1.5 * u)), this._one));
    });
    if (this.duoTimes.length) this.points.instanceMatrix.needsUpdate = this.pointed.needsUpdate = true;
  }

  /** Le trieur (voir sorter.js) : une palette par hauteur, sur sa barre ; au pied, un entonnoir de couleur par élévateur. */
  buildSorter(kit) {
    const { look } = this;
    const { sorter: s, vat } = this.tower;
    if (!s) return;
    const { wide, y, z } = s.bar;
    kit.add(look.steel, rod([-wide, y, z], [wide, y, z], 0.011, 10));
    for (const line of s.arms) kit.add(look.steel, sweepGeometry(line, 0.011, 8));
    this.plates = this.instanced(new THREE.BoxGeometry(s.width, 0.007, 0.1).translate(0, -0.0035, 0.0), look.brace, s.plates.length, 'palettes');
    // Entonnoirs : quatre pans de tôle ; celui de devant porte un bandeau d'émail à la couleur de l'instrument, riveté sous la
    // lèvre. (Peint tout entier, il faisait un cube de jouet au pied des chaînes.)
    const [w, d, h] = [0.092, 0.095, 0.2];
    const low = s.floor - h;
    for (const f of s.funnels) {
      for (const q of [-1, 1]) kit.add(look.mast, rbox(0.006, h, 2 * d, 0.002).rotateZ(-q * 0.14).translate(f.x + q * (w - 0.016), low + h / 2, s.z));
      kit.add(look.mast, rbox(2 * w - 0.03, h, 0.006, 0.002).rotateX(-0.2).translate(f.x, low + h / 2, s.z - d + 0.012));
      kit.add(look.mast, rod([f.x, low, s.z], [f.x, vat.top - 0.12, s.z], 0.03, 10));
    }
    const front = (g) => g.rotateX(0.2);
    for (const f of s.funnels) {
      const at = [f.x, low + h / 2, s.z + d - 0.012];
      kit.add(look.mast, front(rbox(2 * w - 0.02, h, 0.008, 0.003)).translate(...at));
      kit.add(look.steel, front(rod([-w + 0.01, h / 2, 0], [w - 0.01, h / 2, 0], 0.006, 8)).translate(...at));
      for (const q of [-1, 1]) kit.add(look.brace, front(toZ(cylinder(0.0045, 0.006, 0.0015, 10)).translate(q * (w - 0.026), h / 2 - 0.034, 0.0085)).translate(...at));
    }
    const plate = front(rbox(2 * w - 0.032, 0.036, 0.003, 0.0012).translate(0, h / 2 - 0.034, 0.005));
    this.landed = new THREE.InstancedBufferAttribute(new Float32Array(s.funnels.length), 1);
    plate.setAttribute('instanceGlow', this.landed);
    this.funnels = this.instanced(plate, scoreMaterial(), s.funnels.length, 'entonnoirs');
    s.funnels.forEach((f, i) => {
      const ins = this.ensemble.instruments[f.instrument];
      this.funnels.setMatrixAt(i, new THREE.Matrix4().makeTranslation(f.x, low + h / 2, s.z + d - 0.012));
      this.funnels.setColorAt(i, this.colors[ins.mainTrack ?? ins.tracks[0]]);
    });
  }

  updateSorter(t) {
    const { sorter: s, mint } = this.tower;
    if (!s) return;
    const hinge = s.z - 0.075;
    s.plates.forEach((p, i) => {
      const { out, tilt } = plateAt(s, p, t);
      // Rentrée, elle pend contre sa barre ; sortie, elle attend la bille à plat, tournée vers son entonnoir.
      const swing = (1 - out) * 1.45;
      const reach = 0.075;
      const q = this._q.setFromAxisAngle(X, swing).multiply((this._q2 ??= new THREE.Quaternion()).setFromAxisAngle(Z, -tilt));
      const r = mint.radius;
      this._p.set(p.x - out * Math.sin(tilt) * r, s.y - r * (out * Math.cos(tilt) + (1 - out)) - Math.sin(swing) * reach, hinge + Math.cos(swing) * reach);
      this.plates.setMatrixAt(i, this._m.compose(this._p, q, this._one));
    });
    s.funnels.forEach((f, i) => {
      const k = lowerBound(f.lands, t + 1e-6, (v) => v) - 1;
      this.landed.array[i] = 0.12 + (k >= 0 ? 1.8 * Math.exp(-(t - f.lands[k]) * 9) : 0);
    });
    this.plates.instanceMatrix.needsUpdate = this.landed.needsUpdate = true;
  }

  /** L'auge de verre sous le cylindre, son déflecteur, et ce qui les suspend aux flasques (voir mint.js). */
  buildMint(kit) {
    const { look } = this;
    const { drum: d, mint: m } = this.tower;
    const at = (pts) => pts.map(([z, y]) => [z + d.z, y + d.y]);
    const [tray, guide] = [at(m.tray), at(m.guide)];
    const half = m.half + 0.012;
    kit.add(look.glass, slab(tray, m.wall, half));
    kit.add(look.brace, slab(guide, m.wall, half));
    // Joues de bois aux deux bouts, et une baguette de laiton sur le nez.
    for (const s of [-1, 1]) kit.add(look.trim, slab(tray, 0.05, 0.012).translate(s * (half + 0.012), 0, 0));
    kit.add(look.brace, rod([-half - 0.024, tray[0][1], tray[0][0] + 0.008], [half + 0.024, tray[0][1], tray[0][0] + 0.008], 0.008, 8));
    const arm = d.half + 0.1;
    for (const k of [Math.round(tray.length * 0.55), tray.length - 1]) {
      const [z, y] = tray[k];
      for (const s of [-1, 1]) {
        kit.add(look.steel, rod([s * arm, d.y - 0.14, Math.min(z, d.z + 0.15)], [s * arm, y, z], 0.014, 10));
        kit.add(look.steel, rod([s * arm, y, z], [s * (half + 0.012), y, z], 0.014, 10));
      }
    }
  }

  buildGears(kit) {
    const { look } = this;
    const { gears, belts, options: o } = this.tower;
    // Les roues de même taille : un seul maillage instancié.
    const patinas = theme().gears ?? PATINAS;
    const sets = new Map();
    const sizes = [...new Set(gears.map((g) => g.teeth))].sort((a, b) => a - b);
    gears.forEach((g, i) => {
      // Deux dessins par taille, une patine par roue : deux voisines ne se ressemblent pas.
      const design = g.kind === 'gear' ? DESIGNS[(sizes.indexOf(g.teeth) * 2 + (i % 2)) % DESIGNS.length] : g.kind === 'main' ? 'spokes' : 'curved';
      const key = `${g.kind} ${g.r.toFixed(3)} ${design}`;
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push({ ...g, design, patina: patinas[i % patinas.length] });
      const wheel = g.kind === 'flywheel'; // (les voies passent juste devant)
      const bridge = this.tower.bridges.find((q) => q.gear === g);
      const front = wheel ? 0.06 : bridge ? bridge.at[2] - g.z + 0.02 : 0.12;
      kit.add(look.steel, rod([g.x, g.y, g.z - 0.2], [g.x, g.y, g.z + front], 0.035, 16));
      kit.add(look.mast, toZ(cylinder(0.07, 0.03, 0.008, 24)).translate(g.x, g.y, g.z + (wheel ? 0.055 : 0.075)));
    });
    for (const q of this.tower.bridges) this.buildBridge(kit, q);
    const paint = Object.assign(wheelMaterial(), { hued: true });
    this.gears = [...sets.values()].map((list) => {
      const mesh = this.instanced(wheelGeometry(list[0], o.module), paint, list.length, 'roues');
      list.forEach((g, i) => mesh.setColorAt(i, new THREE.Color(g.patina)));
      return { list, mesh };
    });
    // Un filet gravé dans la jante, à la couleur de l'instrument : trois arcs, qui montrent qu'elle tourne.
    this.inlaid = gears.filter((g) => g.train >= 0);
    // (Émail coulé dans une gorge : un jonc bas entre deux bords noircis, effilé aux bouts. En bande plate de largeur égale,
    // il se lisait comme un trait dessiné sur l'image.)
    const thread = enamelThread();
    this.inlay = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.inlaid.length)), 1);
    thread.setAttribute('instanceGlow', this.inlay);
    this.threads = this.instanced(thread, Object.assign(scoreMaterial(), { vertexColors: true, roughness: 0.3 }), this.inlaid.length, 'filets');
    this.threads.castShadow = false;
    this.inlaid.forEach((g, i) => {
      const ins = this.ensemble.instruments[this.tower.trains[g.train].instrument];
      this.threads.setColorAt(i, new THREE.Color().copy(this.colors[ins.mainTrack ?? ins.tracks[0]]).multiplyScalar(0.26));
    });
    // Courroies : deux brins et les poulies qu'elles serrent.
    for (const { a, b, r, r2 = r, z } of belts) {
      const r1 = r;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const L = Math.hypot(dx, dy);
      const n = [-dy / L, dx / L];
      for (const s of [-1, 1]) kit.add(look.rubber, rod([a.x + s * n[0] * r, a.y + s * n[1] * r, z], [b.x + s * n[0] * r2, b.y + s * n[1] * r2, z], 0.012, 8));
      for (const [q, r] of [[a, r1], [b, r2]]) {
        kit.add(look.steel, toZ(ring(r, r * 0.6, 0.04, 0.005, 32)).translate(q.x, q.y, z));
        kit.add(look.steel, rod([q.x, q.y, z], [q.x, q.y, q.z], 0.03, 12));
        for (let k = 0; k < 2; k++) kit.add(look.steel, rbox(2 * r * 0.9, 0.03, 0.02, 0.004).rotateZ((k * Math.PI) / 2).translate(q.x, q.y, z));
      }
    }
  }

  /**
   * Pont d'une roue (voir stays.js, `bridgesOf`) : deux bras de fer plat, une platine à deux boulons au dos de chaque
   * montant, et au milieu le palier, sa bague de bronze et son godet à huile.
   */
  buildBridge(kit, { at, arms, shared }) {
    const { look } = this;
    const [x, y, z] = at;
    const bolt = (px, py, pz) => kit.add(look.steel, toZ(cylinder(0.011, 0.012, 0.002, 6)).translate(px, py, pz));
    for (const [ex, ey] of arms) {
      const long = Math.hypot(ex - x, ey - y);
      if (long > 0.12) {
        const turn = Math.atan2(ey - y, ex - x);
        kit.add(look.steel, rbox(long, 0.046, 0.016, 0.003).rotateZ(turn).translate((x + ex) / 2, (y + ey) / 2, z));
        // (Une nervure au dos : un fer plat de deux mètres plierait.)
        kit.add(look.steel, rbox(long - 0.16, 0.009, 0.02, 0.002).rotateZ(turn).translate((x + ex) / 2, (y + ey) / 2, z - 0.014));
      }
      if (shared) continue; // (le palier voisin le tient)
      kit.add(look.mast, rbox(0.084, 0.15, 0.014, 0.004).translate(ex, ey, z + 0.013));
      for (const s of [-1, 1]) bolt(ex, ey + s * 0.055, z);
    }
    kit.add(look.mast, toZ(cylinder(0.074, 0.044, 0.006, 32)).translate(x, y, z));
    kit.add(look.brace, toZ(ring(0.052, 0.036, 0.056, 0.003, 28)).translate(x, y, z));
    for (let k = 0; k < 4; k++) bolt(x + 0.063 * Math.cos((k + 0.5) * 1.5708), y + 0.063 * Math.sin((k + 0.5) * 1.5708), z + 0.024);
    kit.add(look.brace, cylinder(0.013, 0.04, 0.003, 14).translate(x, y + 0.092, z));
  }

  /**
   * Chaque train suit son instrument (voir geartrain.js). Quand il joue, la fonte s'assombrit derrière lui, pour qu'il
   * s'en détache, et seul le filet des jantes s'allume : on voit tourner les roues sans qu'une surface claire le gêne.
   */
  updateGears(t) {
    const { trains, angle } = this.tower;
    const level = (this._levels ??= new Float32Array(trains.length));
    trains.forEach((q, i) => (level[i] = q.level(t)));
    const tint = (this._tint ??= new THREE.Color());
    for (const { list, mesh } of this.gears) {
      list.forEach((g, i) => {
        mesh.setMatrixAt(i, this._m.compose(this._p.set(g.x, g.y, g.z), this._q.setFromAxisAngle(Z, angle(g, t) % (2 * Math.PI)), this._one));
        mesh.setColorAt(i, tint.set(g.patina).multiplyScalar(g.train < 0 ? 1 : 1 - 0.6 * level[g.train]));
      });
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }
    const s = (this._s ??= new THREE.Vector3());
    this.inlaid.forEach((g, i) => {
      const r = g.r - (g.kind === 'flywheel' ? 0.09 : 0.115);
      this.inlay.array[i] = 0.2 * level[g.train];
      this.threads.setMatrixAt(i, this._m.compose(this._p.set(g.x, g.y, g.z + INLAY), this._q.setFromAxisAngle(Z, angle(g, t) % (2 * Math.PI)), s.set(r, r, 1)));
    });
    this.threads.instanceMatrix.needsUpdate = this.inlay.needsUpdate = true;
  }

  /** Le cœur (voir escapement.js) : roue d'échappement, ancre, balancier et son spiral, entre deux ponts. */
  buildCrown(kit) {
    const { look } = this;
    const { crown: c } = this.tower;
    const { options: o, wheel, anchor, balance, pallets, floor } = c;
    const z = wheel[2];
    const brass = look.brace;
    // Socle, deux ponts de bois et les paliers des trois axes.
    kit.add(look.deep, hewn(2 * c.half, 0.09, 0.62, 0.015).translate(0, floor + 0.045, z));
    for (const q of [wheel, anchor, balance]) {
      const back = q === balance ? 0.24 : 0.2;
      kit.add(look.wood, hewn(0.12, q[1] - floor + 0.06, 0.05, 0.01).translate(q[0], (q[1] + floor + 0.06) / 2, z - back));
      kit.add(look.steel, rod([q[0], q[1], z - back], [q[0], q[1], z + (q === anchor ? 0.05 : 0.17)], q === anchor ? 0.022 : 0.028, 14));
    }
    const piece = (at, build) => {
      const g = new THREE.Group();
      g.position.set(...at);
      const k = new Kit();
      build(k);
      k.build(g, 'échappement');
      this.group.add(g);
      return g;
    };
    const flat = (shape, depth) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -depth / 2).toNonIndexed();
    this.escapeWheel = piece(wheel, (k) => {
      const s = new THREE.Shape();
      for (let i = 0; i < o.teeth; i++) {
        // Des dents penchées, fines à la pointe.
        const a = i * c.pitch;
        [[-0.42, o.r - 0.16], [-0.06, o.r], [0.06, o.r], [0.12, o.r - 0.13], [0.3, o.r - 0.17]].forEach(([f, r], j) => s[i || j ? 'lineTo' : 'moveTo'](Math.cos(a + f * c.pitch) * r, Math.sin(a + f * c.pitch) * r));
      }
      for (let i = 0; i < 5; i++) {
        const h = new THREE.Path();
        const [a, b] = [(i + 0.1) * 0.4 * Math.PI, (i + 0.9) * 0.4 * Math.PI];
        h.absarc(0, 0, o.r - 0.24, a, b, false);
        h.absarc(0, 0, 0.13, b - 0.12, a + 0.12, true);
        h.closePath();
        s.holes.push(h);
      }
      k.add(brass, flat(s, 0.045));
      k.add(look.steel, toZ(cylinder(0.07, 0.1, 0.008, 24)));
    });
    this.anchor = piece(anchor, (k) => {
      // Deux bras, leurs palettes de rubis, et la fourchette qui pousse la cheville du balancier.
      for (const [x, y] of pallets) {
        const L = Math.hypot(x, y);
        k.add(look.steel, rbox(L, 0.05, 0.035, 0.006).translate(L / 2, 0, 0).rotateZ(Math.atan2(y, x + 0.1)));
        k.add(mat.lacquer(0xc2183a, 0.2), rbox(0.14, 0.035, 0.05, 0.006).translate(x + 0.04, y, 0));
      }
      const reach = balance[0] - anchor[0] - 0.13;
      k.add(look.steel, rbox(reach - 0.05, 0.045, 0.035, 0.006).translate((reach - 0.05) / 2, 0, 0));
      for (const s of [-1, 1]) k.add(look.steel, rbox(0.09, 0.022, 0.035, 0.004).translate(reach, s * 0.032, 0));
      k.add(look.steel, rbox(0.022, 0.085, 0.035, 0.004).translate(reach - 0.05, 0, 0));
      k.add(brass, toZ(cylinder(0.05, 0.06, 0.008, 20)));
    });
    this.balance = piece([balance[0], balance[1], z + 0.1], (k) => {
      k.add(brass, toZ(ring(o.balance, o.balance - 0.075, 0.07, 0.01, 72)));
      for (let i = 0; i < 3; i++) k.add(brass, rbox(o.balance - 0.05, 0.05, 0.04, 0.008).translate((o.balance - 0.05) / 2, 0, 0).rotateZ((i * 2 * Math.PI) / 3 + 0.5));
      for (let i = 0; i < 18; i++) k.add(look.steel, toX(cylinder(0.022, 0.05, 0.005, 10)).translate(o.balance + 0.018, 0, 0).rotateZ((i * Math.PI) / 9));
      k.add(look.steel, toZ(cylinder(0.075, 0.05, 0.006, 24)));
      // La cheville entre dans la fourchette au point mort : elle est tournée vers l'ancre.
      k.add(look.trim, rod([-0.13, 0, -0.03], [-0.13, 0, -0.12], 0.013, 10));
      k.add(look.steel, rbox(0.15, 0.03, 0.025, 0.005).translate(-0.07, 0, -0.035));
    });
    // Spiral : des maillons, de la virole au piton.
    this.coil = this.instanced(new THREE.BoxGeometry(1, 0.006, 0.03), brass, 320, 'spiral');
    const end = [balance[0] + 0.46, balance[1], z + 0.17];
    kit.add(look.steel, rod([end[0], end[1], end[2] - 0.02], [end[0], end[1], end[2] + 0.05], 0.012, 8));
    kit.add(look.wood, hewn(0.06, balance[1] - floor + 0.03, 0.04, 0.008).translate(end[0], (balance[1] + floor + 0.03) / 2, z + 0.24));
  }

  updateCrown(t) {
    const { crown: c, escape, clock } = this.tower;
    const { options: o, balance, wheel } = c;
    const side = escape.side(t);
    // Au repos, une palette est au milieu d'un creux.
    this.escapeWheel.rotation.z = (-c.omega * clock(t) + ((o.span + 1) / 2) * c.pitch) % (2 * Math.PI);
    this.anchor.rotation.z = o.tilt * side;
    const swing = escape.swing(t);
    this.balance.rotation.z = swing;
    const n = this.coil.count;
    const turns = 5.5;
    const point = (u) => {
      const a = 2 * Math.PI * turns * u + swing * (1 - u) + Math.PI;
      const r = 0.1 + 0.36 * u;
      return [balance[0] + Math.cos(a) * r, balance[1] + Math.sin(a) * r];
    };
    const s = (this._s ??= new THREE.Vector3());
    let p = point(0);
    for (let i = 0; i < n; i++) {
      const q = point((i + 1) / n);
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
      this._p.set((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, wheel[2] + 0.17);
      this.coil.setMatrixAt(i, this._m.compose(this._p, this._q.setFromAxisAngle(Z, Math.atan2(dy, dx)), s.set(Math.hypot(dx, dy) + 0.004, 1, 1)));
      p = q;
    }
    this.coil.instanceMatrix.needsUpdate = true;
  }

  /** Raccord d'un bout de tube : manchon de laiton, épaulement, bague de serrage ; `bell` : un pavillon le prolonge vers la bille qui arrive. */
  fitting(kit, points, R, bell) {
    const path = polyline(points.slice(0, 40));
    const [at, next] = [points[0], path.pointAt(0.012)];
    // (Un manchon droit ne se monte pas sur un coude : une simple bague.)
    const off = (d) => Math.hypot(...path.pointAt(d).map((v, k) => v - at[k] - ((next[k] - at[k]) * d) / 0.012));
    if (path.length < 0.09 || off(0.05) > 0.004 || off(0.09) > 0.012) return void kit.add(this.look.brace, this.collar(at, next, R));
    const w = 0.003;
    // (`bell` : de combien il s'ouvre.)
    const flare = (k, out) => { const a = (k / 5) * 1.35; return [R + w + (bell - w) * (1 - Math.cos(a)) / (1 - Math.cos(1.35)) + out * Math.cos(a), -(bell * 1.5) * Math.sin(a) / Math.sin(1.35) + out * Math.sin(a)]; };
    const mouth = bell ? [...[0, 1, 2, 3, 4, 5].map((k) => flare(k, 0)), ...[5, 4, 3, 2, 1].map((k) => flare(k, 0.004)), [R + 0.011, -0.002]] : [[R + w, -0.003], [R + 0.01, -0.003]];
    const g = turn([...mouth, [R + 0.012, 0.006], [R + 0.018, 0.008], [R + 0.018, 0.02], [R + 0.012, 0.022], [R + 0.008, 0.05], [R + w, 0.052], mouth[0]], { segments: 24, smooth: 25 });
    const q = new THREE.Quaternion().setFromUnitVectors(Y, new THREE.Vector3(...next.map((v, k) => v - at[k])).normalize());
    kit.add(this.look.brace, g.applyQuaternion(q).translate(...at));
    // La bague de serrage, d'acier, et ses vis.
    const nutRing = turn([[R + 0.009, 0.026], [R + 0.016, 0.027], [R + 0.016, 0.042], [R + 0.009, 0.043]], { segments: 6, smooth: 1 });
    kit.add(this.look.mast, nutRing.applyQuaternion(q).translate(...at));
  }

  /** Bagues le long d'un tube, deux par mètre : elles disent sa forme, même là où le verre ne reflète rien. */
  bands(kit, points, R) {
    const path = polyline(points);
    const n = Math.floor(path.length / 0.5);
    for (let i = 1; i < n; i++) {
      const s = (path.length * i) / n;
      const u = path.tangentAt(s);
      const g = turn([[R + 0.001, -0.007], [R + 0.006, -0.007], [R + 0.008, 0], [R + 0.006, 0.007], [R + 0.001, 0.007]], { segments: 24, smooth: 40 });
      kit.add(this.look.brace, g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, this._d.set(...u))).translate(...path.pointAt(s)));
    }
  }

  /**
   * Lanceurs (voir slingTo) : deux volants caoutchoutés tournent sans arrêt en sens contraire ; la bille passe entre
   * eux et part à la vitesse de leur jante. Flasque d'acier, paliers de laiton, moteur derrière.
   */
  buildSlings(kit) {
    const { look } = this;
    this.slings = this.tower.lanes.flatMap((l) => (l.slings ?? []).map((g) => ({ ...g, b: l.ballRadius })));
    const { r } = this.slings[0] ?? { r: 0.055 };
    const tyre = turn([[r - 0.016, -0.016], [r - 0.004, -0.016], [r, -0.011], [r - 0.0015, 0], [r, 0.011], [r - 0.004, 0.016], [r - 0.016, 0.016], [r - 0.016, -0.016]], { segments: 36, smooth: 40 }).rotateX(Math.PI / 2);
    const spokes = new Kit();
    spokes.add(look.brace, toZ(ring(r - 0.015, r - 0.021, 0.022, 0.002, 30)));
    spokes.add(look.brace, toZ(cylinder(0.011, 0.034, 0.002, 14)));
    for (let k = 0; k < 5; k++) spokes.add(look.brace, rbox(0.007, r - 0.018, 0.008, 0.002).translate(0, (r - 0.018) / 2, 0).rotateZ((k / 5) * 2 * Math.PI));
    const hub = mergeGeometries(spokes.lists.get(look.brace));
    const n = 2 * this.slings.length;
    this.tyres = this.instanced(tyre, look.rubber, n, 'volants de lancement');
    this.hubs = this.instanced(hub, look.brace, n, 'moyeux de lancement');
    for (const g of this.slings) {
      const angle = Math.atan2(g.axles[0][1] - g.axles[1][1], g.axles[0][0] - g.axles[1][0]) - Math.PI / 2;
      const tall = 2 * (g.b + r) + 0.05;
      kit.add(look.steel, rbox(0.05, tall, 0.008, 0.003).rotateZ(angle).translate(g.at[0], g.at[1], g.at[2] - 0.064));
      kit.add(look.mast, toZ(cylinder(0.026, 0.03, 0.004, 18)).translate(g.at[0], g.at[1], g.at[2] - 0.08)); // le moteur
      for (const [x, y, z] of g.axles) kit.add(look.steel, toZ(cylinder(0.005, 0.086, 0.001, 10)).translate(x, y, z - 0.024));
    }
  }

  updateSlings(t) {
    this.slings.forEach((g, i) => {
      const a = (g.v * t) / g.r;
      g.axles.forEach(([x, y, z], k) => {
        // (Celui du dessus et celui du dessous roulent sur la bille, dans le sens du jet.)
        const s = (k ? -1 : 1) * Math.sign(g.u[0]);
        this._m.compose(this._p.set(x, y, z), this._q.setFromAxisAngle(Z, (s * a) % (2 * Math.PI)), this._one);
        this.tyres.setMatrixAt(2 * i + k, this._m);
        this.hubs.setMatrixAt(2 * i + k, this._m);
      });
    });
    this.tyres.instanceMatrix.needsUpdate = this.hubs.instanceMatrix.needsUpdate = true;
  }

  /** Bouts des attaches (voir stays.js) : brides autour des voies, platines boulonnées sur les montants, pieds au sol. */
  buildClamps(kit) {
    const { look } = this;
    for (const { at, axis, r, kind } of this.tower.frame.clamps) {
      const [x, y, z] = at;
      if (kind === 'collar') {
        const g = turn([[r + 0.001, -0.014], [r + 0.011, -0.014], [r + 0.011, 0.014], [r + 0.001, 0.014], [r + 0.001, -0.014]], { segments: 28 });
        kit.add(look.mast, g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, this._d.set(...axis))).translate(x, y, z));
      } else if (kind === 'plate') {
        // (Contre la face avant du montant, 2 cm derrière la tige.)
        kit.add(look.mast, rbox(0.075, 0.11, 0.012, 0.003).translate(x, y, z - 0.016));
        kit.add(look.steel, toZ(ring(0.03, 0.017, 0.022, 0.003, 18)).translate(x, y, z));
        for (const s of [-1, 1]) kit.add(look.steel, toZ(nut(0.009)).translate(x, y + s * 0.04, z - 0.01));
      } else {
        kit.add(look.mast, cylinder(0.055, 0.014, 0.003, 24).translate(x, 0.007, z));
        for (let k = 0; k < 3; k++) kit.add(look.steel, nut(0.007).translate(x + 0.038 * Math.cos(k * 2.1), 0.014, z + 0.038 * Math.sin(k * 2.1)));
      }
    }
  }

  collar(at, next, R) {
    const g = collarRing(R).translate(0, -0.011, 0);
    const d = new THREE.Vector3(next[0] - at[0], next[1] - at[1], next[2] - at[2]).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d));
    return g.translate(...at);
  }

  /** Part de plan large, 0 à 1 (postfxNodes.js, `spotGain`). */
  setWide(share) {
    const { material, near, far } = this.posts;
    material.color.lerpColors(near, far, share);
    material.envMapIntensity = 0.6 + 1.6 * share;
    material.roughness = 0.75 - 0.23 * share;
  }

  update(t) {
    for (const { lanes, pool } of this.pools) {
      pool.begin();
      for (const lane of lanes) towerBalls(this.tower, lane, t, (b, p, v, played) => pool.add(p, v, played ? RAW : this.colors[b.track], 1, null, pool.skin && laneMood(b), t, b));
      pool.end();
    }
    // Les billes que frappe le cylindre : des gouttes en fusion, qui refroidissent jusqu'à leur couleur.
    const hot = (this._hot ??= new THREE.Color());
    this.mintPool.begin();
    this.drops.begin();
    mintBalls(this.tower, t, (b, p, v, age) => this.drops.add(b, p, v, age) || this.mintPool.add(p, v, hot.copy(this.colors[b.track]).multiplyScalar(1 + 6 * Math.exp(-age * 6)), 1, null, this.mintPool.skin && laneMood(b), t, b));
    this.mintPool.end();
    this.drops.end();
    this.updateLift(t);
    this.updateSlings(t);
    this.updateDrum(t);
    this.updateCommand(t);
    this.updateSorter(t);
    this.updateDuos(t);
    this.updateFlaps(t);
    this.updateCrown(t);
    this.updateGears(t);
  }
}
const SPENT = new THREE.Color(0x1c1512); // une note passée : son métal est parti avec sa bille, il n'en reste que du noir
const EMBER = new THREE.Color(1, 0.3, 0.07); // métal rouge
const NOWHERE = new THREE.Matrix4().makeScale(0, 0, 0);

/** Feuille d'épaisseur e, de part et d'autre de x = 0, qui suit la ligne `pts` [[z, y]…]. */
function slab(pts, e, half) {
  const side = (d) =>
    pts.map((p, i) => {
      const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return new THREE.Vector2(p[0] - ((b[1] - a[1]) / l) * d, p[1] + ((b[0] - a[0]) / l) * d);
    });
  const s = new THREE.Shape([...side(e / 2), ...side(-e / 2).reverse()]);
  return new THREE.ExtrudeGeometry(s, { depth: 2 * half, bevelEnabled: false }).translate(0, 0, -half).rotateY(-Math.PI / 2);
}

/** Bout de planche contre un trou rond de rayon r centré à l'origine : de x = side·half jusqu'au bord du trou ; large de `wide`, centré en z. */
function scalloped(half, r, wide, z, side) {
  const N = 14;
  const s = new THREE.Shape();
  s.moveTo(side * half, -(z - wide / 2));
  s.lineTo(side * half, -(z + wide / 2));
  for (let i = N; i >= 0; i--) {
    const at = z - wide / 2 + (wide * i) / N;
    s.lineTo(side * Math.max(0.0008, Math.sqrt(Math.max(0, r * r - at * at))), -at);
  }
  return new THREE.ExtrudeGeometry(s, { depth: 0.0255, bevelEnabled: false }).rotateX(-Math.PI / 2);
}

/** Bague au bout d'un tube de verre : il y en a des centaines, un anneau de section carrée suffit. */
const collarRing = (R) => {
  const [a, b, h] = [R + 0.012, R + 0.001, 0.011];
  return new THREE.LatheGeometry([[b, -h], [a, -h], [a, h], [b, h]].map((q) => new THREE.Vector2(...q)), 16);
};

// Le mécanisme reste en retrait : des patines sourdes, proches en valeur, différentes en teinte.
const INLAY = 0.0475; // face avant d'une roue, un cheveu devant
const PATINAS = [0x474b53, 0x573f2b, 0x3a5062, 0x625234, 0x47625a, 0x57332c]; // fonte, noyer, acier bleui, bronze, vert-de-gris, sang-de-bœuf
const DESIGNS = ['spokes', 'holes', 'curved', 'plate', 'cross'];

/** Profil d'une dent, [part du pas, part de la hauteur] : creusé en congé au pied, bombé en développante jusqu'à la tête. */
const TOOTH = [[-0.35, 0], [-0.278, 0.16], [-0.236, 0.5], [-0.184, 0.8], [-0.115, 1], [0.115, 1], [0.184, 0.8], [0.236, 0.5], [0.278, 0.16], [0.35, 0]];

/** Trois arcs d'émail de rayon 1, à plat sur z = 0 : section bombée, bords noirs de graisse, bouts en pointe. */
function enamelThread() {
  const across = [[-1.7, 0, 0.05], [-1, 0, 0.1], [-0.55, 0.0011, 1], [0.55, 0.0011, 1], [1, 0, 0.1], [1.7, 0, 0.05]];
  const n = 40;
  const pos = [];
  const col = [];
  for (let arc = 0; arc < 3; arc++) {
    const at = (i, j) => {
      const u = i / n;
      const w = 0.0048 * Math.min(1, Math.sqrt(9 * Math.min(u, 1 - u) + 0.004));
      const a = (arc * 2 * Math.PI) / 3 + 1.45 * u;
      const q = 0.9975 + across[j][0] * w;
      return [q * Math.cos(a), q * Math.sin(a), across[j][1]];
    };
    for (let i = 0; i < n; i++)
      for (let j = 0; j < across.length - 1; j++)
        for (const [di, dj] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) {
          pos.push(...at(i + di, j + dj));
          const c = across[j + dj][2];
          col.push(c, c, c);
        }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Roue d'axe z, centrée : denture (sauf volants), jante, rayons ajourés, moyeu. */
function wheelGeometry({ r, teeth, kind, design = 'spokes' }, module) {
  const rank = DESIGNS.indexOf(design);
  const s = new THREE.Shape();
  const at = (a, q) => [q * Math.cos(a), q * Math.sin(a)];
  if (kind === 'flywheel') s.absarc(0, 0, r, 0, 2 * Math.PI);
  else {
    const p = (2 * Math.PI) / teeth;
    const [tip, root] = [r + 0.72 * module, r - 0.86 * module];
    // (Le milieu d'une dent est à l'angle 0 : l'engrènement compte là-dessus, voir drivetrain.)
    for (let k = 0; k < teeth; k++) {
      const a = k * p;
      for (const [f, q] of TOOTH.map(([e, h]) => [e, root + (tip - root) * h])) {
        const v = at(a + f * p, q);
        k || f !== TOOTH[0][0] ? s.lineTo(...v) : s.moveTo(...v);
      }
    }
    s.closePath();
  }
  const rim = r - (kind === 'gear' ? Math.max(0.16, r * 0.22) : Math.max(0.2, r * 0.15));
  const hub = Math.max(0.12, r * 0.2);
  const spokes = kind === 'main' ? 10 : design === 'cross' ? 3 : r > 0.75 ? 6 : 5;
  const half = 0.5 * Math.max(0.07, r * 0.08) * (design === 'cross' ? 1.9 : 1); // demi-largeur d'un rayon
  const styled = wheelHoles(hub, rim, rank);
  if (styled) s.holes.push(...styled);
  else if (design === 'holes' || design === 'plate') {
    // Disque plein, percé de grands trous ou seulement allégé.
    const n = design === 'plate' ? 5 : r > 0.75 ? 8 : 6;
    const mid = design === 'plate' ? lerp(hub, rim, 0.55) : (hub + rim) / 2;
    const hole = Math.min((rim - hub) * 0.4, mid * Math.sin(Math.PI / n) * 0.8) * (design === 'plate' ? 0.55 : 1);
    for (let k = 0; k < n; k++) {
      const h = new THREE.Path();
      h.absarc(...at(((k + 0.5) / n) * 2 * Math.PI, mid), hole, 0, 2 * Math.PI, true);
      s.holes.push(h);
    }
  } else if (design === 'curved') {
    // Rayons galbés, comme ceux des vieilles poulies de fonte.
    const bow = (a, w, q) => at(a + 0.55 * Math.sin((Math.PI / 2) * ((q - hub) / (rim - hub))) + w / q, q);
    const steps = 7;
    for (let k = 0; k < spokes; k++) {
      const [a0, a1] = [(k / spokes) * 2 * Math.PI, ((k + 1) / spokes) * 2 * Math.PI];
      const h = new THREE.Path();
      const radius = (i) => hub + ((rim - hub) * i) / steps;
      for (let i = 0; i <= steps; i++) (i ? h.lineTo.bind(h) : h.moveTo.bind(h))(...bow(a0, half, radius(i)));
      const [o0, o1] = [a0 + 0.55 + half / rim, a1 + 0.55 - half / rim];
      for (let i = 1; i < 8; i++) h.lineTo(...at(o0 + ((o1 - o0) * i) / 8, rim));
      for (let i = steps; i >= 0; i--) h.lineTo(...bow(a1, -half, radius(i)));
      h.closePath();
      s.holes.push(h);
    }
  } else if (rim - hub > 0.08)
    for (let k = 0; k < spokes; k++) {
      const [a0, a1] = [(k / spokes) * 2 * Math.PI, ((k + 1) / spokes) * 2 * Math.PI];
      const h = new THREE.Path();
      const [i0, i1] = [a0 + half / hub, a1 - half / hub];
      const [o0, o1] = [a0 + half / rim, a1 - half / rim];
      if (i1 - i0 < 0.1) continue;
      h.moveTo(...at(o0, rim));
      h.absarc(0, 0, rim, o0, o1, false);
      h.lineTo(...at(i1, hub));
      h.absarc(0, 0, hub, i1, i0, true);
      h.closePath();
      s.holes.push(h);
    }
  // Coulée comme une vraie roue : denture taillée, jante en deux marches, voile mince aux arêtes rondes, moyeu
  // étagé et ses boulons. (Rien ne dépasse l'épaisseur d'origine : les voies passent au ras des roues.)
  const extrude = (shape, depth, bevel, steps = 3) =>
    new THREE.ExtrudeGeometry(shape, { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: steps, curveSegments: kind === 'flywheel' ? 28 : 16 }).translate(0, 0, bevel - depth / 2);
  const depth = 0.091;
  const disc = (radius, n) => Array.from({ length: n }, (_, k) => new THREE.Vector2(...at((k / n) * 2 * Math.PI, radius)));
  const web = new THREE.Shape(disc(rim + 0.03, 72));
  web.holes = s.holes;
  const ringShape = new THREE.Shape(s.getPoints(kind === 'flywheel' ? 36 : 9));
  ringShape.holes = [new THREE.Path(disc(rim, 72).reverse())];
  const annulus = (r0, r1, d, bevel) => {
    const a = new THREE.Shape(disc(r1, 72));
    a.holes = [new THREE.Path(disc(r0, 72).reverse())];
    return extrude(a, d, bevel);
  };
  const foot = (kind === 'flywheel' ? r : r - 0.86 * module) - 0.018; // au pied des dents
  const parts = [
    extrude(ringShape, 0.066, 0.012, 2),
    annulus(rim + 0.012, foot, depth, 0.016),
    annulus(rim - 0.022, rim + 0.03, 0.056, 0.012),
    extrude(web, 0.034, 0.012),
    extrude(new THREE.Shape(disc(hub * 0.98, 40)), 0.062, 0.012),
    extrude(new THREE.Shape(disc(hub * 0.62, 32)), depth, 0.012),
  ];
  const bolts = r > 0.5 ? 6 : 4;
  for (let k = 0; k < bolts; k++) parts.push(new THREE.CylinderGeometry(0.013, 0.013, 0.084, 6).rotateX(Math.PI / 2).translate(...at(((k + 0.5) / bolts) * 2 * Math.PI, hub * 0.8), 0));
  // Une roue dentée est épaisse : elle s'allonge vers l'arrière, où il n'y a que son arbre. (La face avant ne bouge pas.)
  if (kind !== 'flywheel') parts.push(annulus(rim + 0.008, Math.max(foot - 0.004, rim + 0.03), 0.06, 0.007).translate(0, 0, -0.065), extrude(ringShape, 0.05, 0.01, 1).translate(0, 0, -0.056));
  // (Normales adoucies sous 26° : la lumière glisse sur la jante et dans les trous, les arêtes vives le restent.)
  const wheel = mergeGeometries(parts.map((g) => toCreasedNormals(g.index ? g.toNonIndexed() : g, 0.45)));
  const p = wheel.attributes.position;
  const at_ = new Float32Array(2 * p.count);
  for (let i = 0; i < p.count; i++) {
    const q = Math.hypot(p.getX(i), p.getY(i));
    at_[2 * i] = kind === 'flywheel' ? -1 : q - foot;
    at_[2 * i + 1] = q - hub;
  }
  wheel.setAttribute('wheel', new THREE.BufferAttribute(at_, 2));
  return still(wheel);
}

/** Un quart de tour de vis (axe Y) : `starts` filets, de rayon r0 à r1, qui montent de `lead` par tour ; devant (+Z) à la hauteur 0. */
function threadGeometry(lead, r0, r1, starts, parts) {
  const pos = [];
  const steps = parts;
  for (let k = 0; k < starts; k++)
    for (let i = 0; i < steps; i++) {
      const at = (q, r, dy) => {
        const a = (q / steps - 0.5) * (Math.PI / 2);
        const b = a + (k * 2 * Math.PI) / starts;
        return [Math.sin(b) * r, (-a / (2 * Math.PI)) * lead + dy, Math.cos(b) * r];
      };
      const h = 0.007;
      const quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      quad(at(i, r0, 0), at(i, r1, 0), at(i + 1, r1, 0), at(i + 1, r0, 0));
      quad(at(i, r0, -h), at(i + 1, r0, -h), at(i + 1, r1, -h), at(i, r1, -h));
      quad(at(i, r1, 0), at(i, r1, -h), at(i + 1, r1, -h), at(i + 1, r1, 0));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

/** Étoile à crans (axe X) : une bille se loge dans chaque creux, au rayon r ; un creux est en bas à l'instant 0. */
function starGeometry({ r, notches }) {
  const shape = new THREE.Shape();
  const n = notches * 24;
  const pitch = (2 * Math.PI) / notches;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const d = Math.abs(((a + pitch / 2) % pitch) - pitch / 2); // depuis le creux
    // Le creux épouse la bille ; entre deux, une dent qui n'atteint pas l'étoile voisine.
    const R = Math.max(0.042, Math.min(r - 0.012, r * Math.cos(d) - Math.sqrt(Math.max(0, 0.05 ** 2 - (r * Math.sin(d)) ** 2)) + (r * Math.sin(d) > 0.05 ? 1 : 0)));
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * R, Math.sin(a) * R);
  }
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.012, 0, 2 * Math.PI, true);
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.022, bevelEnabled: false, curveSegments: 8 }).translate(0, 0, -0.011);
  // Du plan (x, y) au plan (z, y).
  return g.toNonIndexed().rotateY(Math.PI / 2);
}

/** Un tube percé là où d'autres le traversent (jonctions en Y) : ses facettes qui tombent dans leur passage s'en vont. */
function opened(geometry, paths, R) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.computeBoundingBox();
  const { min, max } = g.boundingBox;
  const near = [];
  for (const path of paths)
    for (let s = 0; s <= path.length; s += 0.012) {
      const p = path.pointAt(s);
      if (p[0] > min.x - R && p[0] < max.x + R && p[1] > min.y - R && p[1] < max.y + R && p[2] > min.z - R && p[2] < max.z + R) near.push(p);
    }
  const names = Object.keys(g.attributes);
  const sizes = names.map((n) => g.attributes[n].itemSize);
  const out = names.map(() => []);
  const vertex = (i) => names.map((n, k) => Array.from(g.attributes[n].array.slice(i * sizes[k], (i + 1) * sizes[k])));
  const P = names.indexOf('position');
  const half = (a, b) => a.map((v, k) => v.map((c, j) => (c + b[k][j]) / 2));
  const reach = R - 0.003;
  const from = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  // (Les longues facettes des tronçons droits se coupent en deux tant qu'elles bordent le passage.)
  const cut = (a, b, c, close) => {
    const [pa, pb, pc] = [a[P], b[P], c[P]];
    const mid = [0, 1, 2].map((k) => (pa[k] + pb[k] + pc[k]) / 3);
    const [ab, bc, ca] = [from(pa, pb), from(pb, pc), from(pc, pa)];
    const long = Math.max(ab, bc, ca);
    const far = reach + Math.sqrt(long);
    close = close.filter((p) => from(p, mid) < far * far);
    if (close.length) {
      if (long > 0.025 ** 2) {
        if (long === ab) return cut(a, half(a, b), c, close), cut(half(a, b), b, c, close);
        if (long === bc) return cut(a, b, half(b, c), close), cut(a, half(b, c), c, close);
        return cut(a, b, half(c, a), close), cut(half(c, a), b, c, close);
      }
      if (close.some((p) => [pa, pb, pc, mid].some((q) => from(p, q) < reach * reach))) return;
    }
    for (const v of [a, b, c]) v.forEach((x, k) => out[k].push(...x));
  };
  for (let i = 0; i < g.attributes.position.count; i += 3) cut(vertex(i), vertex(i + 1), vertex(i + 2), near);
  const made = new THREE.BufferGeometry();
  names.forEach((n, k) => made.setAttribute(n, new THREE.Float32BufferAttribute(out[k], sizes[k])));
  return made;
}
