// Les drones de tournage : quatre rotors carénés, une nacelle à trois axes, une optique. Ils filment le concert sous la pluie :
// chacun cadre l'instrument qui joue, glisse pour garder son plan, et à l'accent bascule et file prendre un autre point de vue.

import * as THREE from 'three';
import { attribute, cos, float, length, mix, normalView, positionGeometry, positionViewDirection, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { clamp, lowerBound, upperBound } from '../../core/util.js';
import { crewAt, planFilming } from '../../core/filming.js';
import { lay, rain } from '../../render/reliefs.js';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
import { rbox, softTorus, turn } from '../../views/machineKit.js';
import { dice, tube } from '../places/kit.js';
import { Herd, assemble, rigged } from './herd.js';

const TAU = Math.PI * 2;
const COUNT = 14;
const SIZE = 0.25; // (m) du centre à l'axe d'un rotor
const ARMS = [[0.74, 0.7], [-0.74, 0.7], [0.74, -0.72], [-0.74, -0.72]];
const BEAM = 7; // longueur du faisceau
const GIMBAL = [0, -0.2, 0.46];

// rig : [matière, pièce, x, z du pivot] ; matières : 0 coque, 1 carbone, 2 métal, 3 verre, 4 feu avant, 5 feu arrière, 6 témoin.
// pièces : 0 cellule, 1 hélice, 2 étrier de nacelle (lacet), 3 caméra (site).
function hull() {
  const parts = [];
  const put = (g, skin, piece = 0, x = 0, z = 0) => parts.push(rigged(g, [skin, piece, x, z]));
  // Cellule : une coque en deux demi-coquilles, un capot de batterie, des ouïes, un joint.
  const shell = new THREE.SphereGeometry(1, 48, 30);
  const p = shell.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const sq = (v, k) => Math.sign(v) * Math.abs(v) ** k;
    const nose = 1 - 0.2 * Math.max(0, z) ** 2;
    p.setXYZ(i, sq(x, 0.72) * 0.27 * nose, sq(y, 0.8) * (y > 0 ? 0.14 : 0.11) * (1 - 0.12 * z), sq(z, 0.78) * 0.52);
  }
  shell.computeVertexNormals();
  put(shell, 0);
  put(softTorus(1, 0.03, 10, 72).rotateX(Math.PI / 2).scale(0.268, 0.3, 0.515), 1);
  put(rbox(0.26, 0.05, 0.42, 0.02).translate(0, 0.133, -0.12), 1);
  for (let i = 0; i < 5; i++) put(rbox(0.16, 0.012, 0.012, 0.004).translate(0, 0.162, -0.26 + i * 0.045), 2);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) put(rbox(0.012, 0.045, 0.014, 0.004).rotateX(0.35).translate(s * 0.262, 0.03, -0.18 + i * 0.045), 1);
  for (const [x, z] of ARMS) {
    const s = Math.sign(x);
    // Bras profilé, manchon, moteur cannelé, carénage.
    put(tube([[s * 0.2, 0.02, z * 0.42], [x * 0.6, 0.055, z * 0.74], [x, 0.05, z]], (t) => 0.052 - 0.016 * t, { segments: 18, sides: 14 }), 1);
    put(turn([[0, -0.05], [0.07, -0.05], [0.082, -0.036], [0.082, 0.02], [0.074, 0.034], [0.05, 0.04], [0.046, 0.075], [0, 0.078]], { segments: 28 }).translate(x, 0.07, z), 2);
    for (let i = 0; i < 14; i++) put(rbox(0.006, 0.04, 0.012, 0.002).translate(0.083, 0, 0).rotateY((i / 14) * TAU).translate(x, 0.062, z), 1);
    put(softTorus(0.43, 0.017, 10, 72).rotateX(Math.PI / 2).scale(1, 1.9, 1).translate(x, 0.125, z), 0);
    for (let i = 0; i < 3; i++) put(rbox(0.36, 0.012, 0.018, 0.004).translate(0.25, 0, 0).rotateY((i / 3) * TAU + 0.5).translate(x, 0.095, z), 1);
    // Pied et feu de position, sous le moteur.
    put(tube([[x, 0.02, z], [x * 1.04, -0.1, z * 1.03], [x * 1.06, -0.21, z * 1.04]], (t) => 0.02 - 0.006 * t, { segments: 8, sides: 10 }), 1);
    put(new THREE.SphereGeometry(0.03, 16, 10).scale(1, 0.62, 1).translate(x, 0.012, z), z > 0 ? 4 : 5);
    // L'hélice : deux pales vrillées. Elle tourne trop vite pour qu'on la voie : un reste d'image, le disque fait le reste.
    for (const k of [0, 1]) {
      const blade = new THREE.BoxGeometry(0.37, 0.006, 0.05, 14, 1, 4).translate(0.2, 0, 0);
      const q = blade.attributes.position;
      for (let i = 0; i < q.count; i++) {
        const r = q.getX(i) / 0.385;
        const a = 0.42 * (1 - 0.7 * r);
        const [y, zz] = [q.getY(i), q.getZ(i) * (0.55 + 1.4 * r * (1 - r) + 0.1)];
        q.setY(i, y * Math.cos(a) - zz * Math.sin(a)), q.setZ(i, y * Math.sin(a) + zz * Math.cos(a));
      }
      blade.computeVertexNormals();
      put(blade.rotateY(k * Math.PI).translate(x, 0.158, z), 1, 1, x, z);
    }
    put(turn([[0, 0], [0.032, 0], [0.03, 0.02], [0.016, 0.036], [0, 0.04]], { segments: 18 }).translate(x, 0.15, z), 2, 1, x, z);
  }
  // Nacelle : amortisseurs, étrier, caméra et sa bague, verre bombé.
  const [, gy, gz] = GIMBAL;
  for (const s of [-1, 1]) for (const d of [-0.05, 0.05]) put(new THREE.SphereGeometry(0.02, 12, 8).translate(s * 0.07, -0.105, gz - 0.12 + d), 1);
  put(rbox(0.2, 0.014, 0.16, 0.006).translate(0, -0.122, gz - 0.12), 2);
  put(tube([[0, -0.12, gz - 0.12], [0.1, -0.13, gz - 0.12], [0.158, -0.16, gz - 0.06], [0.158, gy, gz]], () => 0.018, { segments: 22, sides: 12 }), 2, 2);
  put(turn([[0, -0.02], [0.044, -0.02], [0.05, -0.012], [0.05, 0.016], [0, 0.02]], { segments: 24 }).rotateZ(Math.PI / 2).translate(0.142, gy, gz), 2, 2);
  put(rbox(0.21, 0.17, 0.2, 0.045).translate(0, gy, gz), 0, 3);
  const barrel = [[0.05, 0], [0.078, 0], [0.082, 0.01], [0.082, 0.05], [0.074, 0.056], [0.074, 0.074], [0.08, 0.08], [0.08, 0.1], [0.066, 0.104], [0.06, 0.09]];
  put(turn(barrel, { segments: 40 }).rotateX(Math.PI / 2).translate(0, gy, gz + 0.095), 1, 3);
  put(turn([[0, 0.012], [0.03, 0.009], [0.052, 0.001], [0.062, -0.01]], { segments: 36 }).rotateX(Math.PI / 2).translate(0, gy, gz + 0.187), 3, 3);
  put(new THREE.SphereGeometry(0.0095, 10, 8).translate(0.075, gy + 0.062, gz + 0.1), 6, 3);
  return assemble(parts);
}

