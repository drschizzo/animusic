// Ce que les habitants savent du morceau : module pur. Ils connaissent la partition, et cela se voit :
//
//  - les entrées : un instrument reprend après un silence. Ceux qui s'y reposaient le quittent une seconde avant ; les drones y
//    braquent leur faisceau. L'œil est déjà là quand la note sonne ;
//  - la distribution : la scène est presque déserte au début, elle se peuple avec l'orchestre, tout le monde est là au sommet ;
//  - le silence de la fin : plus rien ne bouge, on écoute.

import { clamp, lerp, lowerBound, smoothstep } from './util.js';

export const CAST = {
  rest: 5, // (s) silence après lequel un instrument « entre »
  apart: 2.2, // (s) entre deux entrées qui ne sont pas des premières
  lead: 0.95, // (s) l'annonce précède la note
  early: 0.4, // part de la troupe déjà là au lever du rideau
  hush: [7, 2.5], // (s) avant la dernière note : où commence le calme, et le temps qu'il met à s'installer
};

/**
 * @param instruments [{ onsets }] ; @param frights sursauts (stir.js) ; @param last dernière note (s)
 * @returns { entrances: [{ time, k, first }], start, last, peak, presence(t), arrival(share), hush(t), coming(k, t), silent(k, t) }
 */
export function planCast(instruments, frights, last, options = {}) {
  const o = { ...CAST, ...options };
  const all = instruments.flatMap(({ onsets }, k) => Array.from(onsets, (time, i) => ({ time, k, first: i === 0, gap: i ? time - onsets[i - 1] : Infinity })).filter((e) => e.gap >= o.rest)).sort((a, b) => a.time - b.time);
  const entrances = [];
  for (const e of all) if (e.first || !entrances.length || e.time - entrances.at(-1).time >= o.apart) entrances.push({ time: e.time, k: e.k, first: e.first });
  const start = all[0]?.time ?? 0;
  const span = Math.max(1, last - start);
  // Le sommet : le dernier des plus grands sursauts, s'il n'est pas trop tôt.
  const most = Math.max(0, ...frights.map((f) => f.force));
  const top = frights.findLast((f) => f.force >= most * 0.97)?.time ?? 0;
  const peak = top > start + span * 0.5 ? Math.min(top, last - 4) : start + span * 0.72;
  const firsts = entrances.filter((e) => e.first).map((e) => e.time);
  const presence = (t) => {
    const played = firsts.length ? lowerBound(firsts, t + 1e-6) / firsts.length : 1;
    const x = clamp((t - start) / (peak - start), 0, 1);
    return t <= start ? o.early : clamp(lerp(o.early, 1, x * (0.55 + 0.45 * played)), 0, 1);
  };
  return {
    entrances,
    start,
    last,
    peak,
    presence,
    /** Quand arrive celui qui complète cette part de la troupe (-Infinity : il est là dès le début). */
    arrival(share) {
      if (share <= o.early) return -Infinity;
      let [a, b] = [start, peak];
      for (let i = 0; i < 24; i++) {
        const m = (a + b) / 2;
        if (presence(m) >= share - 1e-6) b = m;
        else a = m;
      }
      return b;
    },
    hush: (t) => smoothstep(clamp((t - last + o.hush[0]) / o.hush[1], 0, 1)),
    /** (s) avant la prochaine entrée de l'instrument. */
    coming(k, t) {
      const e = entrances.find((q) => q.k === k && q.time >= t);
      return e ? e.time - t : Infinity;
    },
    /** Se tait-il en ce moment ? (Rien depuis 1,5 s, rien avant 2,5 s.) */
    silent(k, t) {
      const on = instruments[k]?.onsets;
      if (!on) return true;
      const i = lowerBound(on, t - 1.5);
      return i >= on.length || on[i] > t + 2.5;
    },
  };
}
