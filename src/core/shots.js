// Plans qui collent au geste (style « billes » surtout), module pur :
//  - gros plan : au téléobjectif, là où les billes frappent ; l'opérateur suit la mélodie ;
//  - voyage : une bille suivie d'un bout à l'autre, du mortier d'un instrument à la vasque d'un
//    autre, ou tout le long d'une voie aérienne, la caméra roulant à côté d'elle.

import { lowerBound } from './util.js';

const NEAR = 1.15; // (m) demi-hauteur de champ autour d'une bille suivie : elle reste grosse à l'image

const mix = (a, b, f) => a.map((v, k) => v + (b[k] - v) * f);
const ease = (x) => ((x = Math.min(1, Math.max(0, x))), x * x * (3 - 2 * x));

/** Frappes d'un instrument, en coordonnées de la scène : [{ time, p }], dans l'ordre. */
export function strikesOf(ensemble, k) {
  const ins = ensemble.instruments[k];
  const m = ins.model;
  if (ins.kind === 'balls') return m.impacts.map((i) => ({ time: i.time, p: [...i.position] }));
  const out = [];
  for (const b of ensemble.passes?.batteries ?? []) {
    if (b.receiver !== k) continue;
    for (const i of b.launchers) for (const s of ensemble.passes.cannons[i].shots ?? []) if (s.station?.hit) out.push({ time: s.time, p: [...s.station.hit] });
  }
  if (!out.length) {
    const o = m.origin;
    const [c, s] = [Math.cos(m.yaw ?? 0), Math.sin(m.yaw ?? 0)];
    for (const q of m.row?.shots ?? m.shots ?? []) {
      if (!q.station?.hit) continue;
      const [x, y, z] = q.station.hit;
      out.push({ time: q.time, p: o ? [o[0] + c * x + s * z, y + (ins.riser ?? 0), o[2] - s * x + c * z] : [x, y + (ins.riser ?? 0), z] });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Là où ça joue à l'instant t : moyenne des frappes voisines, un peu en avance (l'opérateur anticipe). */
export function strikeAim(strikes, t, fallback) {
  const at = t + 0.2;
  let w = 1e-3;
  const p = fallback.map((v) => v * w);
  for (let i = lowerBound(strikes, at - 1.8, (s) => s.time); i < strikes.length && strikes[i].time < at + 1.8; i++) {
    const g = Math.exp(-(((strikes[i].time - at) / 0.7) ** 2));
    for (let k = 0; k < 3; k++) p[k] += strikes[i].p[k] * g;
    w += g;
  }
  return p.map((v) => v / w);
}

/** Point moyen et étendue (m) des frappes de [a, b) ; null s'il y en a trop peu pour un gros plan. */
export function strikeSpot(strikes, a, b) {
  const list = strikes.slice(lowerBound(strikes, a, (s) => s.time), lowerBound(strikes, b, (s) => s.time));
  // Dès l'ouverture du plan, et sans trou : un gros plan sur un clavier muet ne montre rien.
  if (list.length < 4 || list[0].time > a + 0.7) return null;
  for (let i = 1; i <= list.length; i++) if ((list[i]?.time ?? b) - list[i - 1].time > 1.3) return null;
  const center = [0, 1, 2].map((k) => list.reduce((s, q) => s + q.p[k], 0) / list.length);
  const spread = Math.sqrt(list.reduce((s, q) => s + (q.p[0] - center[0]) ** 2 + (q.p[2] - center[2]) ** 2, 0) / list.length);
  return { center, spread };
}

/**
 * Tuyaux de l'instrument lui-même (arrivées et départs des billes de ses stations) : points dans la
 * scène. Ils tiennent l'instrument, mais un gros plan pris à travers eux ne montre qu'un tube.
 */
export function plumbingOf(ensemble, k) {
  const ins = ensemble.instruments[k];
  const m = ins.model;
  const o = m.origin;
  const [c, s] = [Math.cos(m.yaw ?? 0), Math.sin(m.yaw ?? 0)];
  const out = [];
  const seen = new Set();
  for (const q of m.shots ?? m.row?.shots ?? []) {
    if (!q.station || seen.has(q.station)) continue;
    seen.add(q.station);
    for (const path of [q.station.feed, q.station.drain]) {
      if (!path?.pointAt || !path.length) continue;
      for (let u = 0; u <= path.length; u += 0.12) {
        const [x, y, z] = path.pointAt(u);
        out.push(o ? [o[0] + c * x + s * z, y + (ins.riser ?? 0), o[2] - s * x + c * z] : [x, y + (ins.riser ?? 0), z]);
      }
    }
  }
  return out;
}

/** Part du champ (demi-hauteur `field` au niveau de `q`) masquée par ces points, vue de `p`. */
export function veil(points, p, q, field) {
  const d = q.map((v, k) => v - p[k]);
  const L = Math.hypot(...d);
  let sum = 0;
  for (const x of points) {
    const r = x.map((v, k) => v - p[k]);
    const z = (r[0] * d[0] + r[1] * d[1] + r[2] * d[2]) / L;
    if (z < 0.3 || z > L - 0.35) continue;
    const off = Math.hypot(r[0] - (d[0] * z) / L, r[1] - (d[1] * z) / L, r[2] - (d[2] * z) / L) * (L / z); // ramené au plan du sujet
    if (off < field) sum += (1 - off / field) * (L / z);
  }
  return sum;
}

/** Trajet d'une bille : points et instants (relatifs), et sa position lissée comme la suit un opérateur. */
function travel(points, clock) {
  const at = (u) => {
    const i = Math.min(points.length - 1, Math.max(1, lowerBound(clock, u)));
    const d = clock[i] - clock[i - 1] || 1;
    return mix(points[i - 1], points[i], Math.min(1, Math.max(0, (u - clock[i - 1]) / d)));
  };
  return (u) => {
    const p = [0, 0, 0];
    for (let k = -3; k <= 3; k++) at(u + k * 0.07).forEach((v, q) => (p[q] += v / 7));
    return p;
  };
}

/** Pose d'un voyage à l'instant t. */
export function journeyPose(j, t) {
  const u = Math.min(j.span, Math.max(0, t - j.t0));
  const position = mix(j.a, j.b, ease(u / j.span));
  const target = j.at(u);
  // Le zoom suit (un peu plus large quand elle monte haut, devant le mur nu) : la bille garde à peu près sa taille, qu'elle vienne vers nous ou s'éloigne.
  const d = Math.hypot(...target.map((v, k) => v - position[k]));
  return { position, target, aperture: 0.6, fov: Math.min(j.fov, Math.max(13, (Math.atan((NEAR + 0.2 * Math.max(0, target[1] - 2.4)) / d) * 360) / Math.PI)) };
}

/**
 * Voyages possibles sur la machine m (échange ou faisceau de voies) : le même mouvement de caméra
 * convient à toutes ses billes, seul l'instant change.
 * @param free (position) → vrai si la caméra peut s'y tenir ; sees (position, cible) → vue dégagée
 * @returns { journey (sans t0), times } ; `times` : départs des billes ; ou null
 */
export function planJourney(m, { free, sees, random }) {
  const sides = random() < 0.5 ? [1, -1] : [-1, 1];
  const works = (j) => {
    let hidden = 0;
    for (let i = 0; i <= 10; i++) {
      const pose = journeyPose(j, (j.span * i) / 10);
      if (!free(pose.position)) return false;
      // Une bille qui passe un instant derrière quelque chose reste suivie, pas plus.
      if (!sees(pose.position, pose.target) && ++hidden > 1) return false;
    }
    return true;
  };
  if (m.exchange) {
    const x = m.exchange;
    let c = 0;
    const clock = x.times.map((d) => (c += d));
    const span = clock[x.fly] + 0.9; // jusqu'aux premiers tours dans la vasque
    if (span > 6.5) return null;
    const at = travel(x.points, clock);
    const [p, q] = [x.points[0], x.points[x.fly]];
    const D = Math.hypot(q[0] - p[0], q[2] - p[2]);
    const d = [(q[0] - p[0]) / D, (q[2] - p[2]) / D];
    for (const back of [0.35, 0.5, 0.25, 0.7])
      for (const y of [1.5, 2.6, 3.6, 4.8])
        for (const side of sides)
          for (const along of [0.15, 0.35, 0.55, 0]) {
            const w = Math.max(3.2, D * back) * side;
            const a = [p[0] + d[0] * D * along - d[1] * w, y, p[2] + d[1] * D * along + d[0] * w];
            // La caméra accompagne un peu : elle glisse d'un sixième du trajet.
            const j = { t0: 0, span, a, b: [a[0] + (d[0] * D) / 6, y, a[2] + (d[1] * D) / 6], at, fov: 38 };
            if (works(j)) return { journey: j, times: x.balls.map((b) => b.fire) };
          }
    return null;
  }
  for (const { f, times } of m.rides ?? []) {
    let c = 0;
    const points = f.world.slice(f.lift);
    const clock = points.map((_, i) => (i ? (c += f.times[f.lift + i]) : 0));
    if (c < 1.4 || c > 5.5) continue;
    const at = travel(points, clock);
    const [p, q] = [points[0], points[points.length - 1]];
    for (const w of [1.9, 2.5, 3.2, 4])
      for (const y of [0.7, 1.2, 1.8, 2.6])
        for (const side of sides) {
          const off = (r, k) => [r[0] + f.across[0] * w * side + f.dir[0] * k, y, r[2] + f.across[2] * w * side + f.dir[2] * k];
          // Devant la bille au départ, à sa hauteur à l'arrivée : elle vient vers nous puis nous dépasse.
          const j = { t0: 0, span: c, a: off(p, 0.9), b: off(q, -0.5), at, fov: 42 };
          if (works(j)) return { journey: j, times: [...times].sort((x, y) => x - y) };
        }
  }
  return null;
}