/** Le disque de l'hélice qui tourne : presque rien, un voile et ses reflets. */
const discs = () => assemble(ARMS.map(([x, z]) => rigged(new THREE.RingGeometry(0.03, 0.405, 48, 6).rotateX(-Math.PI / 2).translate(x, 0.16, z), [7, 0, x, z])));

/** Le faisceau, de l'optique vers l'avant ; il suit la nacelle (pièce 3). */
function beam() {
  const g = new THREE.CylinderGeometry(1.5, 0.06, BEAM, 40, 12, true).translate(0, BEAM / 2, 0).rotateX(Math.PI / 2).translate(0, GIMBAL[1], GIMBAL[2] + 0.2);
  return assemble([rigged(g, [7, 3, 0, 0])]);
}

/** a : phase des hélices, lacet et site de la nacelle, — ; b : clignotement, tirage, phase du témoin. */
function hover(p, n, a) {
  const rig = attribute('rig', 'vec4');
  const spin = step(0.5, rig.y).mul(step(rig.y, 1.5));
  const yoke = step(1.5, rig.y);
  const cam = step(2.5, rig.y);
  // Les rotors voisins tournent en sens contraire.
  const turnY = (v, m, x, z, w) => {
    const [s, c] = [sin(w), cos(w)];
    const [dx, dz] = [v.x.sub(x), v.z.sub(z)];
    return [vec3(x.add(dx.mul(c)).add(dz.mul(s)), v.y, z.add(dz.mul(c)).sub(dx.mul(s))), vec3(m.x.mul(c).add(m.z.mul(s)), m.y, m.z.mul(c).sub(m.x.mul(s)))];
  };
  const [p1, n1] = turnY(p, n, rig.z, rig.w, a.x.mul(rig.z.mul(rig.w).sign()));
  let q = mix(p, p1, spin);
  let m = mix(n, n1, spin);
  const [s, c] = [sin(a.z), cos(a.z)];
  const [y, z] = [q.y.sub(GIMBAL[1]), q.z.sub(GIMBAL[2])];
  q = mix(q, vec3(q.x, y.mul(c).add(z.mul(s)).add(GIMBAL[1]), z.mul(c).sub(y.mul(s)).add(GIMBAL[2])), cam);
  m = mix(m, vec3(m.x, m.y.mul(c).add(m.z.mul(s)), m.z.mul(c).sub(m.y.mul(s))), cam);
  const [p2, n2] = turnY(q, m, float(GIMBAL[0]), float(GIMBAL[2] - 0.12), a.y);
  return { p: mix(q, p2, yoke), n: mix(m, n2, yoke) };
}

