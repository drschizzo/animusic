// Voies directes d'une machine à l'autre : module pur (sans Three.js), en coordonnées de la scène.
//
// Au sommet du parcours de retour de A (la sortie de sa colonne soufflée), une aiguille se couche
// et la bille, au lieu de plonger derrière A, file tout droit sur sa propre voie. Celle-ci passe
// par-dessus la scène, perd sa hauteur d'obstacle en obstacle (figures.js : tornade, puits,
// ricochets, montagnes russes, lacets, slalom, looping) et finit dans la vasque de B, où la bille
// change de couleur. Une voie tient sur des poteaux plantés là où le plancher est libre.
//
// La voie est d'abord construite « déroulée » (q le long du tracé au sol, y vers le haut, w en
// travers), puis posée sur son tracé : les obstacles sont toujours sur une ligne droite, si bien que
// leurs paraboles restent exactes.

import { polyline, GRAVITY } from './ballistics.js';
import { roundPath } from './coaster.js';
import { drop, lacets, ricochet, segment, slalom, tornado, waves } from './figures.js';
import { vortexLead } from './vortex.js';

export const LINK = {
  start: 1.5, // (m/s) vitesse à la sortie de la colonne
  launch: 3.3, // … et à la sortie du propulseur à galets, juste après l'aiguille
  top: 4.6, // … et au plus sur les rails
  grip: 0.35, // part de l'énergie de chute gardée (comme les autres voies)
  slopes: [0.07, 0.17, 0.28, 0.4], // pentes essayées entre deux obstacles
  steep: 0.5, // … et au plus, pour finir
  brake: 0.35, // un balai ralentit la bille après chaque obstacle
  rail: 0.009,
  beam: 0.05,
  beamR: 0.016,
  bend: 0.75, // rayon des virages
  out: [0.7, 1.3, 2.2, 3.4, 5, 7], // voie droite avant le premier virage
  air: 0.1,
  tongue: [0.1, 0.46], // l'aiguille, le long de la voie
  span: 4.2, // portée au plus entre deux appuis
  hoopR: 0.13,
  step: 0.035,
  rough: 0.09, // pas de l'ébauche qui sert à chercher (la voie retenue est refaite au pas fin)
};

const TAU = 2 * Math.PI;
const len = (a) => Math.hypot(...a);
const ease = (f, k = 0.12) => (f < k ? (f * f) / (2 * k * (1 - k)) : f > 1 - k ? 1 - (1 - f) ** 2 / (2 * k * (1 - k)) : (f - k / 2) / (1 - k));

