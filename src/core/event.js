// Le grand événement de chaque monde : module pur. Une seule fois par morceau, quelque chose de plus grand que la machine passe.
// Le sommet appartient à la rosace (apex.js) : lui vient à un autre moment, dans la seconde moitié, et le réalisateur lui donne
// un plan d'ensemble. Avant et après ce plan, la lumière le raconte déjà.

import { clamp, lerp, smoothstep } from './util.js';

export const EVENT = {
  from: 0.35, // jamais avant cette part du morceau
  tail: 9, // (s) ni si près de la fin
  apex: [7, 10.5], // (s) ni dans les parages du sommet
  least: 3.6, // (s) durée du plan qu'il lui faut
  most: 9, // (s) au-delà, le reste du plan retrouve son sujet
  hit: 5, // (s) un accent, juste avant ou au début du plan, l'annonce
};

const STAY = new Set(['finale', 'rose', 'arm', 'leap', 'hops']);

/**
 * @param o { shots, start, last, apex (s ou null), frights, beats, entrances (cast.js) }
 * @returns { start, end, index, side } : le plan qui lui revient ; null si le morceau n'a pas la place
 */
export function planEvent({ shots, start, last, apex = null, frights = [], beats = [], entrances = [], ...options }) {
  const o = { ...EVENT, ...options };
  let best = null;
  shots.forEach((s, index) => {
    const long = s.end - s.start;
    if (long < o.least || s.start < start + (last - start) * o.from || s.end > last - o.tail || STAY.has(s.type) || s.rosace) return;
    if (apex !== null && s.end > apex - o.apex[0] && s.start < apex + o.apex[1]) return;
    // (Qui joue pour la première fois garde son plan.)
    if (entrances.some((e) => e.first && e.time > s.start - 0.5 && e.time < s.end)) return;
    const hit = frights.reduce((m, f) => (f.time > s.start - o.hit && f.time < s.start + 1.2 ? Math.max(m, f.force) : m), 0);
    const score = 2 * hit + (s.type === 'wide' || s.type === 'oblique' || s.type === 'three' || s.type === 'low' ? 0.7 : 0) + clamp(long / 6, 0, 1) + 0.6 * ((s.start - start) / (last - start));
    if (!best || score > best.score) best = { score, index, start: s.start, end: Math.min(s.end, s.start + o.most), side: s.side < 0 || s.angle < 0 ? -1 : 1 };
  });
  if (!best) return null;
  // Le retour, sur un temps appuyé.
  const due = best.start + (best.end - best.start) * 0.66;
  const beat = beats.filter((b) => Math.abs(b.time - due) < 0.9).sort((a, b) => Math.abs(a.time - due) - Math.abs(b.time - due))[0];
  return { ...best, back: beat?.time ?? due };
}

const ramp = (t, a, b) => smoothstep(clamp((t - a) / (b - a), 0, 1));
/** Des néons qui lâchent ou reprennent : quelques ratés, de moins en moins. */
const stutter = (s, d) => (s <= 0 ? 0 : s >= d ? 1 : Math.sin(s * 61) + Math.sin(s * 97) > 1.1 - (2.4 * s) / d ? 1 : 0.08);

/**
 * Ce qu'il fait à la lumière du lieu, à l'instant t.
 * @returns out { sun, sky (parts gardées), gold (0..1, soleil rasant), rain, train (0..1), near (0..1, il est là) }
 */
export function omenAt(event, world, t, out = {}) {
  Object.assign(out, { sun: 1, sky: 1, gold: 0, rain: 0, train: 0, near: 0, dark: 0 });
  if (!event || t < event.start - 12 || t > event.end + 14) return out;
  const { start, end, back } = event;
  out.near = ramp(t, start - 3, start) * (1 - ramp(t, end, end + 3));
  if (world === 'neon') {
    // Le quartier saute à la coupe ; il ne reste que les billes et les pinceaux des drones.
    const off = t < start ? 0.55 * (1 - stutter(t - start + 0.5, 0.5)) * (t > start - 0.5) : 1;
    out.dark = clamp(off * (1 - stutter(t - back, 0.55)), 0, 1);
  } else if (world === 'temple') {
    const cloud = ramp(t, start - 9, start - 4) * (1 - ramp(t, back - 0.5, back + 1.1));
    out.rain = ramp(t, start - 5.5, start - 2.5) * (1 - ramp(t, back, back + 3));
    out.gold = ramp(t, back - 0.2, back + 1) * (1 - ramp(t, end + 2, end + 9));
    out.sun = lerp(1, 0.34, cloud) * (1 + 0.75 * out.gold);
    out.sky = lerp(1, 0.75, cloud);
  } else if (world === 'atelier') {
    out.train = ramp(t, start - 3.5, start - 2.2) * (1 - ramp(t, end + 0.6, end + 2));
  } else {
    out.sky = 1 - 0.28 * out.near;
  }
  return out;
}
