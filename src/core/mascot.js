// Le personnage d'un lieu : module pur. Un seul par scène ; on le cherche d'un plan à l'autre. Il n'est pas dans tous : une fois
// sur deux environ, jamais deux fois de suite à la même place, et toujours assis là où il ne cache rien. Il écoute : son regard
// va de choc en choc, un peu en avance ; un sursaut le fait bondir ; quand rien ne joue près de lui, il s'endort.

import { clamp, lerp, lowerBound, smoothstep } from './util.js';

export const MASCOT = {
  every: 2, // un plan sur tant, au plus
  span: 0.32, // (s) largeur du regard : il lisse les chocs voisins
  ahead: 0.12, // (s) il anticipe
  drowsy: [2.2, 5], // (s) sans rien entendre près de lui : il s'assoupit, puis dort
};

/**
 * @param takes [{ start, end, seats: [{ i, score }] }] par plan : les places à l'image (la meilleure note d'abord ou non)
 * @returns [{ start, end, seat }] : où il est, plan par plan
 */
export function planVisits(takes, options = {}, clash = () => false) {
  const o = { ...MASCOT, ...options };
  const visits = [];
  const used = new Map();
  let since = o.every; // (il est déjà là au lever du rideau, si une place s'y prête)
  for (const { start, end, seats } of takes) {
    since++;
    if (since < o.every || !seats.length) continue;
    // (`clash` : deux places si voisines qu'on n'en garde qu'une.)
    const open = seats.filter((s) => used.has(s.i) || ![...used.keys()].some((i) => clash(i, s.i)));
    if (!open.length) continue;
    const best = open.reduce((a, b) => (b.score - 0.5 * (used.get(b.i) ?? 0) > a.score - 0.5 * (used.get(a.i) ?? 0) ? b : a));
    visits.push({ start, end, seat: best.i });
    used.set(best.i, (used.get(best.i) ?? 0) + 1);
    since = 0;
  }
  return visits;
}

/** Ce qu'il regarde : les chocs voisins, d'autant plus qu'ils sont proches dans le temps. @returns { p, awake (0..1) } */
export function gazeAt(strikes, t, out = {}) {
  const at = t + MASCOT.ahead;
  let [w, x, y, z] = [0, 0, 0, 0];
  let near = Infinity;
  for (let i = lowerBound(strikes, at - 6, (s) => s.time); i < strikes.length && strikes[i].time < at + 2; i++) {
    const d = strikes[i].time - at;
    near = Math.min(near, d > 0 ? d * 3 : -d);
    // (Une queue longue : entre deux chocs éloignés, le regard glisse au lieu de sauter.)
    const g = Math.exp(-((d / MASCOT.span) ** 2)) + 1e-3 * Math.exp(-Math.abs(d) * 1.4);
    [w, x, y, z] = [w + g, x + g * strikes[i].p[0], y + g * strikes[i].p[1], z + g * strikes[i].p[2]];
  }
  out.awake = 1 - smoothstep(clamp((near - MASCOT.drowsy[0]) / (MASCOT.drowsy[1] - MASCOT.drowsy[0]), 0, 1));
  out.p = w > 1e-9 ? [x / w, y / w, z / w] : null;
  return out;
}

/** Un sursaut : { hop (0..1, hauteur du bond), wide (0..1, yeux écarquillés) } */
export function startleAt(frights, t, out = {}) {
  const f = frights.findLast((q) => q.time <= t - 0.06);
  const s = f ? t - f.time - 0.06 : 99;
  out.hop = s < 0.36 ? (f?.force ?? 0) * 4 * (s / 0.36) * (1 - s / 0.36) : 0;
  out.wide = s < 4 ? lerp(1, 0, smoothstep(clamp((s - 0.8) / 3, 0, 1))) * Math.min(1, s / 0.08) : 0;
  return out;
}
