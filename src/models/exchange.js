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
//
// Troisième façon : l'ascenseur (`kind: 'lift'`). Une tour de verre soufflée monte la bille au-dessus de
// la scène, d'où une voie à obstacles (link.js) la mène à la vasque de B.
//
// Un échange peut aussi être une voie directe (`kind: 'rail'`, voir link.js) : la bille quitte le
// parcours de A à sa crête et roule jusqu'à la vasque de B. Les premiers échanges posés forment la
// grande tournée (tour.js) : une même bille y passe d'instrument en instrument.

import { GRAVITY } from './ballistics.js';
import { vortex } from './vortex.js';
import { exitSpan, floorGrid, scheduleLines, timedPath } from './trunks.js';
import { TRENCH, passage, trenchTime } from './trench.js';
import { skyIndex, noGo } from './skyway.js';
import { lowerBound } from '../core/util.js';
import { ellipsePoint, riggingLayout } from '../core/rigging.js';
import { OBSTACLES, planLink } from './link.js';
import { bindTour, crestOf, joinTime, planTourSteps, wellsOf } from './tour.js';

export const EXCHANGE = {
  most: 20, // échanges au plus, tournée comprise
  extra: 6, // … et hors de la tournée
  rails: 10, // voies directes et ascenseurs essayés hors de la tournée
  liftY: [4.7, 5.6, 3.9], // hauteurs d'ascenseur essayées
  liftR: 0.2, // place au sol de sa tour
  liftSpeed: 2.4, // (m/s) l'air y pousse les billes
  slack: 1.2, // (s) attente au plus sous le plancher, au bout d'une voie directe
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
  load: 0.4, // (s) de la batterie de A (sans colonne de retour) à la face de son estrade, à couvert
  hidden: 0.5, // (s) de la face de l'estrade de B, s'il n'a pas de colonne, à sa file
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


const COARSE = [[0, 24], [12, 24], [6, 12], [3, 6]]; // un point sur trois, du plus espacé au plus serré

/** Distance au sol d'un point [x, z] au segment ab (points de la scène). */
const toSegment = (p, a, b) => {
  const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
  const f = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[2]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p[0] - a[0] - f * dx, p[1] - a[2] - f * dz);
};

/** Distance d'un point au rectangle orienté g (0 dedans). */
const outside = (g, x, z) => {
  let turn = turns.get(g);
  if (!turn) turns.set(g, (turn = [Math.cos(g.yaw), Math.sin(g.yaw)]));
  const dx = x - g.center[0];
  const dz = z - g.center[1];
  const u = Math.max(0, Math.abs(turn[0] * dx - turn[1] * dz) - g.halfW);
  const v = Math.max(0, Math.abs(turn[1] * dx + turn[0] * dz) - g.halfD);
  return u && v ? Math.sqrt(u * u + v * v) : u + v;
};
const turns = new WeakMap(); // cosinus et sinus de chaque rectangle

/** Vrai si p est à moins de r, sur les trois axes, d'un point du trajet `path` : par boîtes, du trajet entier puis de ses tronçons. */
const brushes = (path, p, r) => {
  let h = hulls.get(path);
  if (!h) hulls.set(path, (h = [boxOf(path, 0, path.length), Array.from({ length: Math.ceil(path.length / CHUNK) }, (_, k) => boxOf(path, k * CHUNK, Math.min(path.length, (k + 1) * CHUNK)))]));
  if (apart(h[0], p, r)) return false;
  for (let k = 0; k < h[1].length; k++) {
    if (apart(h[1][k], p, r)) continue;
    for (let i = k * CHUNK, end = Math.min(path.length, i + CHUNK); i < end; i++) {
      const t = path[i];
      if (Math.abs(p[0] - t[0]) < r && Math.abs(p[1] - t[1]) < r && Math.abs(p[2] - t[2]) < r) return true;
    }
  }
  return false;
};
const CHUNK = 12; // points d'un tronçon
const boxOf = (path, from, to) => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = from; i < to; i++) for (let c = 0; c < 3; c++) (b[c] = Math.min(b[c], path[i][c])), (b[c + 3] = Math.max(b[c + 3], path[i][c]));
  return b;
};
const apart = (b, p, r) => p[0] < b[0] - r || p[0] > b[3] + r || p[1] < b[1] - r || p[1] > b[4] + r || p[2] < b[2] - r || p[2] > b[5] + r;
const hulls = new WeakMap();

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

