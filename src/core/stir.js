// Ce que le décor entend : module pur. Un lieu vivant réagit à ce qui se joue, mais rarement et à propos : la vie se
// remarque par contraste avec le calme. Deux choses seulement :
//
//  - les sursauts : une attaque qui tranche avec ce qui la précède, de loin en loin (le sommet et les coups de lumière en
//    sont toujours). Les bancs de poissons éclatent, l'eau repoussée couche le varech, puis tout revient lentement ;
//  - la battue : les attaques appuyées, plus fréquentes, que suit un mouvement léger (la nage des méduses).
//
// Tout se lit à un instant donné, sans mémoire : un saut dans le morceau ou un film image par image donnent la même chose.

import { clamp, lowerBound, upperBound } from './util.js';

export const STIR = {
  chord: 0.04, // (s) ce qui frappe ensemble
  gap: 18, // (s) au moins entre deux sursauts : tout se remet en place, et l’on oublie qu’il y en aura un autre
  after: 1.5, // (s) ce qui suit l'attaque…
  before: 4, // … et ce qui la précède, dont elle doit trancher
  rise: 0.42, // de combien, en part du passage le plus fourni
  beat: 0.42, // (s) au moins entre deux temps de la battue
  around: 4, // (s) voisinage où une attaque doit être appuyée
  accent: 1.25, // … de combien de fois la moyenne
  burst: 0.14, // (s) départ des poissons
  hold: 0.7, // (s) avant qu'ils ne reviennent…
  regroup: 2.6, // … en tant de secondes (constante)
  dash: 0.5, // (s) temps qu'ils passent tournés vers leur fuite
  swell: 2.3, // (rad/s) balancement de l'eau repoussée…
  settle: 1.7, // … qui s'apaise (constante, s)
  delay: 0.45, // (s) le même, plus loin de la scène
  pulse: 0.3, // (s) retombée d'un temps de la battue
};

/**
 * @param ensemble résultat de buildEnsemble ; @param drops instants toujours marqués (planShow)
 * @returns { frights: [{ time, force }], beats: [{ time, force }] } dans l'ordre
 */
export function planStir(ensemble, drops = [], options = {}) {
  const o = { ...STIR, ...options };
  const notes = (ensemble.rosace?.seats.map((s) => [s.time, s.force ?? 0.7]) ?? ensemble.instruments.flatMap((i) => i.onsets.map((t) => [t, 0.7]))).sort((a, b) => a[0] - b[0]);
  const hits = [];
  for (const [time, force] of notes) {
    const last = hits.at(-1);
    if (last && time - last.time < o.chord) last.force += force;
    else hits.push({ time, force });
  }
  if (!hits.length) return { frights: [], beats: [] };
  const times = hits.map((h) => h.time);
  const sum = [0];
  for (const h of hits) sum.push(sum.at(-1) + h.force);
  const range = (a, b) => [lowerBound(times, a), lowerBound(times, b)];
  const flow = (a, b) => {
    const [i, j] = range(a, b);
    return (sum[j] - sum[i]) / (b - a);
  };
  const mean = (t) => {
    const [i, j] = range(t - o.around, t + o.around);
    return (sum[j] - sum[i]) / Math.max(1, j - i);
  };
  const [first, last] = [times[0], times.at(-1)];
  const most = Math.max(...hits.map((h) => flow(h.time, h.time + o.after)));
  const loudest = Math.max(...hits.map((h) => h.force));

  // Les plus tranchées d'abord ; aucune trop près d'une autre.
  const frights = drops.map((time) => ({ time, force: 1 }));
  const clear = (t) => frights.every((f) => Math.abs(f.time - t) >= o.gap);
  hits
    .filter((h) => h.time > first + o.before && h.time < last - 1)
    .map((h) => ({ time: h.time, score: (flow(h.time, h.time + o.after) - flow(h.time - o.before, h.time)) / most + 0.5 * clamp(h.force / (4 * mean(h.time)), 0, 1) }))
    .filter((h) => h.score > o.rise)
    .sort((a, b) => b.score - a.score)
    .forEach(({ time, score }) => clear(time) && frights.push({ time, force: clamp(0.45 + 0.5 * score, 0, 1) }));
  frights.sort((a, b) => a.time - b.time);

  const beats = [];
  for (const h of hits) {
    const near = beats.at(-1);
    if (h.force < o.accent * mean(h.time)) continue;
    if (!near || h.time - near.time >= o.beat) beats.push({ time: h.time, force: clamp(0.35 + (0.65 * h.force) / loudest, 0, 1) });
  }
  return { frights, beats };
}

const lastAt = (list, t) => list[upperBound(list, t, (x) => x.time) - 1];

/** L'eau repoussée, à l'instant t : une houle qui part de la scène, revient et s'apaise. */
function swell({ frights }, t, o) {
  let x = 0;
  for (const f of frights) {
    const s = t - f.time;
    if (s > 0 && s < o.settle * 6) x += f.force * Math.sin(o.swell * s) * Math.exp(-s / o.settle);
  }
  return x;
}

/** @returns { flee (0..1, dispersion), dash (0..1, tournés vers leur fuite), near, far (houle, -1..1), beat (0..1) } */
export function stirAt(plan, t, out = {}, o = STIR) {
  const f = lastAt(plan.frights, t);
  const s = f ? t - f.time : Infinity;
  const go = f ? f.force * (1 - Math.exp(-s / o.burst)) : 0;
  out.flee = s < Infinity ? go * Math.exp(-Math.max(0, s - o.hold) / o.regroup) : 0;
  out.dash = s < Infinity ? go * Math.exp(-s / o.dash) : 0;
  out.near = swell(plan, t, o);
  out.far = swell(plan, t - o.delay, o);
  const b = lastAt(plan.beats, t);
  out.beat = b ? b.force * Math.exp(-(t - b.time) / o.pulse) * (1 - Math.exp(-(t - b.time) / 0.03)) : 0;
  return out;
}
