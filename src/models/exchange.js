// Échanges de billes entre instruments : module pur (sans Three.js), en coordonnées de la scène.
//
// Une bille qui a joué chez A ne rentre pas toujours au dépôt : passée sous le plancher au bout
// de son parcours, elle est chargée dans un mortier planté au pied de A, qui la tire par-dessus
// l'orchestre. Elle retombe dans la vasque de B, y change de couleur en tournant, descend sous le
// plancher et prend dans la file de B la place d'une bille qui, du coup, ne part pas du dépôt.
// Rien n'est ajouté : c'est la même bille qui joue une note chez A, puis une note chez B.
//
// En chemin, quand le plancher laisse la place, elle rebondit sur un ou deux tremplins inclinés, qui
// la renvoient de côté.
//
// Le mortier attend l'instant du tir : chaque bille arrive exactement quand B en a besoin, donc
// les tirs se lisent comme le rythme de B, quelques secondes en avance.

import { GRAVITY } from './ballistics.js';
import { vortex } from './vortex.js';
import { floorGrid, timedPath } from './trunks.js';
import { skyIndex, noGo } from './skyway.js';
import { lowerBound } from '../core/util.js';

export const EXCHANGE = {
  most: 7, // échanges au plus
  reach: [5, 24], // (m) portée au sol
  apex: [5, 5.8, 4.3, 6.6, 7.4], // hauteurs de crête essayées
  barrel: 0.62, // longueur du tube, de l'axe des tourillons à la bouche
  pivot: 0.26, // hauteur des tourillons
  mortarR: 0.3, // place au sol du mortier
  bowlY: 1.55, // hauteur du bord de la vasque
  bowlR: 0.3,
  bowlDepth: 0.34,
  bowlTurns: 2.3,
  catchR: 0.42,
  neck: 0.062,
  load: 0.7, // (s) du bout du parcours de A au fond du mortier, sous le plancher
  hidden: 0.6, // (s) du pied de la vasque à la file de B, sous le plancher
  wait: 4, // (s) au plus dans le mortier
  least: 8, // billes échangées au moins, sinon pas de mortier
  rest: 0.42, // (s) entre deux tirs d'un même mortier
  gateR: 0.26, // rayon des portiques que la bille traverse
  gates: [0.16, 0.86, 0.22, 0.8, 0.28, 0.5, 0.45, 0.55, 0.66, 0.34], // où les planter le long du vol (part du trajet), dans l'ordre de préférence
  padY: 0.52, // hauteur de la toile d'un tremplin
  padR: 0.38, // et sa place au sol
  padTilt: 0.5, // (rad) inclinaison au plus
  bounce: 0.9, // part de la hauteur rendue par un tremplin
  contact: 0.05, // (s) la bille enfonce la toile et repart
  far: 9, // (m) portée à partir de laquelle on essaie deux tremplins
  air: 0.13, // jeu entre la bille en vol et tout le reste
};


/** Distance d'un point au rectangle orienté g (0 dedans). */
const outside = (g, x, z) => {
  const [dx, dz] = [x - g.center[0], z - g.center[1]];
  const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
  return Math.hypot(Math.max(0, Math.abs(c * dx - s * dz) - g.halfW), Math.max(0, Math.abs(s * dx + c * dz) - g.halfD));
};

/**
 * Vol d'une bille de rayon b, du mortier posé en m à la vasque posée en c, par les tremplins `pads`.
 * Une toile sans frottement ne rend à la bille que sa vitesse normale : sa normale est donc la
 * direction de (vitesse de sortie − vitesse d'entrée). C'est ainsi qu'un tremplin s'incline, et
 * qu'il renvoie la bille de côté. Il en absorbe un peu : jamais plus d'énergie en sortie.
 * @returns null si un tremplin devait pousser la bille, ou trop se pencher
 */