/** Pied du mortier ou de l'ascenseur d'un échange, [x, z] (aucun pour une voie qui part de la crête). */
const baseOf = (x) => (x.mortar ?? x.lift?.at) && [(x.mortar ?? x.lift.at)[0], (x.mortar ?? x.lift.at)[2]];

/** Bout d'une tranchée chez un instrument : le pied de sa colonne de verre, ou la face de son estrade la plus proche de p. */
function gateOf(l, p) {
  if (l.channel) return { at: l.channel.climb.C, y: l.channel.fork.at[1], extra: 0 };
  const g = l.zone ?? l.rect;
  const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
  const [dx, dz] = [p[0] - g.center[0], p[1] - g.center[1]];
  const clamp = (v, h) => Math.max(-h, Math.min(h, v));
  const [x, z] = [clamp(c * dx - s * dz, g.halfW - 0.1), clamp(s * dx + c * dz, g.halfD - 0.1)];
  return { at: [g.center[0] + c * x + s * z, g.center[1] - s * x + c * z], y: 0.05, extra: l.kind === 'feed' ? EXCHANGE.hidden : EXCHANGE.load };
}

/** Billes de B que A peut servir, à peu près (avant l'horaire définitif). */
function demand(A, B) {
  const a = A.balls.map((s) => s.time + exitSpan(A)).sort((x, y) => x - y);
  let n = 0;
  let last = -9;
  for (const s of B.balls.map((q) => joinTime(B, q) - 4).sort((x, y) => x - y)) {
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
    // De loin en loin d'abord : un vol qui bute sur quelque chose est écarté en quelques points.
    for (const [from, step] of COARSE) for (let i = from; i <= arc.fly; i += step) {
      const p = arc.points[i];
      if (Math.hypot(p[0], p[2]) > ensemble.stageRadius - 0.3 || !clearAt(p, b + o.air)) return false;
      for (const q of boxes) if (p[1] < q.top && (outside(q.g, p[0], p[2]) < 0.15 || (q.ride && outside(q.ride, p[0], p[2]) < 0.15))) return false;
      for (const q of batteries) if (p[1] < 3.4 && outside(q, p[0], p[2]) < 0.2) return false;
      for (const q of taken) if (p[1] < q[3] && Math.hypot(p[0] - q[0], p[2] - q[1]) < q[2] + b + 0.05) return false;
      for (const q of rings) if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < o.gateR + b + 0.08) return false;
      for (const other of arcs) if (brushes(other, p, 0.2)) return false;
    }
    return true;
  };
  tr.wells = wellsOf(ensemble);
  scheduleLines(tr);
  const sources = [...tr.lines.filter((l) => l.kind === 'back' && l.riser && l.rect), ...tr.wells];
  const targets = tr.lines.filter((l) => l.kind === 'feed' && l.rect);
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
    if (!at.has(key)) at.set(key, kind === 'm' ? spots(l.rect, o.mortarR, 1.1) : kind === 'l' ? spots(l.rect, o.liftR, o.liftY[2]) : spots(l.zone ?? l.rect, o.catchR, o.bowlY + 0.3));
    const [r, top] = kind === 'l' ? [o.liftR, o.liftY[2]] : kind === 'm' ? [o.mortarR, 1.1] : [o.catchR, o.bowlY + 0.3];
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
  // Ce qui est posé, pour pouvoir le retirer (la tournée change d'avis) ou savoir si rien n'a bougé.
  let version = 0;
  const snapshot = () => {
    const born = version;
    let at = null;
    return {
      same: () => version === born,
      mark: () => ((at = [taken, arcs, rings, tr.exchanges].map((l) => l.length)), version++),
      back: () => ([taken, arcs, rings, tr.exchanges].forEach((l, i) => (l.length = at[i])), version++),
    };
  };
  /** Là où une bille quitte le plateau de A quand elle n'a pas de rigole à elle : sommier d'un kit, bas d'un parcours de retour. */
  const exitOf = (l) => {
    if (l.exit || l.channel || !l.riser) return l.exit ?? null;
    const p = l.riser.points[l.riser.points.length - 1];
    return [p[0], p[1] - 0.07, p[2]];
  };
  /** Sortie d'un puits par la face de son estrade : `deck`, caniveau dans le plateau ; `at`, pied du tube au-dehors. */
  const deckExit = (l, m, x) => {
    const { rect: g } = l;
    const [ex, y, ez] = exitOf(l);
    if (y < 0.14) return null;
    const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
    const world = ([x, z]) => [g.center[0] + c * x + s * z, g.center[1] - s * x + c * z];
    const [lx, lz] = [c * (ex - g.center[0]) - s * (ez - g.center[1]), s * (ex - g.center[0]) + c * (ez - g.center[1])];
    const half = [g.halfW, g.halfD];
    const from = [lx, lz];
    const tries = [];
    for (const axis of [0, 1])
      for (const sign of [1, -1])
        for (const off of [0.16, 0.3, 0.45, 0.6])
          for (const shift of [0, 0.4, -0.4, 0.8, -0.8, 1.3, -1.3]) {
            const along = from[1 - axis] + shift;
            if (Math.abs(along) > half[1 - axis] - 0.35) continue;
            const out = sign * (half[axis] + off);
            const bend = axis ? [along, lz] : [lx, along];
            const C = world(axis ? [along, out] : [out, along]);
            const run = Math.abs(shift) + Math.abs(out - from[axis]);
            tries.push({ C, bend: world(bend), run, cost: run + off + Math.abs(C[0] - m[0]) + Math.abs(C[1] - m[1]) });
          }
    tries.sort((p, q) => p.cost - q.cost);
    // (La voie ou le tir qui en part ne doit pas revenir sur son tube.)
    const low = x.points.slice(0, x.fly + 1).filter((p) => p[1] < y + 0.3);
    // Il ne coupe pas le caniveau du grand huit, à la même profondeur.
    const sink = tr.lines.find((q) => q.instrument === l.instrument && q.sink)?.sink.flat;
    const crosses = ({ bend, C }) => sink?.some((b, i) => i && [[[ex, ez], bend], [bend, C]].some(([u, v]) => Array.from({ length: 21 }, (_, j) => u.map((w, h) => w + ((v[h] - w) * j) / 20)).some((r) => Math.hypot(r[0] - ex, r[1] - ez) > 0.3 && toSegment(r, sink[i - 1], b) < 0.17)));
    for (const p of tries) p.crosses = crosses(p) ? 1 : 0;
    tries.sort((p, q) => p.crosses - q.crosses || p.cost - q.cost);
    const q = tries.find(({ C }) => low.every((p) => Math.hypot(p[0] - C[0], p[2] - C[1]) > 0.25) && Math.hypot(C[0] - m[0], C[1] - m[1]) > 0.55 && free(C[0], C[1], 0.09, y + 0.05));
    return q ? { at: q.C, y, extra: 0, run: q.run / TRENCH.speed, deck: [[ex, y, ez], [q.bend[0], y, q.bend[1]]].filter((p, i) => !i || Math.hypot(p[0] - ex, p[2] - ez) > 0.02) } : null;
  };
  /** Passages sous plancher d'un échange : bouts et durées, avant de les creuser. */
  const settle = (x) => {
    const [m, c] = [baseOf(x), [x.bowl[0], x.bowl[2]]];
    if (m) {
      x.leave = (exitOf(x.from) && deckExit(x.from, m, x)) || gateOf(x.from, m);
      x.load = trenchTime(x.leave.at, m) + x.leave.extra + (x.leave.run ?? 0) + (x.lift ? x.lift.top / o.liftSpeed : 0);
    }
    x.enter = gateOf(x.to, c);
    x.hidden = trenchTime(c, x.enter.at) + x.enter.extra;
  };
  /** Un tir de mortier de A à B, par des tremplins si possible. Rien n'est posé avant `keep()`. */
  const shoot = (A, B) => {
    const b = A.ballRadius;
    let found = bounced(A, B, b);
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
    if (!found) return null;
    const { m, c, pads } = found;
    const arc = planLanding(found.arc, c, b, o);
    const x = { kind: 'mortar', from: A, to: B, ball: b, mortar: [m[0], 0, m[1]], bowl: [c[0], 0, c[1]], ...arc, gates: [], path: timedPath(arc.points, arc.times, 1), balls: [] };
    settle(x);
    const state = snapshot();
    x.fits = () => state.same();
    x.undo = () => state.back();
    x.keep = () => {
      state.mark();
      for (const p of pads) taken.push([p[0], p[1], o.padR, o.padY + 0.3]);
      x.gates.length = 0;
      hang(x, m, c, pads, b);
      taken.push([m[0], m[1], o.mortarR, 1.1], [c[0], c[1], o.catchR, o.bowlY + 0.1]);
      arcs.push(arc.points.slice(0, arc.fly + 1).filter((_, i) => i % 3 === 0));
      if (x.leave?.deck) taken.push([...x.leave.at, 0.1, x.leave.y + 0.1]);
      tr.exchanges.push(x);
    };
    return x;
  };
  /** Portiques d'un vol : un à la montée, un à la descente, là où un mât tient au sol. */
  const hang = (x, m, c, pads, b) => {
    const { gates } = x;
    for (const f of o.gates) {
      const i = Math.round(x.fly * f);
      const p = x.points[i];
      const [a, z] = [x.points[i - 1], x.points[i + 1]];
      const ring = (k) => clearAt([p[0], p[1] - o.gateR * k, p[2]], 0.16);
      // Le mât tient le bas du cerceau, que son inclinaison écarte de l'aplomb du centre.
      const h = [z[0] - a[0], z[1] - a[1], z[2] - a[2]];
      const [flat, all] = [Math.hypot(h[0], h[2]), Math.hypot(...h)];
      const foot = [p[0] + (h[0] / flat) * o.gateR * (h[1] / all), p[1] - (o.gateR * flat) / all, p[2] + (h[2] / flat) * o.gateR * (h[1] / all)];
      if (gates.some((q) => Math.abs(q.f - f) < (pads.length ? 0.17 : 0.3)) || p[1] < 2 || p[1] > 5 || !free(foot[0], foot[2], 0.16, foot[1]) || !ring(1) || !ring(-1)) continue;
      if (Math.hypot(p[0] - m[0], p[2] - m[1]) < o.mortarR + 0.25 || Math.hypot(p[0] - c[0], p[2] - c[1]) < o.catchR + 0.2 || gates.length > pads.length + 1) continue;
      const across = [-(z[2] - a[2]), z[0] - a[0]].map((v) => v / Math.hypot(z[0] - a[0], z[2] - a[2]));
      const side = [1, -1].every((k) => clearAt([p[0] + across[0] * o.gateR * k, p[1], p[2] + across[1] * o.gateR * k], 0.12));
      if (!side || boxes.some((q) => p[1] - o.gateR < q.top && outside(q.g, p[0], p[2]) < 0.3)) continue;
      if (arcs.some((a2) => a2.some((r) => Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]) < o.gateR + b + 0.1))) continue;
      gates.push({ f, at: p, heading: h, foot, delay: x.path.clock[i] });
      taken.push([foot[0], foot[2], 0.16, foot[1]]);
      rings.push(p);
    }
  };
  // Pont des projecteurs : une voie haute ne le traverse pas.
  const rig = riggingLayout(ensemble);
  const truss = Array.from({ length: 160 }, (_, i) => ellipsePoint(rig.ax, rig.az, (i / 160) * 2 * Math.PI)).map(([x, z]) => [x, z + rig.cz]);
  const pipes = (ensemble.air?.zones ?? []).flatMap((q) => q.drop ?? []);
  // Au départ, chaque morceau a ses obstacles préférés ; la tornade, seule à savoir avaler une grande
  // hauteur, part avec un handicap : elle sert déjà quand rien d'autre ne tient.
  const seed = ensemble.instruments.reduce((s, i) => s + (i.onsets?.length ?? 0), 0);
  const usage = Object.fromEntries(Object.keys(OBSTACLES).map((k, i) => [k, (((seed * 0.618 + i * 0.414 * (1 + (seed % 5))) % 1) + 1) % 1]));
  usage.tornado += 0.8;
  /** Une voie directe, de la crête du parcours de A à une vasque de B. */
  const railway = (A, B, crest, lift = null) => {
    const b = A.ballRadius;
    const own = lift ? null : boxes.find((q) => q.g === A.rect);
    // Son propre parcours, passé la crête, et le côté où il court : la voie le survole puis sort par l'arrière.
    const inOwn = (p) => {
      const [dx, dz] = [p[0] - own.g.center[0], p[2] - own.g.center[1]];
      return Math.sin(own.g.yaw) * dx + Math.cos(own.g.yaw) * dz;
    };
    const lane = own?.ride && inOwn([own.ride.center[0], 0, own.ride.center[1]]);
    const below = lift ? [] : A.riser.points.slice(crest.index + 14).filter((_, i) => i % 2 === 0);
    const open = (p, r, q) => {
      if (Math.hypot(p[0], p[2]) > ensemble.stageRadius - 0.25 || !clearAt(p, r)) return false;
      for (const g of boxes) {
        if (p[1] > g.top + r) continue;
        const d = outside(g.g, p[0], p[2]);
        // Au-dessus de son propre parcours, à la hauteur de sa crête, la voie est chez elle.
        if (g === own && p[1] > crest.at[1] - 0.6 && (q < 1.2 || (g.ride && (inOwn(p) - lane) * Math.sign(lane) > -own.ride.halfD - 0.1))) {
          if (q > 0.45 && below.some((t) => (p[0] - t[0]) ** 2 + (p[1] - t[1]) ** 2 + (p[2] - t[2]) ** 2 < (r + b + 0.02) ** 2)) return false;
          continue;
        }
        if (d < r + 0.06 || (g.ride && outside(g.ride, p[0], p[2]) < r + 0.06)) return false;
      }
      for (const g of batteries) if (p[1] < 3.4 && outside(g, p[0], p[2]) < r + 0.1) return false;
      for (const t of taken) if (p[1] < t[3] + r && (p[0] - t[0]) ** 2 + (p[2] - t[1]) ** 2 < (t[2] + r) ** 2) return false;
      for (const t of rings) if (Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]) < o.gateR + r) return false;
      for (const a of arcs) if (brushes(a, p, r + 0.14)) return false;
      if (Math.abs(p[1] - rig.rigY) < 0.75 && truss.some((t) => (p[0] - t[0]) ** 2 + (p[2] - t[1]) ** 2 < 0.36)) return false;
      return !pipes.some((t) => (p[0] - t[0]) ** 2 + (p[1] - t[1]) ** 2 + (p[2] - t[2]) ** 2 < (r + 0.25) ** 2);
    };
    const link = planLink(crest, spotsOf('c', B), b, { free, open, home: (p) => !lift && outside(A.rect, p[0], p[2]) < 0.35, grilY: rig.grilY, bowlR: o.bowlR, bowlY: o.bowlY }, usage, lift ? { roads: 14, tries: 50, each: 5 } : {});
    if (!link) return null;
    // Couloir d'entrée de la vasque, puis la spirale et la descente, comme au bout d'un vol.
    const points = [...link.world];
    const times = [...link.track.times];
    const e = points[points.length - 1];
    const L = [link.L[0], o.bowlY, link.L[1]];
    for (let i = 1; i <= 6; i++) {
      const p = [e[0] + ((L[0] - e[0]) * i) / 6, e[1] - (e[1] - L[1]) * (i / 6) ** 2, e[2] + ((L[2] - e[2]) * i) / 6];
      times.push(Math.hypot(...p.map((v, k) => v - points[points.length - 1][k])) / 2.4);
      points.push(p);
    }
    const fly = points.length - 1;
    const arc = planLanding({ points, times, fly, last: [L[0] - e[0], 0, L[2] - e[2]] }, link.c, b, o);
    const path = timedPath(arc.points, arc.times, 1);
    const delay = (q) => path.clock[Math.max(0, link.track.points.findIndex((p) => p[0] >= q))];
    const rail = { track: link.track, world: link.world, ups: link.ups, lead: [...points.slice(link.world.length - 1)], posts: link.posts, trunks: link.trunks, stands: link.stands, hangers: link.hangers, pads: link.pads.map((p) => ({ ...p, delay: delay(p.q) })), heading: crest.heading, crest: crest.index };
    const x = { kind: lift ? 'lift' : 'rail', from: A, to: B, ball: b, ...(lift ? { lift } : { crest: crest.time }), bowl: [link.c[0], 0, link.c[1]], ...arc, heading: [L[0] - e[0], L[2] - e[2]].map((v) => v / Math.hypot(L[0] - e[0], L[2] - e[2])), bounces: [], gates: [], rail, path, balls: [] };
    settle(x);
    const state = snapshot();
    const solid = () => [...link.posts, ...link.trunks.map((m) => [m.at[0], m.top, m.at[2]]), ...link.stands.map((m) => [m.at[0], m.top, m.at[2]]), ...link.pads.map((p) => p.at), ...(lift ? [[lift.at[0], lift.top, lift.at[2]]] : [])];
    // Tracée plus tôt : elle tient encore si rien ne s'est posé en travers depuis.
    x.fits = () => state.same() || (free(link.c[0], link.c[1], o.catchR, o.bowlY + 0.3) && solid().every((p) => free(p[0], p[2], 0.08, p[1] - 0.06)) && link.world.every((p, i) => i % 2 || link.track.points[i][0] < 0.6 || open(p, b + 0.12, link.track.points[i][0])));
    x.undo = () => {
      state.back();
      for (const m of link.track.menu) usage[m]--;
    };
    x.keep = () => {
      state.mark();
      x.gates.length = 0;
      for (const m of link.track.menu) usage[m] = (usage[m] ?? 0) + 1;
      for (const [x0, , z0, y] of [...link.posts.map((p) => [p[0], 0, p[2], p[1]]), ...link.trunks.map((m) => [m.at[0], 0, m.at[2], m.top]), ...link.stands.map((m) => [m.at[0], 0, m.at[2], m.top]), ...link.pads.map((p) => [p.at[0], 0, p.at[2], p.at[1]])]) taken.push([x0, z0, 0.09, y]);
      for (const h of link.rings) if (free(h.foot[0], h.foot[2], 0.07, h.foot[1])) {
        x.gates.push({ at: h.at, heading: h.heading, foot: h.foot, r: h.r, delay: delay(h.q) });
        taken.push([h.foot[0], h.foot[2], 0.07, h.foot[1]]);
      }
      taken.push([link.c[0], link.c[1], o.catchR, o.bowlY + 0.1]);
      if (lift) taken.push([lift.at[0], lift.at[2], o.liftR, lift.top + 0.3]);
      arcs.push(points.filter((_, i) => i % 2 === 0));
      if (x.leave?.deck) taken.push([...x.leave.at, 0.1, x.leave.y + 0.1]);
      tr.exchanges.push(x);
    };
    return x;
  };
  /** Un ascenseur au pied de A, et la voie qui en descend jusqu'à B. */
  const hopeless = new Set(); // ascenseurs déjà cherchés en vain (la scène ne fait que se remplir)
  const lifted = function* (A, B) {
    const pair = `${A.instrument},${B.instrument}`;
    if (hopeless.has(pair)) return null;
    const goal = (B.zone ?? B.rect).center;
    let tries = 0;
    for (const top of o.liftY)
      for (const m of spotsOf('l', A)) {
        if (!free(m[0], m[1], o.liftR, top + 0.3)) continue;
        const D = Math.hypot(goal[0] - m[0], goal[1] - m[1]);
        if (D < 3 || D > 19) continue;
        const a0 = Math.atan2(goal[1] - m[1], goal[0] - m[0]);
        for (const turn of [0, 0.6, -0.6]) {
          if (++tries > 12) return hopeless.add(pair), null;
          const heading = [Math.cos(a0 + turn), Math.sin(a0 + turn)];
          const x = railway(A, B, { at: [m[0] + heading[0] * 0.12, top, m[1] + heading[1] * 0.12], heading, index: 0 }, { at: [m[0], 0, m[1]], top });
          if (x) return x;
          yield;
        }
      }
    hopeless.add(pair);
    return null;
  };
  // D'abord la grande tournée, puis d'autres échanges entre les instruments qui n'y sont pas reliés.
  if (o.tour !== false) yield* planTourSteps(ensemble, { rail: railway, lift: lifted, mortar: shoot }, options.tourOptions);
  const used = new Set(tr.exchanges.flatMap((x) => [x.from, x.to]));
  const limit = Math.min(o.most, tr.exchanges.length + o.extra);
  // Des voies directes d'abord, tant qu'on en trouve sans trop chercher : du plus demandé au moins demandé.
  let rails = 0;
  for (const { A, B } of pairs) {
    if (rails >= o.rails || tr.exchanges.length >= limit) break;
    if (used.has(A) || used.has(B)) continue;
    const crest = crestOf(ensemble, A);
    rails++;
    const x = (crest && railway(A, B, crest)) || (yield* lifted(A, B));
    yield;
    if (!x) continue;
    x.keep();
    used.add(A).add(B);
  }
  for (const { A, B } of pairs) {
    if (tr.exchanges.length >= limit) break;
    if (used.has(A) || used.has(B)) continue;
    const x = shoot(A, B);
    yield;
    if (!x) continue;
    x.keep();
    used.add(A).add(B);
  }
  // Les échanges sont fixés : on creuse leurs tranchées, qui évitent les pieds de tout le monde.
  const ditches = tr.ditches;
  for (const x of tr.exchanges) {
    const m = baseOf(x);
    if (m) ditches.keep(...m, 0.2);
    const r = x.rail;
    for (const p of [...(r ? [...r.posts, ...[...r.trunks, ...r.stands, ...r.pads].map((q) => q.at)] : []), ...x.bounces.map((q) => q.at)]) ditches.keep(p[0], p[2], x.bounces.length ? 0.42 : 0.15, true);
    for (const q of x.gates) ditches.keep(q.foot[0], q.foot[2], 0.2, true);
    ditches.keep(x.bowl[0], x.bowl[2], 0.2);
    for (const q of [x.leave, x.enter]) if (q) ditches.keep(...q.at, 0.2);
  }
  for (const x of tr.exchanges) {
    const [m, c] = [baseOf(x), [x.bowl[0], x.bowl[2]]];
    const bottom = x.points[x.points.length - 1][1];
    const [a, b] = [m && ditches.dig(x.leave.at, m), ditches.dig(c, x.enter.at)];
    x.before = a && passage(a, x.leave.y, x.lift?.top ?? 0.12, x.load - x.leave.extra, x.ball, x.lift && x.points[0], x.leave.deck);
    x.after = b && passage(b, bottom, x.enter.y, x.hidden - x.enter.extra, x.ball);
    yield;
  }
  return tr;
}

