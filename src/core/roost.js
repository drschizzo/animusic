// La vie des perchoirs : module pur. Des êtres ailés posés sur la machine, qui s'envolent aux sursauts de la musique
// (stir.js), font un tour dans l'air libre et reviennent se poser. Tout est décidé d'avance pour le morceau entier : à un
// instant donné, chacun est quelque part, quel que soit le chemin par lequel on y arrive (saut, film image par image).

import { CAST } from './cast.js';
import { clamp, smoothstep } from './util.js';

const CALL = CAST.lead;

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
  cross: 0.3, // (m) entre deux qui se croisent en vol
  leave: [2.2, 3.6], // (s) vol de celui qui quitte un instrument près de jouer
  come: [3.4, 5], // (s) vol de celui qui arrive
  each: 4, // voulus à l'image dans un plan
  far: 9, // (m) d'où l'un d'eux peut venir s'y poser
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
 * @param cast la partition vue par eux (cast.js) : alors ils arrivent peu à peu, se posent sur ce qui se tait et le quittent avant sa note
 *   (`of`, sur un perchoir : le rang de son instrument)
 * @param scenes les plans du réalisateur : [{ start, end, seen: Map(perchoir → 0..1, sa place à l'image) }] ; quelques-uns viennent s'y poser
 * @returns [{ home, legs: [{ t0, t1, from, to, path, scared }] }] ; `from` = -1 : il arrive de loin
 */
export function planRoost(perches, count, frights, span, next, clear = () => true, options = {}, cast = null, scenes = []) {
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
  if (cast) held.sort((i, j) => (scenes[0]?.seen.get(j) ?? 0) - (scenes[0]?.seen.get(i) ?? 0));
  const all = held.map((home) => ({ home, legs: [], on: home, free: span[0] + 0.5, idle: span[0] + range(o.idle) * next() }));

  /** D'où l'on arrive : du côté le plus proche, plus haut, hors du cadre. */
  const offstage = (b) => {
    const side = Math.sign(b.at[0]) || 1;
    return { at: [b.at[0] + b.out[0] * 5 + side * (5 + 3 * next()), b.at[1] + 1.5 + 2.5 * next(), b.at[2] + b.out[1] * (2.5 + 2 * next())], out: [-side * 0.5, 0] };
  };
  /** Le perchoir `i` est-il pris à l'instant t ? (Celui qui a déjà choisi une autre place occupe encore la sienne jusqu'à son envol.) */
  const busy = (i, one, t) =>
    all.some((q) => {
      if (q === one) return false;
      if (q.on >= 0 && !far(i, q.on)) return true;
      return q.legs.some((l) => l.from >= 0 && l.t0 + 0.5 > t && !far(i, l.from));
    });
  /** Sur ce trajet, et juste après s'être posé, frôlerait-il un autre ? */
  const [mine, theirs] = [{}, {}];
  const meets = (one, leg) => {
    const me = { home: leg.from, legs: [leg] };
    for (const q of all) {
      if (q === one) continue;
      for (let t = leg.t0; t < leg.t1 + 1; t += 0.06) {
        roostAt(q, perches, t, theirs);
        if (theirs.gone) continue;
        roostAt(me, perches, t, mine);
        if (Math.hypot(mine.x - theirs.x, mine.y - theirs.y, mine.z - theirs.z) < o.cross) return true;
      }
    }
    return false;
  };
  /** Un trajet libre d'un perchoir à l'autre, ou null. */
  const route = (from, to, wide, most, one, t0, t1) => {
    const [a, b] = [perches[from] ?? offstage(perches[to]), perches[to]];
    for (let tries = 0; tries < most; tries++) {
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
      if (ok && !meets(one, { t0, t1, from, to, path })) return path;
    }
    return null;
  };
  const fly = (one, t0, wide, dur, scared) => {
    const t1 = t0 + dur;
    const free = perches.map((_, i) => i).filter((i) => i !== one.on && !busy(i, one, t1));
    const near = free.filter((i) => perches[i].rail === perches[one.on]?.rail);
    let [to, path] = [one.on, null];
    if (cast) {
      // Vers ce qui se tait ; mieux encore, vers ce qui va bientôt jouer. Pas trop loin.
      const t = t0 + dur;
      const worth = (i) => {
        const { of } = perches[i];
        const soon = of === undefined ? Infinity : cast.coming(of, t);
        const calm = of === undefined || cast.silent(of, t);
        const way = one.on < 0 ? 0 : Math.hypot(...perches[i].at.map((v, k) => v - perches[one.on].at[k]));
        const shown = scenes.find((q) => q.end > t + 0.5)?.seen.get(i) ?? 0;
        return (calm ? 1 : 0.18 + 0.5 * shown) * (1 + 4 * shown) * (soon > 3 && soon < 28 ? 3.5 : soon <= 3 ? 0.02 : 1) * (0.25 + next()) / (1 + way / 3.5);
      };
      const best = free.map((i) => [worth(i), i]).sort((a, b) => b[0] - a[0]).slice(0, 5);
      for (const [, i] of best) if ((path = route(one.on, i, wide, 4, one, t0, t1))) { to = i; break; }
      if (!path && one.on < 0) return;
    } else {
      to = near.length && next() < 0.8 ? near[Math.floor(next() * near.length)] : one.on;
      path = route(one.on, to, wide, 12, one, t0, t1);
    }
    if (!path) path = route((to = one.on), one.on, wide * 0.8, 12, one, t0, t1);
    if (!path) return;
    one.legs.push({ t0, t1, from: one.on, to, path, scared, wild: next() });
    one.on = one.legs.at(-1).to;
    one.free = t1 + o.rest;
  };
  /** Qu'il y ait quelqu'un à l'image : ceux qui n'y sont pas viennent s'y poser au début du plan, ou juste avant. */
  const stage = (t, k) => {
    const [scene, before] = [scenes[k], scenes[k - 1]];
    const due = (i) => cast.coming(perches[i].of, scene.start) - 2; // (pas sur ce qui sonne tout de suite)
    const there = all.filter((one) => scene.seen.has(one.on));
    const places = [...scene.seen].filter(([i]) => perches[i].of === undefined || due(i) > 0).map(([i, w]) => {
      // (De préférence à côté de quelqu'un : ils se tiennent compagnie.)
      const beside = there.some((q) => { const d = Math.hypot(...perches[i].at.map((v, j) => v - perches[q.on].at[j])); return d > o.apart && d < 1.3; });
      return [w * (0.5 + next()) * (beside ? 2.4 : 1), i];
    }).sort((a, b) => b[0] - a[0]);
    let missing = o.each - there.length;
    for (const [, i] of places) {
      if (missing <= 0) break;
      if (busy(i, null, t)) continue;
      const way = (one) => Math.hypot(...perches[i].at.map((v, j) => v - perches[one.on].at[j]));
      const one = all.filter((q) => q.on >= 0 && q.free <= t && !scene.seen.has(q.on) && !before?.seen.has(q.on) && way(q) < o.far).sort((a, b) => way(a) - way(b))[0];
      if (!one) continue;
      const dur = clamp(way(one) / 2.3, 1.5, 3.6);
      const t0 = Math.max(t, scene.start - dur + 1.6 * next() - 0.3);
      const path = route(one.on, i, 0.9, 6, one, t0, t0 + dur);
      if (!path) continue;
      one.legs.push({ t0, t1: t0 + dur, from: one.on, to: i, path, scared: false, wild: next() });
      one.on = i;
      one.free = t0 + dur + o.rest;
      there.push(one);
      missing--;
    }
  };
  // Dans l'ordre du temps : un perchoir quitté est libre pour le suivant.
  const calls = frights.flatMap((f) => all.map((one) => ({ t: f.time + range(o.startle) * (1.3 - 0.5 * f.force), one, f })));
  const end = span[1];
  const idles = [];
  if (cast)
    all.forEach((one, i) => {
      // Les premiers sont là ; les autres arrivent un à un, à mesure que l'orchestre se remplit.
      const t = cast.arrival((i + 1) / all.length);
      if (t > span[0]) [one.home, one.on, one.free] = [-1, -1, Infinity], calls.push({ t: t + next() * 1.5, one, f: null, come: true });
      for (const e of cast.entrances) calls.push({ t: e.time - CALL - 0.45 * next(), one, f: null, of: e.k });
    });
  if (cast) scenes.forEach((q, k) => calls.push({ t: q.start - 3.8, k }));
  for (const one of all) for (let t = one.idle; t < end; t += range(o.idle)) idles.push({ t, one, f: null });
  for (const { t, one, f, come, of, k } of [...calls, ...idles].sort((a, b) => a.t - b.t)) {
    if (cast && t > cast.last - 6) continue; // (la fin s'écoute)
    if (k !== undefined) {
      stage(t, k);
      continue;
    }
    if (come) {
      one.free = t;
      fly(one, t, 1, range(o.come), false);
      if (one.on < 0) [one.free, one.home, one.on] = [t, -1, -1];
      continue;
    }
    if (one.on < 0) continue;
    if (of !== undefined) {
      // L'instrument où il se repose va jouer.
      if (perches[one.on].of === of && t >= one.free - o.rest) fly(one, t, 0.9, range(o.leave), true);
      continue;
    }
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
    out.gone = perch < 0; // (pas encore arrivé)
    if (out.gone) return Object.assign(out, { x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, air: 0, perch, since: Infinity, until: Infinity, scared: false, leg: null });
    [out.x, out.y, out.z] = perches[perch].at;
    out.vx = out.vy = out.vz = out.air = 0;
    return Object.assign(out, { perch, since: Infinity, until: leg ? leg.t1 - t : -Infinity, scared: false, leg: null });
  }
  out.gone = false;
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
  return Object.assign(out, { perch: out.until < 0.3 || leg.from < 0 ? leg.to : leg.from, scared: leg.scared, leg });
}