function shellSkin(herd) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.4, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
  return wear(m, `life:drone|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vDroneRig');
    const at = positionGeometry.toVarying('vDroneAt');
    const one = herd.trait(3);
    const is = (k) => step(k - 0.5, rig.x).mul(step(rig.x, k + 0.5));
    // La pluie perle sur la coque : gouttes en relief, coulures vers l'arrière.
    const q = at.xz.mul(SIZE).toVar();
    const w = lay(rain(), q, q.dFdx(), q.dFdy(), { scale: 0.36 });
    const duct = smoothstep(0.32, 0.36, length(at.xz.div(vec2(1, 1.75)))).mul(is(0)).mul(step(-0.05, at.y)).toVar();
    const wet = is(0).mul(duct.oneMinus()).add(is(1).mul(0.7)).toVar();
    // Carbone : armure sergé, un fil sur deux.
    const u = at.x.add(at.z).mul(46).toVar();
    const v = at.x.sub(at.z).mul(46).toVar();
    const weave = step(0.5, u.floor().add(v.floor()).mul(0.5).fract().mul(2)).mul(smoothstep(0.8, 0.3, u.fwidth()));
    // (Deux livrées : graphite, cerise ; les carénages sont noirs.)
    const paint = mix(mix(vec3(0.014, 0.015, 0.021), vec3(0.17, 0.018, 0.05), step(one.y, 0.4)), vec3(0.016), duct);
    const stripe = smoothstep(0.012, 0.006, at.x.abs().sub(0.075).abs()).mul(step(0.02, at.y)).mul(is(0));
    const lamp = is(4).add(is(5)).add(is(6)).toVar();
    // Feux : blanc-cyan devant, magenta derrière ; un éclat bref, chacun son tour. Le témoin rouge : ça tourne.
    const hue = vec3(0.35, 0.85, 1).mul(is(4)).add(vec3(1, 0.1, 0.42).mul(is(5))).add(vec3(1, 0.04, 0.02).mul(is(6)));
    const burn = is(4).mul(5).add(is(5).mul(one.x.mul(9).add(1.6))).add(is(6).mul(one.z.mul(7)));
    // Et ce qu'ils éclairent autour d'eux : le bras, le carénage, le pied.
    let cast = vec3(0);
    for (const [x, z] of ARMS) {
      const d = length(at.sub(vec3(x, 0.0, z)));
      cast = cast.add((z > 0 ? vec3(0.35, 0.85, 1).mul(0.55) : vec3(1, 0.1, 0.42).mul(one.x.mul(1.1).add(0.22))).mul(float(0.006).div(d.mul(d).add(0.006))));
    }
    // Un filet de lumière court sur la lèvre de chaque carénage : c'est à lui qu'on reconnaît la machine, de loin.
    const tint = mix(vec3(0.1, 0.75, 1), vec3(1, 0.08, 0.5), step(at.z, 0));
    const lip = smoothstep(0.1445, 0.1475, at.y).mul(duct).toVar();
    const color = paint.mul(is(0)).add(vec3(0.75, 0.1, 0.34).mul(stripe).mul(0.8)).add(mix(vec3(0.012), vec3(0.03, 0.031, 0.034), weave).mul(is(1))).add(vec3(0.42, 0.43, 0.46).mul(is(2))).add(vec3(0.004, 0.003, 0.012).mul(is(3))).toVar();
    return {
      color: color.mul(w.a.mul(wet).mul(-0.25).add(1)),
      metal: is(2),
      rough: mix(is(0).mul(0.34).add(is(1).mul(weave.mul(0.12).add(0.34))).add(is(2).mul(0.3)).add(is(3).mul(0.03)).add(lamp.mul(0.3)), float(0.06), w.a.mul(wet)).clamp(0.03, 1),
      dh: w.dh.mul(wet).mul(0.5),
      coat: w.dh.mul(wet),
      glow: tint.mul(lip).mul(one.x.mul(1.2).add(1.5)).add(tint.mul(duct).mul(smoothstep(0.1, 0.145, at.y)).mul(0.05)).add(hue.mul(burn)).add(cast.mul(lamp.oneMinus()).mul(is(2).mul(0.25).add(0.2))),
    };
  });
}

const way = new THREE.Vector3();
const up = new THREE.Vector3();

export class Drones {
  constructor() {
    this.herd = new Herd(COUNT, hover);
    this.herd.part(hull(), shellSkin(this.herd), { name: 'drones' });
    const veil = nodes.effect({}, () => {
      const rig = attribute('rig', 'vec4');
      const p = positionGeometry.xz.sub(rig.zw);
      const r = length(p).div(0.405);
      return vec3(0.35, 0.45, 0.62).mul(smoothstep(0.1, 0.55, r).mul(smoothstep(1, 0.97, r)).mul(0.028).add(smoothstep(0.93, 0.965, r).mul(smoothstep(1, 0.97, r)).mul(0.05))).toVec4(1);
    }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.herd.part(discs(), veil, { cast: false, name: 'hélices' });
    // Son projecteur : un pinceau dans la pluie, braqué sur ce qu'il filme. Il s'éteint avant l'instrument, qui garde sa lumière.
    const lamp = this.herd.trait(3).w;
    const ray = nodes.effect({}, () => {
      const u = attribute('uv', 'vec2').y.toVarying('vRay');
      const edge = normalView.dot(positionViewDirection).abs().clamp(0, 1);
      return vec3(0.34, 0.72, 1).mul(edge.pow(2.2).mul(smoothstep(1, 0.1, u).pow(1.7)).mul(smoothstep(0, 0.02, u)).mul(0.3).mul(lamp)).toVec4(1);
    }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide });
    this.herd.part(beam(), ray, { cast: false, name: 'faisceaux' });
  }

  settle({ air, spots, drum, film, front, plan, ensemble, cast }) {
    Object.assign(this, { air, subjects: drum ? [...spots, { face: drum }] : spots, always: drum ? [spots.length] : [], plan, ensemble, cast, front: film ? front : -Infinity, all: [] });
    for (let i = 0; i < COUNT; i++) this.herd.now[i * 4].set(0, -50, 0, 0);
  }

  /** Le tournage : le vol de chacun, d'après les plans du réalisateur (core/filming.js). */
  film(shots, see) {
    const { air, subjects, always, front, plan, ensemble, cast } = this;
    const plays = (a, b) => ensemble.instruments.flatMap(({ onsets }, k) => (upperBound(onsets, b) > lowerBound(onsets, a) ? [k] : []));
    const d = dice(77);
    const crew = planFilming({ shots, see, plays, always, subjects, clear: (x, y, z, r) => z > front + 0.35 && y > 1.1 && air.clear(x, y, z, r), count: COUNT, next: d.next });
    this.all = crew.map((one) => ({ ...one, r: Array.from({ length: 8 }, () => d.next()), size: SIZE * d.range(0.92, 1.1), yaw: null }));
    this.frights = plan.frights;
    this.all.forEach((one, i) => (one.lit = cast.arrival((i + 1) / this.all.length)));
  }

  spot(one, t, clock, out) {
    const { r } = one;
    crewAt(one, t, out);
    // L'accent le secoue : une embardée, qu'il rattrape.
    const f = this.frights.findLast((q) => q.time <= t);
    const e = f ? t - f.time - 0.05 - 0.15 * r[3] : 9;
    if (e > 0 && e < 4) {
      const k = 0.24 * f.force * Math.exp(-e * 1.5) * Math.sin(e * 4.6);
      out[0] += k * (r[6] < 0.5 ? -1 : 1);
      out[1] += k * 0.6;
    }
    // Il ne tient jamais tout à fait en place.
    out[0] += 0.1 * Math.sin(clock * 0.41 + r[0] * TAU) + 0.02 * Math.sin(clock * 1.9 + r[1] * TAU);
    out[1] += 0.06 * Math.sin(clock * 0.57 + r[2] * TAU) + 0.012 * Math.sin(clock * 2.6 + r[3] * TAU);
    out[2] += 0.05 * Math.sin(clock * 0.37 + r[4] * TAU);
    return out;
  }

  update(t, clock, dt, { spots, stir }) {
    const [p, q, o] = [(this._p ??= [0, 0, 0]), (this._q ??= [0, 0, 0]), (this._o ??= [0, 0, 0])];
    const h = 0.05;
    this.all.forEach((one, i) => {
      const { r } = one;
      this.spot(one, t, clock, p);
      this.spot(one, t - h, clock - h, o);
      this.spot(one, t + h, clock + h, q);
      const a = [0, 1, 2].map((k) => (q[k] - 2 * p[k] + o[k]) / (h * h));
      const v = [0, 1, 2].map((k) => (q[k] - o[k]) / (2 * h));
      // Son sujet : l'instrument qui joue le plus près de lui. Il n'en change pas pour un rien.
      let [best, worth] = [null, -1];
      spots?.forEach((s, k) => {
        const soon = this.cast.coming(k, t); // (l'instrument qui va entrer : le faisceau y est déjà)
        const w = ((s.playing ?? s.level ?? 0) + (soon < 1.6 ? 1.4 : 0) + (k === one.subject ? 0.35 : 0)) / (1 + Math.hypot(s.center.x - p[0], (s.center.y - p[1]) * 1.4) / 3);
        if (w > worth) [best, worth] = [k, w];
      });
      if (best !== one.subject) one.since = t;
      one.subject = best;
      // Par deux : quand le premier a trouvé, le second le rejoint un instant après, et leurs faisceaux se croisent.
      const mate = i % 2 ? this.all[i - 1] : null;
      if (mate && mate.subject != null && t - (mate.since ?? t) > 0.6 && t - (mate.since ?? t) < 5 && Math.abs(spots[mate.subject].center.x - p[0]) < 7) best = mate.subject;
      // Son projecteur s'allume quand vient son tour, au fil des entrées ; il s'enfle à l'annonce, et baisse s'il n'y a rien à voir.
      const on = clamp((t - one.lit) / 0.5, 0, 1);
      const eager = best !== null ? Math.max(clamp(1.6 * (spots[best].playing ?? 0), 0, 1), this.cast.coming(best, t) < 1.6 ? 1.35 : 0) : 0;
      one.beam = (one.beam ?? 0) + (on * (0.3 + 0.7 * eager) - (one.beam ?? 0)) * (dt ? 1 - Math.exp(-dt * 6) : 1);
      const c = spots?.[best]?.center;
      const aim = (one.aim ??= new THREE.Vector3(p[0], p[1] - 0.4, p[2] - 3));
      if (c) aim.lerp(up.set(c.x, c.y, c.z), dt ? 1 - Math.exp(-dt * 3) : 1);
      const [dx, dy, dz] = [aim.x - p[0], aim.y - p[1], aim.z - p[2]];
      const want = Math.atan2(dx, dz);
      one.yaw ??= want;
      const off = Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw));
      one.yaw += off * (dt ? 1 - Math.exp(-dt * 1.6) : 1);
      const left = Math.atan2(Math.sin(want - one.yaw), Math.cos(want - one.yaw)); // (la nacelle finit le panoramique)
      // Il penche pour accélérer : la poussée des rotors va où il va.
      up.set(clamp(a[0] / 9.8 + v[0] * 0.09, -0.75, 0.75), 1, clamp(a[2] / 9.8 + v[2] * 0.09, -0.6, 0.6)).normalize();
      way.set(Math.sin(one.yaw), 0, Math.cos(one.yaw));
      way.addScaledVector(up, -way.dot(up)).normalize();
      this.herd.place(i, ...p, one.size, way, 0, up);
      one.spin = ((one.spin ?? r[5] * TAU) + dt * 47) % TAU;
      const pitch = Math.atan2(dy, Math.hypot(dx, dz)) - Math.asin(clamp(way.y, -1, 1));
      this.herd.a(i).set(one.spin, clamp(left, -1, 1), clamp(-pitch, -0.6, 1.2) * -1, 0);
      const strobe = (clock * 0.83 + r[6]) % 1;
      this.herd.b(i).set(Math.max(strobe < 0.07 ? 1 : 0, 0.8 * (stir?.dash ?? 0)), r[7], (clock + r[1]) % 1.4 < 0.8 ? 1 : 0.1, one.beam);
    });
  }
}
