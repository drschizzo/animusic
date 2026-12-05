// Robots-caméras : module pur. Les plans du réalisateur (director.js) sont tournés par de
// vrais appareils, suspendus au-dessus de la scène.
//
// Mécanique : au-dessus de la conque, chaque robot a ses deux chemins de roulement, à sa
// hauteur (robot 0 le plus bas, les autres étagés au-dessus) ; son pont, une poutre selon x,
// roule dessus selon z, et un chariot roule le long du pont. Sous le chariot pend un mât
// télescopique, qui descend entre les perches du gril jusqu'à la hauteur de la caméra ; au
// bout du mât, un bras horizontal porte la tête : fourche de panoramique, caméra, voyant
// rouge quand elle est à l'antenne, vert quand elle est prête.
//
// Les plans ne changent pas : les appareils suivent le réalisateur, jamais l'inverse.
//   1. Le morceau se découpe en tronçons continus (entre deux coupes franches) : un tronçon
//      est tourné par un seul robot, la tête exactement à la pose de la caméra.
//   2. Pour chaque tronçon, le pied du mât suit un chemin calculé (programmation dynamique
//      sur les écarts du bras) : le mât ne touche rien (conduites d'air, perches, pont des
//      projecteurs, passerelles, tuyaux, instruments), ne franchit jamais une conduite ou une
//      perche en se déplaçant, et ni le mât ni le bras n'entrent dans le champ de sa caméra.
//   3. Quel robot tourne quoi : recherche en faisceau sur les retards et les gênes. Un robot
//      sans tronçon replie son bras et remonte son mât sous son chariot (au-dessus du pont
//      d'en dessous : les ponts garés se croisent librement), roule jusqu'au départ de son
//      prochain tronçon, redescend et se met en place avant la coupe ; deux tronçons proches
//      et rapprochés se font d'une glissade en bas (relais).
//   4. Seule gêne entre robots : un pont ne passe jamais sous le mât sorti d'un robot plus
//      haut. Les chemins s'écartent de `gap` en z, les ponts libres s'écartent ou attendent.
//
// Tout est calculé une fois pour le morceau ; `robotAt` donne la pose d'un robot à l'instant t.

import { cameraAt as directorCamera, obstaclesOf, pillarsOf, pipesOf, outside } from './director.js';
import { riggingLayout, ellipsePoint, TRUSS_HALF } from './rigging.js';
import { clamp, lerp, smoothstep } from './util.js';
import { bridgeHangers } from '../models/passes.js';

export const CREW_DEFAULTS = {
  robots: 5,
  levelGap: 1.7, // (m) écart de hauteur entre les chemins de roulement de deux ponts
  dt: 0.1, // (s) pas du calcul des chemins
  step: 0.05, // (s) pas des trajectoires enregistrées
  drop: 0.45, // (m) du coude du bras (bas du mât) à l'objectif
  hang: 0.55, // (m) du rail du pont au haut du mât (chariot)
  mastR: 0.09, // rayon du plus gros tube du mât
  armR: 0.045,
  headR: 0.3, // encombrement de la tête (rayon)
  armMax: 2.7, // (m) portée du bras (voir RADII)
  clear: 0.12, // (m) marge autour de tout ce que le robot frôle
  gap: 1.0, // (m) écart voulu en z entre un pont et le mât sorti d’un robot plus haut (axe à axe)
  gapMin: 0.5, // (m) écart minimal, si `gap` est impossible
  bridgeD: 0.3, // (m) largeur (selon z) d'un pont et de son chariot
  vTravel: 5, // (m/s) vitesse de croisière d’un pont ou d’un chariot (plus vite, on ne le voit plus aller)
  accel: 3.5, // (m/s²) départs et arrêts progressifs
  vMast: 6, // (m/s) sortie et rentrée du mât
  unfold: 0.6, // (s) dépli du bras
  hold: 0.5, // (s) en place avant la coupe
  stay: 4, // (m) deux tronçons proches et rapprochés : le robot reste en bas d'un point à l'autre
  frame: 1.1, // marge du champ (1 = bord de l'image) que le robot laisse libre de lui-même
};

/** Poses du réalisateur, mémorisées : le calcul en redemande souvent les mêmes. */
const poseCache = new WeakMap();
function cameraAt(plan, t) {
  let cache = poseCache.get(plan);
  if (!cache) poseCache.set(plan, (cache = new Map()));
  // Clé exacte : arrondir mélangerait les deux côtés d'une coupe.
  let pose = cache.get(t);
  if (!pose) cache.set(t, (pose = directorCamera(plan, t)));
  return pose;
}

const DIRS = 20; // directions du bras
const RADII = [0.45, 0.9, 1.35, 1.8, 2.25, 2.7];

/**
 * Tiges de suspension, du gril à ce qu'elles portent : suspentes des passerelles (de part et
 * d'autre de la poutre) et des branches d'air (là où une perche passe au-dessus). Le réalisateur
 * ne les connaît pas : à la place même de sa caméra, la tête d’un robot n’est pas tenue de les éviter.
 */
export function rodsOf(ensemble, layout = riggingLayout(ensemble)) {
  const out = [];
  const { grilY, cz, ax, az, battens } = layout;
  const rod = (x, z, r, y0) => out.push({ type: 'rod', x, z, r, y0, y1: grilY });
  for (const p of pipesOf(ensemble)) {
    if (Math.abs(p.b[0] - p.a[0]) > 0.3 || Math.abs(p.a[1] - p.b[1]) > 0.05) continue; // branches (selon z)
    const [za, zb] = [Math.min(p.a[2], p.b[2]), Math.max(p.a[2], p.b[2])];
    for (const z of battens) if (z > za + 0.3 && z < zb - 0.3) rod(p.a[0], z, 0.03, p.a[1]);
  }
  const rigAt = (a) => {
    const [x, z] = ellipsePoint(ax, az, a);
    return [x, z + cz];
  };
  for (const b of ensemble.passes?.batteries ?? []) {
    if (!b.bridge) continue;
    for (const h of bridgeHangers(b, { rigAt, air: ensemble.air, cannons: ensemble.passes.cannons })) for (const [x, z] of h.sides) rod(x, z, 0.04, b.bridge.y);
  }
  return out;
}

/**
 * Ce qui occupe le dessus de la scène, vu d'un mât vertical :
 *   lines : éléments horizontaux { ax, az, bx, bz, y0, y1, w } (conduites, perches, pont…) ;
 *   points : éléments verticaux { x, z, r, y0, y1 } (tuyaux, suspentes, chaînes) ;
 *   boxes : emprises des instruments et objets (director.js), du sol à leur `top`.
 */
