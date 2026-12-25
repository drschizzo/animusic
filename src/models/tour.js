// La grande tournée : une seule bille qui passe d'instrument en instrument, sans jamais rentrer au
// dépôt. Module pur (sans Three.js), en coordonnées de la scène.
//
// Une bille ne visite un instrument que pour y jouer une vraie note, à son heure. L'ordre des visites
// est donc un problème d'horaire : entrée chez B assez tôt pour sa note, sortie de A assez tôt pour
// B. `planTourSteps` cherche l'ordre qui en visite le plus, puis bâtit une liaison après l'autre
// (voie directe, link.js, ou mortier, exchange.js) ; si l'une ne trouve pas sa place, il
// recalcule la suite. `tourTrack` donne ensuite la bille à tout instant, pour la suivre de près.

import { frameOf } from './passes.js';
import { stationBall } from './ballistics.js';
import { laneBall } from './kitLane.js';
import { exitSpan, lineBalls } from './trunks.js';
import { passageBalls } from './trench.js';
import { lowerBound } from '../core/util.js';

export const TOUR = {
  wait: 5, // (s) au plus, dans la tranchée de verre ou dans le mortier, avant d'entrer
  beam: 500, // états gardés par rang dans la recherche
  tries: 260, // liaisons essayées au plus…
  rails: 14, // … dont voies directes (longues à tracer)…
  lifts: 14, // … et ascenseurs
  gift: 10, // (s) retard accepté pour prendre une voie à obstacles plutôt qu'un tir de mortier
};

/** Sorties sous l'estrade des instruments sans parcours de retour (batterie, cordes frottées). */
export function wellsOf(ensemble) {
  const out = [];
  ensemble.instruments.forEach((ins, k) => {
    const g = ins.footprint;
    if (!g) return;
    const base = { kind: 'well', instrument: k, rect: g, riserSpan: 0, balls: [] };
    if (ins.kind === 'drums' && ins.model.player === 'balls') {
      const kit = ins.model;
      const rolls = new Map(); // tour du kit de chaque bille, après sa frappe
      for (const lane of kit.lanes) for (const b of lane.balls) rolls.set(b.shot, { lane, b, end: b.out + (lane.path.length - b.s) / lane.options.speed });
      const byTime = new Map(kit.pieces.flatMap((p) => p.shots.map((h) => [h, p.station])));
      out.push({
        ...base,
        ballRadius: kit.options.ballRadius,
        // Du sommier, où finit la collerette, un caniveau du plateau la mène dehors (voir deckExit, exchange.js).
        exit: kit.lanes.length ? frameOf(ins).toWorld(kit.lanes[0].path.points.at(-1).map((v, i) => (i === 1 ? -0.07 : v))) : null,
        shots: () => [...byTime].map(([h, station]) => ({ time: rolls.get(h)?.end ?? h.time + (h.hold ?? 0) + station.after, track: h.track, strike: h.time, station, roll: rolls.get(h) })),
      });
    } else if (ins.model.ride && ins.model.bows) {
      const e = ins.model.ride.points.at(-1);
      out.push({ ...base, exit: frameOf(ins).toWorld([e[0], -0.07, e[2]]), ballRadius: ins.model.ride.ball, shots: () => ins.model.bows.flatMap((b) => b.strokes.map((s) => ({ time: s.start + 0.05, track: s.track, strike: s.start }))) });
    }
  });
  return out;
}

/** Crête du parcours de retour d'une ligne : là où une voie directe peut la quitter. */
export function crestOf(ensemble, line) {
  const machine = ensemble.instruments[line.instrument]?.model.row?.machines?.back;
  // Les vasques en escalier commencent dès la sortie de la colonne : rien ne passe au-dessus.
  if (line.kind !== 'back' || !line.riser || !machine?.crest || machine.parts.filter((p) => p.type === 'bowl' && p.y > line.riser.points[machine.crest][1] - 0.6 - (ensemble.instruments[line.instrument].riser ?? 0)).length) return null;
  const [p, q] = [line.riser.points[machine.crest], line.riser.points[machine.crest + 1]];
  const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
  return { at: p, index: machine.crest, heading: [(q[0] - p[0]) / l, (q[2] - p[2]) / l], time: line.riser.clock[machine.crest] };
}

/**
 * Instant où une bille venue d'ailleurs prend sa place chez un instrument : au pied de sa colonne de verre,
 * où elle entre par le bas, à la place de la bille qui ne viendra pas du dépôt. Sans colonne, sous
 * l'estrade : un tube soufflé la monte jusqu'à sa machine.
 */
