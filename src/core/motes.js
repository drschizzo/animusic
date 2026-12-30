// Ce que chaque choc fait sauter de la matière : module pur. Un grain de sciure, une bulle, une goutte, un bout de papier, une
// étincelle ne vivent qu'un instant ; tout se lit à un instant donné, depuis la liste des frappes.

import { clamp, upperBound } from './util.js';

/** @param next tirage 0..1 ; @returns frappes retenues, dans l'ordre : [{ time, p, k, force, first (rang de son premier grain), n }] */
export function planMotes(lists, { each = 5, gap = 0.12, drums = 2.4, frights = [] } = {}) {
  const all = [];
  lists.forEach(({ strikes, drum }, k) => {
    let last = -Infinity;
    for (const { time, p } of strikes) {
      if (time - last < (drum ? gap / 2 : gap)) continue;
      // Après un silence, la première note en soulève davantage : la poussière a eu le temps de se poser.
      const rest = clamp((time - last) / 2, 0, 1);
      const hit = frights.find((f) => Math.abs(f.time - time) < 0.06);
      all.push({ time, p, k, force: (drum ? drums : 1) * (0.7 + 0.6 * rest) * (1 + (hit?.force ?? 0)) });
      last = time;
    }
  });
  all.sort((a, b) => a.time - b.time);
  let first = 0;
  for (const s of all) {
    s.n = Math.round(each * s.force);
    s.first = first;
    first += s.n;
  }
  return all;
}

/** Pour chaque grain en vie à l'instant t : `put(place dans la réserve, frappe, rang du grain, âge)`. Le plus récent garde sa place. */
export function liveMotes(plan, t, life, count, put) {
  let left = count;
  for (let i = upperBound(plan, t, (s) => s.time) - 1; i >= 0 && t - plan[i].time < life; i--) {
    const s = plan[i];
    if ((left -= s.n) < 0) return;
    for (let j = 0; j < s.n; j++) put((s.first + j) % count, s, s.first + j, t - s.time);
  }
}
