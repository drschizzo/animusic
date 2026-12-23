// Écoute du morceau, pour le réalisateur : module pur. Trois questions, posées une fois :
//  - quelles notes entend-on vraiment (celles qui sortent du mix, pas celles qu'il recouvre) ?
//  - où tombent les temps et les accents, et lesquels comptent assez pour qu'on coupe dessus ?
//  - quelle est l'intensité du morceau, à chaque instant, rapportée à tout le morceau ?

import { lowerBound, clamp } from './util.js';

const STEP = 0.25; // (s) pas de la courbe d'intensité
const FADE = 0.7; // (s) une note tenue s'efface derrière celles qu'on attaque après elle

/**
 * Grille des temps d'un fichier MIDI : [{ time, bar }], `bar` vrai au premier temps d'une mesure.
 * @param header en-tête de @tonejs/midi (tempos, mesures, résolution)
 */
export function meterOf(header, end) {
  if (!header?.ppq || !(end > 0)) return [];
  const signatures = header.timeSignatures?.length ? header.timeSignatures : [{ ticks: 0, timeSignature: [4, 4] }];
  const out = [];
  for (const [i, s] of signatures.entries()) {
    const [n, d] = s.timeSignature;
    const next = signatures[i + 1]?.ticks ?? Infinity;
    // Première indication posée en cours de route (levée, fichier négligé) : elle vaut depuis le début.
    // Mesures composées (6/8, 9/8, 12/8) : on bat la noire pointée.
    const group = d === 8 && n % 3 === 0 && n > 3 ? 3 : 1;
    const step = ((header.ppq * 4) / d) * group;
    for (let k = i ? 0 : -Math.floor(s.ticks / step); ; k++) {
      const ticks = s.ticks + k * step;
      if (ticks >= next || out.length > 20000) break;
      const time = header.ticksToSeconds(ticks);
      if (time > end) break;
      out.push({ time, bar: Math.abs(k % (n / group)) < 1e-9 });
    }
  }
  return out;
}

/**
 * @param ensemble résultat de buildEnsemble ; `ensemble.meter` (facultatif) : grille des temps
 * @returns {
 *   heard: par instrument, [{ time, end, energy, heard }] : `heard` 0..1, à quel point l'oreille distingue cette note à son attaque ;
 *   accents: [{ time, weight }] : instants où l'on peut couper, 0..1 (1 : premier temps très marqué) ;
 *   intensity(t): 0 (le plus calme du morceau) .. 1 (le plus fort) ; pulse: voir swellAt et heatAt }
 */
