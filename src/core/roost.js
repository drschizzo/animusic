// La vie des perchoirs : module pur. Des êtres ailés posés sur la machine, qui s'envolent aux sursauts de la musique
// (stir.js), font un tour dans l'air libre et reviennent se poser. Tout est décidé d'avance pour le morceau entier : à un
// instant donné, chacun est quelque part, quel que soit le chemin par lequel on y arrive (saut, film image par image).

import { clamp, smoothstep } from './util.js';

export const ROOST = {
  startle: [0.02, 0.42], // (s) entre l'accent et l'envol : l'un entraîne l'autre
  bold: 0.14, // part de ceux que rien n'effraie, cette fois-là
  tour: [2.6, 5.4], // (s) durée d'une fuite
  idle: [9, 26], // (s) entre deux envols sans raison
  hop: [1.3, 2.4], // (s) durée de ces petits vols
  rest: 1.2, // (s) posé au moins, entre deux vols
  out: [0.7, 1.5], // (m) jusqu'où il s'écarte de la machine
  up: [0.35, 1.5], // (m) … et monte
  body: 0.2, // (m) place qu'il lui faut autour de lui
  apart: 0.42, // (m) entre deux voisins
};

const bezier = (p, u, out) => {
  const v = 1 - u;
  const [a, b, c, d] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
  for (let k = 0; k < 3; k++) out[k] = a * p[0][k] + b * p[1][k] + c * p[2][k] + d * p[3][k];
  return out;
};

/**
 * @param perches [{ at: [x, y, z], out: [x, z] (unitaire, vers le vide), rail }] ; @param count combien d'êtres
 * @param frights [{ time, force }] ; @param span [début, fin] (s) ; @param next tirage 0..1 ; @param clear (x, y, z, r) → libre ?
 * @returns [{ home, legs: [{ t0, t1, from, to, path, scared }] }]
 */
export function planRoost(perches, count, frights, span, next, clear = () => true, options = {}) {
  const o = { ...ROOST, ...options };
  const range = ([a, b]) => a + (b - a) * next();
  // Tour à tour sur chaque ligne de perchoirs : aucun étage n'est désert.
  const lines = new Map();
  for (const i of perches.map((p, i) => [next(), i]).sort((a, b) => a[0] - b[0]).map((q) => q[1])) lines.set(perches[i].rail, [...(lines.get(perches[i].rail) ?? []), i]);
  const shuffled = [];
  for (let k = 0; shuffled.length < perches.length; k++) for (const l of lines.values()) if (k < l.length) shuffled.push(l[k]);
  const far = (i, j) => Math.hypot(...perches[i].at.map((v, k) => v - perches[j].at[k])) >= o.apart;
  const held = [];
  for (const i of shuffled) if (held.length < count && held.every((j) => far(i, j))) held.push(i);
  const all = held.map((home) => ({ home, legs: [], on: home, free: span[0] + 0.5, idle: span[0] + range(o.idle) * next() }));

  /** Un trajet libre d'un perchoir à l'autre, ou null. */
  const route = (from, to, wide) => {
    const [a, b] = [perches[from], perches[to]];
    for (let tries = 0; tries < 12; tries++) {
      const [out, up] = [range(o.out) * wide, range(o.up) * wide];
      const side = (next() - 0.5) * 1.6 * wide;
      const bend = (p, k, rise, s) => [p.at[0] + p.out[0] * out * k + p.out[1] * s, p.at[1] + rise, p.at[2] + p.out[1] * out * k - p.out[0] * s];
      // (D'abord dehors, puis en l'air : ce qui joue surplombe souvent le bord. Tantôt il monte tôt, tantôt il plonge de haut.)
      const early = next() < 0.35 ? 0.9 : 0.25 * next();
      const path = [a.at, bend(a, 1.5 + 0.7 * next(), up * early, side), bend(b, 1.3 + 0.6 * next(), up * 1.7, side * (next() - 0.5)), b.at];
      const p = [0, 0, 0];
      let ok = true;
      for (let u = 0.02; ok && u < 1; u += 0.025) {
        bezier(path, u, p);
        // (Tout près du perchoir, il est contre ce qui le porte.)
        const close = Math.min(Math.hypot(p[0] - a.at[0], p[1] - a.at[1], p[2] - a.at[2]), Math.hypot(p[0] - b.at[0], p[1] - b.at[1], p[2] - b.at[2]));
        ok = close < o.body + 0.12 || clear(...p, o.body);
      }
      if (ok) return path;
    }
    return null;
  };
  const fly = (one, t0, wide, dur, scared) => {
    const taken = all.filter((q) => q !== one).map((q) => q.on);
    const near = perches.map((_, i) => i).filter((i) => i !== one.on && perches[i].rail === perches[one.on].rail && taken.every((j) => far(i, j)));
    const to = near.length && next() < 0.8 ? near[Math.floor(next() * near.length)] : one.on;
    const path = route(one.on, to, wide) ?? route(one.on, one.on, wide * 0.8);
    if (!path) return;
    const t1 = t0 + dur;
    one.legs.push({ t0, t1, from: one.on, to: path[3] === perches[to].at ? to : one.on, path, scared, wild: next() });
    one.on = one.legs.at(-1).to;
    one.free = t1 + o.rest;
  };
  // Dans l'ordre du temps : un perchoir quitté est libre pour le suivant.
  const calls = frights.flatMap((f) => all.map((one) => ({ t: f.time + range(o.startle) * (1.3 - 0.5 * f.force), one, f })));
  const end = span[1];
  const idles = [];
  for (const one of all) for (let t = one.idle; t < end; t += range(o.idle)) idles.push({ t, one, f: null });
  for (const { t, one, f } of [...calls, ...idles].sort((a, b) => a.t - b.t)) {
    if (t < one.free) continue;
    if (!f && frights.some((q) => q.time > t - 0.5 && q.time < t + 4)) continue; // (rien ne vole juste avant un accent : l'envol se verrait moins)
    if (f && next() < o.bold) continue;
    if (f) fly(one, t, 1, range(o.tour), true);
    else fly(one, t, 0.75, range(o.hop), false);
  }
  return all.map(({ home, legs }) => ({ home, legs }));
}

