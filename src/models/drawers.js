// Les tiroirs (machine unique, voir tower.js) : au refrain, la machine s'ouvre. Des vérins poussent les étages vers la
// salle, chacun d'autant que ses voisins et ses tuyaux le permettent, et ils se calent sur le premier temps ; le
// refrain passé, ils rentrent. Les billes ne s'arrêtent pas : le dernier tronçon droit de chaque voie, juste avant
// l'instrument, est un tube télescopique. Module pur.

import { analyzeSong } from '../core/sections.js';

export const DRAWERS = {
  most: 0.9, // (m) course, au plus
  least: 0.25, // … en deçà, l'étage reste fixe
  step: 0.05,
  overlap: 0.1, // recouvrement du manchon, tiré à fond
  open: 1.7, // (s) pour sortir…
  close: 2.4, // … et pour rentrer
  stagger: 0.3, // (s) d'une colonne à la suivante
  strong: 0.75, // un refrain : au moins cette part de l'intensité la plus forte…
  share: 0.5, // … et pas plus de cette part du morceau
  merge: 9, // (s) entre deux refrains plus proches, elle reste ouverte
};

/** Les passages les plus intenses du morceau : [[début, fin]…]. */
export function refrainsOf(ensemble, options = {}) {
  const o = { ...DRAWERS, ...options };
  const { sections } = analyzeSong(ensemble);
  if (sections.length < 2) return [];
  const long = ensemble.end - ensemble.start;
  const peak = Math.max(...sections.map((s) => s.energy));
  const kept = [];
  let sum = 0;
  for (const s of [...sections].sort((a, b) => b.energy - a.energy)) {
    const l = s.end - s.start;
    if (s.energy < peak * o.strong || (kept.length && sum + l > long * o.share)) break;
    if (l > long * 0.7) continue;
    kept.push([s.start, s.end]);
    sum += l;
  }
  const out = [];
  for (const [a, b] of kept.sort((p, q) => p[0] - q[0])) {
    if (out.length && a - out.at(-1)[1] < o.merge) out.at(-1)[1] = b;
    else out.push([a, b]);
  }
  return out;
}

/** Le plus long tronçon d'une voie qui file droit vers la salle : { from, to } (rangs de ses points), length. */
function legOf({ points }, last) {
  let best = null;
  for (let i = 1, a = 0; i <= points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    const straight = q && Math.abs(q[2] - p[2]) > 0.995 * Math.hypot(...q.map((v, k) => v - p[k])) && last(i);
    if (straight) continue;
    const length = Math.abs(points[i - 1][2] - points[a][2]);
    if (!best || length > best.length) best = { from: a, to: i - 1, length };
    a = i;
  }
  return best;
}

