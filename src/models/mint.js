// La frappe des billes (machine unique, voir tower.js) : chaque note lue par le cylindre devient une bille de sa
// couleur. Les dents du peigne sont chaudes : la note y bute à l'instant où on l'entend, fond contre la pointe, et son
// métal s'y rassemble en goutte (voir views/dropView.js). La goutte pend, s'étire, se détache, tombe dans l'auge de verre qui passe
// sous le cylindre, roule vers l'arrière et tombe dans la cuve. Les godets y puisent les billes qui joueront la suite ;
// une bille qui a joué, elle, revient en acier. Tout est une fonction de t. Module pur.
//
// Chaque bille garde l'abscisse de sa note : elles roulent côte à côte, du grave à l'aigu, sans jamais se croiser.
// Leur chemin est donc le même pour toutes, dans le plan (z, y) ; les longueurs sont relevées depuis l'axe du cylindre.

import { lowerBound } from '../core/util.js';

const G = 9.81;
export const MINT = {
  hop: [0.05, -0.12], // (m/s) son départ : elle ne fait que tomber
  form: 0.22, // (s) le temps que la note fonde et se rassemble sous la dent
  sag: 0.6, // en grossissant, elle pend de cette part de son rayon
  lip: 0.3, // rayon du nez de l'auge, qui la reçoit et la retourne vers l'arrière
  slope: 0.2, // (rad) pente de l'auge
  clear: 0.05, // jour entre les notes du cylindre et une bille dans l'auge
  grip: 0.5, // part de sa vitesse qu'elle garde après le nez
  bend: 0.11, // rayon du déflecteur, à l'arrière
  front: 0.375, // le rideau tombe à cette distance devant les chaînes
  wall: 0.007, // épaisseur du verre
  most: 0.028, // rayon d'une bille, au plus
};

/**
 * @param notes [{ time, x, track }] une par note, `step` : écart entre deux hauteurs, `relief` : saillie d'une note
 * @returns { radius, births, table, span, tray, guide }
 */
export function mintOf(tower, notes, step, relief, options = {}) {
  const o = { ...MINT, ...options };
  const { drum: d, zl, vat } = tower;
  const radius = Math.min(o.most, step * 0.44);
  // Deux voix à l'unisson, ou un trille trop serré, ne donnent qu'une bille : la première ouvre la voie.
  const last = new Map();
  const births = [];
  for (const n of [...notes].sort((a, b) => a.time - b.time)) {
    const key = n.x.toFixed(4);
    if (n.time - (last.get(key) ?? -Infinity) < o.form) continue; // (la dent n'a pas fini la précédente)
    last.set(key, n.time);
    births.push(n);
  }

  const R = d.r + relief + radius;
  const tip = [(d.r + 0.008) * Math.sin(d.read), (d.r + 0.008) * Math.cos(d.read)]; // la pointe d'une dent
  const out = Math.max(tip[0], d.r + 0.004); // elle pend hors du ventre du cylindre
  /** Son centre, tant que la dent la porte : elle grossit, puis s'allonge sous son poids. */
  const carried = (t) => {
    const u = Math.min(1, t / o.form);
    const late = Math.max(0, t - o.form * 0.55) / (o.form * 0.45);
    const size = radius * Math.cbrt(u * u * (3 - 2 * u));
    const swing = (o.hop[0] * o.form * 0.45 * late * late) / 2;
    return [out + radius * 0.35 + size * 0.7 + swing, tip[1] - size * 0.75 - o.sag * radius * late * late - ((-o.hop[1] * o.form * 0.45 - 0) * late * late) / 2];
  };
  const start = carried(o.form);
  const end = -Math.PI + o.slope;
  const reach = R + o.clear; // l'axe de la bille, au plus près du cylindre
  // Où couper la chute pour que l'auge passe juste sous le cylindre : la hauteur du nez est la seule inconnue.
  const nose = (drop) => {
    const v = [o.hop[0], o.hop[1] - G * drop];
    const from = [start[0] + v[0] * drop, start[1] + o.hop[1] * drop - (G * drop * drop) / 2];
    const heading = Math.atan2(v[1], v[0]);
    const arc = turn(from, heading, end, o.lip);
    const q = arc[arc.length - 1];
    const u = [Math.cos(end), Math.sin(end)];
    return { arc, q, u, v: Math.hypot(...v), gap: Math.min(...arc.map((p) => Math.hypot(...p)), Math.abs(q[0] * u[1] - q[1] * u[0])) };
  };
  let drop = 0.2;
  while (nose(drop).gap < reach && drop < 1.2) drop += 0.002;
  const { arc, q, u, v } = nose(drop);
  // Tout droit jusqu'au déflecteur, puis la chute.
  const far = zl + o.front - d.z; // abscisse du rideau, depuis l'axe
  const curve = turn([0, 0], end, -Math.PI / 2, o.bend);
  const bendZ = curve[curve.length - 1][0];
  const L = (far - bendZ - q[0]) / u[0];
  const w = [q[0] + u[0] * L, q[1] + u[1] * L];
  const guide = curve.map((p) => [p[0] + w[0], p[1] + w[1]]);
  const bottom = vat.top - 0.12 - d.y;

  // Horaire : position au 1/240 s.
  const table = [];
  const dt = 1 / 240;
  const held = Math.round(o.form / dt);
  for (let i = 0; i < held; i++) table.push(carried(i * dt));
  for (let t = 0; t < drop; t += dt) table.push([start[0] + o.hop[0] * t, start[1] + o.hop[1] * t - (G * t * t) / 2]);
  const road = [...arc, ...guide];
  const bent = lengthOf(arc);
  const total = lengthOf(road);
  let s = v * ((table.length - held) * dt - drop);
  let speed = v;
  const pull = (5 / 7) * G * Math.sin(o.slope);
  while (s < total) {
    table.push(along(road, s));
    if (s < bent) speed = v * (1 - (1 - o.grip) * (s / bent));
    else speed += pull * dt;
    s += speed * dt;
  }
  const foot = road[road.length - 1];
  for (let t = (s - total) / speed; ; t += dt) {
    const y = foot[1] - speed * t - (G * t * t) / 2;
    table.push([foot[0], y]);
    if (y < bottom) break;
  }
  const skin = radius + o.wall / 2 + 0.001;
  // (La goulotte est du côté extérieur du virage ; le déflecteur, de l'autre.)
  const tray = shift([...arc, w], skin);
  return { radius, form: held * dt, tip, step, foot: road[road.length - 1], births, table, dt, span: (table.length - 1) * dt, tray, guide: shift(guide, -skin), wall: o.wall, half: Math.min(d.half, Math.max(0, ...births.map((b) => Math.abs(b.x))) + radius + 0.02) };
}

