// Collerette de la batterie : module pur (sans Three.js).
//
// Après son rebond, chaque bille tombe dans un cornet posé au-dessus d'une voie de rails qui fait
// le tour du kit au ras du plancher. Le cornet la relâche dans le sens de la marche, elle saute sur
// les rails et file jusqu'au sommier du bouquet, qui la relance (voir drums.js). Deux branches, à
// gauche et à droite, partent du devant du kit et se rejoignent derrière lui.
//
// Toutes les billes d'une branche roulent à la même vitesse : deux billes ne peuvent se toucher que
// si elles occupent le même créneau. Un cornet garde donc sa bille un instant (cachée dans son col)
// jusqu'au prochain créneau libre : c'est une insertion dans une file de voitures.

import { polyline, fillet, GRAVITY } from './ballistics.js';
import { lowerBound, upperBound } from '../core/util.js';

export const LANE = {
  y: 0.15, // hauteur du centre de la bille sur les rails
  drop: 0.115, // le col du cornet relâche la bille à cette hauteur au-dessus de la voie
  lip: 0.43, // hauteur du centre de la bille quand le cornet l'avale
  spout: 0.17, // longueur du bec, dans le sens de la marche
  speed: 2.3,
  slot: 1.28, // créneau, en diamètres de bille
  hold: 0.09, // temps le plus court dans le col
};

/** Courbe de Catmull-Rom centripète par ces points [x, z], relevée tous les `step` m environ. */
function spline(P, step = 0.025) {
  const ext = [P[0].map((v, k) => 2 * v - P[1][k]), ...P, P[P.length - 1].map((v, k) => 2 * v - P[P.length - 2][k])];
  const out = [P[0]];
  for (let i = 1; i < ext.length - 2; i++) {
    const [a, b, c, d] = ext.slice(i - 1, i + 3);
    const knot = (p, q) => Math.sqrt(Math.hypot(q[0] - p[0], q[1] - p[1])) || 1e-3;
    const t1 = knot(a, b);
    const t2 = t1 + knot(b, c);
    const t3 = t2 + knot(c, d);
    const n = Math.max(2, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
    const mix = (p, q, ta, tb, t) => p.map((v, k) => (v * (tb - t) + q[k] * (t - ta)) / (tb - ta));
    for (let j = 1; j <= n; j++) {
      const t = t1 + ((t2 - t1) * j) / n;
      const A = mix(a, b, 0, t1, t);
      const B = mix(b, c, t1, t2, t);
      const C = mix(c, d, t2, t3, t);
      out.push(mix(mix(A, B, 0, t2, t), mix(B, C, t1, t3, t), t1, t2, t));
    }
  }
  return out;
}

/**
 * Trace une branche.
 * @param drops [{ piece, at: [x, z] }] points de chute, dans le sens de la marche
 * @param way [[x, z]…] fin du parcours, jusque dans le sommier
 * @returns { path, taps: [{ piece, s, spout }] } ; `path` : centre de la bille ; `s` : abscisse où
 *   la bille quitte le bec ; `spout` : axe du col, de la lèvre du cornet au bout du bec
 */
export function planLane(drops, way, options = {}) {
  const o = { ...LANE, ...options };
  const pts = [...drops.map((d) => d.at), ...way];
  const d = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]];
  const l = Math.hypot(...d);
  const flat = spline([[pts[0][0] - (d[0] / l) * 0.12, pts[0][1] - (d[1] / l) * 0.12], ...pts]);
  const path = polyline(flat.map(([x, z]) => [x, o.y, z]));
  const taps = drops.map(({ piece, at }) => {
    let best = 0;
    path.points.forEach((p, i) => {
      if (Math.hypot(p[0] - at[0], p[2] - at[1]) < Math.hypot(path.points[best][0] - at[0], path.points[best][2] - at[1])) best = i;
    });
    const s = path.cum[best];
    return { piece, s: s + o.spout, tangent: path.tangentAt(s) };
  });
  return { path, taps, options: o };
}

/**
 * Pied d'un cornet : [x, z] de la voie sous son coude, et `out`, direction (unitaire, au sol) où il se tient, à
 * l'extérieur de la voie, à `reach` de son axe.
 */
