// Voies directes entre deux machines (voir models/link.js) : l'aiguille qui dérive la bille à la
// crête de A, son propulseur, les rails et leurs obstacles, et tout ce qui les porte jusqu'à la vasque de B.

import * as THREE from 'three';
import { mergeGeometries } from './merge.js';
import { railPair } from './circuitView.js';
import { sweepGeometry } from './trunksView.js';
import { rod, rbox, cylinder, turn, nut } from './machineKit.js';
import { mat } from '../render/materials.js';
import { RIDE } from '../models/ride.js';
import { LINK } from '../models/link.js';

const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);
const LIFTED = 0.5; // (rad) aiguille levée

/** Repère debout en p, tourné vers `dir` (scène, à plat). */
const standing = (p, dir) => new THREE.Matrix4().makeRotationY(Math.atan2(dir[0], dir[2])).setPosition(...p);

/**
 * Construit une voie directe : la peinture à part (voir paintSkyways, skywayView.js), le reste dans `kit`.
 * @returns { geometry, track, needle, pads } `needle` : l'aiguille mobile (à poser dans la scène)
 */
export function buildLink(x, kit, M) {
  const o = LINK;
  const b = x.ball;
  const { track, world, lead, posts, trunks, stands, hangers, pads } = x.rail;
  // « Haut » de chaque point, d'équerre avec la voie : dans une pente raide, la poutre passe derrière la bille.
  const square = (P, U) =>
    U.map((u, i) => {
      const t = sub(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)]);
      const l2 = t[0] ** 2 + t[1] ** 2 + t[2] ** 2 || 1;
      const v = add(u, t, -(u[0] * t[0] + u[1] * t[1] + u[2] * t[2]) / l2);
      const l = len(v) || 1;
      return v.map((c) => c / l);
    });
  const { ups } = x.rail;
  const painted = [];
  const pts = track.points;
  const at = (q) => pts.findIndex((p) => p[0] >= q);
  /** Rails, poutre et liaisons le long de `P` ; `into` reçoit les pièces. */
  const rails = (P, flat, into) => {
    const U = square(P, flat);
    const [A, B] = railPair(P, b, o.rail, U);
    const spine = P.map((p, i) => add(p, U[i], -(b + o.beam)));
    into.push(sweepGeometry(A, o.rail, 8), sweepGeometry(B, o.rail, 8), sweepGeometry(spine, o.beamR, 10));
    let run = 0.1;
    for (let i = 1; i < P.length - 1; i++) {
      run += len(sub(P[i], P[i - 1]));
      if (run < 0.14) continue;
      run = 0;
      for (const side of [A, B]) into.push(sweepGeometry([spine[i], side[i]], 0.005, 6));
    }
    return spine;
  };
  // Tronçons d'un seul tenant : l'aiguille s'arrête où la voie fixe commence, et la voie va jusque dans la vasque.
  const from = at(x.lift ? 0.07 : o.tongue[1]);
  const spans = [];
  for (const p of track.pieces) {
    if (p.look !== 'rails' || p.to <= from) continue;
    const back = spans[spans.length - 1];
    if (back && back.to === Math.max(p.from, from)) back.to = p.to;
    else spans.push({ from: Math.max(p.from, from), to: p.to });
  }
  for (const { from: i, to } of spans) {
    const end = to === world.length - 1;
    const P = world.slice(i, to + 1);
    const U = ups.slice(i, to + 1);
    if (end) for (const p of lead.slice(1)) if (Math.hypot(p[0] - x.bowl[0], p[2] - x.bowl[2]) > x.lip[0] + 0.02) P.push(p), U.push([0, 1, 0]); // (jusqu'à la lèvre de la vasque)
    rails(P, U, painted);
  }
  for (const p of track.pieces) if (p.look === 'glass') kit.add(M.glass, sweepGeometry(world.slice(p.from, p.to + 1), b + 0.02, 14));

  /** Embase boulonnée d'un poteau. */
  const base = (p, r, dir = x.rail.heading) => {
    const m = standing([p[0], 0, p[2]], [dir[0], 0, dir[1]]);
    kit.add(M.iron, turn([[0, 0], [r * 2.8, 0], [r * 2.8, 0.008], [r * 1.7, 0.02], [r * 1.25, 0.06], [0, 0.06]], { segments: 24 }), m);
    for (let k = 0; k < 4; k++) kit.add(M.steel, nut(0.005).translate(r * 2.25 * Math.cos((k + 0.5) * Math.PI / 2), 0.012, r * 2.25 * Math.sin((k + 0.5) * Math.PI / 2)), m);
  };
  const post = (top, r = 0.013 + 0.0035 * top[1]) => {
    kit.add(M.iron, rod([top[0], 0.004, top[2]], top, r, 14));
    base(top, r);
    kit.add(M.brass, cylinder(r + 0.006, 0.03, 0.003, 20).translate(top[0], top[1] - 0.03, top[2]));
  };
  for (const p of posts) post(p);
  // Tornade : un mât, et un bras jusqu'à la poutre à chaque demi-tour.
  for (const m of trunks) {
    kit.add(M.iron, rod([m.at[0], 0.004, m.at[2]], [m.at[0], m.top, m.at[2]], 0.028, 20));
    base(m.at, 0.028);
    kit.add(M.brass, turn([[0, 0.06], [0.02, 0.05], [0.032, 0.02], [0.034, 0], [0, 0]], { segments: 24 }), new THREE.Matrix4().setPosition(m.at[0], m.top, m.at[2]));
    for (const p of track.pieces) {
      if (!p.helix) continue;
      let turned = 0;
      for (let i = p.from + 2; i < p.to - 1; i++) {
        turned += len(sub(world[i], world[i - 1])) / m.r;
        if (Math.abs(Math.hypot(world[i][0] - m.at[0], world[i][2] - m.at[2]) - m.r) > 0.03 || turned < Math.PI * 0.66) continue;
        turned = 0;
        const spine = add(world[i], ups[i], -(b + o.beam));
        kit.add(M.iron, rod([m.at[0], spine[1], m.at[2]], spine, 0.008, 10));
        kit.add(M.brass, cylinder(0.036, 0.03, 0.003, 20).translate(m.at[0], spine[1] - 0.015, m.at[2]));
      }
    }
  }
  for (const m of stands) {
    kit.add(M.iron, rod([m.at[0], 0.004, m.at[2]], [m.at[0], m.top, m.at[2]], 0.013, 14));
    base(m.at, 0.013);
    for (const [p, q] of m.ties) kit.add(M.iron, rod(p, q, 0.007, 8));
  }
  // Suspentes : une tige du gril, son œil, et un bras coudé sous la poutre.
  for (const h of hangers) {
    kit.add(M.iron, rod(h.eye, [h.eye[0], h.top, h.eye[2]], 0.011, 10)); // (sombre : claire et plus fine qu'un pixel, elle se hachait)
    kit.add(M.iron, rod(h.eye, h.low, 0.011, 12));
    kit.add(M.brass, new THREE.SphereGeometry(0.019, 18, 12).translate(...h.eye));
  }
  // Plots des ricochets : un tambour sur son poteau.
  for (const { at: p } of pads) {
    const m = new THREE.Matrix4().setPosition(...p);
    kit.add(M.brass, turn([[0.072, -0.004], [0.078, 0.002], [0.086, -0.002], [0.086, -0.02], [0.03, -0.05], [0, -0.05]], { segments: 40 }), m);
    kit.add(M.rubber, turn([[0, 0], [0.073, 0], [0.073, -0.006], [0, -0.006]], { segments: 40 }), m);
    post([p[0], p[1] - 0.048, p[2]], 0.014);
  }
  // Balais : là où la bille est ralentie, deux brosses sous la voie.
  for (const p of track.pieces) {
    if (!p.brush) continue;
    const i = (p.from + p.to) >> 1;
    const d = sub(world[p.to], world[p.from]);
    kit.add(M.rubber, rbox(0.014, 0.016, len(d) * 0.8, 0.003), standing(add(world[i], ups[i], -(b + 0.009)), d));
  }
  // Propulseur : deux galets couchés de part et d'autre de la bille, sur leurs moteurs.
  const g = at(0.62);
  const h = [x.rail.heading[0], 0, x.rail.heading[1]];
  const across = [-h[2], 0, h[0]];
  const C = world[g];
  const ahead = sub(world[g + 1], world[g - 1]); // (le premier virage peut déjà commencer)
  const beside = [-ahead[2], 0, ahead[0]].map((v) => v / Math.hypot(ahead[0], ahead[2]));
  for (const s of [-1, 1]) {
    const c = add(C, beside, s * (b + 0.052));
    const m = new THREE.Matrix4().setPosition(...c);
    kit.add(M.rubber, turn([[0.03, -0.012], [0.045, -0.012], [0.048, -0.006], [0.048, 0.006], [0.045, 0.012], [0.03, 0.012]], { segments: 40 }), m);
    kit.add(M.steel, cylinder(0.031, 0.02, 0.002, 28).translate(0, -0.01, 0), m);
    kit.add(M.brass, cylinder(0.009, 0.03, 0.002, 16).translate(0, -0.006, 0), m);
    kit.add(M.steel, cylinder(0.012, 0.026, 0.001, 20).translate(0, -0.031, 0), m); // l'arbre, du moteur au galet
    kit.add(M.iron, cylinder(0.026, 0.05, 0.004, 24).translate(0, -0.066, 0), m);
    kit.add(M.iron, rod(add(c, [0, -0.05, 0]), add(C, [0, -(b + o.beam), 0]), 0.008, 10));
  }
  if (x.lift) {
    buildTower(x, kit, M);
    // La voie s'appuie sur la tour.
    kit.add(M.iron, rod(add(world[at(0.3)], [0, -(b + o.beam), 0]), [x.lift.at[0] + h[0] * 0.1, x.lift.top - 0.42, x.lift.at[2] + h[2] * 0.1], 0.009, 10));
    return { geometry: mergeGeometries(painted.map(bare)), track: x.balls[0]?.a ?? 0 };
  }
  // Contrefiche : du bout de la voie au mât de la colonne d'où elle part, sur le côté de la descente.
  const A = x.from.riser.points;
  let k = x.rail.crest;
  while (k > 0 && A[k][1] > world[0][1] - 0.4) k--;
  const { yaw } = x.from.rect;
  const side = (across[0] * -Math.sin(yaw) + across[2] * -Math.cos(yaw) > 0 ? 1 : -1) * (RIDE.tube + 0.085);
  const spine = add(world[at(0.5)], [0, -(b + o.beam), 0]);
  const elbow = add(spine, across, side);
  const mast = add(A[k], across, side);
  kit.add(M.iron, rod(spine, elbow, 0.009, 10));
  kit.add(M.iron, rod(elbow, add(mast, h, 0.042), 0.009, 10));
  kit.add(M.brass, new THREE.SphereGeometry(0.015, 16, 12).translate(...elbow));
  kit.add(M.brass, turn([[0.031, -0.014], [0.04, -0.014], [0.04, 0.014], [0.031, 0.014], [0.031, -0.014]], { segments: 32 }), new THREE.Matrix4().setPosition(...mast)); // collier

  // Aiguille : le premier bout de voie, articulé là où commence la voie fixe.
  const t0 = at(o.tongue[0]);
  const parts = [];
  rails(world.slice(t0, from + 1), ups.slice(t0, from + 1), parts);
  const pivot = world[from];
  const tongue = new THREE.Mesh(mergeGeometries(parts.map(bare)), mat.brass());
  tongue.geometry.applyMatrix4(standing(pivot, h).invert());
  tongue.castShadow = tongue.receiveShadow = true;
  tongue.name = 'aiguille';
  const needle = new THREE.Group();
  needle.applyMatrix4(standing(pivot, h));
  needle.add(tongue);
  return { geometry: mergeGeometries(painted.map(bare)), track: x.balls[0]?.a ?? 0, needle, tongue };
}