/** Obstacles possibles : chute qu'ils avalent [au moins, au plus] ; `build(T, dy)` les construit, ou rend faux. */
export const OBSTACLES = {
  tornado: { fall: [0.7, 5], build: (T, dy, o, side) => (T.straight(0.42), T.mast(tornado(T, { lane: T.last()[1] - dy, R: 0.36, turns: Math.max(1, Math.round(dy / (0.5 + 0.06 * dy))), side }), 0.36), T.straight(0.42), true) },
  drop: { fall: [0.95, 2.4], build: (T, dy) => (T.straight(0.15, 1), (T.v = drop(T, { lane: T.last()[1] - dy, speed: T.v, R: 0.5 })), true) },
  ricochet: {
    fall: [0.6, 2],
    build: (T, dy) => {
      T.straight(0.15, 1);
      const lane = T.last()[1] - dy;
      T.v = ricochet(T, { lane, floor: lane + 0.06, speed: T.v, give: 0.58, least: 0.1, most: 3 }).speed;
      return true;
    },
  },
  waves: { fall: [0.8, 3], build: (T, dy) => waves(T, { lane: T.last()[1] - dy, heights: [0.6 * dy], valley: 0.02 }) },
  lacets: { fall: [0.75, 2.2], build: (T, dy) => lacets(T, { lane: T.last()[1] - dy }) },
  slalom: { fall: [0, 0], build: (T) => (slalom(T, { width: 0.24, turns: 3, bend: 0.75 }), true) },
  loop: {
    fall: [0.95, 2.6],
    build: (T, dy, o, side) => {
      // Plongeon, puis un seul tour, décalé en travers pour ressortir à côté de l'entrée.
      const e = T.last();
      const lane = e[1] - dy;
      const foot = e[0] + 0.16 + dy / Math.tan(1);
      T.add('rails', roundPath([[e], [[e[0] + 0.16, e[1], e[2]], 0.22], [[foot, lane, e[2]], 0.36], [[foot + 0.3, lane, e[2]]]], T.step), T.rolling);
      const v = T.rolling(T.last());
      const r = Math.min(0.55, (v * v) / (GRAVITY * (1.15 + 4 * o.grip)));
      if (r < 0.22) return false;
      const s = T.last();
      const n = Math.ceil((TAU * r) / T.step);
      const pts = Array.from({ length: n + 1 }, (_, i) => [s[0] + r * Math.sin((TAU * i) / n), lane + r * (1 - Math.cos((TAU * i) / n)), s[2] + side * 0.18 * (i / n - Math.sin((TAU * i) / n) / TAU)]);
      T.add('rails', pts, T.rolling, { ups: pts.map((_, i) => [-Math.sin((TAU * i) / n), Math.cos((TAU * i) / n), 0]), loop: true });
      T.straight(0.3, 1);
      return true;
    },
  },
};

/** Longueur au sol, au moins, de chaque obstacle et de ses balais. */
const SHORTEST = { tornado: 1.4, drop: 1.6, ricochet: 2.2, waves: 2.6, lacets: 2, slalom: 2.8, loop: 1.9 };

/** Suites d'obstacles, des plus riches aux plus simples. */
const NAMES = Object.keys(OBSTACLES);
const MENUS = [
  ...NAMES.flatMap((a) => NAMES.filter((b) => b !== a).flatMap((b) => NAMES.filter((c) => c !== a && c !== b).map((c) => [a, b, c]))),
  ...NAMES.flatMap((a) => NAMES.filter((b) => b !== a).map((b) => [a, b])),
  ...NAMES.map((a) => [a]),
  [],
];

/** Tracé au sol par les points `way` ([x, z]), aux virages arrondis ; `flats` : ses droites [q0, q1] ; null si un virage ne tient pas. */
export function layRoute(way, bend) {
  const corners = way.map(([x, z]) => [x, 0, z]);
  const cut = [0];
  for (let i = 1; i < way.length - 1; i++) {
    const [u, v] = [corners[i].map((x, k) => x - corners[i - 1][k]), corners[i + 1].map((x, k) => x - corners[i][k])];
    const turn = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[2] * v[2]) / (len(u) * len(v)))));
    if (turn > 2.3) return null;
    cut.push(bend * Math.tan(turn / 2));
  }
  cut.push(0);
  for (let i = 1; i < way.length; i++) if (cut[i - 1] + cut[i] > len(corners[i].map((x, k) => x - corners[i - 1][k])) - 0.02) return null;
  const path = polyline(roundPath(corners.map((p, i) => (cut[i] > 1e-6 ? [p, bend] : [p])), 0.05));
  // Droites : entre deux arcs, dont la longueur se déduit de l'angle.
  const flats = [];
  let at = 0;
  for (let i = 1; i < way.length; i++) {
    const L = len(corners[i].map((x, k) => x - corners[i - 1][k])) - cut[i - 1] - cut[i];
    flats.push([at + 0.02, at + L - 0.02]);
    at += L + 2 * bend * Math.atan(cut[i] / bend);
  }
  return { path, flats, length: path.length };
}

/**
 * Voie déroulée le long d'un tracé, de la hauteur H à la hauteur `end`, avec les obstacles `menu`.
 * @param after pas d'obstacle avant cette abscisse ; `side` ±1 : sens de la tornade et du looping
 * @returns null si elle ne tient pas
 */