export function spoutFoot(lane, tap, center, reach) {
  const s = tap.s - lane.options.spout;
  const [x, , z] = lane.path.pointAt(s);
  const t = lane.path.tangentAt(s);
  let out = [-t[2], t[0]];
  if (out[0] * (x - center[0]) + out[1] * (z - center[2]) < 0) out = out.map((v) => -v);
  return { x, z, out, at: [x + out[0] * reach, z + out[1] * reach] };
}

/** Ce que les pieds de la voie demandent au plancher, en x : [au plus à gauche, au plus à droite]. */
export function laneSpan(kit) {
  const { ballRadius: b, pipeRadius: R } = kit.options;
  const xs = (kit.lanes ?? []).flatMap((lane) => [...lane.path.points.flatMap((p) => [p[0] - b - 0.05, p[0] + b + 0.05]), ...lane.taps.flatMap((tap) => spoutFoot(lane, tap, kit.center, b + R + 0.03).at[0]).flatMap((x) => [x - 0.045, x + 0.045])]);
  return [Math.min(...xs), Math.max(...xs)];
}

/** Col d'un cornet : de la capture au bec, couché dans le sens de la voie. */
export function spoutPath(lane, tap, caught) {
  const o = lane.options;
  const y = o.y + o.drop;
  const end = lane.path.pointAt(tap.s);
  const corner = lane.path.pointAt(tap.s - o.spout);
  return fillet([caught, [corner[0], y, corner[2]], [end[0], y, end[2]]], 0.085, 0.01);
}

/**
 * Horaire d'une branche : chaque bille avalée repart au premier créneau libre.
 * @param caught [{ time, track, tap }] captures, triées
 * @returns { balls: [{ out, s, track, slot }], before… } triées par sortie du bec
 */
export function scheduleLane(lane, caught, ball) {
  const o = lane.options;
  const gap = (2 * ball * o.slot) / o.speed;
  const slots = []; // créneaux pris, triés
  const last = new Map();
  const balls = [];
  for (const c of caught) {
    const s = c.tap.s;
    // Premier entré, premier sorti : un cornet ne rend pas ses billes dans le désordre.
    let slot = Math.max(c.time + o.hold, (last.get(c.tap) ?? -Infinity) + gap) - s / o.speed;
    let i = lowerBound(slots, slot - gap, (v) => v);
    while (i < slots.length && slots[i] < slot + gap) {
      if (slots[i] > slot - gap) slot = slots[i] + gap + 1e-9;
      i++;
    }
    slots.splice(upperBound(slots, slot, (v) => v), 0, slot);
    const out = slot + s / o.speed;
    last.set(c.tap, out);
    balls.push({ out, s, track: c.track, wait: out - c.time, shot: c.shot });
  }
  balls.sort((a, b) => a.out - b.out);
  return balls;
}

/** Billes d'une branche à l'instant t : visit(position, tangente ou null pendant le saut, bille). */
export function laneBalls(lane, t, visit) {
  const { path, balls, options: o } = lane;
  const longest = path.length / o.speed;
  const p = [0, 0, 0];
  for (let i = lowerBound(balls, t - longest, (b) => b.out); i < balls.length && balls[i].out <= t; i++) {
    if (laneBall(lane, balls[i], t, p)) visit(p, balls[i]);
  }
}

/** Position de la bille b à l'instant t ; faux avant sa sortie du bec et après son entrée au sommier. */
export function laneBall(lane, b, t, p) {
  const { path, options: o } = lane;
  const dt = t - b.out;
  const s = b.s + o.speed * dt;
  if (dt < 0 || s > path.length) return false;
  path.pointAt(s, p);
  p[1] += Math.max(0, o.drop - 0.5 * GRAVITY * dt * dt);
  return true;
}

/** Plus grand nombre de billes à la fois sur la branche. */
export function laneCrowd(lane) {
  const { balls, path, options: o } = lane;
  let max = 0;
  for (let i = 0, j = 0; i < balls.length; i++) {
    while (balls[j].out < balls[i].out - path.length / o.speed) j++;
    max = Math.max(max, i - j + 1);
  }
  return max;
}
