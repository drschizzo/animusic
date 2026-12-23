// Scénario de couleurs : module pur. Comme un film d'animation, un morceau a un scénario de
// couleurs : chaque passage prend la couleur de son rôle, et un passage qui revient retrouve la
// sienne. Les ambiances suivaient l'ordre des sections, en boucle : la couleur changeait toutes
// les douze secondes sans rien dire de la musique.
//
//  - souffle : intro, pont, fin ; la palette est sobre et la salle en retrait ;
//  - trois couleurs de corps (couplet, thème, refrain…), une par orchestration : les sections
//    où jouent les mêmes instruments partagent la même ;
//  - sommet : le passage le plus intense, seul à recevoir la couleur la plus éclatante.
//
// `vivid` (0..1) dit combien la couleur s'exprime à chaque section : il suit l'intensité.
// Chaque thème dit laquelle de ses ambiances joue quel rôle (`script`, voir theme.js).

import { clamp } from './util.js';

export const BREATH = 0;
export const BODY = [1, 2, 3]; // du plus présent au plus rare
export const CLIMAX = 4;

export const SCRIPT_DEFAULTS = {
  calm: 0.38, // intensité (rapportée au sommet du morceau) sous laquelle un passage est un souffle
  calmShare: 0.35, // part du morceau que les souffles ne dépassent pas : au-delà, un morceau doux n'aurait qu'une teinte
  peak: 0.9, // … et au-dessus de laquelle il peut être le sommet
  peakShare: 0.2, // part du morceau que le sommet ne dépasse pas (au moins une section)
  late: 0.06, // à intensité proche, le sommet est plutôt vers la fin
  alike: 0.16, // écart d'orchestration sous lequel deux passages ont la même couleur
  chapter: 14, // (s) un changement de couleur plus court que ça est absorbé par ce qui l'entoure
};

/** Écart d'orchestration (0 : les mêmes instruments, 1 : rien en commun) entre deux passages. */
export function contrast(a, b) {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? 1 - ab / Math.sqrt(aa * bb) : aa || bb ? 1 : 0;
}

/**
 * Rôle et éclat de chaque section.
 * @param sections [{ start, end, energy }] ; @param prints orchestration de chaque section :
 *   part de son activité maximale (0..1) pour chaque instrument
 * @returns [{ role, vivid }]
 */
export function colorScript(sections, prints, options = {}) {
  const o = { ...SCRIPT_DEFAULTS, ...options };
  const n = sections.length;
  if (!n) return [];
  const length = (s) => s.end - s.start;
  const total = sections.reduce((s, x) => s + length(x), 0);
  const energies = sections.map((s) => s.energy);
  const [low, high] = [Math.min(...energies), Math.max(...energies)];
  const role = new Array(n).fill(null);

  // Souffles : nettement plus calmes que le sommet du morceau, les plus calmes d'abord.
  const byCalm = energies.map((_, i) => i).filter((i) => energies[i] < o.calm * high).sort((i, j) => energies[i] - energies[j]);
  let rest = 0;
  for (const i of byCalm) {
    if (rest && rest + length(sections[i]) > o.calmShare * total) continue;
    role[i] = BREATH;
    rest += length(sections[i]);
  }

  // Sommet : le passage le plus intense, élargi à ses voisins qui le valent ; puis ses reprises,
  // si elles durent. Un morceau d'une seule section, ou d'une intensité constante, n'en a pas.
  if (high - low > 0.1) {
    const rank = (i) => energies[i] + (o.late * i) / n;
    const strong = (i) => i >= 0 && i < n && role[i] === null && energies[i] >= o.peak * high;
    const best = energies.map((_, i) => i).filter(strong).sort((i, j) => rank(j) - rank(i));
    let used = 0;
    const fits = (time) => used + time <= o.peakShare * total;
    for (const top of best) {
      if (!strong(top)) continue; // déjà pris avec un voisin
      let [a, b] = [top, top];
      let time = length(sections[top]);
      while (true) {
        const next = [a - 1, b + 1].filter((i) => strong(i) && fits(time + length(sections[i]))).sort((i, j) => rank(j) - rank(i))[0];
        if (next === undefined) break;
        time += length(sections[next]);
        [a, b] = [Math.min(a, next), Math.max(b, next)];
      }
      if (used && (time < o.chapter || !fits(time))) continue;
      role.fill(CLIMAX, a, b + 1);
      used += time;
    }
  }

  // Corps : familles d'orchestration. On réunit les deux plus proches tant qu'elles se
  // ressemblent, puis tant qu'il y en a plus que de couleurs.
  const add = (a, b) => a.map((v, k) => v + b[k]);
  let groups = role.flatMap((r, i) => (r === null ? [{ ids: [i], sum: prints[i].map((v) => v * length(sections[i])), time: length(sections[i]) }] : []));
  while (groups.length > 1) {
    let best = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const d = contrast(groups[i].sum, groups[j].sum);
        if (!best || d < best.d) best = { d, i, j };
      }
    }
    if (best.d > o.alike && groups.length <= BODY.length) break;
    const [a, b] = [groups[best.i], groups[best.j]];
    groups = groups.filter((g) => g !== a && g !== b);
    groups.push({ ids: [...a.ids, ...b.ids], sum: add(a.sum, b.sum), time: a.time + b.time });
  }
  groups.sort((a, b) => b.time - a.time || a.ids[0] - b.ids[0]).forEach((g, k) => g.ids.forEach((i) => (role[i] = BODY[k])));

  // Chapitres : une couleur de corps qui ne fait que passer prend celle d'un voisin (jamais le sommet).
  for (let i = 0; i < n; ) {
    let j = i;
    while (j < n && role[j] === role[i]) j++;
    if (BODY.includes(role[i]) && sections[j - 1].end - sections[i].start < o.chapter) {
      const beside = [role[i - 1], role[j]];
      const near = beside.find((r) => BODY.includes(r)) ?? beside.find((r) => r === BREATH);
      if (near !== undefined) role.fill(near, i, j);
    }
    i = j;
  }

  // Éclat : l'intensité, étalée sur l'étendue du morceau ; le dernier cran est au sommet.
  return role.map((r, i) => {
    const x = high - low > 0.1 ? (energies[i] - low) / (high - low) : 0.6;
    return { role: r, vivid: r === CLIMAX ? 1 : r === BREATH ? 0.3 * x : clamp(0.25 + 0.55 * x, 0, 0.8) };
  });
}