export function buildTrack({ route, H, end, b, menu, after = 1, side = 1, slope = LINK.slopes[0] }, options = {}) {
  const o = { ...LINK, ...options };
  const points = [[0, H, 0]];
  const times = [0];
  const pieces = [];
  const [hoops, pads, masts, trunks] = [[], [], [], []];
  const last = () => points[points.length - 1];
  let ref = [o.start, H];
  const rolling = (p) => Math.min(o.top, Math.sqrt(ref[0] ** 2 + 2 * GRAVITY * o.grip * Math.max(0, ref[1] - p[1])));
  const add = (look, pts, v, extra = {}) => {
    const from = points.length - 1;
    const list = pts.slice(1);
    list.forEach((p, i) => {
      const l = last();
      times.push(Math.hypot(p[0] - l[0], p[1] - l[1], p[2] - l[2]) / (typeof v === 'function' ? v(p, (i + 1) / list.length) : v));
      points.push(p);
    });
    pieces.push({ look, from, to: points.length - 1, ...extra });
  };
  const fly = (vq, vy, t) => {
    const P = last();
    const n = Math.max(4, Math.ceil(t / (0.012 * (o.step / LINK.step))));
    const from = points.length - 1;
    for (let i = 1; i <= n; i++) {
      const u = (t * i) / n;
      points.push([P[0] + vq * u, P[1] + vy * u - (GRAVITY * u * u) / 2, P[2]]);
      times.push(t / n);
    }
    pieces.push({ look: 'air', from, to: points.length - 1 });
  };
  const T = {
    last, add, fly, rolling, b, step: o.step, hoops, pads, masts, v: o.start,
    straight: (d, flat = 0) => add('rails', segment(last(), [last()[0] + d, last()[1] - (flat ? 0 : 0.012), last()[2]], o.step), rolling),
    mast: (c, r) => trunks.push({ q: c[0], w: c[1], r }),
  };
  /** Voie simple jusqu'à (q, y), sans à-coup de pente. */
  const run = (q, y) => {
    const e = last();
    const n = Math.max(2, Math.ceil((q - e[0]) / o.step));
    add('rails', Array.from({ length: n + 1 }, (_, i) => [e[0] + ((q - e[0]) * i) / n, e[1] + (y - e[1]) * ease(i / n), e[2] * (1 - ease(i / n))]), rolling);
  };
  const L = route.length;
  // Chute à répartir : ce que la pente ordinaire ne perd pas.
  const loose = H - end - slope * 0.6 * (L - after);
  const [lo, hi] = [0, 1].map((k) => menu.reduce((s, m) => s + OBSTACLES[m].fall[k], 0));
  if (menu.length && loose < lo) return null;
  const share = hi > lo ? Math.min(1, (loose - lo) / (hi - lo)) : 0;
  // Propulseur : deux galets pincent la bille et la lancent.
  add('rails', segment(last(), [0.62, H, 0], o.step), (p, f) => o.start + (o.launch - o.start) * f, { boost: true });
  ref = [o.launch, H];
  // Presque à plat jusqu'à la sortie de l'estrade d'où elle part.
  if (after > 1 && after < L - 1) run(after, H - 0.045 * after);
  let k = 0;
  for (const m of menu) {
    const { fall, build } = OBSTACLES[m];
    const dy = fall[0] + (fall[1] - fall[0]) * share;
    let ok = false;
    for (; k < route.flats.length && !ok; k += ok ? 0 : 1) {
      const [q0, q1] = route.flats[k];
      const at = Math.max(q0, after, last()[0] + (pieces.length ? 0.25 : 0));
      if (q1 - at < 1) continue;
      const mark = [points, times, pieces, hoops, pads, masts, trunks].map((l) => l.length);
      const keep = ref;
      if (at > last()[0] + 0.05) run(at, last()[1] - slope * (at - last()[0]));
      const v0 = Math.min(1.9, rolling(last()));
      // Le balai : la bille aborde l'obstacle à une vitesse qui lui convient.
      add('rails', segment(last(), [last()[0] + 0.2, last()[1], last()[2]], o.step), (p, f) => rolling(p) + (v0 - rolling(p)) * f, { brush: true });
      ref = [v0, last()[1]];
      T.v = v0;
      const from = pieces.length;
      ok = build(T, dy, o, side) && last()[0] + o.brake < q1;
      if (ok) {
        for (const p of pieces.slice(from)) p.fig = m;
        if (m === 'drop' || m === 'ricochet') ref = [Math.min(o.top, T.v), last()[1]];
        const w0 = rolling(last());
        const v = Math.min(w0, 2.3);
        add('rails', segment(last(), [last()[0] + o.brake, last()[1], last()[2]], o.step), (p, f) => w0 + (v - w0) * f, { brush: true });
        ref = [v, last()[1]];
      } else {
        [points, times, pieces, hoops, pads, masts, trunks].forEach((l, i) => (l.length = mark[i]));
        ref = keep;
      }
    }
    if (!ok) return null;
  }
  const lead = L - last()[0];
  const fall = last()[1] - end;
  if (lead < 0.3 || fall < 0.005 || fall > o.steep * lead * 0.85) return null;
  run(L, end);
  return { points, times, pieces, hoops, pads, masts, trunks, menu, span: times.reduce((s, x) => s + x, 0) };
}