export function overheadOf(ensemble, layout = riggingLayout(ensemble)) {
  const lines = [];
  const points = [];
  const { grilY, rigY, cz, ax, az, battens, battenHalf, porteuses, hook } = layout;
  for (const p of pipesOf(ensemble)) lines.push({ ax: p.a[0], az: p.a[2], bx: p.b[0], bz: p.b[2], y0: Math.min(p.a[1], p.b[1]) - p.r, y1: Math.max(p.a[1], p.b[1]) + p.r, w: p.r });
  for (const z of battens) {
    const h = battenHalf(z);
    lines.push({ ax: -h, az: z, bx: h, bz: z, y0: grilY - 0.05, y1: grilY + 0.05, w: 0.05 });
  }
  for (const p of porteuses) lines.push({ ax: p.x, az: p.z0, bx: p.x, bz: p.z1, y0: p.y - 0.05, y1: p.y + 0.05, w: 0.05 });
  // Pont des projecteurs : membrures, diagonales et têtes motorisées pendues dessous.
  const N = 64;
  for (let i = 0; i < N; i++) {
    const [x0, z0] = ellipsePoint(ax, az, (i / N) * Math.PI * 2);
    const [x1, z1] = ellipsePoint(ax, az, ((i + 1) / N) * Math.PI * 2);
    lines.push({ ax: x0, az: z0 + cz, bx: x1, bz: z1 + cz, y0: rigY - 0.95, y1: rigY + 0.8, w: TRUSS_HALF + 0.3 });
  }
  // Palans du pont : chaîne jusqu'aux porteuses.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) points.push({ x: sx * hook[0], z: cz + sz * hook[1], r: 0.25, y0: rigY, y1: grilY });
  // Suspentes des conduites d'air et des passerelles.
  for (const p of rodsOf(ensemble, layout)) points.push({ x: p.x, z: p.z, r: p.r, y0: p.y0, y1: p.y1 });
  // Passerelles suspendues : la poutre, les batteries qui pendent dessous, la colonne de service.
  for (const b of ensemble.passes?.batteries ?? []) {
    if (!b.bridge) continue;
    const [[x0, z0], [x1, z1]] = b.bridge.ends;
    lines.push({ ax: x0, az: z0, bx: x1, bz: z1, y0: b.bridge.y - 2, y1: b.bridge.y + b.bridge.depth + 0.1, w: 0.7 });
    points.push({ x: b.bridge.column[0], z: b.bridge.column[1], r: 0.2, y0: 0, y1: b.bridge.y });
  }
  for (const p of pillarsOf(ensemble)) points.push({ x: p.x, z: p.z, r: p.r, y0: p.y0, y1: p.y1 });
  const boxes = obstaclesOf(ensemble);
  return { lines, points, boxes, layout };
}

