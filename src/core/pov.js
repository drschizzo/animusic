// Caméra embarquée « À bord d'une bille » : module pur (sans Three.js).
//
// Elle suit la bille de la grande tournée (models/tour.js) de près, d'instrument en instrument, sans
// coupe. Tout est relevé d'avance sur le trajet : la caméra connaît la suite, et peut donc être
// douce sans jamais être en retard.
//   cap       : la direction générale du trajet, sur une fenêtre plus longue qu'un tour de tornade ;
//   distance  : au plus près sur les rails, un pas en arrière à la frappe pour voir l'instrument,
//               plus loin encore quand la bille passe à couvert (sous un plancher, dans une rampe) ;
//   plancher  : jamais sous le plateau ni sous l'estrade qu'elle survole.

import { tourTrack } from '../models/tour.js';

export const POV = {
  near: 0.6, // (m) derrière la bille…
  strike: 1.5, // … à la frappe…
  hidden: 1.7, // … et quand elle est à couvert
  over: 1.1, // (m) hauteur prise en faisant le tour d'un instrument
  early: 0.6, // (s) recul avant qu'elle disparaisse
  ahead: 0.5, // le regard porte devant elle
  window: 0.36, // (s) demi-fenêtre du cap
  turn: 0.7, // (s) lissage du cap
  steady: 0.24, // (s) lissage de la position
  gaze: 0.12, // … et de la visée
  fov: 58,
  clearance: 0.16, // (m) au-dessus des planchers
};

/** Lissage gaussien (trois passes de moyenne glissante) d'une suite de n points à k composantes. */
function smooth(data, n, k, half) {
  let src = Float32Array.from(data);
  if (half < 1) return src;
  let dst = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let c = 0; c < k; c++) {
      const at = (i) => src[Math.max(0, Math.min(n - 1, i)) * k + c];
      let sum = 0;
      for (let i = -half; i <= half; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        dst[i * k + c] = sum / (2 * half + 1);
        sum += at(i + half + 1) - at(i - half);
      }
    }
    [src, dst] = [dst, src];
  }
  return src;
}

/**
 * Prépare le voyage.
 * @returns { t0, t1, stops, at(t) } ou null s'il n'y a pas de tournée ; `at(t)` : pose de caméra
 *   (voir Stage.setCamera), ou null hors du voyage
 */