export function planFlight(m, c, apex, b, o, pads = []) {
  const D = Math.hypot(c[0] - m[0], c[1] - m[1]);
  const d = [(c[0] - m[0]) / D, (c[1] - m[1]) / D];
  const n = [-d[1], d[0]];
  // Point de chute : sur la première orbite, dans son sens de rotation.
  const L = [c[0] + n[0] * o.bowlR, o.bowlY, c[1] + n[1] * o.bowlR];
  const stops = [...pads.map((p) => [p[0], o.padY + b, p[1]]), L];
  /** Parabole de p à q, crête à la hauteur `top` : durée et vitesse de départ. */
  const hop = (p, q, top) => {
    const vy = Math.sqrt(2 * GRAVITY * (top - p[1]));
    const T = vy / GRAVITY + Math.sqrt((2 * (top - q[1])) / GRAVITY);
    return { T, v: [(q[0] - p[0]) / T, vy, (q[2] - p[2]) / T] };
  };
  // La bouche dépend de l'inclinaison du tube, donc du tir : quelques passes suffisent.
  let el = 1.1;
  let mouth;
  let first;
  for (let k = 0; k < 12; k++) {
    const u = [stops[0][0] - m[0], stops[0][2] - m[1]];
    const l = Math.hypot(...u);
    mouth = [m[0] + (u[0] / l) * o.barrel * Math.cos(el), o.pivot + o.barrel * Math.sin(el), m[1] + (u[1] / l) * o.barrel * Math.cos(el)];
    first = hop(mouth, stops[0], apex);
    el = Math.atan2(first.v[1], Math.hypot(first.v[0], first.v[2]));
  }
  const points = [mouth];
  const times = [0];
  const bounces = [];
  let [at, h, top, clock] = [mouth, first, apex, 0];
  for (let k = 0; k < stops.length; k++) {
    const steps = Math.ceil(h.T / 0.012);
    for (let i = 1; i <= steps; i++) {
      const t = (h.T * i) / steps;
      points.push([at[0] + h.v[0] * t, at[1] + h.v[1] * t - (GRAVITY * t * t) / 2, at[2] + h.v[2] * t]);
      times.push(h.T / steps);
    }
    clock += h.T;
    if (k === stops.length - 1) break;
    const p = stops[k];
    const vin = [h.v[0], h.v[1] - GRAVITY * h.T, h.v[2]];
    top = p[1] + (top - p[1]) * o.bounce;
    if (top < stops[k + 1][1] + 0.5) return null;
    const next = hop(p, stops[k + 1], top);
    const dv = next.v.map((x, q) => x - vin[q]);
    const l = Math.hypot(...dv);
    const normal = dv.map((x) => x / l);
    const [into, out] = [vin, next.v].map((x) => Math.abs(x[0] * normal[0] + x[1] * normal[1] + x[2] * normal[2]));
    if (out > into || normal[1] < Math.cos(o.padTilt)) return null;
    // Contact : la toile s'enfonce sous la bille puis la rend, au même point.
    const depth = (into * o.contact) / Math.PI;
    const from = points.length - 1;
    for (let i = 1; i <= 10; i++) {
      const s = depth * Math.sin((Math.PI * i) / 10);
      points.push(p.map((x, q) => x - normal[q] * s));
      times.push(o.contact / 10);
    }
    bounces.push({ at: p.map((x, q) => x - normal[q] * b), normal, depth, from, to: points.length - 1, delay: clock });
    clock += o.contact;
    [at, h] = [p, next];
  }
  const v = first.v;
  return { points, times, fly: points.length - 1, mouth, bounces, elevation: el, heading: [v[0], v[2]].map((x) => x / Math.hypot(v[0], v[2])), speed: Math.hypot(...v), flight: clock, last: h.v };
}