export function joinTime(line, b) {
  if (line.channel) return b.enter - line.channel.total + line.channel.fork.u;
  const rise = line.riser ? Math.max(0, line.riser.points[0][1]) : 0;
  return b.leave - 0.2 - rise / 4;
}

/**
 * Passages possibles d'une bille chez chaque instrument : { join, out, crest, feed, note, back } triés
 * par entrée. `join` : elle prend sa place au pied de la machine ; `out` : elle passe sous le plancher,
 * au bout de son parcours ; `crest` : elle est au sommet du parcours de retour. Entre la rampe et la
 * cible, puis entre le collecteur et la colonne, les billes sont à couvert et se valent : elle joue
 * la première note qu'elle peut atteindre, et repart à la première place libre.
 */
function visitsOf(ensemble, tr) {
  return ensemble.instruments.map((ins, k) => {
    const feed = tr.lines.find((l) => l.kind === 'feed' && l.instrument === k);
    const back = tr.lines.find((l) => l.kind === 'back' && l.instrument === k && l.riser) ?? tr.wells.find((w) => w.instrument === k);
    if (!feed || !back) return null;
    const crest = crestOf(ensemble, back);
    const byStrike = new Map(back.balls.map((b) => [key(b), b]));
    const list = [];
    for (const b of feed.balls) {
      const i = lowerBound(feed.balls, b.time - 1e-6, (q) => q.due);
      let note = feed.balls[i];
      for (let j = i; j < feed.balls.length && feed.balls[j].due < b.time + 1; j++) if (feed.balls[j].track === b.track) {
        note = feed.balls[j];
        break;
      }
      const after = note && byStrike.get(key(note));
      const out = after && back.balls[lowerBound(back.balls, after.due - 1e-6, (q) => q.time)];
      // (Jamais une bille que la file a trop retardée : elle attendrait hors de vue.)
      if (out && Math.abs(note.due - note.time) < 0.6 && out.time - after.due < 0.6) list.push({ join: joinTime(feed, b), out: out.time + exitSpan(back), crest: crest ? out.time + crest.time : Infinity, feed: b, note, after, back: out });
    }
    list.sort((p, q) => p.join - q.join);
    return list.length ? { k, feed, back, crest, list } : null;
  });
}

/** Une note : son instant et sa cible (une bille d'alimentation et sa bille de retour ont la même). */
let ids = new WeakMap();
let count = 0;
const idOf = (o) => (o ? (ids.get(o) ?? (ids.set(o, ++count), count)) : 0);
const key = (b) => `${b.strike.toFixed(5)}/${idOf(b.station)}`;

/** Durée probable d'une voie directe, d'après la distance ; infinie au-delà de sa portée. */
function railSpan(A, B) {
  const [a, b] = [A.back.rect, B.feed.zone ?? B.feed.rect].map((g) => g.center);
  const D = Math.hypot(a[0] - b[0], a[1] - b[1]);
  return D > 20 ? Infinity : 4 + 0.36 * D;
}

/** Les billes de la tournée, retrouvées parmi celles d'un horaire refait (scheduleTrunks). */
export function bindTour(tr) {
  for (const leg of tr.tour?.legs ?? []) {
    leg.feed = leg.line.balls.find((b) => key(b) === key(leg.feed)) ?? leg.feed;
    leg.note = leg.line.balls.find((b) => key(b) === key(leg.note)) ?? leg.note;
    leg.back = leg.exit.balls.find((b) => key(b) === key(leg.back)) ?? leg.back;
  }
}

/**
 * Suite de visites qui passe par le plus d'instruments, par recherche en faisceau.
 * @param spans durée des liaisons déjà tracées (`rail3,5`…), infinie pour celles qui ne tiennent pas
 */