/**
 * Horaires des échanges (appelé par scheduleTrunks) : chaque note de B prend la plus ancienne
 * bille de A disponible, si le mortier a eu le temps de se recharger.
 */
export function scheduleExchanges(trunks, options = {}) {
  const o = { ...EXCHANGE, ...options };
  bindTour(trunks);
  const legs = trunks.tour?.legs ?? [];
  for (const x of trunks.exchanges ?? []) {
    x.balls = [];
    const rail = x.kind === 'rail';
    const A = x.from.balls;
    const ready = (a) => a.time + (rail ? x.crest : exitSpan(x.from) + x.load);
    const joinOf = (b) => joinTime(x.to, b); // instant où elle prend sa place chez B, au pied de la machine
    const send = (a, b, fire) => {
      a.to = x;
      b.from = { exchange: x, fire, join: joinOf(b) };
      x.balls.push({ fire, a: a.track, b: b.track, gone: a, come: b });
    };
    // La bille de la tournée d'abord : rien ne passe avant elle.
    const at = legs.findIndex((l) => l.by === x);
    const star = at >= 0 && { a: legs[at].back, b: legs[at + 1].feed };
    if (star) send(star.a, star.b, (star.fire = rail ? ready(star.a) : joinOf(star.b) - x.hidden - x.path.span));
    let i = 0;
    let last = -Infinity;
    let taken = -Infinity;
    for (const b of x.to.balls) {
      if (b.from) continue;
      let fire = joinOf(b) - x.hidden - x.path.span;
      if (rail) {
        // Une voie n'attend pas : la dernière bille passée à la crête à temps, et l'aiguille a le temps de se coucher.
        while (i < A.length && ready(A[i]) <= fire) i++;
        let k = i - 1;
        while (k > taken && k >= 0 && fire - ready(A[k]) < o.slack && (A[k].to || !((A[k + 1]?.time ?? Infinity) - A[k].time > 0.1 && A[k].time - (A[k - 1]?.time ?? -Infinity) > 0.1))) k--;
        if (k < 0 || k <= taken || fire - ready(A[k]) >= o.slack || A[k].to) continue;
        fire = ready(A[k]);
        if (fire - last < o.rest || (star && Math.abs(fire - star.fire) < o.rest)) continue;
        send(A[k], b, fire);
        taken = k;
      } else {
        if (fire - last < o.rest || (star && Math.abs(fire - star.fire) < o.rest)) continue;
        while (i < A.length && (A[i].to || ready(A[i]) < fire - o.wait)) i++;
        if (i >= A.length || ready(A[i]) > fire) continue;
        send(A[i++], b, fire);
      }
      last = fire;
    }
    x.balls.sort((p, q) => p.fire - q.fire);
    // Trop peu de billes pour un mortier : elles rentrent au dépôt comme les autres.
    if (!star && x.balls.length < o.least) {
      for (const b of A) if (b.to === x) b.to = null;
      for (const b of x.to.balls) b.from = null;
      x.balls = [];
    }
    // Leur passage dans les tranchées : au pied de la colonne, elles sortent ou entrent par le bas.
    if (x.balls.length) for (const l of [x.before && x.from, x.after && x.to]) if (l?.channel) l.tapped = true;
    // Horaires,, avant le tir et après la vasque.
    if (x.before) x.before.queue = x.balls.map((q) => ({ ...q, in: q.gone.time + exitSpan(x.from) + x.leave.extra, out: q.fire }));
    if (x.after) x.after.queue = x.balls.map((q) => ({ ...q, in: q.fire + x.path.span, out: q.come.from.join - x.enter.extra }));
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
