// Le sommet du morceau : module pur. L'instant où la musique frappe le plus fort, une seule fois par morceau. La régie
// (show.js) l'annonce par une montée, une seconde de souffle coupé, puis allume d'un coup dans la rosace tout ce qu'on a
// entendu jusque-là ; le réalisateur est sur elle à ce moment précis (director.js, towerShots.js), puis recule.
//
// Le sommet n'est pas le passage le plus fourni, mais celui qui l'est et qui tranche avec ce qui le précède.

import { clamp, lowerBound } from './util.js';

export const APEX = {
  length: 75, // (s) un morceau plus court n'a pas de sommet à lui : il prendrait une trop grande part du film, et la finale le suivrait
  from: 0.3, // jamais dans ce premier tiers : il faut avoir quelque chose à rallumer
  tail: 17, // (s) ni si près de la fin que les deux événements se suivraient
  after: 6, // (s) ce qui suit, jugé d'un bloc
  before: 5, // (s) ce qui précède
  rise: 0.9, // poids de l'écart entre les deux
  late: 0.18, // à force égale, plutôt vers la fin
  shot: 7.5, // (s) durée du plan qui le montre
  least: 1.8, // (s) un reste de plan plus court que ça est absorbé
};

const BRIEF = new Set(['machine', 'flight', 'follow', 'rose', 'arm']);
const isRose = (s) => Boolean(s.rosace) || s.type === 'rose' || s.type === 'arm';

const known = new WeakMap();

/** Instant du sommet (s), sur une attaque du morceau ; null s'il n'y en a pas (morceau court, sans rosace). */
export function apexOf(ensemble) {
  if (!known.has(ensemble)) known.set(ensemble, ensemble.rosace ? find(ensemble) : null);
  return known.get(ensemble);
}

// (Lu sur les billes de la rosace, une par note : le même sommet, que la machine ou l'orchestre joue le morceau.)
function find({ rosace }) {
  const notes = rosace.seats.map((s) => [s.time, s.force ?? 0.7]);
  notes.sort((a, b) => a[0] - b[0]);
  if (notes.length < 40) return null;
  const times = notes.map((n) => n[0]);
  const [first, last] = [times[0], times.at(-1)];
  if (last - first < APEX.length) return null;
  const sum = [0];
  for (const [, v] of notes) sum.push(sum.at(-1) + v);
  const force = (a, b) => (sum[lowerBound(times, b)] - sum[lowerBound(times, a)]) / (b - a);
  let peak = 0;
  for (let t = first; t < last - APEX.after; t += 0.5) peak = Math.max(peak, force(t, t + APEX.after));
  // Une attaque : ce qui frappe ensemble, à 40 ms près.
  let best = null;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (i && t - times[i - 1] < 0.04) continue;
    if (t < first + (last - first) * APEX.from || t > last - APEX.tail) continue;
    const next = force(t, t + APEX.after) / peak;
    const gap = next - force(t - APEX.before, t) / peak;
    const hit = force(t - 0.001, t + 0.04) * 0.041;
    const score = next + APEX.rise * gap + (APEX.late * (t - first)) / (last - first) + 0.1 * clamp(hit / 4, 0, 1);
    if (!best || score > best.score) best = { t, score };
  }
  return best?.t ?? null;
}

/**
 * Pose le plan du sommet dans un découpage fini : ce qui est avant s'arrête net sur l'attaque, ce qui suit reprend après.
 * @param shots [{ start, end }] qui se suivent, modifié sur place ; @param shot ce que le réalisateur y montre
 */
export function insertApex(shots, at, shot) {
  if (at === null) return;
  const last = shots.at(-1);
  let end = Math.min(at + APEX.shot, last.start);
  // (Une coupe déjà prévue juste après tombe, elle aussi, sur la musique : on la garde.)
  const cut = shots.find((s) => s.start > at + APEX.shot - 2 && s.start < at + APEX.shot + APEX.least);
  if (cut) end = cut.start;
  if (end - at < 4) return;
  const before = shots.filter((s) => s.start < at);
  if (before.length > 1 && at - before.at(-1).start < APEX.least) {
    // (Un insert ou un vol reste bref : c'est alors le reste de plan qui prend sa place.)
    const [prev, scrap] = before.slice(-2);
    if (BRIEF.has(prev.type) && before.length > 2) {
      before.splice(-2, 1);
      scrap.start = prev.start;
    } else before.pop();
  }
  if (!before.length) return;
  before.at(-1).end = at;
  const rest = shots.filter((s) => s.end > end).map((s) => (s.start < end ? { ...s, start: end } : s));
  // Pas deux fois la roue de suite : le plan d'après la quitte pour un instrument.
  if (rest.length > 2 && isRose(rest[0])) {
    if (rest[0].end - at < APEX.shot + 2.2) end = rest[0].end;
    else rest[1].start = end;
    rest.shift();
  }
  rest[0].cut = true;
  shots.splice(0, shots.length, ...before, { ...shot, start: at, end, at, cut: true }, ...rest);
}