/** Distance (plan) du point (x, z) au segment d'une ligne. */
function lineDist(l, x, z) {
  const vx = l.bx - l.ax;
  const vz = l.bz - l.az;
  const u = clamp(((x - l.ax) * vx + (z - l.az) * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.hypot(x - l.ax - u * vx, z - l.az - u * vz);
}

/** Les segments (plan) p→q et a→b se coupent-ils ? */
function crosses(px, pz, qx, qz, ax, az, bx, bz) {
  const d = (x0, z0, x1, z1, x2, z2) => (x1 - x0) * (z2 - z0) - (z1 - z0) * (x2 - x0);
  const d1 = d(ax, az, bx, bz, px, pz);
  const d2 = d(ax, az, bx, bz, qx, qz);
  const d3 = d(px, pz, qx, qz, ax, az);
  const d4 = d(px, pz, qx, qz, bx, bz);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Le mât vertical en (x, z), du coude (hauteur y) jusqu'au chariot, est-il libre ?
 * `near` : sous-ensemble des éléments proches (voir nearOf).
 */
function mastClear(near, x, z, y, o) {
  const m = o.mastR + o.clear;
  for (const l of near.lines) if (l.y1 > y && lineDist(l, x, z) < l.w + m) return false;
  for (const p of near.points) if (p.y1 > y && Math.hypot(x - p.x, z - p.z) < p.r + m) return false;
  for (const b of near.boxes) if (b.top > y && outside(b, x, z) < m) return false;
  return true;
}

/**
 * Un volume de rayon r entre les hauteurs y0 et y1, en (x, z), est-il libre ? Les emprises
 * des instruments sont des boîtes englobantes larges : la caméra du réalisateur les
 * respecte déjà à sa façon (elle les survole), seul le centre du volume y est testé.
 */
function volumeClear(near, x, z, y0, y1, r) {
  for (const l of near.lines) if (l.y1 > y0 && l.y0 < y1 && lineDist(l, x, z) < l.w + r) return false;
  for (const p of near.points) if (p.y1 > y0 && p.y0 < y1 && Math.hypot(x - p.x, z - p.z) < p.r + r) return false;
  for (const b of near.boxes) if (b.top > y0 + r && outside(b, x, z) <= 0) return false;
  return true;
}

/** Éléments à moins de `reach` de (x, z) en plan : on ne teste qu'eux. */
function nearOf(over, x, z, reach) {
  return {
    lines: over.lines.filter((l) => lineDist(l, x, z) < reach + l.w),
    points: over.points.filter((p) => Math.hypot(x - p.x, z - p.z) < reach + p.r),
    boxes: over.boxes.filter((b) => outside(b, x, z) < reach),
  };
}

/** Repère de la caméra (pose du réalisateur) : avant, droite, haut, et demi-champ. */
function frameOf(cam, aspect = 16 / 9) {
  const p = cam.position;
  const f = cam.target.map((v, k) => v - p[k]);
  const fl = Math.hypot(...f) || 1;
  const fw = f.map((v) => v / fl);
  const h = Math.hypot(fw[0], fw[2]) || 1e-6;
  const right = [-fw[2] / h, 0, fw[0] / h];
  const up = [right[1] * fw[2] - right[2] * fw[1], right[2] * fw[0] - right[0] * fw[2], right[0] * fw[1] - right[1] * fw[0]];
  const tv = Math.tan(((cam.fov ?? 40) * Math.PI) / 360);
  return { p, fw, right, up, tv, th: tv * aspect };
}

/** Le point q est-il dans le champ (élargi de `margin`) ? */
function inFrame(fr, q, margin) {
  const d = [q[0] - fr.p[0], q[1] - fr.p[1], q[2] - fr.p[2]];
  const depth = d[0] * fr.fw[0] + d[1] * fr.fw[1] + d[2] * fr.fw[2];
  if (depth < 0.05) return false;
  const x = (d[0] * fr.right[0] + d[1] * fr.right[1] + d[2] * fr.right[2]) / (depth * fr.th);
  const y = (d[0] * fr.up[0] + d[1] * fr.up[1] + d[2] * fr.up[2]) / (depth * fr.tv);
  return Math.abs(x) < margin && Math.abs(y) < margin;
}

/** Écarts du bras essayés (le premier : mât à l'aplomb de la tête). */
const OFFSETS = [[0, 0], ...RADII.flatMap((r) => Array.from({ length: DIRS }, (_, i) => [Math.sin((i / DIRS) * Math.PI * 2) * r, Math.cos((i / DIRS) * Math.PI * 2) * r]))];

const LENGTHS = OFFSETS.map(([x, z]) => Math.hypot(x, z));
/** Voisins de chaque écart : ceux que le bras atteint en un pas (au plus 0,6 m de l'un à l'autre). */
const NEIGHBORS = OFFSETS.map(([x, z]) =>
  OFFSETS.flatMap(([u, v], s) => {
    const d = Math.hypot(u - x, v - z);
    return d <= 0.6 ? [[s, d]] : [];
  }),
);

/**
 * Validité d'un écart de bras pour une pose de caméra : mât libre jusqu'en haut, bras et
 * tête libres, rien du robot dans le champ.
 */
function offsetOk(near, cam, fr, ox, oz, o, top) {
  const [hx, hy, hz] = cam.position;
  const mx = hx + ox;
  const mz = hz + oz;
  const yb = hy + o.drop;
  if (!mastClear(near, mx, mz, yb, o)) return false;
  // Bras (au coude) et tête : tout le long du bras, la tête doit pouvoir passer (dépli).
  const L = Math.hypot(ox, oz);
  const n = Math.max(1, Math.ceil(L / 0.3));
  // (Pas à la position même de la caméra, ni tout contre : elle est donnée par le réalisateur.)
  for (let i = 0; i < n; i++) {
    const u = i / n;
    if (L * (1 - u) < o.headR + o.clear) continue;
    if (!volumeClear(near, hx + ox * (1 - u), hz + oz * (1 - u), hy - o.headR, yb + 0.1, o.headR + o.clear)) return false;
  }
  // Rien du robot dans son propre champ : le bras, la descente vers la tête, le mât.
  for (let i = 1; i <= n; i++) if (inFrame(fr, [hx + (ox * i) / n, yb, hz + (oz * i) / n], o.frame)) return false;
  if (inFrame(fr, [hx, hy + o.drop * 0.6, hz], o.frame) || inFrame(fr, [hx, yb, hz], o.frame)) return false;
  for (let y = yb + 0.5; y < top; y += 1) if (inFrame(fr, [mx, y, mz], o.frame)) return false;
  return true;
}

/**
 * Tronçons continus du plan : intervalles entre deux coupes franches.
 * @returns [{ t0, t1 }]
 */
export function segmentsOf(plan, t0, t1) {
  const cuts = plan.shots.filter((s, i) => i > 0 && s.cut && s.start > t0 && s.start < t1).map((s) => s.start);
  const bounds = [t0, ...cuts, t1];
  return bounds.slice(1).map((b, i) => ({ t0: bounds[i], t1: b }));
}

/**
 * Chemin du pied du mât pendant un tronçon : un écart de bras par pas de temps, choisi
 * par programmation dynamique (bras court, mouvement doux, jamais à travers une ligne).
 * `bands` : contraintes en z venues des autres ponts [{ t0, t1, z, side }] (side = +1 : le
 * mât reste au-dessus de z, −1 : au-dessous).
 * @returns { times, cams, offsets: [[ox, oz]], ok } ou null si aucun chemin
 */
function solveSegment(plan, over, seg, o, top, bands = []) {
  const times = [];
  for (let t = seg.t0; t < seg.t1 - 1e-6; t += o.dt) times.push(t);
  times.push(seg.t1 - 1e-4);
  const cams = times.map((t) => cameraAt(plan, t));
  const K = times.length;
  const S = OFFSETS.length;
  const nears = cams.map((c) => nearOf(over, c.position[0], c.position[2], o.armMax + 0.6));
  const frames = cams.map((c) => frameOf(c));
  // Validité calculée à la demande : 0 inconnue, 1 libre, 2 bloqué.
  const valid = Array.from({ length: K }, () => new Uint8Array(S));
  const ok = (k, s) => {
    if (!valid[k][s]) {
      const c = cams[k];
      const [ox, oz] = OFFSETS[s];
      const mz = c.position[2] + oz;
      const banned = bands.some((b) => times[k] >= b.t0 && times[k] <= b.t1 && (mz - b.z) * b.side < 0);
      valid[k][s] = !banned && offsetOk(nears[k], c, frames[k], ox, oz, o, top) ? 1 : 2;
    }
    return valid[k][s] === 1;
  };
  const crossing = (k, r, s) => {
    const [px, py, pz] = cams[k - 1].position;
    const [cx, cy, cz] = cams[k].position;
    const yb = Math.min(py, cy) + o.drop;
    const [qx, qz] = OFFSETS[r];
    const [ox, oz] = OFFSETS[s];
    return nears[k].lines.some((l) => l.y1 > yb && crosses(px + qx, pz + qz, cx + ox, cz + oz, l.ax, l.az, l.bx, l.bz));
  };
  // Raccourci : mât à l'aplomb de la tête tout du long.
  let straight = true;
  for (let k = 0; k < K && straight; k++) straight = ok(k, 0) && (k === 0 || !crossing(k, 0, 0));
  if (straight) return { times, cams, offsets: new Array(K).fill(OFFSETS[0]) };
  // Programmation dynamique.
  let cost = new Float64Array(S).fill(Infinity);
  const back = Array.from({ length: K }, () => new Int16Array(S).fill(-1));
  for (let s = 0; s < S; s++) if (ok(0, s)) cost[s] = Math.hypot(...OFFSETS[s]) * 0.3;
  if (!cost.some(Number.isFinite)) return (solveSegment.fail = { k: 0, t: times[0] }), null;
  let next = new Float64Array(S);
  for (let k = 1; k < K; k++) {
    next.fill(Infinity);
    for (let r = 0; r < S; r++) {
      if (cost[r] === Infinity) continue;
      for (const [s, da] of NEIGHBORS[r]) {
        const c = cost[r] + LENGTHS[s] * 0.3 + da * 2;
        if (c >= next[s] || !ok(k, s) || crossing(k, r, s)) continue;
        next[s] = c;
        back[k][s] = r;
      }
    }
    [cost, next] = [next, cost];
    if (!cost.some(Number.isFinite)) return (solveSegment.fail = { k, t: times[k], at: cams[k].position.map((v) => +v.toFixed(2)) }), null;
  }
  let s = 0;
  for (let i = 1; i < S; i++) if (cost[i] < cost[s]) s = i;
  if (!Number.isFinite(cost[s])) return null;
  const offsets = new Array(K);
  for (let k = K - 1; k >= 0; k--) {
    offsets[k] = OFFSETS[s];
    s = back[k][s];
  }
  return { times, cams, offsets };
}

/** Durée d'un déplacement de longueur d à vitesse et accélération bornées. */
function travelTime(d, v, a) {
  if (d <= 0) return 0;
  const ramp = v / a; // temps pour atteindre v
  if (d < v * ramp) return 2 * Math.sqrt(d / a);
  return d / v + ramp;
}

/** Position le long d'un déplacement (0..1) au temps u ∈ [0, T], profil trapézoïdal. */
function travelFrac(u, T, d, v, a) {
  if (T <= 0 || d <= 0) return 1;
  u = clamp(u, 0, T);
  const ramp = Math.min(v / a, T / 2);
  const vm = a * ramp;
  let s;
  if (u < ramp) s = 0.5 * a * u * u;
  else if (u > T - ramp) s = d - 0.5 * a * (T - u) * (T - u);
  else s = 0.5 * a * ramp * ramp + vm * (u - ramp);
  return clamp(s / d, 0, 1);
}

/** z du pied du mât d'un chemin à l'instant t (bornes : premier et dernier point). */
function zOn(path, t) {
  const T = path.times;
  if (t <= T[0]) return path.mast[0][1];
  if (t >= T.at(-1)) return path.mast.at(-1)[1];
  let i = 0;
  while (T[i + 1] < t) i++;
  return lerp(path.mast[i][1], path.mast[i + 1][1], (t - T[i]) / (T[i + 1] - T[i]));
}

/** Durée d'un relais en bas : bras replié, mât à la hauteur la plus haute des deux, glissade, mât, bras. */
function relayTime(y0, y1, dist, o) {
  return 2 * o.unfold + o.hold + Math.abs(y1 - y0) / o.vMast + travelTime(dist, o.vTravel, o.accel);
}

/** Le mât sorti (coude à la hauteur y) et la tête repliée glissent-ils librement de a à b ? */
function relayClear(over, a, b, y, o) {
  const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
  for (let i = 0; i <= n; i++) {
    const x = lerp(a[0], b[0], i / n);
    const z = lerp(a[1], b[1], i / n);
    const near = nearOf(over, x, z, 1);
    if (!mastClear(near, x, z, y, o) || !volumeClear(near, x, z, y - o.drop - o.headR, y, o.headR + o.clear)) return false;
  }
  return true;
}

/**
 * Plan des robots pour tout le morceau.
 * @returns { robots: [{ track: Float32Array }], segments, options, layout, rail: { y, halfX, z0, z1 }, issues }
 */
export function planCrew(ensemble, plan, options = {}) {
  const o = { ...CREW_DEFAULTS, ...options };
  const layout = riggingLayout(ensemble);
  const over = overheadOf(ensemble, layout);
  const t0 = plan.shots[0]?.start ?? 0;
  const t1 = plan.shots.at(-1)?.end ?? t0;
  const segments = segmentsOf(plan, t0, t1);
  // Ponts étagés : un chemin de roulement par robot, le robot 0 le plus bas, tous au-dessus
  // de la conque et de la plus haute caméra. Un robot garé replie son mât sous son chariot,
  // au-dessus du pont du robot d'en dessous : les ponts garés se croisent librement.
  let camTop = 0;
  for (const s of plan.shots) for (let k = 0; k <= 8; k++) camTop = Math.max(camTop, cameraAt(plan, lerp(s.start, s.end, k / 8)).position[1]);
  const base0 = Math.max(layout.shellTop + 1.2, layout.grilY + o.drop + o.headR + 1.2 + o.hang, camTop + o.drop + o.hang + 0.6);
  const levels = Array.from({ length: o.robots }, (_, k) => base0 + k * o.levelGap);
  const issues = [];

  // 1. Chemins des mâts, tronçon par tronçon, sans tenir compte des autres robots.
  const robots = levels.map((y, index) => ({ index, level: y, mastTop: y - o.hang, parkY: y - o.hang - 0.15, duties: [] }));
  const prepOf = (yb, k) => (robots[k].parkY - yb) / o.vMast + o.unfold + o.hold;
  const backOf = (yb, k) => o.unfold + (robots[k].parkY - yb) / o.vMast;
  const base = segments.map((seg) => {
    const sol = solveSegment(plan, over, seg, o, levels.at(-1));
    if (!sol) {
      issues.push({ t: seg.t0, what: 'aucun chemin de mât pour ce tronçon ' + JSON.stringify(solveSegment.fail) });
      return null;
    }
    return describe(sol, o);
  });
  const zs = base.filter(Boolean).flatMap((b) => [b.zMin, b.zMax]);
  const zMin = Math.min(...zs) - 2;
  const zMax = Math.max(...zs) + 2;

  // 2. Quel robot tourne quel tronçon : recherche en faisceau (retards, ponts qui se gênent).
  const assign = assignRobots(segments, base, o, { prepOf, backOf, t0, over });
  // 3. Chemins définitifs : deux mâts sortis en même temps restent à `gap` l'un de l'autre en z
  //    (le pont du plus bas ne passe pas sous le mât du plus haut), chacun de son côté.
  // Chemin d'un tronçon pour le robot k, écarté des autres mâts ; ok : sans gêne.
  const fit = (si, k) => {
    const seg = segments[si];
    const r = robots[k];
    let path = base[si];
    const ext = [seg.t0 - prepOf(path.yb0, k), seg.t1 + backOf(path.ybEnd, k)];
    const bands = [];
    for (const q of robots) {
      if (q === r) continue;
      // Un pont plus bas reste là où son mât est remonté le temps de s'écarter.
      const dodge = q.index < k ? travelTime(2 * o.gap, o.vTravel, o.accel) + 0.3 : 0;
      for (const d of q.duties) {
        if (d.ext[1] + dodge < ext[0] || d.ext[0] > ext[1]) continue;
        // Un seul côté pendant tout le recouvrement (passer de l'autre côté, c'est croiser le
        // mât de l'autre) : celui où est mon chemin au début du recouvrement, par rapport à lui.
        const ts = Math.max(ext[0], d.ext[0]);
        const side = zOn(path, ts) >= zOn(d, ts) ? 1 : -1;
        for (const [c0, c1, lo, hi] of pinsOf(d, dodge)) {
          if (c1 < ext[0] || c0 > ext[1]) continue;
          // Recouvrement pendant la descente : contrainte sur le point de départ ; pendant la
          // remontée : sur le point d'arrivée (le mât y monte et y descend sur place).
          const lo2 = clamp(Math.max(ext[0], c0), seg.t0, seg.t1);
          const hi2 = clamp(Math.min(ext[1], c1), seg.t0, seg.t1);
          bands.push({ t0: lo2 - 1e-6, t1: hi2 + 1e-6, z: side > 0 ? hi + o.gap : lo - o.gap, side });
        }
      }
    }
    const inBand = (b, z, t) => t >= b.t0 && t <= b.t1 && (z - b.z) * b.side < 0;
    const violated = bands.some((b) => path.mast.some((m, i) => inBand(b, m[1], path.times[i])));
    if (!violated) return { path, ok: true };
    // Écart voulu, sinon l'écart minimal.
    const tight = bands.map((b) => ({ ...b, z: b.z - b.side * (o.gap - o.gapMin) }));
    const sol = solveSegment(plan, over, seg, o, levels.at(-1), bands) ?? solveSegment(plan, over, seg, o, levels.at(-1), tight);
    return sol ? { path: describe(sol, o), ok: true } : { path, ok: false };
  };
  // Le robot k peut-il être en place à temps (pour un remplaçant) ?
  const onTime = (si, k) => {
    const seg = segments[si];
    const prev = robots[k].duties.at(-1);
    if (!prev) return true;
    const b = base[si];
    const dist = Math.hypot(b.mast[0][0] - prev.mast.at(-1)[0], b.mast[0][1] - prev.mast.at(-1)[1]);
    return prev.ext[1] + travelTime(dist, o.vTravel, o.accel) + prepOf(b.yb0, k) <= seg.t0 + 0.2;
  };
  for (const [si, seg] of segments.entries()) {
    let k = assign[si];
    if (k < 0 || !base[si]) continue;
    let { path, ok } = fit(si, k);
    // Pas d'écart possible avec ce robot : un autre, libre à temps, s'il s'en tire.
    for (let q = 0; q < o.robots && !ok; q++) {
      if (q === k || !onTime(si, q)) continue;
      const alt = fit(si, q);
      if (alt.ok) [k, path, ok] = [q, alt.path, true];
    }
    const r = robots[k];
    const first = !r.duties.length;
    const prev = r.duties.at(-1);
    const free = first ? t0 - 30 : prev.ext[1];
    const from = first ? path.mast[0] : prev.mast.at(-1);
    const span = [seg.t0 - prepOf(path.yb0, k), seg.t1 + backOf(path.ybEnd, k)];
    // Relais : le précédent tronçon finit tout près, et remonter puis redescendre prendrait
    // trop de temps : le robot glisse en bas, mât sorti, d'un point à l'autre.
    let relay = false;
    if (prev) {
      const dist = Math.hypot(path.mast[0][0] - from[0], path.mast[0][1] - from[1]);
      const full = prev.ext[1] + travelTime(dist, o.vTravel, o.accel);
      if (dist < o.stay && full > span[0] && prev.t1 + relayTime(prev.ybEnd, path.yb0, dist, o) < full + prepOf(path.yb0, k) && relayClear(over, from, path.mast[0], Math.max(prev.ybEnd, path.yb0), o)) {
        relay = true;
        prev.ext[1] = seg.t0;
        span[0] = prev.t1;
      }
    }
    r.duties.push({ seg: si, t0: seg.t0, t1: seg.t1, times: path.times, offsets: path.offsets, mast: path.mast, yb0: path.yb0, ybEnd: path.ybEnd, from, free, ext: span, relay });
    seg.robot = k;
  }

  // 4. Trajectoires enregistrées : pont (z), chariot (x), coude (y), bras (ox, oz), tête (lacet, tangage).
  const N = Math.ceil((t1 - t0 + 20) / o.step) + 1;
  const tStart = t0 - 10;
  // 5. Un pont ne passe pas sous le mât sorti d'un robot plus haut : il attend, ou s'écarte.
  // Au-dessus de tout ce qui pend du gril, un mât qui remonte peut déjà rouler.
  const clearY = Math.max(...over.lines.map((l) => l.y1), ...over.points.map((p) => p.y1)) + 0.3;
  issues.push(...simulate(robots, o, plan, { tStart, N, clearY }));
  issues.push(...crewIssues(robots, o, N, tStart));

  const halfX = Math.max(4, ...robots.flatMap((r) => r.duties.flatMap((d) => d.mast.map((m) => Math.abs(m[0]))))) + 0.6;
  return {
    robots,
    segments,
    options: o,
    layout,
    plan,
    issues,
    tStart,
    N,
    levels,
    rail: { halfX, z0: zMin - 2, z1: zMax + 2 },
  };
}

/** Chemin de mât d'un tronçon, résumé : points du pied du mât, z extrêmes, hauteurs du coude. */
function describe(sol, o) {
  const mast = sol.cams.map((c, k) => [c.position[0] + sol.offsets[k][0], c.position[2] + sol.offsets[k][1]]);
  const z = mast.map((m) => m[1]);
  return { times: sol.times, offsets: sol.offsets, mast, zMin: Math.min(...z), zMax: Math.max(...z), yb0: sol.cams[0].position[1] + o.drop, ybEnd: sol.cams.at(-1).position[1] + o.drop };
}

/**
 * Affectation des tronçons aux robots, recherche en faisceau. État : pour chaque robot,
 * l'heure où il est libre, sa position, son dernier intervalle « mât sorti » et ses z.
 * Coût : retards (au carré) ; deux mâts sortis ensemble trop près en z ; attente d'un pont
 * qui doit passer sous le mât sorti d'un robot plus haut.
 * @returns indice du robot de chaque tronçon (−1 : aucun chemin)
 */
function assignRobots(segments, base, o, { prepOf, backOf, t0, over }) {
  const N = o.robots;
  const relays = new Map();
  const relayOk = (a, b, from, to, y) => {
    const key = a * 4096 + b;
    if (!relays.has(key)) relays.set(key, relayClear(over, from, to, y, o));
    return relays.get(key);
  };
  const WIDTH = 300;
  let beam = [{ cost: 0, picks: [], robots: Array.from({ length: N }, () => ({ free: t0 - 30, at: null, ext: [-Infinity, -Infinity], z: [0, 0], trip: null })), onAir: -1 }];
  for (const [si, seg] of segments.entries()) {
    const b = base[si];
    if (!b) {
      beam = beam.map((s) => ({ ...s, picks: [...s.picks, -1] }));
      continue;
    }
    const next = [];
    for (const s of beam)
      for (let k = 0; k < N; k++) {
        if (k === s.onAir) continue;
        const r = s.robots[k];
        const ext = [seg.t0 - prepOf(b.yb0, k), seg.t1 + backOf(b.ybEnd, k)];
        const from = r.at ?? b.mast[0];
        let go = r.free;
        // Un mât sorti d'un robot plus haut, entre ici et là : le pont attend qu'il remonte.
        for (let q = k + 1; q < N; q++) {
          const rq = s.robots[q];
          if (rq.ext[1] <= go) continue;
          const [a, c] = [Math.min(from[1], b.mast[0][1]), Math.max(from[1], b.mast[0][1])];
          if (rq.z[1] + o.gap > a && rq.z[0] - o.gap < c) go = Math.max(go, rq.ext[1]);
        }
        const dist = Math.hypot(b.mast[0][0] - from[0], b.mast[0][1] - from[1]);
        let ready = go + travelTime(dist, o.vTravel, o.accel) + prepOf(b.yb0, k);
        // Relais en bas, si le précédent tronçon finit tout près.
        if (r.at && dist < o.stay && relayOk(r.seg, si, r.at, b.mast[0], Math.max(r.yEnd, b.yb0))) ready = Math.min(ready, r.t1 + relayTime(r.yEnd, b.yb0, dist, o));
        const late = Math.max(0, ready - seg.t0);
        let cost = s.cost + (late * late * 10 + late * 20);
        // Mâts sortis ensemble : assez loin en z, ou les bras doivent rattraper.
        for (let q = 0; q < N; q++) {
          if (q === k) continue;
          const rq = s.robots[q];
          if (rq.ext[1] < ext[0]) continue;
          const overlap = Math.min(b.zMax, rq.z[1]) - Math.max(b.zMin, rq.z[0]) + o.gap;
          if (overlap > 0) cost += overlap * 30;
        }
        // Un robot plus bas, déjà en route à travers mes z quand mon mât sort : il ne passerait plus.
        for (let q = 0; q < k; q++) {
          const tr = s.robots[q].trip;
          if (!tr || tr[1] < ext[0] || tr[0] > ext[1]) continue;
          if (Math.max(tr[2], tr[3]) > b.zMin - o.gap && Math.min(tr[2], tr[3]) < b.zMax + o.gap) cost += 400;
        }
        // Léger : préférer les robots du bas (leur mât ne gêne aucun pont).
        cost += k * 0.05;
        const robots = s.robots.slice();
        const leave = ready - prepOf(b.yb0, k) - travelTime(dist, o.vTravel, o.accel);
        const trip = Math.abs(b.mast[0][1] - from[1]) > 0.05 ? [leave, ext[0], from[1], b.mast[0][1]] : null;
        robots[k] = { free: ext[1], at: b.mast.at(-1), ext, z: [b.zMin, b.zMax], trip, t1: seg.t1, yEnd: b.ybEnd, seg: si };
        next.push({ cost, picks: [...s.picks, k], robots, onAir: k });
      }
    next.sort((a, c) => a.cost - c.cost);
    // Diversité : au plus quelques états par robot à l'antenne.
    const seen = new Map();
    beam = [];
    for (const s of next) {
      const n = seen.get(s.onAir) ?? 0;
      if (n >= WIDTH / N) continue;
      seen.set(s.onAir, n + 1);
      beam.push(s);
      if (beam.length >= WIDTH) break;
    }
  }
  return beam[0].picks;
}

const F = 8; // valeurs par échantillon : z, x, yb, ox, oz, lacet, tangage, état (0 garé, 1 en route, 2 prêt, 3 antenne)

/** Interpolation d'angle par le plus court chemin. */
function lerpAngle(a, b, f) {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * f;
}

/** Visée (lacet, tangage) d'une pose du réalisateur. */
function aimOf(cam) {
  const d = cam.target.map((v, i) => v - cam.position[i]);
  return [Math.atan2(d[0], d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2]))];
}

/**
 * Mât sorti d'un tronçon, par tranches de temps : [t0, t1, zmin, zmax]. Descente au point de
 * départ, chemin à l'antenne par secondes, remontée au point d'arrivée.
 */
function pinsOf(d, after = 0) {
  const z0 = d.mast[0][1];
  const z1 = d.mast.at(-1)[1];
  const out = [[d.ext[0], d.t0, z0, z0]];
  for (let i = 0; i < d.times.length; ) {
    const j = Math.min(d.times.length - 1, i + 10);
    const zs = d.mast.slice(i, j + 1).map((m) => m[1]);
    out.push([d.times[i], j === d.times.length - 1 ? d.t1 : d.times[j], Math.min(...zs), Math.max(...zs)]);
    if (j === d.times.length - 1) break;
    i = j;
  }
  out.push([d.t1, d.ext[1] + after, z1, z1]);
  return out;
}

/**
 * Mouvements de tous les robots, pas à pas. Chaque robot :
 *   à l'antenne : le pied du mât suit son chemin, la tête est la caméra ;
 *   après : replie son bras et remonte son mât, sur place ;
 *   libre : roule (pont et chariot) vers le départ de son prochain tronçon, s'y arrête,
 *   descend juste à temps (bras replié), déplie son bras et attend la coupe.
 * Ponts étagés : un pont libre ne passe pas sous le mât sorti (ou sur le point de sortir)
 * d'un robot plus haut ; il attend qu'il remonte, ou s'écarte avant qu'il descende.
 * @returns alertes (robot en retard, pont sous un mât)
 */
function simulate(robots, o, plan, { tStart, N, clearY }) {
  const R = robots.length;
  const out = [];
  const warn = (t, what) => {
    if (!out.some((x) => x.what === what && t - x.t < 1)) out.push({ t, what });
  };
  const parkAim = -0.6;
  const vmax = o.vTravel * o.step;
  const amax = o.accel * o.step;
  // État courant de chaque robot.
  const st = robots.map((r) => {
    const d = r.duties[0];
    const at = d ? d.mast[0] : [0, 0];
    r.track = new Float32Array(N * F);
    return { k: 0, x: at[0], z: at[1], vx: 0, vz: 0, yaw: 0, down: null };
  });
  // Mâts sortis des robots (prévus) : [t0, t1, zmin, zmax].
  const pins = robots.map((r) => r.duties.flatMap((d) => pinsOf(d)));
  const LOOK = 6;
  // Approche bornée en vitesse et en accélération, qui s'arrête pile sur la cible.
  // `f` : facteur d'urgence (un robot en retard force l'allure).
  const approach = (p, v, goal, f = 1) => {
    const d = goal - p;
    const stop = Math.sqrt(2 * o.accel * f * Math.abs(d)) * o.step; // vitesse permise pour freiner à temps
    const want = Math.sign(d) * Math.min(vmax * f, stop, Math.abs(d));
    const nv = v + clamp(want - v, -amax * f, amax * f);
    return Math.abs(d) < 1e-3 ? [goal, 0] : [p + nv, nv];
  };
  // Mâts réellement sortis, à l'échantillon précédent, des robots plus hauts que i et qui
  // descendent sous son pont : [z, z].
  const live = (i, n) => {
    const out = [];
    if (n === 0) return out;
    for (let j = i + 1; j < R; j++) {
      const T = robots[j].track;
      if (T[(n - 1) * F + 2] < robots[i].level + 0.3) out.push([T[(n - 1) * F], T[(n - 1) * F]]);
    }
    return out;
  };
  // Bornes en z qu'un pont ne franchit pas : les mâts sortis plus hauts (prévus ou réels).
  const zLimits = (i, n, t, z, goalZ) => {
    let lo = -Infinity;
    let hi = Infinity;
    let out2 = null;
    const all = [];
    for (let j = i + 1; j < R; j++) for (const p of pins[j]) if (!(p[1] < t || p[0] > t + LOOK)) all.push(p);
    for (const [zl, zh] of live(i, n)) all.push([-Infinity, Infinity, zl, zh, true]);
    st[i].rush = false;
    for (const [a, , zl, zh, now] of all) {
      const [e0, e1] = [zl - o.gap, zh + o.gap];
      // Pas encore sorti, et le temps de passer de l'autre côté avant : on passe.
      const far = goalZ >= e1 && z < e1 ? e1 : goalZ <= e0 && z > e0 ? e0 : null;
      if (far !== null && a > t && t + travelTime(Math.abs(far - z), o.vTravel, o.accel) + 0.3 < a) continue;
      if (z <= e0) hi = Math.min(hi, e0);
      else if (z >= e1) lo = Math.max(lo, e1);
      else {
        out2 = z - e0 < e1 - z ? e0 : e1;
        // Surpris sous un mât sorti : il s'écarte à l'allure d'urgence.
        if (now) st[i].rush = true;
      }
    }
    return out2 ?? clamp(goalZ, lo, hi);
  };
  // Un pont plus bas est-il sous ce z (pour descendre un mât) ?
  const below = (i, n, z) => {
    for (let k = 0; k < i; k++) if (Math.abs(robots[k].track[n * F] - z) < o.gapMin + 0.1) return true;
    return false;
  };
  for (let n = 0; n < N; n++) {
    const t = tStart + n * o.step;
    for (let i = 0; i < R; i++) {
      const r = robots[i];
      const s = st[i];
      while (s.k < r.duties.length && t > r.duties[s.k].ext[1]) {
        s.k++;
        s.down = null;
      }
      const d = r.duties[s.k];
      let row;
      if (d && t >= d.t0 && t < d.t1) {
        // À l'antenne.
        const u = ((t - d.t0) / (d.t1 - d.t0)) * (d.times.length - 1);
        const j = Math.min(d.times.length - 2, Math.max(0, Math.floor(u)));
        const w = clamp((t - d.times[j]) / (d.times[j + 1] - d.times[j] || 1), 0, 1);
        const cam = cameraAt(plan, t);
        const [yaw, pitch] = aimOf(cam);
        s.x = lerp(d.mast[j][0], d.mast[j + 1][0], w);
        s.z = lerp(d.mast[j][1], d.mast[j + 1][1], w);
        s.vx = s.vz = 0;
        s.yaw = yaw;
        row = [s.z, s.x, cam.position[1] + o.drop, cam.position[0] - s.x, cam.position[2] - s.z, yaw, pitch, 3];
        // Pas en place à la coupe : il y saute (sa propre caméra, seule à l'antenne, ne le voit pas).
        if (n > 0 && r.track[(n - 1) * F + 7] !== 3) {
          const p = (n - 1) * F;
          const miss = Math.hypot(r.track[p] - row[0], r.track[p + 1] - row[1], r.track[p + 2] - row[2]);
          if (miss > 0.5) warn(t, `robot ${i} pas en place à la coupe (${miss.toFixed(1)} m)`);
        }
      } else if (d && t >= d.t1 && r.duties[s.k + 1]?.relay) {
        // Relais en bas : bras replié, mât à la plus haute des deux hauteurs, glissade,
        // mât à la hauteur de départ, bras déplié, attente de la coupe.
        // Horaire fixe ; s'il manque du temps, toutes les phases sont accélérées d'autant.
        const nx = r.duties[s.k + 1];
        const u = t - d.t1;
        const yM = Math.max(d.ybEnd, nx.yb0);
        const a0 = d.mast.at(-1);
        const a1 = nx.mast[0];
        const dist = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
        const c = Math.min(1, (nx.t0 - d.t1) / relayTime(d.ybEnd, nx.yb0, dist, o));
        const fu = o.unfold * c;
        const up = (Math.abs(yM - d.ybEnd) / o.vMast) * c;
        const mv = travelTime(dist, o.vTravel, o.accel) * c;
        const dn = (Math.abs(yM - nx.yb0) / o.vMast) * c;
        const [tb, tc, td] = [fu + up, fu + up + mv, fu + up + mv + dn];
        const last = d.offsets.at(-1);
        const first = nx.offsets[0];
        let y = yM;
        if (u < tb) y = lerp(d.ybEnd, yM, smoothstep(clamp((u - fu) / (up || 1), 0, 1)));
        else if (u > tc) y = lerp(yM, nx.yb0, smoothstep(clamp((u - tc) / (dn || 1), 0, 1)));
        const w = travelFrac(u - tb, mv, dist, o.vTravel / c, o.accel / (c * c));
        s.x = lerp(a0[0], a1[0], w);
        s.z = lerp(a0[1], a1[1], w);
        s.vx = s.vz = 0;
        const fold = 1 - smoothstep(clamp(u / (fu || 1), 0, 1));
        const unf = smoothstep(clamp((u - td) / (fu || 1), 0, 1));
        const ax = u < tb ? -last[0] * fold : -first[0] * unf;
        const az = u < tb ? -last[1] * fold : -first[1] * unf;
        const [y0, p0] = aimOf(cameraAt(plan, d.t1 - 1e-3));
        const [y1, p1] = aimOf(cameraAt(plan, nx.t0));
        const turn = smoothstep(clamp(u / Math.max(0.3, nx.t0 - d.t1 - o.hold), 0, 1));
        s.yaw = lerpAngle(y0, y1, turn);
        row = [s.z, s.x, y, ax, az, s.yaw, lerp(p0, p1, turn), 2];
      } else if (d && t >= d.t1) {
        // Repli du bras, remontée du mât, sur place.
        const u = t - d.t1;
        const up = (r.parkY - d.ybEnd) / o.vMast;
        const last = d.offsets.at(-1);
        const fa = 1 - smoothstep(clamp(u / o.unfold, 0, 1));
        const fy = smoothstep(clamp((u - o.unfold) / up, 0, 1));
        const [yaw, pitch] = aimOf(cameraAt(plan, d.t1 - 1e-3));
        s.yaw = yaw;
        const y = lerp(d.ybEnd, r.parkY, fy);
        // Mât au-dessus de tout : le pont s'écarte déjà d'un mât plus haut qui approche.
        if (y > clearY) {
          const gz = zLimits(i, n, t, s.z, s.z);
          [s.z, s.vz] = approach(s.z, s.vz, gz, s.rush ? 2.5 : 1);
        }
        row = [s.z, s.x, y, -last[0] * fa, -last[1] * fa, yaw, lerp(pitch, parkAim, fy), 1];
      } else if (d && s.down) {
        // Descente (bras replié), dépli, attente de la coupe.
        const { t0: td, dur } = s.down;
        // Il finit son approche en descendant (quelques décimètres au plus).
        [s.x, s.vx] = approach(s.x, s.vx, d.mast[0][0], s.f ?? 1);
        [s.z, s.vz] = approach(s.z, s.vz, zLimits(i, n, t, s.z, d.mast[0][1]), s.f ?? 1);
        const u = t - td;
        const fy = smoothstep(clamp(u / dur, 0, 1));
        const fa = smoothstep(clamp((u - dur) / o.unfold, 0, 1));
        const [yaw, pitch] = aimOf(cameraAt(plan, d.t0));
        const turn = smoothstep(clamp(u / Math.max(0.3, dur), 0, 1));
        row = [s.z, s.x, lerp(r.parkY, d.yb0, fy), -d.offsets[0][0] * fa, -d.offsets[0][1] * fa, lerpAngle(s.yaw, yaw, turn), lerp(parkAim, pitch, turn), 2];
      } else {
        // Libre : en route vers le prochain départ, en évitant les mâts sortis plus hauts.
        const goal = d ? d.mast[0] : [s.x, s.z];
        const gz = zLimits(i, n, t, s.z, goal[1]);
        // Urgence : le temps qui reste ne suffit pas à l'allure normale.
        let f = 1;
        if (d) {
          const need = travelTime(Math.hypot(s.x - goal[0], s.z - goal[1]), o.vTravel, o.accel) + (r.parkY - d.yb0) / o.vMast + o.unfold + o.hold;
          const slack = d.t0 - t;
          if (need > slack) f = clamp(need / Math.max(slack, 0.5), 1, 2.5);
        }
        s.f = Math.max(s.f ?? 1, f, s.rush ? 2.5 : 1);
        [s.x, s.vx] = approach(s.x, s.vx, goal[0], s.f);
        [s.z, s.vz] = approach(s.z, s.vz, gz, s.f);
        if (Math.abs(s.vx) + Math.abs(s.vz) < 1e-4) s.f = 1;
        // Tout près, il descend en finissant son approche ; en retard, il descend de plus loin.
        const latest = d ? d.t0 - o.hold - o.unfold - (r.parkY - d.yb0) / o.vMast : Infinity;
        const there = d && Math.hypot(s.x - goal[0], s.z - goal[1]) < (t >= latest ? 4 : 0.6);
        const moving = Math.abs(s.vx) + Math.abs(s.vz) > 1e-4;
        if (d) {
          // La tête se tourne déjà vers son prochain cadre, sans hâte.
          const want = aimOf(cameraAt(plan, d.t0))[0];
          s.yaw += clamp(Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw)), -1.2 * o.step, 1.2 * o.step);
        }
        row = [s.z, s.x, r.parkY, 0, 0, s.yaw, parkAim, moving ? 1 : 0];
        if (there) {
          const full = (r.parkY - d.yb0) / o.vMast;
          // Un pont plus bas dessous : le mât attend qu'il passe.
          if (t >= latest && !below(i, n, s.z)) {
            // En retard : la descente se fait plus vite (au plus trois fois), sinon on le signale.
            const dur = Math.max(full / 3, d.t0 - o.hold * 0.5 - o.unfold - t);
            if (t + dur + o.unfold > d.t0 + 1e-6) warn(t, `robot ${i} en retard de ${(t + dur + o.unfold - d.t0).toFixed(1)} s`);
            s.down = { t0: t, dur };
            s.f = Math.max(s.f ?? 1, 2.5 * Math.min(1, Math.hypot(s.x - goal[0], s.z - goal[1]) / 0.6));
          }
        } else if (d && t > d.t0 - o.unfold - 0.2) {
          warn(t, `robot ${i} n'est pas arrivé (${Math.hypot(s.x - goal[0], s.z - goal[1]).toFixed(1)} m)`);
          // Il saute en place : à défaut d'être là, il ne doit pas tourner ailleurs.
          s.x = goal[0];
          s.z = goal[1];
          s.down = { t0: t, dur: 0.01 };
        }
      }
      r.track.set(row, n * F);
    }
  }
  return out;
}