/** Pose une voie déroulée sur son tracé : points et « haut » de chaque point, dans la scène. */
export function placeTrack(track, route) {
  const { path } = route;
  const frame = (q) => {
    const u = Math.max(0, Math.min(path.length - 1e-4, q));
    const [p, t] = [path.pointAt(u), path.tangentAt(u)];
    const l = Math.hypot(t[0], t[2]);
    return { p, t: [t[0] / l, 0, t[2] / l], n: [-t[2] / l, 0, t[0] / l] };
  };
  const place = ([q, y, w]) => {
    const { p, t, n } = frame(q);
    const over = q - Math.max(0, Math.min(path.length, q));
    return [p[0] + n[0] * w + t[0] * over, y, p[2] + n[2] * w + t[2] * over];
  };
  const world = track.points.map(place);
  // Virage : la voie se penche vers l'intérieur, comme la force centrifuge le demande.
  const lean = track.points.map(([q], i) => {
    const d = 0.25;
    const [a, c] = [frame(q - d).t, frame(q + d).t];
    const v = i ? len(world[i].map((x, k) => x - world[i - 1][k])) / track.times[i] : 1.5;
    return Math.max(-1, Math.min(1, Math.atan(((a[0] * c[2] - a[2] * c[0]) / (2 * d)) * (v * v) / GRAVITY)));
  });
  const ups = track.points.map(([q], i) => {
    const { t, n } = frame(q);
    const p = track.pieces.find((x) => x.ups && i >= x.from && i <= x.to);
    const u = p ? p.ups[i - p.from] : [0, Math.cos(lean[i]), Math.sin(lean[i])];
    return [t[0] * u[0] + n[0] * u[2], u[1], t[2] * u[0] + n[2] * u[2]];
  });
  return { world, ups, place, frame };
}

/**
 * Voie directe de la crête de A à une vasque de B.
 * @param from { at: [x, y, z], heading: [x, z], box, ride } ; `spots` : places libres pour la vasque
 * @param ctx  ce qui occupe la scène : `free(x, z, r, haut)` au sol, `open(p, r, q)` en l'air
 * @param usage nombre de fois que chaque obstacle a déjà servi (les plus rares d'abord)
 * @returns { c, route, track, world, ups, posts… } ou null
 */
