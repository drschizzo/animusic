// Grand huit de retour du marimba : module pur, sans Three.js.
//
// Au bout de la gouttière, la bille entre dans une vasque à vortex, y tourne jusqu'au goulot,
// est soufflée en haut d'une colonne de verre, puis redescend sur deux rails, passe dans un
// looping et rentre dans le chargeur au pied de la tourelle. Elle roule vraiment : sa vitesse
// sur les rails est celle que lui donne la hauteur perdue (roulement et frottement compris),
// suffisante pour rester plaquée en haut du looping.
//
// Repère : r le long du rayon de la scène au bout de la gouttière, y vers le haut, w en
// travers, vers l'extérieur de l'arc des lames.

import { vortex, vortexLead } from './vortex.js';

export const COASTER = {
  rho0: 0.42, // première orbite dans la vasque
  depth: 0.5, // descente dans la vasque
  turns: 2.2,
  roll: 2.4, // vitesse à l'arrivée de la gouttière
  bowlSpeed: 1.75, // vitesse sur la paroi
  liftW: 0.75, // colonne de montée, à côté de la vasque
  top: 3.05, // hauteur de la crête
  blow: 3.8, // vitesse dans les tubes soufflés
  gap: 0.17, // intervalle minimal entre deux billes (s)
  loopR: 0.56,
  loopAt: 1.35, // axe du looping, au-delà du chargeur
  loopShift: 0.5, // décalage en travers sur un tour (l'entrée et la sortie se croisent)
  low: 0.38, // hauteur au bas du looping
  mouth: 0.3, // … et à l'entrée du chargeur
  grip: 0.6, // part de l'énergie de chute rendue en vitesse (roulement 5/7, frottement)
  rail: 0.014,
  step: 0.04,
};

/** Allure des passages denses : tout va plus vite, pour que les billes gardent leurs distances. */
export const COASTER_FAST = { roll: 3.4, bowlSpeed: 3.35, turns: 1.6, gap: 0.0865 };

const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);

/** Polyligne aux coins arrondis, chacun de son rayon (`corners` : [point, rayon]), au pas `step`. */
export function roundPath(corners, step) {
  const out = [corners[0][0]];
  const line = (q) => {
    const p = out[out.length - 1];
    const n = Math.ceil(len(sub(q, p)) / step);
    for (let k = 1; k <= n; k++) out.push(p.map((v, i) => v + ((q[i] - v) * k) / n));
  };
  for (let i = 1; i < corners.length - 1; i++) {
    const [P, R] = corners[i];
    const u = sub(corners[i - 1][0], P).map((v, _, a) => v / len(a));
    const v = sub(corners[i + 1][0], P).map((x, _, a) => x / len(a));
    const half = Math.acos(Math.max(-1, Math.min(1, u.reduce((s, x, k) => s + x * v[k], 0)))) / 2;
    const d = R / Math.tan(half);
    const bis = u.map((x, k) => x + v[k]);
    const C = P.map((x, k) => x + (bis[k] / len(bis)) * (R / Math.sin(half)));
    const [A, B] = [u, v].map((w) => sub(P.map((x, k) => x + w[k] * d), C));
    line(C.map((x, k) => x + A[k]));
    const sweep = Math.PI - 2 * half;
    const n = Math.max(2, Math.ceil((sweep * R) / step));
    for (let k = 1; k <= n; k++) {
      const f = k / n;
      const [ka, kb] = [Math.sin((1 - f) * sweep) / Math.sin(sweep), Math.sin(f * sweep) / Math.sin(sweep)];
      out.push(C.map((x, m) => x + A[m] * ka + B[m] * kb));
    }
  }
  line(corners[corners.length - 1][0]);
  return out;
}

/**
 * Tracé d'un côté, du bout de la gouttière au chargeur.
 * @param Rt rayon de la gouttière, `yEnd` hauteur de la bille à son bout, `b` rayon de la
 *   bille, `tube` rayon intérieur des tubes, `tubeY` hauteur des tubes au sol, `loader` { r
 *   distance du chargeur au centre, radius }
 * @returns `points` (r, y, w) sans le bout de la gouttière ; `times` durée de chaque pas ;
 *   repères (indices dans points) `bowl`, `tube`, `rails` = [début, fin] ; `vasque`, `loader`,
 *   `ups` (« haut » de la voie à chaque point des rails), `bents` (appuis au sol)
 */
