// Les billes qui jouent deux instruments (machine unique, voir tower.js). Le collecteur d'un instrument débouche
// dans le passage où la colonne voisine, plus loin du centre, reçoit ses billes : quand la partition s'y prête, la
// bille qui vient d'y jouer ne redescend pas à la cuve. Elle plonge dans la goulotte du voisin, plus bas, et y joue
// sa note, à la place d'une bille de l'élévateur. Module pur.

import { lowerBound } from '../core/util.js';

export const DUO = {
  drop: [0.25, 4.5], // (m) du collecteur à la goulotte du voisin
  wait: 0.45, // (s) d'attente derrière la trappe, au plus, au-delà de celle d'une bille ordinaire
  least: 4, // notes communes : en deçà, pas de passage
};

/**
 * @param tools { clear, track, lineUp, blocked } outils de tower.js
 * @returns [{ from, to, path, count }] ; les billes concernées portent `duo` (voir towerBalls)
 */
export function duosOf(tower, { clear, track, lineUp, blocked }, options = {}) {
  const o = { ...DUO, ...options };
  const { columns, lanes, bays } = tower;
  const bayOf = (l) => bays.find((b) => b.instrument === l.instrument);
  const found = [];
  for (const from of lanes) {
    if (!from.row || from.kit) continue;
    const c = columns[from.column];
    if (c.ring < 0) continue;
    for (const to of lanes) {
      const d = to.column === undefined ? null : columns[to.column];
      if (!to.row || to.kit || d.side !== c.side || d.ring !== c.ring + 1) continue;
      const Q = from.back.points[0];
      const E = to.feed.points[to.feed.points.length - 1];
      const drop = Q[1] - E[1];
      if (drop < o.drop[0] || drop > o.drop[1] || to.ballRadius !== from.ballRadius) continue;
      const x = d.side * (d.shaft0 - tower.options.turn);
      const T = track(from.ballRadius, tower.options);
      T.tube([Q, [x, Q[1] - 0.04, Q[2]], [x, Q[1] - 0.1, E[2]], [x, E[1] + 0.02, E[2]], E].filter((p, i, all) => !i || Math.hypot(...p.map((v, k) => v - all[i - 1][k])) > 0.03), 1.7 * Math.max(from.pace, to.pace), 0.1);
      const path = T.done();
      const middle = [];
      for (let s = 0.2; s <= path.length - 0.2; s += 0.04) middle.push(path.pointAt(s));
      if (middle.length < 3 || !clear(middle, from.tube, { bay: [bayOf(from), bayOf(to)], lane: [from, to] })) continue;
      const pairs = match(from, to, path, o);
      if (pairs.length >= o.least) found.push({ from, to, path, pairs });
    }
  }
  found.sort((a, b) => b.pairs.length - a.pairs.length);
  const out = [];
  for (const q of found) {
    if (out.some((p) => p.from === q.from || p.to === q.to)) continue;
    const middle = [];
    for (let s = 0.2; s <= q.path.length - 0.2; s += 0.04) middle.push(q.path.pointAt(s));
    if (!clear(middle, q.from.tube, { bay: [bayOf(q.from), bayOf(q.to)], lane: [q.from, q.to] })) continue;
    const pairs = settle(q, { lineUp, blocked });
    if (pairs.length < o.least) {
      for (const p of pairs) undo(p);
      lineUp(q.to.feeding);
      continue;
    }
    for (const { a, b } of pairs) {
      a.duo = { to: b };
      b.duo = { from: a, path: q.path, lane: q.from };
    }
    clear.add(middle, q.from.tube);
    out.push({ from: q.from, to: q.to, path: q.path, count: pairs.length });
  }
  return out;
}

/** Écart de temps entre deux billes à l'entrée de la goulotte, où deux tuyaux se rejoignent. */
const gapOf = (to, path) => (4.4 * to.ballRadius) / Math.min(path.slowest, to.feed.slowest, to.run);

/** Paires { a, b, time } : a, bille rendue par `from` ; b, bille attendue par `to` ; time, l'instant où a entre chez lui. */
function match(from, to, path, o) {
  const g = gapOf(to, path);
  const list = to.feeding;
  const out = [];
  let last = -1;
  for (const a of from.returning) {
    const time = a.time + path.span;
    // La première bille attendue qui pourrait encore l'être par celle-ci, dans l'ordre.
    for (let i = Math.max(last + 1, lowerBound(list, time - 1, (b) => b.time)); i < list.length && list[i].time < time + 1; i++) {
      const b = list[i];
      const latest = b.fired - (b.run.length + 0.04) / to.run;
      if (time > latest || time < Math.min(b.time, latest) - o.wait) continue;
      const before = list[i - 1] && (out.at(-1)?.i === i - 1 ? out.at(-1).time : list[i - 1].time);
      if ((before !== undefined && time < before + g) || (list[i + 1] && time > list[i + 1].time - g)) continue;
      out.push({ a, b, i, time, was: b.time });
      last = i;
      break;
    }
  }
  return out;
}

const undo = (p) => (p.b.time = p.was);

/** Deux billes venues par deux chemins (`time` : leur arrivée au bout du sien) se touchent-elles avant d'y être ? */
function touch(pb, b, pc, c, r) {
  const [p, q, v] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = Math.max(b.time - pb.span, c.time - pc.span, b.time - 1.5); t < b.time; t += 0.012) {
    pb.at(pb.span - (b.time - t), p, v);
    pc.at(pc.span - (c.time - t), q, v);
    if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 2.04 * r) return true;
  }
  return false;
}

/** Applique les paires, et rend à l'élévateur celles qui en gêneraient d'autres derrière leur trappe. */
function settle({ to, path, pairs }, { lineUp, blocked }) {
  const g = gapOf(to, path) - 1e-6;
  let kept = pairs;
  for (const p of kept) p.b.time = p.time;
  for (let pass = 0; pass < 12; pass++) {
    lineUp(to.feeding);
    const ours = new Set(kept.map((p) => p.b));
    const bad = new Set(blocked(to));
    to.feeding.forEach((b, i) => {
      const c = to.feeding[i + 1];
      // (Entre deux billes de l'élévateur, l'écart est déjà le bon.)
      if (c && (ours.has(b) || ours.has(c)) && c.time - b.time < g) bad.add(b).add(c);
      // (Les deux tuyaux n'en font qu'un avant l'entrée, et l'on n'y roule pas à la même allure.)
      for (const d of [c, to.feeding[i + 2]]) if (d && ours.has(b) !== ours.has(d) && touch(ours.has(b) ? path : to.feed, b, ours.has(d) ? path : to.feed, d, to.ballRadius)) bad.add(b).add(d);
    });
    const drop = kept.filter((p) => bad.has(p.b));
    if (!drop.length) return bad.size ? (kept.forEach(undo), []) : kept;
    drop.forEach(undo);
    kept = kept.filter((p) => !drop.includes(p));
  }
  kept.forEach(undo);
  return [];
}