export function listen(ensemble) {
  const inst = ensemble.instruments;
  const t0 = Math.min(0, ensemble.start);
  const t1 = Math.max(ensemble.end, t0 + 1);
  // Toutes les notes, dans l'ordre ; à défaut de volume connu, une attaque vaut une note moyenne.
  const all = inst.flatMap((ins, k) => (ins.loud?.length ? ins.loud : (ins.onsets ?? []).map((time) => ({ time, end: time + 0.3, energy: 0.05 }))).map((n) => ({ ...n, k }))).sort((a, b) => a.time - b.time);
  const times = all.map((n) => n.time);
  const heard = inst.map(() => []);
  const drums = inst.map((ins) => ins.kind === 'drums');
  for (const n of all) n.loud = n.energy ** 0.3; // sonie : +10 dB s'entendent deux fois plus fort
  for (const n of all) {
    let masked = 0;
    let peak = n.loud;
    let above = false; // une autre voix chante plus haut
    for (let j = lowerBound(times, n.time - 3); j < all.length && times[j] < n.time + 0.03; j++) {
      const m = all[j];
      const age = Math.max(0, n.time - m.time);
      if (m === n || (m.end <= n.time && age >= 0.12)) continue;
      const loud = m.loud * Math.exp(-age / FADE);
      peak = Math.max(peak, loud);
      // On ne masque bien que ce qui sonne dans le même registre. Les notes d'un même accord
      // sont un seul geste ; un coup de batterie est bref et sans hauteur.
      const near = drums[m.k] || drums[n.k] ? 0.2 : 0.12 + 0.88 * Math.exp(-(((m.midi ?? 60) - (n.midi ?? 60)) ** 2) / 98);
      masked += loud * (m.k === n.k ? 0.15 * near : near);
      if (!drums[m.k] && m.k !== n.k && (m.midi ?? 60) > (n.midi ?? 60) && loud > 0.6 * n.loud) above = true;
    }
    // L'oreille va à la voix du dessus, et s'habitue vite à un rythme de batterie.
    const pull = drums[n.k] ? 0.6 : above ? 0.6 : 1.15;
    const h = n.loud > 0 ? (pull * n.loud * clamp((n.loud / peak - 0.2) / 0.5, 0, 1)) / (n.loud + masked) : 0;
    heard[n.k].push({ time: n.time, end: n.end, energy: n.energy, heard: clamp(h, 0, 1) });
  }

  // Intensité : puissance lissée sur 1,5 s, rangée par rapport à tout le morceau (le rang, pas la
  // valeur : un morceau très compressé a lui aussi ses creux et ses sommets).
  const n = Math.ceil((t1 - t0) / STEP) + 1;
  const raw = new Float64Array(n);
  for (const x of all) raw[clamp(Math.round((x.time - t0) / STEP), 0, n - 1)] += Math.sqrt(x.energy);
  const smooth = Array.from(raw, (_, i) => {
    let s = 0;
    let w = 0;
    for (let q = -9; q <= 9; q++) {
      const g = Math.exp(-((q * STEP) ** 2) / (2 * 0.9 ** 2));
      s += (raw[i + q] ?? 0) * g;
      w += g;
    }
    return s / w;
  });
  const sorted = smooth.filter((v) => v > 1e-6).sort((a, b) => a - b);
  const top = sorted[Math.floor(sorted.length * 0.95)] || 1;
  // À moitié le rang, à moitié la valeur : un morceau égal d'un bout à l'autre reste égal.
  const level = smooth.map((v) => clamp(0.5 * (lowerBound(sorted, v) / Math.max(1, sorted.length)) + 0.5 * Math.min(1, v / top), 0, 1));
  const cumul = [0];
  for (let i = 0; i < n; i++) cumul.push(cumul[i] + 0.35 + level[i]);
  const pulse = { t0, cumul, level };

  // Accents : attaques regroupées à 30 ms près, pesées contre les plus fortes des quatre secondes voisines.
  const hits = [];
  for (const x of all) {
    const last = hits[hits.length - 1];
    if (last && x.time - last.time < 0.03) last.sum += Math.sqrt(x.energy);
    else hits.push({ time: x.time, sum: Math.sqrt(x.energy) });
  }
  const at = hits.map((h) => h.time);
  const strength = hits.map((h, i) => {
    let peak = h.sum;
    for (let j = lowerBound(at, h.time - 2); j < hits.length && at[j] < h.time + 2; j++) peak = Math.max(peak, hits[j].sum);
    return i >= 0 && peak ? h.sum / peak : 0;
  });
  // La grille ne sert que si le morceau la suit (un fichier joué librement garde souvent un tempo de façade).
  const grid = ensemble.meter ?? [];
  const near = (list, t, span, key = (x) => x) => {
    const i = lowerBound(list, t, key);
    return [list[i - 1], list[i]].some((x) => x !== undefined && Math.abs(key(x) - t) <= span);
  };
  let on = 0;
  let marked = 0;
  hits.forEach((h, i) => {
    if (strength[i] < 0.6) return;
    marked++;
    if (near(grid, h.time, 0.045, (b) => b.time)) on++;
  });
  const period = grid.length > 1 ? (grid[grid.length - 1].time - grid[0].time) / (grid.length - 1) : 1;
  const steady = grid.length > 4 && marked > 8 && on / marked > Math.max(0.3, (1.8 * 0.09) / period);
  const bars = steady ? grid.filter((b) => b.bar).map((b) => b.time) : [];
  const beats = steady ? grid.map((b) => b.time) : [];
  const accents = hits.map((h, i) => ({ time: h.time, weight: steady ? 0.5 * strength[i] + (near(bars, h.time, 0.045) ? 0.5 : near(beats, h.time, 0.045) ? 0.22 : 0) : strength[i] }));
  return { heard, accents, bars, intensity: (t) => heatAt(pulse, t), pulse };
}

/** Valeur d'une liste à la position x (fractionnaire). */
function along(list, x) {
  x = clamp(x, 0, list.length - 1);
  const i = Math.min(list.length - 2, Math.floor(x));
  return i < 0 ? list[0] : list[i] + (list[i + 1] - list[i]) * (x - i);
}

/** Avancement 0..1 de la musique entre a et b, à l'instant t : plus vite quand elle s'anime. */
export function swellAt({ t0, cumul }, a, b, t) {
  const at = (x) => along(cumul, (x - t0) / STEP);
  const [x, y] = [at(a), at(b)];
  return y > x ? clamp((at(t) - x) / (y - x), 0, 1) : 0;
}

/** Intensité à l'instant t, lue dans `pulse`. */
export const heatAt = ({ t0, level }, t) => along(level, (t - t0) / STEP);

/**
 * Meilleur instant de coupe autour de `target`, à ± `span` s : un accent marqué un peu plus loin
 * vaut mieux qu'une attaque quelconque tout près.
 * @returns l'instant, ou null
 */
export function bestAccent(accents, target, span, from = -Infinity, to = Infinity) {
  let best = null;
  let score = 0;
  for (let i = lowerBound(accents, target - span, (x) => x.time); i < accents.length && accents[i].time <= target + span; i++) {
    const { time, weight } = accents[i];
    if (time < from || time > to) continue;
    const s = weight + 0.15 - 0.45 * (Math.abs(time - target) / span);
    if (s > score || best === null) [best, score] = [time, s];
  }
  return best;
}
