// Tubes d'orgue lumineux pour les notes tenues (nappes, accords, cordes) :
// module pur. Un tube par hauteur ; une colonne de lumière y monte pendant
// toute la durée de la note. Une valve à la base s'ouvre juste avant la note
// (anticipation), puis la lumière retombe après la fin de la note.
//
// Coordonnées locales : x le long de la rangée, z vers le centre de la scène.

import { recipeFor } from './circuits.js';
import { upperBound, lerp, byPitch, pitchRow, smoothLine, extendLine } from '../core/util.js';
import { buildCupRow } from './ballRow.js';

export const PIPE_BASE = 0.35; // hauteur du socle sous le sommier

export const PIPE_DEFAULTS = {
  spacing: 0.42,
  maxWidth: 6,
  hLow: 3.4, // hauteur du tube le plus grave
  hHigh: 1.3,
  attack: 0.08,
  release: 0.45,
  anticipation: 0.18,
  player: 'valves', // 'valves' = la valve s'ouvre seule, 'balls' = une bille dans une coupelle tient la note
  cupY: 1.0, // hauteur des billes posées dans les coupelles
  cupZ: 0.85, // … et leur distance devant les tubes
};

export function buildPipes(notes, options = {}) {
  const o = { ...PIPE_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  const pipes = slots.map((slot) => ({ ...slot, height: lerp(o.hLow, o.hHigh, slot.u), notes: [], maxDur: 0 }));
  const byMidi = new Map(pipes.map((p) => [p.midi, p]));
  for (const note of sorted) {
    const p = byMidi.get(note.midi);
    const duration = Math.max(0.05, note.duration);
    p.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    p.maxDur = Math.max(p.maxDur, duration);
  }
  const model = {
    options: o,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    width: n * spacing + 0.6,
    pipes,
    onsets: sorted.map((n) => n.time),
  };
  if (o.player === 'balls') {
    // La valve ne s'ouvre plus d'avance : c'est le poids de la bille qui l'ouvre.
    o.anticipation = 0.03;
    model.row = buildCupRow(pipes, { y: o.cupY, z: o.cupZ }, spacing, { recipe: recipeFor('pads') });
  }
  return model;
}

/**
 * Corniche au-dessus des tuyaux (points [x, y]) : elle suit leurs têtes (`tops`, une par tuyau),
 * à `above` au-dessus, et déborde de `over` à chaque bout dans la même pente.
 */
export function pipeCrest(model, tops, { above = 0.12, over = 0.2 } = {}) {
  const pts = model.pipes.map((p, i) => [p.x, tops[i] + above]);
  return smoothLine(extendLine(pts, pts[0][0] - over, pts[pts.length - 1][0] + over));
}

/**
 * État d'une voix tenue (tube d'orgue, rayon laser…) à l'instant t, à partir de
 * ses notes triées {start, end, velocity, track}.
 * level : intensité (0..1), valve : ouverture anticipée (0..1), track : piste.
 */
export function sustainState(notes, maxDur, o, t) {
  let level = 0;
  let valve = 0;
  let track = -1;
  // Seules les notes commencées depuis moins de maxDur + release peuvent encore briller.
  const horizon = t - maxDur - o.release;
  for (let i = upperBound(notes, t + o.anticipation, (n) => n.start) - 1; i >= 0; i--) {
    const n = notes[i];
    if (n.start < horizon) break;
    let l;
    let v;
    if (t < n.start) {
      l = 0;
      v = (t - (n.start - o.anticipation)) / o.anticipation;
    } else {
      const peak = Math.min(1, (Math.min(t, n.end) - n.start) / o.attack);
      const fade = t <= n.end ? 1 : Math.max(0, 1 - (t - n.end) / o.release) ** 2;
      l = peak * fade * (0.6 + 0.4 * n.velocity);
      v = fade;
    }
    if (l > level) track = n.track;
    level = Math.max(level, l);
    valve = Math.max(valve, v);
  }
  return { level, valve: Math.min(1, Math.max(0, valve)), track };
}

/** État d'un tube à l'instant t : hauteur de la colonne de lumière, valve, piste. */
export function pipeState(model, pipe, t) {
  return sustainState(pipe.notes, pipe.maxDur, model.options, t);
}
