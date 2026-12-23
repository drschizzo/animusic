// Plans qui collent au geste (style « billes » surtout), module pur :
//  - gros plan : au téléobjectif, là où les billes frappent ; l'opérateur suit la mélodie ;
//  - vol : une bille lancée de loin, suivie jusqu'à la note qu'elle joue ; l'instrument entre dans
//    le cadre avant l'impact, la note sonne à l'image.

import { lowerBound } from './util.js';
import { stationBall } from '../models/ballistics.js';

const mix = (a, b, f) => a.map((v, k) => v + (b[k] - v) * f);
const ease = (x) => ((x = Math.min(1, Math.max(0, x))), x * x * (3 - 2 * x));

/** Poids d'une frappe pour l'opérateur : ce qu'on entend d'elle (voir listen.js) ; 1 si on ne sait pas. */
const audible = (s) => s.heard ?? 1;

/** Marque chaque frappe de ce qu'on en entend : la note de l'instrument attaquée au même instant. */
export function hearStrikes(strikes, notes) {
  if (!notes?.length) return strikes;
  for (const s of strikes) {
    s.heard = 0.03;
    for (let i = lowerBound(notes, s.time - 0.03, (n) => n.time); i < notes.length && notes[i].time <= s.time + 0.03; i++) s.heard = Math.max(s.heard, notes[i].heard);
  }
  return strikes;
}

