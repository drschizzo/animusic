// Doublures : quelles parties jouent la même ligne au même moment, à l'unisson ou à l'octave ?
// (module pur). L'arrangeur les réunit en une machine à étages (voir windTower.js).

import { lowerBound } from './util.js';

const TOGETHER = 0.04; // (s) deux attaques plus proches que cela n'en font qu'une à l'oreille
const DOUBLED = 0.7; // part des notes de la plus petite partie qu'une autre joue aussi
const ENOUGH = 20; // en dessous, une rencontre de hasard passerait pour une doublure
const MAX_TIERS = 4;
const MAX_COLUMNS = 18;

const byTime = (notes) => [...notes].sort((a, b) => a.time - b.time);

/**
 * Part des notes de `a` que `b` joue au même instant, à l'octave près, et l'écart (demi-tons,
 * multiple de 12) qui les sépare le plus souvent. Les deux listes sont triées par temps.
 */
export function doubling(a, b) {
  const gaps = new Map();
  let n = 0;
  for (const x of a) {
    let near = null;
    for (let i = lowerBound(b, x.time - TOGETHER, (y) => y.time); i < b.length && b[i].time <= x.time + TOGETHER; i++) {
      const d = b[i].midi - x.midi;
      if (d % 12 === 0 && (near === null || Math.abs(d) < Math.abs(near))) near = d;
    }
    if (near === null) continue;
    n++;
    gaps.set(near, (gaps.get(near) ?? 0) + 1);
  }
  const gap = [...gaps].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0;
  return { share: a.length ? n / a.length : 0, gap };
}

/**
 * Groupes de parties qui se doublent, parmi celles que `can` accepte. La plus fournie mène ;
 * les autres la rejoignent si elle (ou, à défaut, une partie déjà réunie) joue presque toutes leurs
 * notes. `gap` : écart d'octaves avec la ligne qui mène, si bien que midi − gap donne la colonne.
 * @returns [[{ part, gap }, …], …], chaque groupe du plus grave au plus aigu
 */
export function doubledGroups(parts, can = () => true, { tiers = MAX_TIERS } = {}) {
  const pool = parts.filter((p) => can(p) && p.notes.length >= ENOUGH).sort((a, b) => b.notes.length - a.notes.length);
  const sorted = new Map(pool.map((p) => [p, byTime(p.notes)]));
  const mean = ({ part }) => part.notes.reduce((s, n) => s + n.midi, 0) / part.notes.length;
  const taken = new Set();
  const groups = [];
  for (const lead of pool) {
    if (taken.has(lead)) continue;
    const group = [{ part: lead, gap: 0 }];
    const columns = new Set(lead.notes.map((n) => n.midi));
    for (const p of pool) {
      if (p === lead || taken.has(p) || group.length >= tiers) continue;
      const link = group.map((g) => ({ g, ...doubling(sorted.get(p), sorted.get(g.part)) })).find((d) => d.share >= DOUBLED);
      if (!link) continue;
      const gap = link.g.gap - link.gap;
      const own = new Set(p.notes.map((n) => n.midi - gap));
      if (new Set([...columns, ...own]).size > MAX_COLUMNS) continue;
      for (const c of own) columns.add(c);
      group.push({ part: p, gap });
    }
    if (group.length < 2) continue;
    for (const { part } of group) taken.add(part);
    groups.push(group.sort((a, b) => mean(a) - mean(b)));
  }
  return groups;
}
