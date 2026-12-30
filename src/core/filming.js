// L'équipe de tournage volante : module pur. Pour chaque plan du réalisateur, deux ou trois drones reçoivent une place dans le
// cadre, vers les bords, d'où ils ne cachent rien de l'instrument filmé (vérifié depuis la caméra, tout au long du plan). Ils y
// arrivent en vol ; ceux qu'un nouveau plan mettrait dans le chemin s'écartent avant. Rien n'est simulé : tout se lit à un instant.

import { clamp, lerp, smoothstep } from './util.js';

export const FILMING = {
  aspect: 16 / 9,
  each: 2, // drones voulus dans un plan…
  wide: 4, // … et dans un plan large
  from: 13, // (m) recul à partir duquel un plan est large
  body: 0.5, // (m) air libre autour d'un poste…
  route: 0.38, // … et en route
  apart: 1.25, // (m) entre deux drones
  lens: 1.9, // (m) jamais plus près de la caméra
  pace: 2.1, // (m/s) allure habituelle
  rush: 4.6, // (m/s) au plus
  fall: 0.95, // (m) au-dessus d'un instrument, là où tombent ses billes
  late: 1.9, // (s) retard admis sur le début du plan
};

const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export const LEVEL = Math.PI * 0.49; // la caméra ne passe pas sous son sujet (stage/scene.js : bras de l'opérateur)

/** La pose telle qu'elle est à l'écran : une contre-plongée est redressée à hauteur du sujet, sauf si le plan y tient (`below`). */
export function levelled(pose) {
  if (pose.below) return pose;
  const d = pose.position.map((v, k) => v - pose.target[k]);
  const r = Math.hypot(...d) || 1;
  if (d[1] >= r * Math.cos(LEVEL)) return pose;
  const k = (r * Math.sin(LEVEL)) / (Math.hypot(d[0], d[2]) || 1);
  return { ...pose, position: [pose.target[0] + d[0] * k, pose.target[1] + r * Math.cos(LEVEL), pose.target[2] + d[2] * k] };
}

/** Repère d'une caméra : `project(p)` → [x, y, recul], le cadre allant de -1 à 1. */
export function framing(pose, aspect) {
  const v = [pose.position, pose.target].map((q) => (Array.isArray(q) ? q : [q.x, q.y, q.z]));
  const f = v[1].map((q, k) => q - v[0][k]);
  const l = Math.hypot(...f) || 1;
  f.forEach((q, k) => (f[k] = q / l));
  const w = Math.hypot(f[0], f[2]) || 1;
  const right = [-f[2] / w, 0, f[0] / w];
  const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  const th = Math.tan(((pose.fov ?? 40) * Math.PI) / 360);
  const tw = th * aspect;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return {
    eye: v[0],
    reach: pose.focus ?? l,
    featured: pose.featured ?? [],
    project(p) {
      const q = [p[0] - v[0][0], p[1] - v[0][1], p[2] - v[0][2]];
      const z = dot(q, f);
      return [dot(q, right) / (z * tw), dot(q, up) / (z * th), z];
    },
    point: (x, y, z) => v[0].map((o, k) => o + f[k] * z + right[k] * x * z * tw + up[k] * y * z * th),
  };
}