/**
 * Ascenseur (exchange.js) : une colonne de verre entre trois montants d'acier, tenue par des bagues, et la
 * soufflerie dont l'air y pousse les billes. En haut, un coude de verre les pose sur leur voie.
 */
function buildTower(x, kit, M) {
  const { at: [cx, , cz], top } = x.lift;
  const R = x.ball + 0.013;
  const h = x.rail.heading;
  const turnY = Math.atan2(h[0], h[1]);
  const start = x.points[0];
  const bend = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 8) * (Math.PI / 2);
    return [cx + h[0] * 0.1 * (1 - Math.cos(a)), top - 0.1 + 0.1 * Math.sin(a), cz + h[1] * 0.1 * (1 - Math.cos(a))];
  });
  kit.add(M.glass, sweepGeometry([[cx, 0.001, cz], ...bend, start], R, 20));
  const m = new THREE.Matrix4().makeRotationY(turnY).setPosition(cx, 0, cz);
  kit.add(M.iron, turn([[R + 0.002, 0], [0.17, 0], [0.17, 0.01], [0.15, 0.02], [R + 0.03, 0.026], [R + 0.022, 0.07], [R + 0.002, 0.07], [R + 0.002, 0]], { segments: 40 }), m);
  // Montants : un de chaque côté de la voie et un derrière.
  const legs = [2.1, -2.1, Math.PI].map((a) => [Math.sin(a) * 0.115, Math.cos(a) * 0.115]);
  const high = top - 0.16;
  for (const [lx, lz] of legs) {
    kit.add(M.iron, rod([lx, 0.012, lz], [lx, high, lz], 0.0095, 14), m);
    kit.add(M.brass, new THREE.SphereGeometry(0.016, 16, 12).translate(lx, high, lz), m);
    kit.add(M.steel, nut(0.008).translate(lx * 1.25, 0.018, lz * 1.25), m);
  }
  const n = Math.max(3, Math.round(high / 0.6));
  for (let i = 1; i <= n; i++) {
    const y = (high * i) / n - 0.03;
    kit.add(M.brass, turn([[R + 0.001, -0.012], [R + 0.012, -0.012], [R + 0.012, 0.012], [R + 0.001, 0.012], [R + 0.001, -0.012]], { segments: 32 }).translate(0, y, 0), m);
    for (const [lx, lz] of legs) kit.add(M.iron, rod([(lx * (R + 0.008)) / 0.115, y, (lz * (R + 0.008)) / 0.115], [lx, y, lz], 0.006, 8), m);
  }
}

/** (mergeGeometries veut les mêmes attributs partout.) */
function bare(g) {
  const q = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(q.attributes)) if (name !== 'position' && name !== 'normal') q.deleteAttribute(name);
  return q;
}

/** Couche l'aiguille juste avant chaque bille qui change de machine, et la relève aussitôt derrière elle. */
export function moveNeedle(tongue, until, since) {
  const ease = (f) => f * f * (3 - 2 * f);
  const down = Math.max(until < 0.16 ? ease(Math.min(1, (0.16 - until) / 0.1)) : 0, since < 0.4 ? 1 - ease(Math.min(1, Math.max(0, (since - 0.26) / 0.12))) : 0);
  tongue.rotation.x = LIFTED * (1 - down);
}
