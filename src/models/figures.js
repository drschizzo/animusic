// Obstacles des voies à billes : module pur (sans Three.js), commun aux voies aériennes du réseau
// (skyway.js), aux parcours de retour (ride.js) et aux voies directes entre machines (link.js).
//
// Chaque obstacle prolonge un tracé `T` à partir de son dernier point, cap +q :
//   T.last() dernier point ; T.add(look, points, vitesse, plus) ajoute un morceau ;
//   T.rolling(p) vitesse que donne la hauteur perdue ; T.fly(vq, vy, durée) vol libre ;
//   T.b rayon de la bille ; T.step pas ; T.hoops, T.pads, T.masts : anneaux à traverser, plots à
//   frapper, montants latéraux.
// Repère : q le long de la voie, y vers le haut, w en travers. Rien n'est simulé, mais tout est
// tenu : paraboles exactes, contact gardé sur les bosses, vitesse tirée de la hauteur.

import { GRAVITY } from './ballistics.js';
import { roundPath } from './coaster.js';

const TAU = 2 * Math.PI;

/** Durée de la chute de y0 à y1, partie à la vitesse verticale vy. */
export const landing = (y0, y1, vy) => (vy + Math.sqrt(vy * vy + 2 * GRAVITY * (y0 - y1))) / GRAVITY;

export function segment(a, c, step) {
  const n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]) / step));
  return Array.from({ length: n + 1 }, (_, i) => a.map((v, k) => v + ((c[k] - v) * i) / n));
}

/**
 * Reprise d'une bille qui tombe à (vq, vy) : une rampe courbe de rayon R, tangente à la chute, qui
 * la remet à plat à la hauteur `lane`.
 */
export function catchFall(T, lane, vq, vy, R) {
  let a = 1;
  let t = 0;
  const y = () => lane + R * (1 - Math.cos(a));
  for (let i = 0; i < 24; i++) {
    t = landing(T.last()[1], y(), vy);
    a = Math.atan2(GRAVITY * t - vy, vq);
  }
  t = landing(T.last()[1], y(), vy);
  T.fly(vq, vy, t);
  const [q0, , w] = T.last();
  const v = Math.hypot(vq, GRAVITY * t - vy);
  const m = Math.max(4, Math.ceil((a * R) / T.step));
  const Q = q0 + R * Math.sin(a);
  T.add('rails', Array.from({ length: m + 1 }, (_, i) => [Q - R * Math.sin(a * (1 - i / m)), lane + R * (1 - Math.cos(a * (1 - i / m))), w]), v, { open: true });
  return v;
}

/**
 * Puits : la voie s'arrête net, la bille tombe à travers des anneaux et une rampe courbe la reprend.
 * @returns sa vitesse en bas
 */
export function drop(T, { lane, speed, R = 0.42, rings = 3 }) {
  const P = T.last();
  const v = catchFall(T, lane, speed, 0, Math.min(R, 0.7 * (P[1] - lane)));
  const fall = Math.sqrt((2 * (P[1] - lane)) / GRAVITY) * 0.86;
  for (let k = 0; k < rings; k++) {
    const t = fall * (0.42 + (0.46 * k) / Math.max(1, rings - 1));
    T.hoops.push({ at: [P[0] + speed * t, P[1] - (GRAVITY * t * t) / 2, P[2]], tilt: Math.atan2(-GRAVITY * t, speed) });
  }
  return v;
}

/**
 * Ricochets : la bille tombe sur un plot et rebondit de plot en plot, de moins en moins haut.
 * @param up vitesse verticale au départ ; `give` part de la hauteur rendue par un plot ; `floor`
 *   hauteur du centre de la bille sur les plots ; `least` dernier rebond (m)
 */
export function ricochet(T, { lane, floor, speed, up = 0, give = 0.6, least = 0.16, most = 5, R = 0.3 }) {
  let vy = up;
  let H = T.last()[1] + (up * up) / (2 * GRAVITY) - floor;
  let n = 0;
  while (n < most) {
    T.fly(speed, vy, landing(T.last()[1], floor, vy));
    T.pads.push([T.last()[0], floor - T.b, T.last()[2]]);
    H *= give;
    vy = Math.sqrt(2 * GRAVITY * H);
    n++;
    if (H * give < least) break;
  }
  return { count: n, speed: catchFall(T, lane, speed, vy, Math.min(R, 0.8 * (H + floor - lane))) };
}

/**
 * Montagnes russes : un creux puis une bosse, autant de fois que `heights` le demande. Le rayon de
 * chaque bosse suit la vitesse : la bille s'y allège sans décoller.
 * @param heights hauteurs des bosses au-dessus de `lane`, de la plus haute à la plus basse
 */