/** Billes en route à l'instant t : emit(naissance, position, vitesse, âge) (tableaux réutilisés). */
export function mintBalls({ drum: d, mint: m }, t, emit) {
  const p = [0, 0, 0];
  const v = [0, 0, 0];
  for (let i = lowerBound(m.births, t - (m.longest ?? m.span), (b) => b.time); i < m.births.length && m.births[i].time <= t; i++) {
    const b = m.births[i];
    const u = t - b.time - m.hit;
    if (b.route && u > 0) {
      // Renvoyée par sa palette vers l'entonnoir de son instrument (voir sorter.js).
      if (u > b.route.span + 0.03) continue;
      p[0] = b.x + b.route.vx * u;
      p[1] = m.high + b.route.vy * u - (G * u * u) / 2;
      p[2] = d.z + m.foot[0] + b.route.vz * u;
      v[0] = b.route.vx;
      v[1] = b.route.vy - G * u;
      v[2] = b.route.vz;
      emit(b, p, v, t - b.time);
      continue;
    }
    if (t - b.time > m.span) continue;
    v[0] = 0;
    const k = Math.min(m.table.length - 1.001, (t - b.time) / m.dt);
    const j = Math.floor(k);
    const [a, c] = [m.table[j], m.table[j + 1]];
    p[0] = b.x;
    p[1] = d.y + a[1] + (c[1] - a[1]) * (k - j);
    p[2] = d.z + a[0] + (c[0] - a[0]) * (k - j);
    v[1] = (c[1] - a[1]) / m.dt;
    v[2] = (c[0] - a[0]) / m.dt;
    emit(b, p, v, t - b.time);
  }
}

/** Le plus de billes à la fois sur ce chemin. */
export function mintCrowd({ births, span: fall, longest: span = fall }) {
  let most = 0;
  for (let i = 0, j = 0; i < births.length; i++) {
    while (births[j].time < births[i].time - span) j++;
    most = Math.max(most, i - j + 1);
  }
  return most;
}

/** Arc de rayon r, du cap a au cap b. */
function turn(from, a, b, r) {
  const n = Math.max(4, Math.ceil(Math.abs(b - a) / 0.08));
  const step = (r * Math.abs(b - a)) / n;
  const out = [[...from]];
  for (let i = 0; i < n; i++) {
    const h = a + ((b - a) * (i + 0.5)) / n;
    const q = out[out.length - 1];
    out.push([q[0] + Math.cos(h) * step, q[1] + Math.sin(h) * step]);
  }
  return out;
}
const lengthOf = (pts) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
function along(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (s <= l || i === pts.length - 1) return [0, 1].map((k) => pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * (l ? Math.min(1, s / l) : 0));
    s -= l;
  }
  return pts[0];
}
/** La ligne décalée de `d` vers sa gauche. */
function shift(pts, d) {
  return pts.map((p, i) => {
    const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [p[0] - ((b[1] - a[1]) / l) * d, p[1] + ((b[0] - a[0]) / l) * d];
  });
}