export function planLink(from, spots, b, ctx, usage, options = {}) {
  const o = { ...LINK, ...options };
  const S = [from.at[0], from.at[2]];
  const h = from.heading;
  const lead = vortexLead(b, ctx.bowlR);
  const end = ctx.bowlY + lead.rise;
  const H = from.at[1];
  const routes = [];
  for (const c of spots)
    for (const a of o.out) {
      const A = [S[0] + h[0] * a, S[1] + h[1] * a];
      const ways = [[A]];
      for (const s of [1, -1]) for (const w of [1.6, 3]) for (const f of [0, 1.8]) ways.push([A, [A[0] - h[1] * s * w + h[0] * f, A[1] + h[0] * s * w + h[1] * f]]);
      for (const mid of ways) {
        const M = mid[mid.length - 1];
        const D = Math.hypot(c[0] - M[0], c[1] - M[1]);
        if (D < 2) continue;
        const d = [(c[0] - M[0]) / D, (c[1] - M[1]) / D];
        for (const s of [1, -1]) {
          const L = [c[0] - d[1] * ctx.bowlR * s, c[1] + d[0] * ctx.bowlR * s];
          const E = [L[0] - d[0] * lead.length, L[1] - d[1] * lead.length];
          // (Tracés seulement quand leur tour vient, du plus court au plus long.)
          const way = [S, ...mid, E];
          let long = 0;
          for (let i = 1; i < way.length; i++) long += Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1]);
          routes.push({ way, c, L, long, rank: long + 1.2 * mid.length + 0.4 * (c[2] ?? 0) });
        }
      }
    }
  routes.sort((p, q) => p.rank - q.rank);
  // Un tracé dont l'axe est déjà bouché le restera avec des obstacles : on l'écarte d'abord.
  const menus = MENUS.map((m) => ({ m, w: m.reduce((s, k) => s + 2.4 * (usage[k] ?? 0), 0) / Math.max(1, m.length) - 1.1 * Math.min(2, m.length) - 0.2 * m.length }))
    .sort((p, q) => p.w - q.w)
    .map((x) => x.m);
  let tries = 0;
  let roads = 0;
  for (const { way, c, L, long } of routes) {
    if (long > 26 || roads >= (o.roads ?? 45)) break;
    const route = layRoute(way, o.bend);
    if (!route || route.length > 23) continue;
    // Pas d'obstacle tant que la voie est au-dessus de l'estrade d'où elle part.
    let after = 0.8;
    while (after < route.length && ctx.home(route.path.pointAt(after))) after += 0.15;
    after += 0.3;
    const flat = route.length - after;
    if (flat < 2.2 + 0.25 * (H - end)) continue; // trop court pour perdre sa hauteur
    roads++;
    const early = [];
    for (let q = 0.7; q < Math.min(route.length, 3.2); q += 0.25) early.push([q, route.path.pointAt(q)]);
    if (!early.every(([q, p]) => ctx.open([p[0], H - 0.045 * q, p[2]], b + o.air, q))) continue;
    let done = 0;
    let built = 0;
    for (const menu of menus) {
      if (done >= (o.each ?? 10) || built >= 3 * (o.each ?? 10)) break;
      const side = (tries & 1) * 2 - 1;
      let track = null;
      const lift = [0, 1].map((k) => menu.reduce((s, m) => s + OBSTACLES[m].fall[k], 0));
      if (menu.reduce((s, m) => s + SHORTEST[m], 0) > flat) continue;
      // Pentes qui laissent aux obstacles une chute qu'ils savent avaler.
      const fair = o.slopes.filter((s) => H - end - s * 0.6 * flat >= lift[0] && H - end - s * 0.6 * flat <= lift[1] + 0.3 * flat);
      if (fair.length) built++;
      const plan = { route, H, end, b, menu, after, side };
      for (const slope of fair) if (!track) track = buildTrack({ ...plan, slope: (plan.slope = slope) }, { ...o, step: o.rough });
      if (!track || track.span > (o.longest ?? 10.5)) continue;
      done++;
      if (++tries > (o.tries ?? 160)) return null;
      // D'abord une ébauche, à gros pas : presque toutes les voies essayées butent sur quelque chose.
      const spots = track.points.map(([q, y, w]) => [q, y, w, route.path.pointAt(Math.max(0, Math.min(route.length, q)))]);
      const passes = ([q, y, w, p]) => q < 0.6 || Math.abs(w) > 0.02 || ctx.open([p[0], y, p[2]], b + o.air, q);
      if (!spots.every((v, i) => i % 6 || passes(v)) || !spots.every((v, i) => i % 6 === 0 || passes(v))) continue;
      track = buildTrack(plan, o);
      if (!track) continue;
      const placed = placeTrack(track, route);
      const { points } = track;
      const wide = (i) => (track.pieces.some((p) => p.look === 'rails' && i >= p.from && i <= p.to) ? 0.03 : 0);
      const fits = (p, i) => points[i][0] < 0.6 || ctx.open(p, b + o.air + wide(i), points[i][0]);
      // (De loin en loin d'abord : un tracé bouché se voit tout de suite.)
      if (!placed.world.every((p, i) => i % 12 || fits(p, i)) || !placed.world.every((p, i) => i % 2 || fits(p, i))) continue;
      if (!placed.world.every((p, i) => i % 3 || points[i][0] < 0.6 || ctx.open([p[0], p[1] - 0.12, p[2]], 0.05, points[i][0]))) continue;
      const posts = supports(track, placed, route, b, ctx, o);
      if (!posts) continue;
      return { c, L, route, track, ...placed, ...posts, lead };
    }
  }
  return null;
}