/** Du repère d'un instrument à la scène. */
function placing(ins) {
  const { origin: o, yaw = 0 } = ins.model;
  const up = ins.riser ?? 0;
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  return ([x, y, z]) => (o ? [o[0] + c * x + s * z, y + up, o[2] - s * x + c * z] : [x, y + up, z]);
}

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
    const place = placing(ins);
    for (const q of m.row?.shots ?? m.shots ?? []) {
      if (!q.station?.hit) continue;
      out.push({ time: q.time, p: place(q.station.hit) });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Là où ça joue à l'instant t : moyenne des frappes voisines, les plus audibles d'abord, un peu en avance (l'opérateur anticipe). */
export function strikeAim(strikes, t, fallback) {
  const at = t + 0.2;
  let w = 1e-3;
  const p = fallback.map((v) => v * w);
  for (let i = lowerBound(strikes, at - 1.8, (s) => s.time); i < strikes.length && strikes[i].time < at + 1.8; i++) {
    const g = Math.exp(-(((strikes[i].time - at) / 0.7) ** 2)) * audible(strikes[i]);
    for (let k = 0; k < 3; k++) p[k] += strikes[i].p[k] * g;
    w += g;
  }
  return p.map((v) => v / w);
}

/** Point moyen et étendue (m) des frappes qu'on entend dans [a, b) ; null s'il y en a trop peu pour un gros plan. */
export function strikeSpot(strikes, a, b) {
  const list = strikes.slice(lowerBound(strikes, a, (s) => s.time), lowerBound(strikes, b, (s) => s.time)).filter((s) => audible(s) >= 0.15);
  // Dès l'ouverture du plan, et sans trou : un gros plan sur un clavier muet ne montre rien.
  if (list.length < 4 || list[0].time > a + 0.7) return null;
  for (let i = 1; i <= list.length; i++) if ((list[i]?.time ?? b) - list[i - 1].time > 1.3) return null;
  return zone(list);
}

/** Zone jouée : point moyen et étendue (m) de ces frappes, pesées par ce qu'on en entend. */
function zone(list) {
  const sum = list.reduce((s, q) => s + audible(q), 0);
  const center = [0, 1, 2].map((k) => list.reduce((s, q) => s + q.p[k] * audible(q), 0) / sum);
  const spread = Math.sqrt(list.reduce((s, q) => s + ((q.p[0] - center[0]) ** 2 + (q.p[2] - center[2]) ** 2) * audible(q), 0) / sum);
  return { center, spread };
}

/** Zone jouée dans [a, b), même en pointillés ; null si rien ne s'y entend. */
export function strikeZone(strikes, a, b) {
  const list = strikes.slice(lowerBound(strikes, a, (s) => s.time), lowerBound(strikes, b, (s) => s.time));
  return list.length ? zone(list) : null;
}

const RATE = 30; // (Hz) pas du geste de l'opérateur

/**
 * Le geste d'un opérateur : ce que vise son cadre quand il suit `want(t)`. Il réagit avec un temps
 * de retard, laisse le sujet bouger au milieu de l'image sans y toucher (`slack`, m), puis corrige
 * d'un mouvement amorti qui dépasse à peine, sans jamais filer (`speed`, m/s).
 * @returns { t0, points } à lire avec trackAt
 */
export function operate(want, t0, t1, { slack = 0.1, speed = 1.2, delay = 0.12, pull = 3.4, damping = 0.82 } = {}) {
  const x = [...want(t0)];
  const v = [0, 0, 0];
  const points = [[...x]];
  const dt = 1 / RATE;
  const n = Math.ceil((t1 - t0) * RATE);
  let moving = false;
  for (let i = 1; i <= n; i++) {
    const w = want(t0 + i * dt - delay);
    const e = w.map((c, k) => c - x[k]);
    const far = Math.hypot(...e);
    // Une fois parti, il va jusqu'à recentrer le sujet ; il ne s'arrête pas au bord de sa tolérance.
    if (far > slack) moving = true;
    else if (far < slack * 0.25) moving = false;
    const g = moving ? 1 : 0.12;
    for (let k = 0; k < 3; k++) v[k] += (pull * pull * g * e[k] - 2 * damping * pull * v[k]) * dt;
    const s = Math.hypot(...v);
    if (s > speed) for (let k = 0; k < 3; k++) v[k] *= speed / s;
    for (let k = 0; k < 3; k++) x[k] += v[k] * dt;
    points.push([...x]);
  }
  return { t0, points };
}

/** Visée de l'opérateur à l'instant t (courbe lisse entre deux pas). */
export function trackAt(track, t) {
  const P = track.points;
  const u = Math.min(P.length - 1, Math.max(0, (t - track.t0) * RATE));
  const i = Math.min(P.length - 2, Math.floor(u));
  if (i < 0) return [...P[0]];
  const f = u - i;
  const [a, b, c, d] = [P[Math.max(0, i - 1)], P[i], P[i + 1], P[Math.min(P.length - 1, i + 2)]];
  return b.map((_, k) => b[k] + 0.5 * f * (c[k] - a[k] + f * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + f * (3 * (b[k] - c[k]) + d[k] - a[k]))));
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

const LONG = 0.95; // (s) en deçà, un vol est trop bref pour être suivi…
const FAR = 3; // (m) … ou trop court : au-dessus de la batterie, dix billes pareilles se croisent

/**
 * Notes d'un instrument jouées par une bille lancée d'assez loin, avec ce que chacune vaut pour un
 * plan qui la suit : on l'entend bien, elle tombe sur un accent, elle ouvre une phrase, et peu
 * d'autres billes volent en même temps (sinon on ne sait plus laquelle regarder).
 * @returns [{ time, span, station, path(u), hit, score }] ; u : secondes depuis le départ
 */
export function flightsOf(ensemble, k, { heard = [], accents = [] } = {}) {
  const found = [];
  for (const b of ensemble.passes?.batteries ?? []) {
    if (b.receiver !== k) continue;
    for (const i of b.launchers) for (const s of ensemble.passes.cannons[i].shots ?? []) if (s.station?.hit) found.push({ time: s.time, station: s.station });
  }
  found.sort((a, b) => a.time - b.time);
  const times = found.map((f) => f.time);
  const strikes = hearStrikes(times.map((time) => ({ time })), heard);
  const out = [];
  found.forEach((f, i) => {
    const span = f.station.flightIn;
    const { hit, mouth } = f.station;
    if (span < LONG || Math.hypot(...hit.map((v, q) => v - mouth[q])) < FAR) return;
    // Billes en l'air avec elle ; silence de l'instrument avant sa note.
    const crowd = lowerBound(times, f.time + span * 0.6) - lowerBound(times, f.time - span * 0.6) - 1;
    const gap = Math.min(2, f.time - (times[lowerBound(times, f.time - 0.02) - 1] ?? -Infinity));
    let accent = 0;
    for (let j = lowerBound(accents, f.time - 0.04, (a) => a.time); j < accents.length && accents[j].time < f.time + 0.04; j++) accent = Math.max(accent, accents[j].weight);
    const h = strikes[i].heard ?? 0.5;
    if (h < 0.15) return; // une note que personne n'entend n'explique rien
    const q = [0, 0, 0];
    const path = (u) => [...(stationBall(f.station, Math.min(0, Math.max(0, u) - span) - 1e-6, q) ? q : hit)];
    out.push({ time: f.time, span, station: f.station, path, hit: [...hit], score: h + 0.3 * accent + 0.2 * gap + 0.12 * Math.min(1, span - 1) - 0.05 * Math.min(8, crowd) });
  });
  return out;
}

const PAN = 1.2; // (rad/s) au-delà, la caméra filerait
const FLY = 0.85; // (m) demi-hauteur de champ autour de la bille en vol : elle reste grosse à l'image

/**
 * Pose d'un vol à l'instant t : le cadre accompagne la bille en regardant déjà vers où elle va, et
 * s'ouvre pour que l'instrument soit entré dans l'image avant l'impact ; puis il se pose sur lui.
 */
export function flightPose(j, t) {
  const u = t - j.t0;
  const x = ease(u / j.span);
  const position = mix(j.a, j.b, ease((u + 0.6) / (j.span + 1.8)));
  const settle = ease((u - j.span) / 1.4);
  const field = FLY + (j.field - FLY) * ease((u / j.span - 0.25) / 0.65);
  // Il regarde vers où elle va, sans jamais la pousser au bord du cadre.
  const ball = j.path(Math.min(j.span, Math.max(0, u)));
  const left = Math.hypot(...ball.map((v, k) => j.hit[k] - v));
  const ahead = mix(ball, j.hit, Math.min(0.4 * x, (0.45 * field) / Math.max(1e-3, left)));
  const target = mix(ahead, j.rest, 0.45 * settle);
  const d = Math.hypot(...target.map((v, k) => v - position[k]));
  return { position, target, aperture: 1 - 0.5 * ease((u / j.span - 0.5) / 0.5), fov: Math.min(46, (Math.atan(field / d) * 360) / Math.PI) };
}

/**
 * Place de la caméra pour suivre les billes d'un lanceur : du côté du public, d'où l'on voit le
 * départ et la frappe sans que rien ne les cache.
 * @param side côté (±1) d'où l'on filme de préférence ; front, center, breadth(angle) l'instrument ; free(position), sees(position, cible), veiled(position, cible)
 * @returns un voyage (sans t0), ou null
 */
export function planFlight(f, { front, center, side = 1, breadth, free, sees, veiled }) {
  const from = f.path(0);
  const { hit, span, path } = f;
  const mid = mix(from, hit, 0.6);
  const rest = mix(hit, center, 0.5);
  const D = Math.hypot(hit[0] - from[0], hit[2] - from[2]) || 1;
  const dir = [(hit[0] - from[0]) / D, (hit[2] - from[2]) / D];
  const places = [];
  for (const y of [1.3, 2.2, 3.2, 4.4, 5.6]) {
    // De côté : on voit passer la bille.
    for (const da of [0.35, -0.35, 0.7, -0.7, 0, 1.05, -1.05]) for (const d of [5, 6.5, 8, 9.5, 11.5]) places.push([mid[0] + Math.sin(front + da) * d, y, mid[2] + Math.cos(front + da) * d]);
    // Derrière le lanceur, un peu décalé : elle s'éloigne vers sa note, la caméra tourne à peine.
    for (const back of [1.5, 3, 4.5]) for (const w of [1.5, -1.5, 3, -3, 4.5, -4.5]) places.push([from[0] - dir[0] * back - dir[1] * w, y, from[2] - dir[1] * back + dir[0] * w]);
  }
  let best = null;
  for (const p of places) {
    const a = bearing(hit, p);
    const da = Math.atan2(Math.sin(a - front), Math.cos(a - front));
    if (Math.abs(da) > 1.2) continue; // l'instrument se lit de face ou de trois quarts
    const b = p.map((v, k) => (k === 1 ? v : v + (hit[k] - from[k]) * 0.1));
    // Vitesse à laquelle la caméra devra tourner, et la bille qui frôlerait l'objectif.
    let near = Infinity;
    let rate = 0;
    let last = null;
    for (let i = 0; i <= 12; i++) {
      const v = path((span * i) / 12).map((x, k) => x - p[k]);
      const l = Math.hypot(...v);
      near = Math.min(near, l);
      const n = v.map((x) => x / l);
      if (last) rate = Math.max(rate, (Math.acos(Math.min(1, n[0] * last[0] + n[1] * last[1] + n[2] * last[2])) * 12) / span);
      last = n;
    }
    if (near < 2.6 || rate > PAN) continue;
    const far = Math.hypot(...p.map((v, k) => v - hit[k]));
    const cost0 = Math.max(0, rate - 0.45) * 1.6 + Math.abs(da) * 0.4 + (da * side < 0 ? 0.35 : 0) + Math.max(0, far - 9) * 0.06 + Math.abs(p[1] - hit[1] + 0.6) * 0.08;
    if (best && cost0 >= best.cost) continue;
    if (!free(p) || !free(b) || !sees(b, hit)) continue;
    let hidden = 0;
    for (let i = 0; i < 8; i++) if (!sees(p, path((span * i) / 8))) hidden++;
    if (hidden > 2) continue;
    const cost = cost0 + hidden * 0.5 + 0.35 * veiled(b, hit);
    const field = Math.min(2.3, Math.max(1.15, (breadth(a) * 0.8 * 9) / 32));
    if (!best || cost < best.cost) best = { cost, j: { a: p, b, path, hit, rest, span, field, fov: 40 } };
  }
  return best?.j ?? null;
}

const bearing = (p, q) => Math.atan2(q[0] - p[0], q[2] - p[2]);