function bestOrder(nodes, spans, o, hope) {
  const N = nodes.length;
  let layer = nodes.flatMap((n, k) => (n ? [{ mask: 1 << k, k, visit: n.list[0], prev: null, value: n.list[0].join }] : []));
  let best = layer[0] ?? null;
  while (layer.length) {
    const next = new Map();
    for (const s of layer)
      for (let k = 0; k < N; k++) {
        if (s.mask & (1 << k) || !nodes[k]) continue;
        const { list } = nodes[k];
        for (const by of ['rail', 'lift', 'mortar']) {
          const span = spans.get(`${by}${s.k},${k}`) ?? (hope[by] ? hope[by] - 1 + railSpan(nodes[s.k], nodes[k]) : Infinity);
          const ready = (by === 'rail' ? s.visit.crest : s.visit.out) + span;
          if (!(ready < Infinity)) continue;
          const i = lowerBound(list, ready, (v) => v.join);
          if (i >= list.length || list[i].join > ready + o.wait) continue;
          const mask = s.mask | (1 << k);
          const id = mask * 32 + k;
          const old = next.get(id);
          // Une voie à obstacles vaut quelques secondes de plus : on y voit la bille tout du long.
          const gifts = (s.gifts ?? 0) + (by === 'mortar' ? 0 : 1);
          const value = list[i].join - o.gift * gifts;
          if (!old || value < old.value) next.set(id, { mask, k, by, visit: list[i], prev: s, gifts, value });
        }
      }
    layer = [...next.values()].sort((a, b) => a.value - b.value).slice(0, o.beam);
    if (layer.length) best = layer[0];
  }
  const out = [];
  for (let s = best; s; s = s.prev) out.unshift(s);
  return out;
}

/**
 * Bâtit la tournée. `build.rail(A, B)` et `build.mortar(A, B)` posent une liaison entre deux lignes
 * et la rendent ({ path, … }), ou null. Remplit `trunks.tour` : { legs: [{ instrument, feed, back,
 * line, exit, by }] }.
 */
export function* planTourSteps(ensemble, build, options = {}) {
  const o = { ...TOUR, ...options };
  const tr = ensemble.trunks;
  const nodes = visitsOf(ensemble, tr);
  const spans = new Map();
  const drawn = new Map(); // liaisons tracées, posées ou non
  const set = (key, link) => (link ? drawn.set(key, link) : drawn.delete(key), spans.set(key, link ? Math.max(spans.get(key) ?? 0, link.path.span + link.hidden + (link.load ?? 0)) : Infinity));
  // (Une durée ne fait que croître d'un tracé à l'autre : l'ordre ne peut pas osciller sans fin ; arrivée
  // plus tôt que prévu, la bille attend sous le plancher.)
  // Un mortier se calcule vite : on sait d'avance lesquels tiennent. Les voies, à mesure.
  for (const [a, A] of nodes.entries()) {
    if (A) for (const [b, B] of nodes.entries()) if (B && a !== b) {
      set(`mortar${a},${b}`, build.mortar(A.back, B.feed));
      yield;
    }
  }
  let [rails, lifts] = [0, 0];
  let laid = []; // … et posées, dans l'ordre de la tournée
  let plan = [];
  for (let tries = 0; tries < o.tries; ) {
    plan = bestOrder(nodes, spans, o, { rail: rails < o.rails && 1, lift: lifts < o.lifts && 4 });
    const keys = plan.slice(1).map((s) => `${s.by}${s.prev.k},${s.k}`);
    let n = 0;
    while (n < laid.length && laid[n].key === keys[n]) n++;
    while (laid.length > n) laid.pop().link.undo();
    if (n === keys.length) break;
    const [key, to] = [keys[n], plan[n + 1]];
    const [A, B] = [nodes[to.prev.k], nodes[to.k]];
    let link = drawn.get(key);
    if (!link?.fits()) {
      tries++;
      if (to.by === 'mortar') link = build.mortar(A.back, B.feed);
      else if (to.by === 'lift') link = lifts++ < o.lifts ? yield* build.lift(A.back, B.feed) : null;
      else link = rails++ < o.rails ? build.rail(A.back, B.feed, A.crest) : null;
      yield;
    }
    set(key, link);
    if (!link) continue;
    link.keep();
    laid.push({ key, link }); // (l'ordre peut encore changer, maintenant que sa durée est connue)
  }
  // À court d'essais : on s'arrête à la dernière liaison posée.
  const legs = plan.slice(0, laid.length + 1).map((s, i) => ({ instrument: s.k, line: nodes[s.k].feed, exit: nodes[s.k].back, feed: s.visit.feed, note: s.visit.note, after: s.visit.after, back: s.visit.back, visit: s.visit, by: laid[i]?.link }));
  if (legs.length < 2) return null;
  tr.tour = { legs, count: legs.length, total: nodes.filter(Boolean).length };
  return tr.tour;
}