export function waves(T, { lane, heights, valley = 0.05, slope = 0.9 }) {
  const e = T.last();
  const run = 1 / Math.tan(slope);
  const corners = [[e], [[e[0] + 0.16, e[1], e[2]], 0.24]];
  let q = e[0] + 0.16;
  let y = e[1];
  for (const h of heights) {
    const low = lane + valley;
    const v = T.rolling([0, lane + h, 0]);
    const R = (v * v) / (0.78 * GRAVITY);
    // La pointe est rognée par l'arrondi : on la monte d'autant pour que la bosse ait sa hauteur.
    const tip = lane + h + R * (1 / Math.cos(slope) - 1);
    q += (y - low) * run;
    corners.push([[q, low, e[2]], 0.26]);
    q += (tip - low) * run;
    corners.push([[q, tip, e[2]], R]);
    y = tip;
  }
  q += (y - lane) * run;
  corners.push([[q, lane, e[2]], 0.36], [[q + 0.24, lane, e[2]]]);
  // Chaque côté doit loger les deux arrondis de ses bouts.
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]];
    const need = [a, b].reduce((s, c, k) => {
      const j = i - 1 + k;
      if (!c[1]) return s;
      const u = [1, -1].map((d) => corners[j + d][0].map((x, m) => (x - c[0][m]) * d));
      const turn = Math.acos(Math.min(1, (u[0][0] * u[1][0] + u[0][1] * u[1][1]) / (Math.hypot(u[0][0], u[0][1]) * Math.hypot(u[1][0], u[1][1]))));
      return s + c[1] * Math.tan(turn / 2);
    }, 0);
    if (Math.hypot(b[0][0] - a[0][0], b[0][1] - a[0][1]) < need - 1e-6) return false;
  }
  T.add('rails', roundPath(corners, T.step), T.rolling);
  return true;
}

/**
 * Lacets : trois rails l'un sous l'autre, la bille va, revient et repart ; à chaque bout, une épingle
 * de verre la descend d'un étage. Deux montants, sur les côtés, portent les rails.
 */
export function lacets(T, { lane, run = 1.05, fall = 0.1 }) {
  const e = T.last();
  const r = (e[1] - lane - 3 * fall * run) / 4; // rayon des épingles
  if (r < 0.12) return false;
  if (r > 0.34) run *= 1.2;
  const w = e[2];
  const [near, far] = [e[0] + 0.34, e[0] + 0.34 + run];
  const drop = (e[1] - lane - 4 * r) / 3;
  const legs = [[e[0], far, e[1]], [far, near, e[1] - drop - 2 * r], [near, far + 0.3, e[1] - 2 * drop - 4 * r]];
  legs.forEach(([a, b, y], k) => {
    T.add('rails', segment([a, y, w], [b, y - drop, w], T.step), T.rolling, { masted: true });
    if (k === 2) return;
    const s = Math.sign(b - a);
    const n = Math.ceil((Math.PI * r) / T.step);
    T.add('glass', Array.from({ length: n + 1 }, (_, i) => [b + s * r * Math.sin((Math.PI * i) / n), y - drop - r * (1 - Math.cos((Math.PI * i) / n)), w]), T.rolling);
  });
  const at = (k, q) => legs[k][2] - (drop * Math.abs(q - legs[k][0])) / Math.abs(legs[k][1] - legs[k][0]);
  for (const [f, side] of [[0.16, 1], [0.84, -1]]) {
    const q = near + (far - near) * f;
    T.masts.push({ q, side, w, ties: [0, 1, 2].map((k) => at(k, q)) });
  }
  return true;
}

/** Slalom : des virages relevés, d'un bord à l'autre. `ups` penche la voie comme le veut la force. */
export function slalom(T, { width = 0.17, turns = 3, bend = 0.8 }) {
  const e = T.last();
  const L = turns * bend;
  const n = Math.ceil((L * 1.1) / T.step);
  const w = (f) => width * Math.sin(Math.PI * turns * f) * Math.min(1, 1.6 * Math.sin(Math.PI * f));
  const v = T.rolling(e);
  const h = 1 / n;
  const pts = Array.from({ length: n + 1 }, (_, i) => [e[0] + (L * i) / n, e[1], e[2] + w(i / n)]);
  const ups = pts.map((_, i) => {
    const f = Math.min(1 - h, Math.max(h, i / n));
    const a = (((w(f + h) - 2 * w(f) + w(f - h)) / (h * h)) * (v * v)) / (L * L);
    const k = Math.min(1, 6 * Math.min(i / n, 1 - i / n)); // à plat aux deux bouts
    const lean = Math.max(-1.1, Math.min(1.1, Math.atan2(a, GRAVITY))) * k;
    return [0, Math.cos(lean), Math.sin(lean)];
  });
  T.add('rails', pts, T.rolling, { ups, banked: true });
}

/** Tornade : une spirale de rails autour d'un mât, `turns` tours vers la droite ou la gauche (side). */
export function tornado(T, { lane, R, turns, side = 1 }) {
  const e = T.last();
  const c = [e[0], e[2] + side * R];
  const n = Math.ceil((TAU * turns * R) / T.step);
  T.add(
    'rails',
    Array.from({ length: n + 1 }, (_, i) => {
      const a = (TAU * turns * i) / n;
      const f = i / n;
      // Départ et arrivée à plat.
      const k = f < 0.1 ? (5 * f * f) / 0.9 : f > 0.9 ? 1 - (5 * (1 - f) ** 2) / 0.9 : (f - 0.05) / 0.9;
      return [c[0] + R * Math.sin(a), e[1] + (lane - e[1]) * k, c[1] - side * R * Math.cos(a)];
    }),
    T.rolling,
    { helix: true },
  );
  return c;
}