/** Vu de là, ce point est-il devant un des sujets ? (`face` : [x0, y0, x1, y1, z] ; sinon une boule autour de `center`.) */
export function covers(cam, p, subjects, half = 0.3, watched = cam.featured) {
  const [x, y, z] = cam.project(p);
  if (z <= 0 || Math.abs(x) > 1.1 || Math.abs(y) > 1.1) return false;
  return watched.some((k) => {
    const s = subjects[k];
    if (!s) return false;
    const d = p.map((v, i) => v - cam.eye[i]);
    if (s.face) {
      const [x0, y0, x1, y1, depth] = s.face;
      const n = (depth - cam.eye[2]) / d[2];
      if (!(n > 1)) return false;
      const m = half * n;
      const [hx, hy] = [cam.eye[0] + d[0] * n, cam.eye[1] + d[1] * n];
      return hx > x0 - m && hx < x1 + m && hy > y0 + 0.15 - m * 0.4 && hy < y1 + FILMING.fall + m * 0.4;
    }
    const c = [s.center.x, s.center.y, s.center.z].map((v, i) => v - cam.eye[i]);
    const n = (c[0] * d[0] + c[1] * d[1] + c[2] * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    return n > 1 && Math.hypot(...c.map((v, i) => v - d[i] * n)) < (s.size ?? 2.4) * 0.62 + half * n;
  });
}

/** Où est ce drone à l'instant t ? (Départ et arrivée en douceur, un écart au milieu pour contourner.) */
export function crewAt({ home, moves }, t, out = [0, 0, 0]) {
  let k = moves.length - 1;
  while (k >= 0 && moves[k].t > t) k--;
  if (k < 0) {
    for (let i = 0; i < 3; i++) out[i] = home[i];
    return out;
  }
  return routeAt(moves[k], (t - moves[k].t) / moves[k].dur, out);
}

function routeAt({ from, to, bulge }, x, out) {
  const s = smoothstep(x);
  const b = 4 * s * (1 - s);
  for (let i = 0; i < 3; i++) out[i] = lerp(from[i], to[i], s) + bulge[i] * b;
  return out;
}

/**
 * @param o { shots: [{ start, end }], see(t) → pose, plays(t0, t1) → rangs des instruments qui jouent, always : rangs des sujets de tous les plans, subjects (stage.spots), clear(x, y, z, r), count, next() : hasard }
 * @returns [{ home, moves: [{ t, dur, from, to, bulge }] }]
 */
export function planFilming({ shots, see, subjects, clear, count, next, plays = () => [], always = [], ...options }) {
  const o = { ...FILMING, ...options };
  const range = (a, b) => a + (b - a) * next();
  const seen = new Map();
  const camera = (t) => {
    const key = Math.round(t * 4);
    if (!seen.has(key)) seen.set(key, framing(see(key / 4), o.aspect));
    return seen.get(key);
  };
  const takes = shots.filter((s) => s.end - s.start > 0.8).map(({ start, end }) => {
    const cams = [0.08, 0.35, 0.65, 0.95].map((x) => camera(lerp(start, end, x)));
    const wide = cams[1].reach > o.from;
    // (Plan serré : son sujet. Plan large : tout ce qui y joue.)
    return { start, end, cams, wide, watched: [...new Set([...cams.flatMap((c) => c.featured), ...always, ...(wide ? plays(start, end) : [])])] };
  });
  /** Ne gêne pas ce plan : ni contre l'objectif, ni devant l'instrument. */
  const fine = (p, take) => !take || take.cams.every((c) => far(p, c.eye) > o.lens && !covers(c, p, subjects, 0.3, take.watched));

  // Les places de chaque plan.
  for (const take of takes) {
    const mid = take.cams[1];
    const { wide } = take;
    const found = [];
    for (let k = 0; k < 1100 && found.length < 40; k++) {
      const x = (next() < 0.5 ? -1 : 1) * range(0.1, 0.92);
      const p = mid.point(x, range(-0.84, 0.88), clamp(mid.reach * (wide ? range(0.35, 0.7) : range(0.5, 0.97)), 2.4, 13));
      if (!clear(...p, o.body) || !fine(p, take)) continue;
      const kept = take.cams.filter((c) => {
        const [u, v, z] = c.project(p);
        return z > 0 && Math.abs(u) < 0.96 && Math.abs(v) < 0.92;
      }).length;
      if (kept < 3) continue;
      const [, y, z] = mid.project(p);
      found.push({ p, score: kept * 0.3 + 0.2 * y - (0.09 * z) / Math.max(0.6, mid.reach / 8) + range(0, 0.25) });
    }
    take.places = [];
    for (const { p } of found.sort((a, b) => b.score - a.score)) if (take.places.length < (wide ? o.wide : o.each) && take.places.every((q) => far(p, q) > o.apart * 1.3)) take.places.push(p);
  }

  // Au lever du rideau, chacun est à la place d'un des premiers plans.
  const pool = takes.flatMap((take) => take.places);
  const crew = [];
  for (const p of pool) if (crew.length < count && crew.every((c) => far(c.home, p) > o.apart)) crew.push({ home: p, at: p, free: -Infinity, moves: [] });

  const [a, b] = [[0, 0, 0], [0, 0, 0]];
  /** Un trajet sans rien toucher, sans croiser personne ni passer devant ce que l'on filme. */
  const route = (one, to, t, dur) => {
    for (const w of [0, 0.7, 1.5, 2.6]) {
      const eye = camera(t).eye;
      const side = Math.hypot(eye[0] - to[0], eye[2] - to[2]) || 1;
      const move = { t, dur, from: one.at, to, bulge: [((eye[0] - to[0]) / side) * w, w * 0.25, ((eye[2] - to[2]) / side) * w] };
      let good = true;
      const n = Math.max(10, Math.ceil(far(one.at, to) / 0.35));
      for (let i = 0; good && i <= n; i++) {
        const s = t + (i / n) * dur;
        routeAt(move, i / n, a);
        const c = camera(s);
        good = clear(...a, o.route) && far(a, c.eye) > o.lens * 0.8 && !covers(c, a, subjects, 0.15, [...c.featured, ...always]) && crew.every((q) => q === one || far(a, crewAt(q, s, b)) > o.apart * 0.75);
      }
      if (good) return move;
    }
    return null;
  };
  const go = (one, move) => {
    one.moves.push(move);
    one.at = move.to;
    one.free = move.t + move.dur;
  };
  /** Le trajet qui l'amène là vers `due`, s'il en a le temps. */
  const reach = (one, to, due, from) => {
    const gap = far(one.at, to);
    if (gap < 0.3) return null;
    const dur = Math.max(1.3, gap / o.pace);
    const t = Math.max(one.free, from, due - dur);
    const quick = Math.max(1.2, Math.min(dur, due + o.late - t));
    return (gap / quick) * 1.5 > o.rush || t + quick > due + o.late + 0.2 ? null : route(one, to, t, quick);
  };

  let busy = new Set();
  takes.forEach((take, k) => {
    const before = takes[k - 1];
    const taken = new Set();
    for (const place of take.places) {
      // Déjà quelqu'un tout près ? Il fait l'affaire.
      const there = crew.find((one) => far(one.at, place) < o.apart && fine(one.at, take));
      if (there) {
        taken.add(there);
        continue;
      }
      if (!before) continue;
      for (const one of [...crew].filter((q) => !taken.has(q)).sort((p, q) => far(p.at, place) + (busy.has(p) ? 6 : 0) - far(q.at, place) - (busy.has(q) ? 6 : 0))) {
        // (Celui qui est à l'image y reste jusqu'à la fin du plan.)
        const move = reach(one, place, take.start + 0.9, busy.has(one) ? before.end - 0.6 : before.start);
        if (!move) continue;
        go(one, move);
        taken.add(one);
        break;
      }
    }
    // Ceux qui gêneraient s'écartent.
    if (before)
      for (const one of crew)
        if (!taken.has(one) && !fine(one.at, take))
          for (const to of pool.filter((p) => fine(p, take) && crew.every((q) => q === one || far(q.at, p) > o.apart)).sort((p, q) => far(p, one.at) - far(q, one.at)).slice(0, 14)) {
            const move = reach(one, to, take.start, busy.has(one) ? before.end - 1.5 : before.start);
            if (!move) continue;
            go(one, move);
            break;
          }
    busy = taken;
  });
  return crew.map(({ home, moves }) => ({ home, moves }));
}