export function planCoaster({ Rt, yEnd, b, tube, tubeY, loader }, options = {}) {
  const o = { ...COASTER, ...options };
  const lead = vortexLead(b, o.rho0);
  const v = vortex({ b, rho0: o.rho0, rho1: tube - b - 0.006, depth: o.depth, turns: o.turns });
  const points = [];
  const times = [];
  const push = (p, speed) => {
    const prev = points[points.length - 1] ?? [Rt, yEnd, 0];
    points.push(p);
    times.push(len(sub(p, prev)) / speed);
  };
  // Couloir : la bille passe la lèvre et se pose sur la paroi, tangente à sa première orbite.
  const yb = yEnd - lead.rise;
  for (let k = 1; k <= 6; k++) push([Rt, yEnd - lead.rise * (k / 6) ** 2, (lead.length * k) / 6], o.roll + ((o.bowlSpeed - o.roll) * k) / 6);
  const axis = [Rt - o.rho0, lead.length];
  const bowl = [points.length - 1, 0];
  const n = Math.ceil((2 * Math.PI * o.turns * o.rho0) / (o.step * 1.6));
  for (let k = 1; k <= n; k++) {
    const q = v.at(k / n);
    push([axis[0] + q.rho * Math.cos(q.a), yb + q.y, axis[1] + q.rho * Math.sin(q.a)], o.bowlSpeed);
  }
  bowl[1] = points.length - 1;
  const neckY = yb - o.depth;

  // Goulot, coude au sol, montée soufflée, crête.
  const wl = axis[1] + o.liftW;
  const loaderW = wl - o.loopShift;
  const loaderR = Math.sqrt(Math.max(0.5, loader.r ** 2 - loaderW ** 2));
  const loopR0 = loaderR + o.loopAt;
  const crest = axis[0] - 0.42;
  const tubeLine = roundPath(
    [
      [[axis[0], neckY - 0.04, axis[1]]],
      [[axis[0], tubeY, axis[1]], 0.24],
      [[axis[0], tubeY, wl], 0.3],
      [[axis[0], o.top, wl], 0.36],
      [[crest, o.top, wl]],
    ],
    o.step,
  );
  const tubeSpan = [points.length, 0];
  for (const p of tubeLine) push(p, o.blow);
  tubeSpan[1] = points.length - 1;

  // Rails : plongeon, creux, looping en tire-bouchon, chargeur.
  const speed = (y) => Math.sqrt(o.blow ** 2 + 2 * 9.81 * o.grip * Math.max(0, o.top - y));
  const rails = [points.length - 1, 0];
  const dive = roundPath(
    [
      [[crest, o.top, wl]],
      [[crest - 0.58, o.top, wl], 0.7],
      [[Math.min(crest - 1.25, loopR0 + 0.75), o.low, wl], 0.9],
      [[loopR0, o.low, wl]],
    ],
    o.step,
  );
  for (const p of dive.slice(1)) push(p, speed(p[1]));
  const loop = [points.length - 1, 0];
  const m = Math.ceil((2 * Math.PI * o.loopR) / o.step);
  for (let k = 1; k <= m; k++) {
    const a = (2 * Math.PI * k) / m;
    // Décalage adouci aux deux bouts : la voie entre et sort dans son axe.
    const f = k / m - Math.sin(a) / (2 * Math.PI);
    const p = [loopR0 - o.loopR * Math.sin(a), o.low + o.loopR * (1 - Math.cos(a)), wl - o.loopShift * f];
    push(p, speed(p[1]));
  }
  loop[1] = points.length - 1;
  const port = loaderR + loader.radius;
  const out = roundPath([[[loopR0, o.low, loaderW]], [[loopR0 - 0.3, o.low, loaderW], 0.8], [[port, o.mouth, loaderW]]], o.step);
  for (const p of out.slice(1)) push(p, speed(p[1]));
  rails[1] = points.length - 1;
  push([loaderR, o.mouth, loaderW], speed(o.mouth));

  // « Haut » de la voie : normale au tracé dans son plan vertical, vers l'intérieur du looping.
  const ups = [];
  for (let i = rails[0]; i <= rails[1]; i++) {
    const t = sub(points[Math.min(rails[1], i + 1)], points[Math.max(rails[0], i - 1)]);
    const l = Math.hypot(t[0], t[1]) || 1;
    ups.push([t[1] / l, -t[0] / l, 0]);
  }
  const under = (i, d) => points[i].map((x, k) => x - ups[i - rails[0]][k] * d);
  const depth = b + 0.05;
  const nearest = (i0, i1, r, y = null) => {
    let best = i0;
    for (let i = i0; i <= i1; i++) {
      const d = (j) => Math.abs(points[j][0] - r) + (y === null ? 0 : Math.abs(points[j][1] - y));
      if (d(i) < d(best)) best = i;
    }
    return best;
  };
  // Appuis : { i, top (sous la voie), feet [[r, w], …] }.
  const bents = [];
  const bent = (i, feet) => bents.push({ i, top: under(i, depth), feet });
  const diveEnd = loop[0];
  for (let r = crest - 0.12; r > loopR0 + o.loopR + 0.35; r -= 0.55) {
    const i = nearest(rails[0], diveEnd, r);
    const spread = 0.08 + 0.07 * points[i][1];
    bent(i, [[under(i, depth)[0], wl - spread], [under(i, depth)[0], wl + spread]]);
  }
  const quarter = (q) => loop[0] + Math.round(((loop[1] - loop[0]) * q) / 4);
  for (const q of [1, 3]) {
    const u = under(quarter(q), depth);
    bent(quarter(q), [[u[0], u[2]]]);
  }
  const topI = quarter(2);
  bent(topI, [[points[topI][0], wl + 0.36], [points[topI][0], loaderW - 0.36]]);
  bents[bents.length - 1].portal = true;
  const last = nearest(loop[1], rails[1], port + 0.3);
  bent(last, [[points[last][0], loaderW]]);

  return {
    points,
    times,
    bowl,
    tube: tubeSpan,
    rails,
    loop,
    ups,
    bents,
    vasque: { r: axis[0], w: axis[1], y: yb, profile: v.profile, lip: v.lip },
    lift: { r: axis[0], w: wl, top: o.top },
    // Au pied de la colonne : son mât, en dehors, et la soufflante, dans l'axe du tube.
    mast: { r: axis[0] + tube + 0.15, w: wl },
    fan: { r: axis[0], w: wl + tube + 0.2 },
    loader: { r: loaderR, w: loaderW, mouth: o.mouth },
    options: o,
  };
}