/**
 * Où en est l'un d'eux à l'instant t.
 * @returns out { x, y, z, vx, vy, vz (m/s), air (0..1 : posé, en vol), since, until (s, depuis l'envol ; avant de se poser), perch, scared }
 */
export function roostAt(one, perches, t, out = {}) {
  let k = -1;
  for (let i = 0; i < one.legs.length && one.legs[i].t0 <= t; i++) k = i;
  const leg = one.legs[k];
  const next = one.legs[k + 1];
  out.ahead = next ? next.t0 - t : Infinity;
  if (!leg || t >= leg.t1) {
    const perch = leg ? leg.to : one.home;
    [out.x, out.y, out.z] = perches[perch].at;
    out.vx = out.vy = out.vz = out.air = 0;
    return Object.assign(out, { perch, since: Infinity, until: leg ? leg.t1 - t : -Infinity, scared: false, leg: null });
  }
  const p = (out._p ??= [0, 0, 0]);
  const q = (out._q ??= [0, 0, 0]);
  // Il part vite et se pose en freinant.
  const way = (s) => {
    const u = clamp((s - leg.t0) / (leg.t1 - leg.t0), 0, 1);
    return 1 - (1 - u) ** 1.7 * (1 + 0.7 * u);
  };
  bezier(leg.path, way(t), p);
  const h = 0.02;
  bezier(leg.path, way(t + h), q);
  [out.x, out.y, out.z] = p;
  [out.vx, out.vy, out.vz] = [(q[0] - p[0]) / h, (q[1] - p[1]) / h, (q[2] - p[2]) / h];
  out.since = t - leg.t0;
  out.until = leg.t1 - t;
  out.air = smoothstep(clamp(out.since / 0.16, 0, 1)) * smoothstep(clamp(out.until / 0.2, 0, 1));
  return Object.assign(out, { perch: out.until < 0.3 ? leg.to : leg.from, scared: leg.scared, leg });
}