/** Un pont trop près du mât sorti d'un robot plus haut (il passerait dessous). */
function crewIssues(robots, o, N, tStart) {
  const out = [];
  const last = new Map();
  for (let n = 0; n < N; n++)
    for (let j = 1; j < robots.length; j++) {
      const r = robots[j];
      for (let i = 0; i < j; i++) {
        // Le mât de j descend-il jusqu'au pont de i ?
        if (r.track[n * F + 2] > robots[i].level + 0.3) continue;
        const gap = Math.abs(robots[i].track[n * F] - r.track[n * F]);
        if (gap >= o.bridgeD / 2 + o.mastR + 0.02) continue;
        const t = tStart + n * o.step;
        const key = `${i}-${j}`;
        if (t - (last.get(key) ?? -Infinity) > 1) out.push({ t, what: `pont ${i} sous le mât de ${j} (${gap.toFixed(2)} m)` });
        last.set(key, t);
      }
    }
  return out;
}

/** Indice du tronçon que le robot tourne à l'instant t, ou −1. */
function dutyAt(r, t) {
  const D = r.duties;
  let lo = 0;
  let hi = D.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (t < D[m].t0) hi = m - 1;
    else if (t >= D[m].t1) lo = m + 1;
    else return m;
  }
  return -1;
}

