// Consort de violes (cordes frottées de la machine unique) : module pur.
//
// De vrais instruments, du violoncelle au violon, debout côte à côte ; chacun porte quatre cordes, une par
// hauteur (ou par petit groupe de hauteurs voisines), et deux archets qui les traversent à la taille : celui de droite pour les deux graves, celui de
// gauche pour les deux aiguës. La bille se pose dans une coupelle, sous l'instrument, et y reste le temps de la
// note : son poids pose l'archet sur la corde ; il tire, puis pousse, d'une note à l'autre, aussi longtemps que
// la bille est là.
//
// Un archet est porté par une potence qui pivote et avance (voir archetPose) : l'inclinaison choisit la corde,
// comme le poignet d'un violoncelliste, et il s'appuie sur celles qu'il touche sans jamais les traverser.
//
// Coordonnées locales : x le long de la rangée, z vers le public. Le grave est à gauche.

import { recipeFor } from './circuits.js';
import { byPitch, pitchRow, upperBound, smoothstep, clamp, lerp } from '../core/util.js';
import { buildCupRow } from './ballRow.js';
import { sustainState } from './pipes.js';

export const CONSORT_DEFAULTS = {
  spacing: 0.26, // écart des coupelles
  maxWidth: 4.9,
  cupY: 0.8,
  cupZ: 0.66,
  waistY: 1.84, // toutes les tailles à la même hauteur : les archets se croisent sur une ligne
  stringZ: 0.14, // plan des cordes, là où les archets passent
  place: 0.62, // largeur d'un instrument, au moins
  long: [0.8, 1.3], // longueur de caisse, au moins et au plus
  small: 0.8, // … et d'un bout à l'autre du consort, du violoncelle au violon
  slot: 0.095, // écart de hauteur entre deux archets voisins
  tilt: { out: 0.19, both: 0.12, in: 0.06 }, // (rad) corde du bord, les deux, corde du milieu
  hair: 0.004, // demi-épaisseur de la mèche
  lift: 0.035, // l'archet au repos, au-dessus des cordes
  speed: 0.52, // (m/s) allure d'un coup d'archet
  longest: 2.4, // (s) au-delà, l'archet revient au milieu de la note
  attack: 0.09,
  release: 0.3,
  anticipation: 0.03,
};

/** Proportions d'une caisse de longueur 1, posée sur y = 0. */
export const BODY = { waist: 0.56, bridge: 0.37, board: 0.75, nut: 1.4, head: 1.64, half: 0.29, deep: 0.15, rise: 0.118, gap: 0.045, sag: 0.0054, narrow: 0.55 };

