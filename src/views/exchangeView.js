// Échanges de billes entre instruments (voir models/exchange.js) : le mortier qui tire la bille
// usée de A, la vasque sur pieds où elle retombe chez B et prend sa nouvelle couleur.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { exchangeBalls, mortarKick, sag, EXCHANGE } from '../models/exchange.js';
import { passageBalls } from '../models/trench.js';
import { lowerBound } from '../core/util.js';
import { BallPool } from './ballPool.js';
import { buildBowl, ridePaint } from './circuitView.js';
import { clipOut, sweepGeometry, trimFrom } from './trunksView.js';
import { fillet } from '../models/ballistics.js';
import { ring, turn, cylinder, nut, boltCircle, rod, toX } from './machineKit.js';
import { buildLink, moveNeedle } from './linkView.js';
import { mat, fx, twoSided } from '../render/materials.js';

const HOOP = 0.31; // cercle d'un tremplin
const BED = 0.255; // et sa toile

/**
 * Pièces communes aux échanges et aux réactions en chaîne, dessinées en un seul appel par sorte :
 * cercles de lumière, billes (une réserve par rayon), tubes de verre. `build` une fois tout déclaré.
 */
export class Shared {
  constructor(parent) {
    this.parent = parent;
    this.glass = [];
    this.rings = [];
    this.sizes = new Map(); // rayon → nombre de billes
    this.made = new Map();
  }

  /** Cercle de lumière de rayon r dans le plan xy du repère m ; rend son rang. */
  ring(m, r) {
    return this.rings.push(m.clone().scale(new THREE.Vector3(r, r, r))) - 1;
  }

  lit(i, color) {
    this.mesh.setColorAt(i, color);
  }

  /** Réserve n billes de rayon r ; rend de quoi obtenir la réserve commune. */
  balls(r, n) {
    this.sizes.set(r, (this.sizes.get(r) ?? 0) + n);
    return () => this.made.get(r);
  }