/**
 * Pose d'un robot à l'instant t. `pose` : la pose du réalisateur à cet instant, si on l'a déjà.
 * @returns { bridgeZ, trolleyX, elbowY, arm: [ox, oz], head: [x, y, z], yaw, pitch, state }
 *   state : 0 garé, 1 en route, 2 prêt (voyant vert), 3 à l'antenne (voyant rouge)
 */
export function robotAt(crew, k, t, pose = null) {
  const r = crew.robots[k];
  const o = crew.options;
  const u = clamp((t - crew.tStart) / o.step, 0, crew.N - 1.001);
  const n = Math.floor(u);
  const w = u - n;
  const a = n * F;
  const b = (n + 1) * F;
  const T = r.track;
  const v = (i) => T[a + i] + (T[b + i] - T[a + i]) * w;
  // À l'antenne : d'après les tronçons, pas d'après l'échantillon (une coupe tombe entre deux).
  const air = dutyAt(r, t) >= 0;
  const state = air ? 3 : T[a + 7] === 3 ? 2 : T[a + 7];
  const bridgeZ = v(0);
  const trolleyX = v(1);
  if (air) {
    // À l'antenne : la tête est exactement la caméra du réalisateur.
    const cam = pose ?? directorCamera(crew.plan, t);
    const d = cam.target.map((x, i) => x - cam.position[i]);
    return {
      bridgeZ,
      trolleyX,
      elbowY: cam.position[1] + o.drop,
      arm: [cam.position[0] - trolleyX, cam.position[2] - bridgeZ],
      head: cam.position,
      yaw: Math.atan2(d[0], d[2]),
      pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])),
      state,
    };
  }
  const elbowY = v(2);
  const ox = v(3);
  const oz = v(4);
  const yaw = lerpAngle(T[a + 5], T[b + 5], w);
  return { bridgeZ, trolleyX, elbowY, arm: [ox, oz], head: [trolleyX + ox, elbowY - o.drop, bridgeZ + oz], yaw, pitch: v(6), state };
}

/** Robot à l'antenne à l'instant t (indice), ou −1. */
export function onAirAt(crew, t) {
  const s = crew.segments.find((x) => t >= x.t0 && t < x.t1);
  return s?.robot ?? -1;
}