export function buildConsort(notes, options = {}) {
  const o = { ...CONSORT_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  const strings = slots.map((s) => ({ ...s, notes: [], maxDur: 0 }));
  const byMidi = new Map(strings.map((s) => [s.midi, s]));
  for (const note of sorted) {
    const s = byMidi.get(note.midi);
    const duration = Math.max(0.05, note.duration);
    s.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    s.maxDur = Math.max(s.maxDur, duration);
  }
  // Une corde par hauteur, tant que les instruments ont leur place ; au-delà, une corde en joue plusieurs voisines.
  const k = Math.max(1, Math.min(Math.ceil(n / 4), Math.floor((n * spacing) / o.place)));
  const groups = Array.from({ length: k }, (_, i) => strings.slice(Math.round((i * n) / k), Math.round(((i + 1) * n) / k)));
  const centers = groups.map((g) => (g[0].x + g.at(-1).x) / 2);
  const wide = Math.min(4 * spacing, ...centers.slice(1).map((x, i) => x - centers[i])); // la place d'un instrument
  const full = clamp(1.4 * wide, ...o.long);
  const bodies = groups.map((group, index) => {
    const u = k > 1 ? index / (k - 1) : group[0].u;
    const L = full * lerp(1, o.small, u);
    const x = centers[index];
    const y = o.waistY - BODY.waist * L;
    const body = { index, x, y, L, u, strings: group, z: 0 };
    // Table à cette profondeur : à la hauteur des archets, les cordes sont dans le plan commun.
    body.z = o.stringZ - stringAt({ L, x: 0, y: 0, z: 0 }, 1, BODY.waist * L)[2];
    const first = Math.floor((4 - group.length) / 2);
    group.forEach((s, i) => Object.assign(s, { body: index, place: group.length > 4 ? Math.floor((4 * i) / group.length) : first + i }));
    return body;
  });
  // Un montant entre deux instruments, et un à chaque bout : il porte les potences de part et d'autre.
  const posts = [centers[0] - wide / 2, ...centers.slice(1).map((x, i) => (x + centers[i]) / 2), centers[k - 1] + wide / 2];
  const archets = [];
  for (const body of bodies) {
    for (const side of [1, -1]) {
      const own = body.strings.filter((s) => (s.place < 2) === (side > 0));
      if (!own.length) continue;
      const slot = (side > 0 ? 0 : 2) + (body.index % 2); // jamais deux voisins à la même hauteur
      const a = { index: archets.length, body: body.index, side, y: o.waistY + (1.5 - slot) * o.slot, post: posts[body.index + (side > 0 ? 1 : 0)], strings: own };
      a.touch = [0, 1, 2, 3].map((j) => [...stringAt(body, j, a.y), stringRadius(body, j)]);
      Object.assign(a, strokesOf(a, wide, o));
      archets.push(a);
    }
  }
  const model = {
    options: o,
    style: 'consort',
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    wide,
    width: Math.max(n * spacing, k * wide) + 0.5,
    strings,
    bodies,
    posts,
    archets,
    hair: 0.78 * wide, // longueur de la mèche (en bout de course, la tête n'atteint pas la caisse voisine)
    onsets: sorted.map((note) => note.time),
  };
  model.top = Math.max(...bodies.map((b) => b.y + BODY.head * b.L));
  model.row = buildCupRow(strings, { y: o.cupY, z: o.cupZ }, spacing, { recipe: recipeFor('bowed', o.variant ?? 0), drop: 0.36 });
  return model;
}

/** Point [x, y, z] de la corde `j` (0 à 3, du grave à l'aigu) d'un instrument, à la hauteur y ; du chevalet au sillet elle s'approche de la touche. */
export function stringAt(body, j, y) {
  const { L } = body;
  const u = (y - body.y - BODY.bridge * L) / ((BODY.nut - BODY.bridge) * L);
  const q = j - 1.5;
  const near = 1 - (1 - BODY.narrow) * u;
  const arch = Math.abs(q) > 1 ? -BODY.sag * L * near : 0;
  return [body.x + q * BODY.gap * L * near, y, body.z + lerp(BODY.rise, 0.05, u) * L + arch];
}
export const stringRadius = (body, j) => (0.0052 - 0.0008 * j) * (0.6 + 0.4 * body.L);

/**
 * Les coups d'un archet : un par attaque, tantôt tiré, tantôt poussé ; il dure la note, et une très longue note en
 * prend plusieurs. Entre deux phrases, l'archet levé revient où le coup suivant aura toute sa place.
 * q : distance du contact au talon ; leans : inclinaisons successives.
 */
function strokesOf(a, wide, o) {
  const notes = a.strings.flatMap((s) => s.notes.map((n) => ({ ...n, inner: s.place === 1 || s.place === 2 }))).sort((p, q) => p.start - q.start);
  const [lo, hi] = [0.12 * wide, 0.66 * wide];
  const strokes = [];
  notes.forEach((n) => {
    const last = strokes.at(-1);
    if (last && n.start - last.t0 < 0.03) {
      last.t1 = Math.max(last.t1, n.end);
      last.velocity = Math.max(last.velocity, n.velocity);
      return;
    }
    // (Une note encore tenue passe dans le coup suivant.)
    const over = last && last.t1 > n.start ? last.t1 : -Infinity;
    if (last) last.t1 = Math.min(last.t1, n.start);
    strokes.push({ t0: n.start, t1: Math.max(n.end, over), velocity: n.velocity, track: n.track });
  });
  const list = strokes.flatMap((s) => {
    const m = Math.ceil((s.t1 - s.t0) / o.longest);
    return Array.from({ length: m }, (_, i) => ({ ...s, t0: s.t0 + ((s.t1 - s.t0) * i) / m, t1: s.t0 + ((s.t1 - s.t0) * (i + 1)) / m }));
  });
  let at = lo;
  let dir = -1;
  let prev = -Infinity;
  for (const s of list) {
    let amount = Math.min(hi - lo, o.speed * (0.8 + 0.4 * s.velocity) * (s.t1 - s.t0) + 0.03);
    dir = -dir;
    const free = s.t0 - prev;
    if (free > 0.3) {
      // Levé : il a le temps de se replacer.
      const room = Math.min(1, (free - 0.1) / 0.6) * (hi - lo);
      at += clamp((lo + hi) / 2 - (dir * amount) / 2 - at, -room, room);
    }
    const left = (d) => (d > 0 ? hi - at : at - lo);
    if (left(dir) < 0.5 * amount && left(-dir) > left(dir)) dir = -dir;
    amount = Math.min(amount, left(dir));
    s.from = at;
    s.to = at += dir * amount;
    prev = s.t1;
  }
  // Inclinaison : elle suit les cordes qui sonnent.
  const marks = [...new Set(notes.flatMap((n) => [n.start, n.end]))].sort((p, q) => p - q);
  const leans = [];
  let first = 0;
  const longest = Math.max(0, ...notes.map((n) => n.end - n.start));
  for (const t of marks) {
    while (first < notes.length && notes[first].start < t - longest - 0.01) first++;
    let [inner, outer] = [false, false];
    for (let i = first; i < notes.length && notes[i].start <= t + 0.03; i++) if (notes[i].end > t + 0.031) notes[i].inner ? (inner = true) : (outer = true);
    if (!inner && !outer) continue;
    const tilt = inner && outer ? o.tilt.both : inner ? o.tilt.in : o.tilt.out;
    if (leans.at(-1)?.tilt !== tilt) leans.push({ t, tilt });
  }
  return { strokes: list, leans };
}

/** Marche d'un coup d'archet (0..1) : départ et arrivée francs, sans choc. */
function march(u, dur) {
  const a = Math.min(0.3, 0.05 / dur);
  const v = 1 / (1 - a);
  if (u < a) return (v * u * u) / (2 * a);
  if (u > 1 - a) return 1 - (v * (1 - u) ** 2) / (2 * a);
  return v * (u - a / 2);
}

/** État d'un archet à l'instant t : { q : contact à cette distance du talon, tilt, press 0..1, moving, track }. */
export function archetState(a, t) {
  const i = upperBound(a.strokes, t, (s) => s.t0) - 1;
  const s = a.strokes[i];
  const next = a.strokes[i + 1];
  let q = s ? s.to : a.strokes[0]?.from ?? 0;
  let press = 0;
  let moving = 0;
  if (s) {
    const dur = s.t1 - s.t0;
    const u = (t - s.t0) / dur;
    if (u < 1) {
      q = s.from + (s.to - s.from) * march(clamp(u, 0, 1), dur);
      moving = 1;
      const linked = i && a.strokes[i - 1].t1 > s.t0 - 0.12;
      press = linked ? 1 : smoothstep((t - s.t0 + 0.03) / 0.04);
    } else {
      press = next && next.t0 - s.t1 <= 0.12 ? 1 : 1 - smoothstep((t - s.t1) / 0.1);
      if (next) q = lerp(s.to, next.from, smoothstep((t - s.t1 - 0.06) / Math.max(0.05, next.t0 - s.t1 - 0.12)));
    }
  }
  if (next) press = Math.max(press, smoothstep((t - next.t0 + 0.03) / 0.04));
  const j = upperBound(a.leans, t + 0.05, (l) => l.t) - 1;
  const lean = a.leans[Math.max(0, j)]?.tilt ?? 0.1;
  const before = a.leans[j - 1]?.tilt ?? lean;
  return { q, press, moving, tilt: j > 0 ? lerp(before, lean, smoothstep((t + 0.05 - a.leans[j].t) / 0.06)) : lean, track: s?.track ?? -1 };
}

/**
 * Pose d'un archet : `z` de la mèche au droit du montant, `slope` (rad) de l'archet dans le plan horizontal. La
 * mèche s'appuie sur les cordes les plus en avant pour cette inclinaison ; levée, elle s'en écarte.
 */
export function archetPose(model, a, t) {
  const o = model.options;
  const s = archetState(a, t);
  const k = Math.tan(s.tilt) * a.side;
  let z = -Infinity; // de la mèche, à x = 0 du modèle
  for (const [x, , zs, r] of a.touch) z = Math.max(z, zs + r / Math.cos(s.tilt) - k * x);
  z += o.hair + o.lift * (1 - s.press);
  return { ...s, z: z + k * a.post, slope: s.tilt };
}

/** Une corde sonne-t-elle ? { level, track } (voir sustainState). */
export const consortState = (model, s, t) => sustainState(s.notes, s.maxDur, model.options, t);