/** Suite du vol : la spirale dans la vasque posée en c, puis la descente sous le plancher. */
function planLanding(arc, c, b, o) {
  const { points, times, last: v, fly } = arc;
  const L = points[fly];
  const n = [(L[0] - c[0]) / o.bowlR, (L[2] - c[1]) / o.bowlR];
  const d = [v[0], v[2]].map((x) => x / Math.hypot(v[0], v[2]));
  // Spirale dans la vasque, de plus en plus lente, puis chute dans le tube.
  const w = vortex({ b, rho0: o.bowlR, rho1: Math.max(0.004, o.neck - b - 0.004), depth: o.bowlDepth, turns: o.bowlTurns });
  const a0 = Math.atan2(n[1], n[0]);
  const dir = Math.sign(-Math.sin(a0) * d[0] + Math.cos(a0) * d[1]) || 1;
  const N = 150;
  const push = (p, speed) => {
    const q = points[points.length - 1];
    times.push(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / speed);
    points.push(p);
  };
  for (let i = 1; i <= N; i++) {
    const s = w.at(i / N);
    push([c[0] + s.rho * Math.cos(a0 + dir * s.a), o.bowlY + s.y, c[1] + s.rho * Math.sin(a0 + dir * s.a)], 3.2 - (1.5 * i) / N);
  }
  const swirl = points.length - 1;
  const last = points[swirl];
  for (let i = 1; i <= 8; i++) push([last[0] + (c[0] - last[0]) * Math.min(1, i / 2), last[1] * (1 - i / 8) - (b + 0.01) * (i / 8), last[2] + (c[1] - last[2]) * Math.min(1, i / 2)], 2.4);
  return { ...arc, swirl, profile: w.profile, lip: w.lip };
}

/** Billes de B que A peut servir, à peu près (avant l'horaire définitif). */
function demand(A, B) {
  const a = A.shots().map((s) => s.time + A.riser.span).sort((x, y) => x - y);
  let n = 0;
  let last = -9;
  for (const s of B.shots().map((q) => q.time - B.riser.span - 4.5).sort((x, y) => x - y)) {
    if (s - last < 0.45) continue;
    const i = lowerBound(a, s - 4);
    if (i < a.length && a[i] < s) [n, last] = [n + 1, s];
  }
  return n;
}

/**
 * Place les échanges (à appeler après le réseau et les compresseurs, avant les voies aériennes).
 * Remplit `trunks.exchanges`.
 */