/**
 * Trajet complet de la bille de la tournée, relevé à pas constant : de sa sortie du dépôt à son
 * retour, frappes comprises. Là où elle est à couvert (sous le plancher, dans une rampe), le trajet
 * est continu mais `seen` vaut 0.
 * @returns { t0, t1, rate, points: Float32Array, seen: Uint8Array, stops: [{ time, instrument, in, out }] }
 */
export function tourTrack(ensemble, rate = 60) {
  const tr = ensemble.trunks;
  const legs = tr?.tour?.legs; // (la machine unique n'a pas de réseau, donc pas de tournée)
  if (!legs?.length) return null;
  const first = legs[0];
  const end = legs[legs.length - 1];
  // (elle attend longtemps à couvert dans certaines files : on la prend quand elle monte)
  const t0 = Math.max(first.feed.leave, first.note.strike - 8);
  // (sans raccord entre sa colonne et son tapis, la dernière bille rentre à couvert : le voyage finit là)
  const t1 = end.back.time + (end.exit.channel ? end.exit.after : end.exit.riserSpan || 0.4);
  const n = Math.max(2, Math.ceil((t1 - t0) * rate));
  const points = new Float32Array(n * 3);
  const seen = new Uint8Array(n);
  const p = [0, 0, 0];
  const set = (i, q) => {
    points.set(q, i * 3);
    seen[i] = 1;
  };
  const each = (a, b, f) => {
    for (let i = Math.max(0, Math.ceil((a - t0) * rate)); i < n && t0 + i / rate <= b; i++) {
      const q = f(t0 + i / rate);
      if (q) set(i, q);
    }
  };
  legs.forEach((leg, k) => {
    const { feed, back, line, exit } = leg;
    const inst = ensemble.instruments[leg.instrument];
    const f = frameOf(inst);
    const from = k ? feed.from.join : t0;
    const on = (l, ball) => (t) => {
      let q = null;
      lineBalls(tr, l, t, (b, at) => b === ball && (q = [...at]));
      return q;
    };
    each(from, feed.fired ?? feed.time + 0.02, on(line, feed));
    const { note, after } = leg;
    const { station } = note;
    if (station) {
      const hold = note.hold ?? 0;
      const world = note.world ? (q) => q : f.toWorld;
      each(note.strike - station.before, note.strike + hold + station.after, (t) => stationBall(station, t - note.strike, p, hold, note.hops) && world(p));
    }
    if (after.roll) each(after.roll.b.out, after.roll.end, (t) => laneBall(after.roll.lane, after.roll.b, t, p) && f.toWorld(p));
    if (exit.kind === 'back') each(back.time - (back.span ?? 0), back.time + exit.after, on(exit, back));
    if (leg.by) {
      const x = leg.by;
      const { fire } = legs[k + 1].feed.from;
      const v = [0, 0, 0];
      each(fire, fire + x.path.span, (t) => (x.path.at(t - fire, p, v), p));
      for (const run of [x.before, x.after]) {
        const q = run?.queue.find((e) => e.fire === fire);
        if (q) each(q.in, q.out, (t) => {
          let at = null;
          passageBalls(run, t, (e, r) => e === q && (at = [...r]));
          return at;
        });
      }
    }
  });
  // À couvert : en ligne droite d'une apparition à la suivante, départ et arrivée en douceur.
  for (let i = 0, a = -1; i < n; i++) {
    if (!seen[i]) continue;
    if (a < 0) for (let j = 0; j < i; j++) points.copyWithin(j * 3, i * 3, i * 3 + 3);
    else
      for (let j = a + 1; j < i; j++) {
        const u = (j - a) / (i - a);
        const e = u * u * (3 - 2 * u);
        for (let c = 0; c < 3; c++) points[j * 3 + c] = points[a * 3 + c] + (points[i * 3 + c] - points[a * 3 + c]) * e;
      }
    a = i;
  }
  for (let i = n - 1, a = -1; i >= 0; i--) {
    if (seen[i]) break;
    if (a < 0) for (a = i; a >= 0 && !seen[a]; a--);
    if (a >= 0) points.copyWithin(i * 3, a * 3, a * 3 + 3);
  }
  const stops = legs.map((leg) => ({ instrument: leg.instrument, time: leg.note.strike, track: leg.note.track, in: leg.feed.from?.join ?? t0, out: leg.by ? leg.visit.crest < Infinity && leg.by.kind === 'rail' ? leg.visit.crest : leg.visit.out : t1 }));
  return { t0, t1, rate, count: n, points, seen, stops };
}