/** @returns { slides: Map(instrument → tiroir), spans, options } ou null */
export function drawersOf(tower, ensemble, clear, options = {}) {
  const o = { ...DRAWERS, ...options };
  const spans = refrainsOf(ensemble, o);
  if (!spans.length) return null;
  const T = tower.options;
  const units = [];
  const unitOf = new Map();
  for (const lane of tower.lanes) {
    if (!lane.row || lane.kit) continue;
    const column = tower.columns[lane.column];
    if (column.ring < 0) continue;
    const bay = tower.bays.find((b) => b.instrument === lane.instrument);
    const glass = (path, piece) => [path.points.indexOf(piece.points[0]), path.points.indexOf(piece.points.at(-1))];
    const [f0] = glass(lane.feed, lane.feed.pieces.at(-1));
    const [, b1] = glass(lane.back, lane.back.pieces[0]);
    const feed = legOf(lane.feed, (i) => i > f0);
    const back = legOf(lane.back, (i) => i <= b1);
    const unit = { most: Math.min(o.most, feed.length - o.overlap - 0.02, back.length - o.overlap - 0.02), travel: 0, of: [{ lane, bay, column, feed, back }] };
    units.push(unit);
    unitOf.set(lane.instrument, unit);
  }
  // Deux instruments qui se passent des billes (voir duo.js) avancent d'un même pas.
  for (const { from, to } of tower.duos) {
    const [a, b] = [unitOf.get(from.instrument), unitOf.get(to.instrument)];
    if (a === b || !a || !b) {
      for (const u of [a, b]) if (u && a !== b) u.most = 0;
      continue;
    }
    a.of.push(...b.of);
    a.most = Math.min(a.most, b.most);
    for (const q of b.of) unitOf.set(q.lane.instrument, a);
    units.splice(units.indexOf(b), 1);
  }
  // Un étage et ses voisins de colonne, tout le long de la course : l'un ne rentre jamais dans l'autre.
  const travelOf = (bay) => unitOf.get(bay.instrument)?.travel ?? 0;
  const free = ({ bay, column }) =>
    column.bays.every((q) => {
      if (q === bay) return true;
      const [low, high] = q.y < bay.y ? [q, bay] : [bay, q];
      const [l, h] = [travelOf(low), travelOf(high)];
      if (l === h) return true;
      for (let u = 0; u <= 1.001; u += 0.1)
        for (const [a, b, top] of low.boxes) if (top > high.y - T.air + 0.005 && high.boxes.some(([c, d]) => a + l * u < d + h * u && b + l * u > c + h * u) && !high.boxes.some(([c, d]) => a < d && b > c)) return false;
      return true;
    });
  // … ni ses tuyaux dans ceux des autres, où qu'en soient les uns et les autres.
  const roads = tower.lanes.flatMap((lane) =>
    [lane.feed, lane.back].map((path) => {
      const q = unitOf.get(lane.instrument)?.of.find((p) => p.lane === lane);
      const leg = q && (path === lane.feed ? q.feed : q.back);
      const pts = [];
      for (let s = 0; s <= path.length; s += 0.03) {
        const w = leg ? Math.max(0, Math.min(1, (s - path.cum[leg.from]) / (path.cum[leg.to] - path.cum[leg.from]))) : 0;
        pts.push([...path.pointAt(s), !leg ? 0 : path === lane.feed ? w : 1 - w]);
      }
      return { lane, pts, near: pts.filter((p) => p[3] > 0) };
    }),
  );
  // (Les passages d'un instrument à l'autre suivent leurs deux étages.)
  for (const { from, to, path } of tower.duos) roads.push({ lane: from, also: to, near: [], pts: Array.from({ length: Math.floor(path.length / 0.03) }, (_, i) => [...path.pointAt(i * 0.03), 1]) });
  // Vus de face, seuls des points proches peuvent se gêner : on les relève une fois, puis on ne regarde plus que leur z.
  const cell = 0.16;
  const grid = new Map();
  roads.forEach((road) => road.pts.forEach((q) => {
    const k = `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ road, q });
  }));
  const close = new Map(); // voie → [autre voie, z et part au repos des deux points, écart qu'il leur faut en z]
  for (const { lane, near } of roads) {
    if (!near.length) continue;
    const mates = new Set(tower.duos.flatMap((d) => (d.from === lane ? [d.to] : d.to === lane ? [d.from] : [])));
    if (!close.has(lane)) close.set(lane, []);
    for (const p of near) {
      const [cx, cy] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell)];
      for (let x = cx - 1; x <= cx + 1; x++)
        for (let y = cy - 1; y <= cy + 1; y++)
          for (const { road, q } of grid.get(`${x},${y}`) ?? []) {
            if (road.lane === lane || road.also === lane || mates.has(road.lane)) continue;
            const gap = lane.tube + road.lane.tube + 0.02;
            const flat = gap * gap - (p[0] - q[0]) ** 2 - (p[1] - q[1]) ** 2;
            if (flat <= 0 || (p[2] - q[2]) ** 2 < flat) continue; // (déjà voisins au repos)
            close.get(lane).push([road.lane, p[2], p[3], q[2], q[3], Math.sqrt(flat)]);
          }
    }
  }
  const apart = ({ lane }) => {
    const h = unitOf.get(lane.instrument).travel;
    return (close.get(lane) ?? []).every(([other, p, a, q, b, flat]) => p > q + travelOf(other) * b + flat || q > p + h * a + flat);
  };
  const fine = (q) => free(q) && apart(q);
  let moved = true;
  while (moved) {
    moved = false;
    for (const u of [...units].sort((a, b) => a.travel - b.travel)) {
      if (u.travel + o.step > u.most + 1e-9) continue;
      u.travel += o.step;
      if (u.of.every(fine)) moved = true;
      else u.travel -= o.step;
    }
  }
  for (const u of units) if (u.travel < o.least) u.travel = 0;
  // (Celui qui ne bouge plus peut en gêner un autre.)
  for (let again = true; again; ) {
    again = false;
    for (const u of units) if (u.travel && !u.of.every(fine)) (u.travel = 0), (again = true);
  }
  // Une colonne sort d'un bloc, avec celles que des passages lui attachent ; les autres suivent, l'une après l'autre.
  const groups = [];
  for (const u of units) {
    if (!u.travel) continue;
    const mine = new Set(u.of.map((q) => q.column));
    const same = groups.filter((g) => [...g].some((c) => mine.has(c)));
    for (const g of same) {
      groups.splice(groups.indexOf(g), 1);
      for (const c of g) mine.add(c);
    }
    groups.push(mine);
  }
  groups.sort((a, b) => Math.min(...[...a].map((c) => c.ring)) - Math.min(...[...b].map((c) => c.ring)));
  const slides = new Map();
  for (const u of units)
    for (const { lane, bay, column, feed, back } of u.of) {
      if (!u.travel) continue;
      const order = groups.findIndex((g) => g.has(column));
      const { clock: cf } = lane.feed;
      const { clock: cb } = lane.back;
      const slide = {
        bay,
        lane,
        travel: u.travel,
        wait: order * o.stagger,
        ahead: (groups.length - 1 - order) * o.stagger,
        feed: { ...feed, u0: cf[feed.from], u1: cf[feed.to] },
        back: { ...back, u0: cb[back.from], u1: cb[back.to] },
      };
      slides.set(lane.instrument, slide);
    }
  if (!slides.size) return null;
  for (const s of slides.values()) s.jacks = jacks(s, tower, clear);
  return { slides, spans, options: o };
}

/** Vérins : du châssis au dos de l'étage, là où rien ne passe. */
function jacks({ bay, lane, travel }, { options: T }, clear) {
  const rear = Math.min(...bay.boxes.map((b) => b[0]));
  const w = T.wall + 0.16;
  const found = [];
  const wide = bay.x1 - bay.x0;
  if (rear - w < travel + 0.1) return found;
  for (const part of [0.22, 0.78])
    search: for (let y = bay.y + 0.12; y < bay.y + bay.height * 0.7; y += 0.09)
      for (const dx of [0, 0.07, -0.07, 0.14, -0.14, 0.24, -0.24, 0.36, -0.36]) {
        const x = bay.x0 + wide * part + dx;
        if (x < bay.x0 + 0.08 || x > bay.x1 - 0.08 || found.some((q) => Math.abs(q.x - x) < 0.4)) continue;
        const line = [[x, y, w], [x, y, rear - 0.03]];
        if (!clear(line, 0.03, { bay, lane: null })) continue;
        clear.add(line, 0.024);
        found.push({ x, y, z0: w, z1: rear - 0.015 });
        break search;
      }
  return found;
}

const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10));

/** De combien l'étage d'un instrument est sorti à l'instant t (m). */
export function slideAt(tower, instrument, t) {
  const d = tower.drawers;
  const s = d?.slides.get(instrument);
  if (!s) return 0;
  if (d.held !== undefined) return s.travel * d.held; // (pour les contrôles : ouverte d'autant)
  const { open, close } = d.options;
  let u = 0;
  for (const [a, b] of d.spans) u = Math.max(u, ease((t - (a - open - s.ahead)) / open) * (1 - ease((t - b - s.wait) / close)));
  return s.travel * u;
}

/** Part de ce déplacement que suit une bille, `u` secondes après le départ de sa voie. */
export const followFeed = ({ feed: { u0, u1 } }, u) => Math.max(0, Math.min(1, (u - u0) / (u1 - u0)));
export const followBack = ({ back: { u0, u1 } }, u) => 1 - Math.max(0, Math.min(1, (u - u0) / (u1 - u0)));

/** Instants où elle commence à s'ouvrir. */
export const openings = ({ drawers: d }) => (d ? d.spans.map(([a]) => ({ time: a - d.options.open - Math.max(...[...d.slides.values()].map((s) => s.ahead)), done: a })) : []);