export function* planExchangeSteps(ensemble, options = {}) {
  const o = { ...EXCHANGE, ...options };
  const tr = ensemble.trunks;
  tr.exchanges = [];
  const grid = floorGrid(ensemble, tr.options);
  const clearAt = skyIndex(ensemble);
  const closed = noGo(ensemble);
  yield;
  const belts = [];
  for (const l of tr.lines) {
    for (let s = 0; s <= l.maze.length; s += 0.12) belts.push(l.maze.pointAt(s));
    // Rigoles : quelques points seulement, on les suit de près.
    const ch = l.channel?.points ?? [];
    for (let i = 1; i < ch.length; i++) {
      const m = Math.max(1, Math.ceil(Math.hypot(ch[i][0] - ch[i - 1][0], ch[i][2] - ch[i - 1][2]) / 0.1));
      for (let k = 0; k <= m; k++) belts.push(ch[i].map((v, q) => ch[i - 1][q] + ((v - ch[i - 1][q]) * k) / m));
    }
  }
  const taken = []; // [x, z, rayon, hauteur]
  const arcs = [];
  const rings = []; // cerceaux déjà posés : seul leur propre vol les traverse
  // Tapis et rigoles, par cases de 1 m : seuls ceux d'à côté comptent (rayons de moins de 80 cm).
  const cells = new Map();
  for (const p of belts) {
    const [ci, ck] = [Math.floor(p[0]), Math.floor(p[2])];
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let k = ck - 1; k <= ck + 1; k++) {
        const key = i * 4096 + k;
        (cells.get(key) ?? cells.set(key, []).get(key)).push(p);
      }
  }
  const onBelt = (x, z, R) => {
    for (const p of R < 1 ? cells.get(Math.floor(x) * 4096 + Math.floor(z)) ?? [] : belts) if ((p[0] - x) ** 2 + (p[2] - z) ** 2 < R * R) return true;
    return false;
  };
  const free = (x, z, r, top) => {
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++) {
        const [px, pz] = [x + (i / 2) * r, z + (j / 2) * r];
        if (Math.hypot(px - x, pz - z) > r + 0.01) continue;
        const [ci, cj] = grid.toCell(px, pz);
        if (!grid.inside(ci, cj) || grid.blocked[grid.index(ci, cj)] || closed(px, pz)) return false;
      }
    if (onBelt(x, z, r + 0.16)) return false;
    if (taken.some((q) => Math.hypot(q[0] - x, q[1] - z) < r + q[2] + 0.1)) return false;
    if (arcs.some((a) => a.some((p) => p[1] < top + 0.2 && Math.hypot(p[0] - x, p[2] - z) < r + 0.12))) return false;
    for (let y = 0.1; y <= top; y += 0.15) if (!clearAt([x, y, z], r)) return false;
    return true;
  };
  /** Places au sol autour d'une estrade, du côté du public d'abord. */
  const spots = (g, r, top) => {
    const out = [];
    const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
    for (const off of [r + 0.12, r + 0.45, r + 0.9, r + 1.4]) {
      const [W, D] = [g.halfW + off, g.halfD + off];
      for (let q = -1; q <= 1.001; q += 0.2)
        for (const [lx, lz] of [[q * W, D], [W, q * D], [-W, q * D], [q * W, -D]]) {
          const [x, z] = [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz];
          out.push([x, z, off * 1.2 - 0.06 * z]);
        }
    }
    out.sort((p, q) => p[2] - q[2]);
    const good = [];
    for (const p of out) {
      if (good.length >= 9) break;
      if (good.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.5) && free(p[0], p[1], r, top)) good.push(p);
    }
    return good;
  };
  const boxes = ensemble.instruments.filter((i) => i.footprint && i.kind !== 'balls').map((i) => ({ g: i.footprint, top: Math.max(i.footprint.top ?? 0, i.footprint.ride?.top ?? 0) + 0.25, ride: i.footprint.ride }));
  const batteries = ensemble.passes?.batteries ?? [];
  /** Vol dégagé : ni bille, ni pièce, ni estrade, ni autre échange sur son chemin. */
  const flies = (arc, b) => {
    for (let i = 0; i <= arc.fly; i += 3) {
      const p = arc.points[i];
      if (Math.hypot(p[0], p[2]) > ensemble.stageRadius - 0.3 || !clearAt(p, b + o.air)) return false;
      for (const q of boxes) if (p[1] < q.top && (outside(q.g, p[0], p[2]) < 0.15 || (q.ride && outside(q.ride, p[0], p[2]) < 0.15))) return false;
      for (const q of batteries) if (p[1] < 3.4 && outside(q, p[0], p[2]) < 0.2) return false;
      for (const q of taken) if (p[1] < q[3] && Math.hypot(p[0] - q[0], p[2] - q[1]) < q[2] + b + 0.05) return false;
      for (const q of rings) if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < o.gateR + b + 0.08) return false;
      for (const other of arcs) for (const r of other) if (Math.abs(p[0] - r[0]) < 0.2 && Math.abs(p[1] - r[1]) < 0.2 && Math.abs(p[2] - r[2]) < 0.2) return false;
    }
    return true;
  };
  const sources = tr.lines.filter((l) => l.kind === 'back' && l.riser && l.rect);
  const targets = tr.lines.filter((l) => l.kind === 'feed' && l.riser && l.rect);
  const pairs = [];
  for (const A of sources)
    for (const B of targets) {
      if (A.instrument === B.instrument) continue;
      const D = Math.hypot(A.rect.center[0] - B.rect.center[0], A.rect.center[1] - B.rect.center[1]);
      if (D < o.reach[0] || D > o.reach[1]) continue;
      const n = demand(A, B);
      // Le plus d'échanges possible, de préférence en travers de toute la scène.
      if (n >= 12) pairs.push({ A, B, score: Math.min(n, 90) * (0.6 + D / 14) });
    }
  pairs.sort((p, q) => q.score - p.score);
  yield;
  const at = new Map();
  const spotsOf = (kind, l) => {
    const key = `${kind}${l.instrument}`;
    if (!at.has(key)) at.set(key, kind === 'm' ? spots(l.rect, o.mortarR, 1.1) : spots(l.rect, o.catchR, o.bowlY + 0.3));
    const [r, top] = kind === 'm' ? [o.mortarR, 1.1] : [o.catchR, o.bowlY + 0.3];
    return at.get(key).filter((p) => free(p[0], p[1], r, top)); // (rien ne s'y est posé depuis)
  };
  /** Le même échange, par un ou deux tremplins plantés en zigzag le long du trajet. */
  const places = new Map();
  const padFree = (p) => {
    const key = `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    if (!places.has(key)) places.set(key, free(p[0], p[1], o.padR, o.padY + 0.3));
    return places.get(key);
  };
  const bounced = (A, B, b) => {
    places.clear();
    let tries = 0;
    const [from, to] = [spotsOf('m', A), spotsOf('c', B)]; // (rien ne se pose pendant la recherche)
    const ways = [
      [[0.36, 1], [0.7, -1]],
      [[0.33, 1], [0.66, 1]],
      [[0.5, 1]],
      [[0.42, 1]],
      [[0.58, 1]],
    ];
    for (const way of ways)
      for (const m of from)
        for (const c of to) {
          const D = Math.hypot(c[0] - m[0], c[1] - m[1]);
          if (D < o.reach[0] - 1 || (way.length > 1 && D < o.far)) continue;
          const d = [(c[0] - m[0]) / D, (c[1] - m[1]) / D];
          for (const w of [0.9, -0.9, 1.7, -1.7, 0]) {
            const pads = way.map(([f, k]) => [m[0] + d[0] * D * f - d[1] * w * k, m[1] + d[1] * D * f + d[0] * w * k]);
            if (!pads.every(padFree)) continue;
            for (const apex of [3.6, 4.4, 5.2]) {
              if (++tries > 500) return null;
              const arc = planFlight(m, c, apex, b, o, pads);
              if (arc && flies(arc, b)) return { m, c, arc, pads };
            }
          }
        }
    return null;
  };
  const used = new Set();
  for (const { A, B } of pairs) {
    if (tr.exchanges.length >= o.most) break;
    if (used.has(A) || used.has(B)) continue;
    const b = A.ballRadius;
    let found = bounced(A, B, b);
    yield;
    if (!found) search: for (const apex of o.apex)
      for (const c of spotsOf('c', B))
        for (const m of spotsOf('m', A)) {
          const D = Math.hypot(c[0] - m[0], c[1] - m[1]);
          if (D < o.reach[0] - 1) continue;
          const arc = planFlight(m, c, apex, b, o);
          if (flies(arc, b)) {
            found = { m, c, arc, pads: [] };
            break search;
          }
        }
    yield;
    if (!found) continue;
    found.arc = planLanding(found.arc, found.c, b, o);
    used.add(A).add(B);
    for (const p of found.pads) taken.push([p[0], p[1], o.padR, o.padY + 0.3]);
    const clock = found.arc.times.reduce((a, q) => (a.push(a[a.length - 1] + q), a), [0]).slice(1);
    // Portiques : un à la montée, un à la descente, là où un mât tient au sol.
    const gates = [];
    for (const f of o.gates) {
      const i = Math.round(found.arc.fly * f);
      const p = found.arc.points[i];
      const [a, z] = [found.arc.points[i - 1], found.arc.points[i + 1]];
      const ring = (k) => clearAt([p[0], p[1] - o.gateR * k, p[2]], 0.16);
      // Le mât tient le bas du cerceau, que son inclinaison écarte de l'aplomb du centre.
      const h = [z[0] - a[0], z[1] - a[1], z[2] - a[2]];
      const [flat, all] = [Math.hypot(h[0], h[2]), Math.hypot(...h)];
      const foot = [p[0] + (h[0] / flat) * o.gateR * (h[1] / all), p[1] - (o.gateR * flat) / all, p[2] + (h[2] / flat) * o.gateR * (h[1] / all)];
      if (gates.some((q) => Math.abs(q.f - f) < (found.pads.length ? 0.17 : 0.3)) || p[1] < 2 || p[1] > 5 || !free(foot[0], foot[2], 0.16, foot[1]) || !ring(1) || !ring(-1)) continue;
      if (Math.hypot(p[0] - found.m[0], p[2] - found.m[1]) < o.mortarR + 0.25 || Math.hypot(p[0] - found.c[0], p[2] - found.c[1]) < o.catchR + 0.2 || gates.length > found.pads.length + 1) continue;
      const across = [-(z[2] - a[2]), z[0] - a[0]].map((v) => v / Math.hypot(z[0] - a[0], z[2] - a[2]));
      const side = [1, -1].every((k) => clearAt([p[0] + across[0] * o.gateR * k, p[1], p[2] + across[1] * o.gateR * k], 0.12));
      if (!side || boxes.some((q) => p[1] - o.gateR < q.top && outside(q.g, p[0], p[2]) < 0.3)) continue;
      if (arcs.some((a2) => a2.some((r) => Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]) < o.gateR + b + 0.1))) continue;
      gates.push({ f, at: p, heading: h, foot, delay: clock[i] });
      taken.push([foot[0], foot[2], 0.16, foot[1]]);
      rings.push(p);
    }
    taken.push([found.m[0], found.m[1], o.mortarR, 1.1], [found.c[0], found.c[1], o.catchR, o.bowlY + 0.1]);
    arcs.push(found.arc.points.slice(0, found.arc.fly + 1).filter((_, i) => i % 3 === 0));
    tr.exchanges.push({ from: A, to: B, ball: b, mortar: [found.m[0], 0, found.m[1]], bowl: [found.c[0], 0, found.c[1]], ...found.arc, gates, path: timedPath(found.arc.points, found.arc.times, 1), balls: [] });
  }
  return tr;
}

/**
 * Horaires des échanges (appelé par scheduleTrunks) : chaque note de B prend la plus ancienne
 * bille de A disponible, si le mortier a eu le temps de se recharger.
 */
export function scheduleExchanges(trunks, options = {}) {
  const o = { ...EXCHANGE, ...options };
  for (const x of trunks.exchanges ?? []) {
    x.balls = [];
    const A = x.from.balls;
    let i = 0;
    let last = -Infinity;
    for (const b of x.to.balls) {
      const join = b.enter - (x.to.channel?.total ?? 0); // instant où elle rejoint la file de B
      const fire = join - o.hidden - x.path.span;
      if (fire - last < o.rest) continue;
      while (i < A.length && A[i].time + x.from.riserSpan + o.load < fire - o.wait) i++;
      if (i >= A.length || A[i].time + x.from.riserSpan + o.load > fire) continue;
      A[i].to = x;
      b.from = { exchange: x, fire, join };
      x.balls.push({ fire, a: A[i].track, b: b.track });
      last = fire;
      i++;
    }
    // Trop peu de billes pour un mortier : elles rentrent au dépôt comme les autres.
    if (x.balls.length < o.least) {
      for (const b of A) if (b.to === x) b.to = null;
      for (const b of x.to.balls) b.from = null;
      x.balls = [];
    }
  }
}

/** Billes d'un échange en route à l'instant t : emit(bille, position, vitesse, part de sa nouvelle couleur). */
export function exchangeBalls(x, t, emit) {
  const p = [0, 0, 0];
  const v = [0, 0, 0];
  const [c0, c1] = [x.path.clock[x.fly], x.path.clock[x.swirl]];
  for (let i = lowerBound(x.balls, t - x.path.span, (q) => q.fire); i < x.balls.length && x.balls[i].fire <= t; i++) {
    const u = t - x.balls[i].fire;
    x.path.at(u, p, v);
    emit(x.balls[i], p, v, Math.min(1, Math.max(0, (u - c0) / (c1 - c0))));
  }
}

/** Recul du mortier (0..1) et temps écoulé depuis son dernier tir. */
export function mortarKick(x, t) {
  const i = lowerBound(x.balls, t + 1e-9, (q) => q.fire) - 1;
  if (i < 0) return { kick: 0, since: Infinity };
  const since = t - x.balls[i].fire;
  return { kick: since < 0.03 ? since / 0.03 : Math.exp(-(since - 0.03) * 9), since };
}

/** Enfoncement (m) d'une toile de tremplin, s secondes après que la bille l'a touchée. */
export function sag(bounce, s, o = EXCHANGE) {
  if (s < 0 || s > 3) return 0;
  if (s <= o.contact) return bounce.depth * Math.sin((Math.PI * s) / o.contact);
  const u = s - o.contact;
  return 0.035 * Math.exp(-7 * u) * Math.sin(17 * u) ** 2;
}