/** Appuis de la voie : mâts des tornades, montants des lacets, poteaux ; null si un vide est trop grand. */
function supports(track, { world, ups, place }, route, b, ctx, o) {
  const posts = [];
  const under = b + o.beam;
  const inside = (i, test) => track.pieces.some((p) => i > p.from && i <= p.to && test(p));
  const masts = [];
  for (const m of track.trunks) {
    const [x, , z] = place([m.q, 0, m.w]);
    const top = Math.max(...track.points.filter((p) => Math.hypot(p[0] - m.q, p[2] - m.w) < m.r + 0.02).map((p) => p[1]));
    if (!ctx.free(x, z, 0.12, top)) return null;
    masts.push({ at: [x, 0, z], top: top + 0.14, r: m.r, q: m.q });
  }
  const stands = [];
  for (const m of track.masts) {
    const at = (w, y) => place([m.q, y, m.w + w]);
    const p = at(m.side * 0.085, 0);
    const top = Math.max(...m.ties) - under + 0.012;
    if (!ctx.free(p[0], p[2], 0.07, top)) return null;
    stands.push({ at: p, top, ties: m.ties.map((y) => [at(m.side * 0.085, y - under), at(m.side * 0.004, y - under)]), q: m.q });
  }
  const rings = [];
  for (const h of track.hoops) {
    const p = place(h.at);
    const { t } = { t: route.path.tangentAt(Math.min(route.length - 0.01, h.at[0])) };
    const heading = [t[0] * Math.cos(h.tilt), Math.sin(h.tilt), t[2] * Math.cos(h.tilt)];
    const foot = [p[0] + t[0] * o.hoopR * Math.sin(-h.tilt) * -1, p[1] - o.hoopR * Math.cos(h.tilt), p[2] + t[2] * o.hoopR * Math.sin(-h.tilt) * -1];
    rings.push({ at: p, heading, foot, q: h.at[0], r: o.hoopR });
  }
  const pads = [];
  for (const p of track.pads) {
    const at = place(p);
    if (!ctx.free(at[0], at[2], 0.08, at[1] - 0.06)) return null;
    pads.push({ at, q: p[0] });
  }
  // Rien de la voie elle-même ne doit passer sous un poteau.
  const own = (x, z, y) => world.some((p, i) => i % 2 === 0 && p[1] < y - 0.1 && Math.hypot(p[0] - x, p[2] - z) < b + 0.09);
  let since = -Infinity;
  const holds = [0, ...masts.map((m) => m.q), ...stands.map((m) => m.q), ...pads.map((p) => p.q)];
  for (let i = 2; i < world.length - 1; i++) {
    const q = track.points[i][0];
    if (q < 0.7 || q - since < 1.1 || inside(i, (p) => p.look !== 'rails' || p.helix || p.loop || p.masted)) continue;
    if (masts.some((m) => Math.abs(m.q - q) < m.r + 0.25)) continue;
    // (dans une rampe raide, le poteau couperait le chemin de la bille qui y arrive)
    if (Math.abs(world[i + 1][1] - world[i - 1][1]) > 0.45 * Math.hypot(world[i + 1][0] - world[i - 1][0], world[i + 1][2] - world[i - 1][2])) continue;
    const foot = world[i].map((v, k) => v - ups[i][k] * (under + o.beamR * 0.5));
    if (own(foot[0], foot[2], foot[1]) || !ctx.free(foot[0], foot[2], 0.08, foot[1] - 0.02)) continue;
    posts.push(foot);
    holds.push(q);
    since = q;
  }
  // Là où rien ne peut se planter, une suspente descend du gril et tient la voie par le côté.
  const hangers = [];
  holds.push(route.length);
  holds.sort((p, q) => p - q);
  for (let g = 1; g < holds.length; g++) {
    const [q0, q1] = [holds[g - 1], holds[g]];
    const reach = g === 1 ? o.span + 1.6 : o.span;
    if (q1 - q0 <= reach) continue;
    let done = false;
    const mid = Math.min(q0 + reach - 0.3, Math.max((q0 + q1) / 2, q1 - o.span));
    for (let k = 0; k < 24 && !done; k++) {
      const q = mid + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 0.16;
      if (q - q0 > reach || q - q0 < 0.4 || q1 - q < 0.4) continue;
      const i = track.points.findIndex((p) => p[0] >= q);
      if (i < 1 || inside(i, (p) => p.look !== 'rails' || p.helix || p.loop || p.masted)) continue;
      // (Là où la voie plonge sans s'incliner d'autant, le bras de la suspente couperait le passage de la bille.)
      const [p0, p1] = [world[i - 1], world[Math.min(world.length - 1, i + 1)]];
      const along = p1.map((v, c) => v - p0[c]);
      if (Math.abs(along.reduce((t, v, c) => t + v * ups[i][c], 0)) > 0.6 * Math.hypot(...along)) continue;
      for (const side of [1, -1]) {
        const [, y, w] = track.points[i];
        // D'équerre avec la voie : dans une pente raide, à l'aplomb, le bras couperait le passage de la bille.
        const low = world[i].map((v, c) => v - ups[i][c] * under);
        const [o0, o1] = [place([q, y, w]), place([q, y, w + side * (b + 0.085)])];
        const eye = low.map((v, c) => v + o1[c] - o0[c]);
        if (world.some((p, j) => Math.abs(j - i) > 3 && p[1] > eye[1] - 0.05 && Math.hypot(p[0] - eye[0], p[2] - eye[2]) < b + 0.06)) continue;
        let clear = true;
        for (let h = eye[1]; h < ctx.grilY && clear; h += 0.12) clear = ctx.open([eye[0], h, eye[2]], 0.03, q);
        if (!clear) continue;
        hangers.push({ low, eye, top: ctx.grilY });
        holds.splice(g, 0, q);
        done = true;
        break;
      }
    }
    if (!done) return null;
    g--; // (le reste du vide, s'il est encore trop grand)
    if (hangers.length > 8) return null;
  }
  return { posts, trunks: masts, stands, rings, pads, hangers };
}