  build(glass) {
    if (this.rings.length) {
      this.mesh = fx(new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.026, 8, 64), mat.light(0xffffff), this.rings.length));
      this.rings.forEach((m, i) => (this.mesh.setMatrixAt(i, m), this.mesh.setColorAt(i, new THREE.Color(1, 1, 1))));
      this.mesh.frustumCulled = this.mesh.castShadow = false;
      this.parent.add(this.mesh);
    }
    for (const [r, n] of this.sizes) this.made.set(r, new BallPool(this.parent, r, n, { comet: true }));
    if (this.glass.length) {
      const tube = new THREE.Mesh(mergeGeometries(this.glass), glass);
      tube.renderOrder = 2;
      tube.name = 'descentes de verre';
      this.parent.add(tube);
    }
    this.glass = [];
  }

  get pools() {
    return [...this.made.values()];
  }

  begin() {
    for (const p of this.made.values()) p.begin();
  }

  end() {
    for (const p of this.made.values()) p.end();
    if (this.mesh) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** Billote d'un échange : elle crie en vol, se plisse sur chaque toile, passe les portiques membres rentrés, finit sonnée dans la vasque. */
const _fly = {};
function flyerMood(x, ball, t) {
  const u = t - ball.fire;
  const land = x.path.clock[x.fly];
  const o = _fly;
  o.id = ball.fire + ball.a * 0.37;
  o.since = u > land ? u - land : Infinity;
  o.until = u < land ? land - u : Infinity;
  o.free = u - 0.06;
  o.freeUntil = land - u;
  o.force = 1;
  if (x.rail) {
    // Sur les rails, elle ne vole que d'un obstacle à l'autre.
    const p = x.rail.track.pieces.find((q) => q.look === 'air' && u >= x.path.clock[q.from] && u < x.path.clock[q.to]);
    o.free = p ? u - x.path.clock[p.from] : -1;
    o.freeUntil = p ? x.path.clock[p.to] - u : -1;
  }
  for (const { delay } of x.bounces) {
    if (u >= delay) o.since = u - delay;
    else o.until = Math.min(o.until, delay - u);
    o.freeUntil = Math.min(o.freeUntil, Math.abs(u - delay) - 0.05);
  }
  for (const { delay } of x.gates) o.freeUntil = Math.min(o.freeUntil, Math.abs(u - delay) - 0.06);
  o.glad = 0.9;
  return o;
}

export class ExchangeView {
  /** `kit`, `M` : pièces fixes, dans le lot du réseau ; `shared` : ce qui se dessine d'un coup (Shared). */
  constructor(parent, exchanges, kit, M, trackColors, shared, inEstrade = () => false) {
    this.inEstrade = inEstrade;
    this.shared = shared;
    this.trackColors = trackColors;
    this._c = new THREE.Color();
    this.painted = []; // voies directes : leur peinture se dessine avec les voies aériennes (paintSkyways)
    this.items = (exchanges ?? []).filter((x) => x.balls.length).map((x) => this.build(parent, x, kit, M));
    // Toiles et éclairs : un seul maillage chacun.
    const beds = this.items.flatMap((q) => q.beds);
    const many = (g, m, n) => {
      const mesh = new THREE.InstancedMesh(g, m, n);
      mesh.frustumCulled = false;
      parent.add(mesh);
      return mesh;
    };
    if (beds.length) {
      // Un entonnoir arrondi de profondeur 1, aplati au repos : l'échelle en y l'enfonce.
      const c = 0.05;
      const full = Math.hypot(BED, c) - c;
      const outline = Array.from({ length: 25 }, (_, i) => [(BED * i) / 24, (Math.hypot((BED * i) / 24, c) - c) / full - 1]);
      this.cloths = many(turn(outline, { segments: 48, smooth: 40 }), twoSided(mat.rubber()), beds.length);
      this.cloths.name = 'toile de tremplin';
      this.cloths.receiveShadow = true;
    }
    if (this.items.length) {
      this.flashes = fx(many(new THREE.SphereGeometry(1, 16, 10), mat.light(0xffffff), this.items.length));
      this.flashes.castShadow = false;
    }
    this._m = new THREE.Matrix4();
    this._s = new THREE.Vector3();
  }

  build(parent, x, kit, M) {
    const o = EXCHANGE;
    const first = x.balls[0];
    const warm = ridePaint(this.trackColors, first.a);
    const cool = ridePaint(this.trackColors, first.b);
    const gun = x.rail ? this.buildRail(parent, x, kit, M) : this.buildMortar(parent, x, kit, M, warm);
    if (x.leave?.deck) {
      // Sortie d'une estrade : un coude de verre, de sa face jusque dans la tranchée du plancher.
      const { at: [lx, lz], y, deck } = x.leave;
      const R = x.ball + 0.012;
      // (Il s'arrête à un cheveu de la face.)
      const pipe = trimFrom([...clipOut(fillet([[lx, 0.001, lz], [lx, y, lz], ...[...deck].reverse()], 0.06, 0.012), this.inEstrade)].reverse(), 0.016);
      this.shared.glass.push(sweepGeometry(pipe, R, 18));
      // Bague à sa sortie de l'estrade.
      const [a0, a1] = [new THREE.Vector3(...pipe[0]), new THREE.Vector3(...pipe[1])];
      const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), a1.clone().sub(a0).normalize());
      kit.add(M.brass, ring(R + 0.01, R + 0.001, 0.014, 0.003, 28).translate(0, 0.02, 0), new THREE.Matrix4().compose(a0, facing, new THREE.Vector3(1, 1, 1)));
      kit.add(M.brass, ring(R + 0.03, R + 0.001, 0.012, 0.003, 24).translate(lx, 0.001, lz));
    }
    // --- Vasque --------------------------------------------------------------------------------
    const stand = new THREE.Group();
    parent.add(stand);
    const turnY = Math.atan2(x.heading[1], x.heading[0]);
    // Pieds à l'écart de l'arrivée de la bille.
    buildBowl(stand, { at: x.bowl, y: o.bowlY, lip: x.lip, profile: x.profile, neck: o.neck, side: 1, legs: [turnY, turnY + 2.1, turnY - 2.1] }, { metal: mat.steel(), dark: M.iron, chrome: cool });
    const [cx, , cz] = x.bowl;
    const neckY = o.bowlY + x.profile[0][1] - 0.02;
    this.shared.glass.push(sweepGeometry([[cx, 0.004, cz], [cx, neckY, cz]], o.neck, 24));
    const foot = new THREE.Matrix4().setPosition(cx, 0, cz);
    kit.add(M.iron, turn([[o.neck + 0.002, 0], [o.neck + 0.05, 0], [o.neck + 0.05, 0.008], [o.neck + 0.018, 0.016], [o.neck + 0.014, 0.05], [o.neck + 0.002, 0.05]], { segments: 36 }), foot);
    kit.add(M.steel, boltCircle(6, o.neck + 0.036, 0.012, 0.005), foot);
    // Portiques : un anneau de laiton doublé d'un cercle de lumière, qui s'allume au passage.
    const gates = x.gates.map((q) => {
      const R = q.r ?? o.gateR;
      const at = new THREE.Vector3(...q.at);
      const axis = new THREE.Vector3(...q.heading).normalize();
      const m = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis), new THREE.Vector3(1, 1, 1));
      kit.add(M.brass, new THREE.TorusGeometry(R, R * 0.042, 12, 56), m);
      const foot = new THREE.Vector3(...q.foot);
      kit.add(M.iron, rod([foot.x, 0.01, foot.z], [foot.x, foot.y - 0.01, foot.z], q.r ? 0.009 : 0.014, 14));
      const w = q.r ? 0.06 : 0.13;
      kit.add(M.iron, turn([[0, 0], [w, 0], [w, 0.01], [0.05, 0.022], [0.024, 0.06], [0, 0.06]], { segments: 32 }), new THREE.Matrix4().setPosition(foot.x, 0, foot.z));
      kit.add(M.brass, turn([[0, -0.03], [0.026, -0.03], [0.03, -0.012], [0.022, 0], [0, 0]], { segments: 24 }), new THREE.Matrix4().setPosition(foot.x, foot.y - 0.008, foot.z));
      return { light: this.shared.ring(m, R - 0.02), delay: q.delay };
    });
    // Tremplins : une toile tendue par des ressorts dans un cercle peint, sur quatre pieds.
    const beds = x.bounces.map((q, k) => {
      const at = new THREE.Vector3(...q.at);
      const m = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...q.normal)), new THREE.Vector3(1, 1, 1));
      const paint = k % 2 ? cool : warm;
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(HOOP, 0.016, 12, 64).rotateX(Math.PI / 2), paint);
      hoop.applyMatrix4(m);
      hoop.castShadow = hoop.receiveShadow = true;
      parent.add(hoop);
      kit.add(M.brass, new THREE.TorusGeometry(BED, 0.005, 8, 64).rotateX(Math.PI / 2), m);
      const coil = sweepGeometry(Array.from({ length: 41 }, (_, i) => [BED + 0.004 + ((HOOP - 0.014 - BED) * i) / 40, 0.007 * Math.sin((i / 40) * 5 * 2 * Math.PI), 0.007 * Math.cos((i / 40) * 5 * 2 * Math.PI)]), 0.0022, 5);
      for (let i = 0; i < 20; i++) kit.add(M.steel, coil.clone().rotateY((i / 20) * 2 * Math.PI), m);
      for (let i = 0; i < 4; i++) {
        const a = ((i + 0.5) / 4) * 2 * Math.PI;
        const top = new THREE.Vector3(HOOP * Math.cos(a), -0.012, HOOP * Math.sin(a)).applyMatrix4(m);
        const [fx, fz] = [at.x + (top.x - at.x) * 1.1, at.z + (top.z - at.z) * 1.1];
        kit.add(M.iron, rod([fx, 0.012, fz], top.toArray(), 0.011, 12));
        kit.add(M.iron, turn([[0, 0], [0.036, 0], [0.036, 0.008], [0.016, 0.02], [0, 0.02]], { segments: 24 }), new THREE.Matrix4().setPosition(fx, 0, fz));
      }
      gates.push({ light: this.shared.ring(m.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)), HOOP + 0.023), delay: q.delay });
      return { at: m, bounce: q };
    });
    // Billes : autant qu'il peut y en avoir en route à la fois.
    let most = 1;
    for (let i = 0, j = 0; i < x.balls.length; i++) {
      while (x.balls[i].fire - x.balls[j].fire > x.path.span) j++;
      most = Math.max(most, i - j + 1);
    }
    // … et dans ses tranchées, attente comprise.
    for (const run of [x.before, x.after]) if (run) {
      let more = 0;
      for (let i = 0, j = 0; i < run.queue.length; i++) {
        while (run.queue[j].out < run.queue[i].in) j++;
        more = Math.max(more, i - j + 1);
      }
      most += more;
    }
    return { x, ...gun, gates, beds, pool: this.shared.balls(x.ball, most + 1) };
  }

  /** Voie directe : tout est fixe, sauf l'aiguille. */
  buildRail(parent, x, kit, M) {
    const { geometry, track, needle, tongue } = buildLink(x, kit, M);
    this.painted.push({ geometry, track });
    if (needle) parent.add(needle);
    return { tongue };
  }

  buildMortar(parent, x, kit, M, warm) {
    const o = EXCHANGE;
    // --- Mortier : socle boulonné, deux flasques, tube à frettes sur ses tourillons ------------
    const yaw = Math.atan2(x.heading[0], x.heading[1]);
    const base = new THREE.Matrix4().makeRotationY(yaw).setPosition(...x.mortar);
    const bore = x.ball + 0.012;
    const R = bore + 0.022;
    kit.add(M.iron, turn([[0, 0], [0.24, 0], [0.24, 0.012], [0.2, 0.03], [0.17, 0.034], [0, 0.034]], { segments: 40 }), base);
    kit.add(M.steel, boltCircle(8, 0.215, 0.026, 0.007), base);
    for (const side of [-1, 1]) {
      const s = new THREE.Shape();
      s.moveTo(-0.13, 0);
      s.lineTo(0.13, 0);
      s.lineTo(0.05, o.pivot - 0.034 + 0.02);
      s.absarc(0, o.pivot - 0.034, 0.052, 0.4, Math.PI - 0.4, false);
      s.lineTo(-0.13, 0);
      const cheek = new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 20 });
      kit.add(M.paint, cheek.rotateY(-Math.PI / 2).translate(side * (R + 0.022) + 0.007, 0.034, 0), base);
      kit.add(M.brass, toX(cylinder(0.03, 0.02, 0.003, 24)).translate(side * (R + 0.038), o.pivot, 0), base);
      kit.add(M.steel, toX(nut(0.01)).translate(side * (R + 0.05), o.pivot, 0), base);
    }
    // Berceau : une bague entre les tourillons, où le tube coulisse au recul.
    const aim = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x.heading[0] * Math.cos(x.elevation), Math.sin(x.elevation), x.heading[1] * Math.cos(x.elevation)));
    kit.add(M.brass, turn([[R + 0.003, -0.045], [R + 0.02, -0.045], [R + 0.02, 0.045], [R + 0.003, 0.045], [R + 0.003, -0.045]], { segments: 40 }), new THREE.Matrix4().compose(new THREE.Vector3(...x.mortar).setY(o.pivot), aim, new THREE.Vector3(1, 1, 1)));
    // Tube (il recule dans son berceau) : z local = axe du tir.
    const barrel = new THREE.Group();
    const L = o.barrel;
    barrel.position.set(...x.mortar).setY(o.pivot);
    barrel.quaternion.copy(aim);
    const slide = new THREE.Group();
    barrel.add(slide);
    const steel = mat.steel();
    const brass = mat.brass();
    const add = (g, m) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = mesh.receiveShadow = true;
      slide.add(mesh);
      return mesh;
    };
    add(turn([[bore, -0.02], [bore, L - 0.01], [bore + 0.03, L + 0.045], [bore + 0.038, L + 0.045], [bore + 0.034, L + 0.03], [bore + 0.012, L - 0.03], [bore + 0.012, 0.2], [R, 0.16], [R, -0.06], [R - 0.02, -0.1], [0, -0.115]], { segments: 40 }), twoSided(steel.clone()));
    for (const y of [0.24, 0.36, 0.48]) add(turn([[bore + 0.0115, y - 0.014], [bore + 0.019, y - 0.014], [bore + 0.019, y + 0.014], [bore + 0.0115, y + 0.014]], { segments: 40 }), warm);
    add(new THREE.TorusGeometry(bore + 0.034, 0.006, 8, 40).rotateX(Math.PI / 2).translate(0, L + 0.043, 0), brass);
    parent.add(barrel);
    // Éclair à la bouche.
    const flash = { at: new THREE.Vector3(0, L + 0.01, 0).applyQuaternion(aim).add(barrel.position), r: bore * 0.95 };
    return { slide, flash };
  }

  update(t) {
    let n = 0;
    this.items.forEach(({ x, slide, flash, tongue, gates, beds, pool }, k) => {
      const { kick, since } = mortarKick(x, t);
      if (slide) slide.position.y = -0.07 * kick;
      else if (tongue) moveNeedle(tongue, (x.balls[lowerBound(x.balls, t, (q) => q.fire)]?.fire ?? Infinity) - t, since);
      const glow = flash ? Math.max(0, 1 - since / 0.09) : 0;
      this.flashes.setMatrixAt(k, this._m.makeScale(...[1, 1, 1].map(() => (glow > 0.01 ? flash.r * (0.5 + 0.5 * glow) : 0))).setPosition(flash?.at ?? this._s.set(0, 0, 0)));
      for (const { light, delay } of gates) {
        const past = mortarKick(x, t - delay).since;
        this.shared.lit(light, this._c.copy(this.trackColors[x.balls[0].b]).multiplyScalar(0.12 + 2.2 * Math.exp(-past * 6)));
      }
      for (const { at, bounce } of beds) {
        const d = Math.max(2e-4, sag(bounce, mortarKick(x, t - bounce.delay).since));
        this.cloths.setMatrixAt(n++, this._m.copy(at).scale(this._s.set(1, d, 1)));
      }
      for (const [run, side] of [[x.before, 'a'], [x.after, 'b']]) if (run) passageBalls(run, t, (ball, p, v) => {
        const to = pool();
        to.add(p, v, this._c.copy(this.trackColors[ball[side]]), 1, null, to.skin && Object.assign(flyerMood(x, ball, ball.fire - 9), { free: -1, freeUntil: -1 }), t, ball);
      });
      exchangeBalls(x, t, (ball, p, v, paint) => {
        const to = pool();
        to.add(p, v, this._c.copy(this.trackColors[ball.a]).lerp(this.trackColors[ball.b], paint), 1, null, to.skin && flyerMood(x, ball, t), t, ball);
      });
    });
    if (this.flashes) this.flashes.instanceMatrix.needsUpdate = true;
    if (this.cloths) this.cloths.instanceMatrix.needsUpdate = true;
  }
}