export function planPov(ensemble, options = {}) {
  const o = { ...POV, ...options };
  const ride = tourTrack(ensemble);
  if (!ride) return null;
  const { t0, rate, count: n, points, seen, stops } = ride;
  const t1 = t0 + (n - 1) / rate;
  const frames = (s) => Math.round((s * rate) / Math.sqrt(3));

  // À couvert (goulot d'une vasque, conduit, dessous d'une estrade), il n'y a rien à voir en suivant la
  // bille : la caméra passe par-dessus, de l'endroit où elle disparaît à celui où elle ressort.
  const route = Float32Array.from(points);
  const back = new Float32Array(n).fill(o.near);
  const early = Math.round(o.early * rate);
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    let j = i;
    while (j < n - 1 && !seen[j]) j++;
    const a = Math.max(0, i - 1);
    const span = (j - a) / rate;
    const rise = Math.min(0.35, 0.3 * span);
    for (let k = i; k < j; k++) {
      const f = (k - a) / (j - a);
      const u = f * f * (3 - 2 * f);
      for (let c = 0; c < 3; c++) route[k * 3 + c] = points[a * 3 + c] + (points[j * 3 + c] - points[a * 3 + c]) * u;
      route[k * 3 + 1] += rise * Math.sin(Math.PI * f);
    }
    // (Le recul commence avant : la caméra ne plonge pas dans la vasque.)
    if (span > 0.25) back.fill(o.hidden, Math.max(0, a - early), j + 1);
    i = j;
  }
  const path = smooth(route, n, 3, frames(o.steady));
  const eye = smooth(route, n, 3, frames(o.gaze));

  // Un pas en arrière à l'approche d'une frappe.
  for (const s of stops) {
    const c = (s.time - t0) * rate;
    for (let i = Math.max(0, Math.round(c - 0.35 * rate)); i < Math.min(n, c + 0.7 * rate); i++) back[i] = Math.max(back[i], o.strike);
  }
  const dist = smooth(back, n, 1, frames(0.4));

  // Cap : presque à plat, et gardé quand la bille n'avance plus (elle attend, elle tourne sur place).
  const w = Math.round(o.window * rate);
  // (On lisse l'angle, déroulé, et non le vecteur : celui-ci s'annulerait au milieu d'un demi-tour.)
  const raw = new Float32Array(n * 2);
  let yaw = null;
  let dip = 0;
  let first = 0;
  for (let i = 0; i < n; i++) {
    const [a, b] = [Math.max(0, i - w), Math.min(n - 1, i + w)];
    const d = [0, 1, 2].map((c) => path[b * 3 + c] - path[a * 3 + c]);
    const flat = Math.hypot(d[0], d[2]);
    if (flat > 0.12) {
      const q = Math.atan2(d[0], d[2]);
      if (yaw === null) first = i;
      yaw = yaw === null ? q : yaw + Math.atan2(Math.sin(q - yaw), Math.cos(q - yaw));
      dip = Math.max(-0.75, Math.min(0.3, (0.6 * d[1]) / flat));
    }
    raw[i * 2] = yaw ?? 0;
    raw[i * 2 + 1] = dip;
  }
  // À la frappe, elle vient du côté du public, de trois quarts : le circuit des billes est derrière
  // l'instrument, et on y serait collé. (La batterie et les cordes frottées se voient de partout.)
  const bends = [];
  for (const s of stops) {
    const inst = ensemble.instruments[s.instrument];
    if (!inst.footprint || inst.kind === 'drums' || inst.kind === 'bowed') continue;
    const c = Math.round((s.time - t0) * rate);
    bends.push([Math.max(0, c - Math.round(0.9 * rate)), Math.min(n - 1, c + Math.round(0.5 * rate)), inst.footprint.yaw + Math.PI]);
  }
  for (const [a, b, face] of bends) {
    const from = raw[a * 2];
    const near = (q, to) => to + Math.atan2(Math.sin(q - to), Math.cos(q - to));
    const q = [face - 0.6, face + 0.6].map((v) => near(v, from)).sort((u, v) => Math.abs(u - from) - Math.abs(v - from))[0];
    for (let i = a; i <= b; i++) raw.set([q, -0.45], i * 2);
    // La suite reprend par le plus court.
    if (b + 1 < n) {
      const shift = near(raw[b * 2 + 2], q) - raw[b * 2 + 2];
      for (let i = b + 1; i < n; i++) raw[i * 2] += shift;
    }
  }
  for (let i = 0; i < first; i++) raw.copyWithin(i * 2, first * 2, first * 2 + 2);
  const angles = smooth(raw, n, 2, frames(o.turn));
  const heading = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) heading.set([Math.sin(angles[i * 2]), angles[i * 2 + 1], Math.cos(angles[i * 2])], i * 3);

  // Pendant qu'elle fait le tour de l'instrument, elle passe par-dessus sa mécanique.
  const over = new Float32Array(n);
  for (const [a, b] of bends)
    for (let i = Math.max(1, a - rate); i < Math.min(n, b + rate); i++) over[i] = Math.min(1, (Math.abs(angles[i * 2] - angles[i * 2 - 2]) * rate) / 1.6) * o.over;
  const climb = smooth(over, n, 1, frames(0.3));

  const decks = ensemble.instruments
    .filter((i) => i.footprint)
    .map(({ footprint: g, riser = 0 }) => ({ x: g.center[0], z: g.center[1], c: Math.cos(g.yaw), s: Math.sin(g.yaw), w: g.halfW + 0.15, d: g.halfD + 0.15, y: riser }));
  const floorAt = (x, z) => decks.reduce((y, g) => (Math.abs(g.c * (x - g.x) - g.s * (z - g.z)) < g.w && Math.abs(g.s * (x - g.x) + g.c * (z - g.z)) < g.d ? Math.max(y, g.y) : y), 0) + o.clearance;

  // Position, relevée une fois pour toutes : le plancher y entre avant un dernier lissage.
  const cam = new Float32Array(n * 3);
  const h = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) h[c] = heading[i * 3 + c];
    const l = Math.hypot(...h) || 1;
    const D = dist[i];
    for (let c = 0; c < 3; c++) cam[i * 3 + c] = path[i * 3 + c] - (h[c] / l) * D;
    cam[i * 3 + 1] += 0.09 + 0.24 * D + climb[i];
    // La plus haute marche des instants voisins : la caméra monte avant l'estrade, pas dedans.
    cam[i * 3 + 1] = Math.max(cam[i * 3 + 1], floorAt(cam[i * 3], cam[i * 3 + 2]));
  }
  const height = new Float32Array(n);
  const reach = Math.round(0.35 * rate);
  for (let i = 0; i < n; i++) {
    const own = cam[i * 3 + 1];
    let top = floorAt(cam[i * 3], cam[i * 3 + 2]);
    for (let j = Math.max(0, i - reach); j <= Math.min(n - 1, i + reach); j += 3) top = Math.max(top, floorAt(cam[j * 3], cam[j * 3 + 2]));
    height[i] = Math.max(own, top);
  }
  const lifted = smooth(height, n, 1, frames(0.14));
  for (let i = 0; i < n; i++) cam[i * 3 + 1] = Math.max(lifted[i], floorAt(cam[i * 3], cam[i * 3 + 2]));

  const mix = (data, i, f, c) => data[i * 3 + c] + (data[i * 3 + 3 + c] - data[i * 3 + c]) * f;
  return {
    t0,
    t1,
    stops,
    at(t) {
      const u = (t - t0) * rate;
      if (!(u >= 0) || u >= n - 1) return null;
      const i = Math.floor(u);
      const f = u - i;
      const [position, ball, head] = [cam, eye, heading].map((data) => [0, 1, 2].map((c) => mix(data, i, f, c)));
      const l = Math.hypot(...head) || 1;
      const focus = Math.hypot(...ball.map((v, c) => v - position[c]));
      return { position, target: ball.map((v, c) => v + (head[c] / l) * o.ahead * (c === 1 ? 0.5 : 1)), focus, aperture: 0.35, fov: o.fov, featured: null };
    },
    /** Rang (0…) de l'instrument où se trouve la bille, ou vers lequel elle va, à l'instant t. */
    stopAt(t) {
      let k = 0;
      while (k < stops.length - 1 && t > stops[k].out) k++;
      return k;
    },
  };
}
