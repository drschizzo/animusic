// Carillon de cloches tubulaires : module pur (sans Three.js).
//
// Une cloche par hauteur jouée, suspendue à un portique, grave (longue) à
// gauche. Une bille frappe la face avant du tube, en haut, pile à l'instant de la note
// (voir ballRow.js), puis la cloche se balance comme un pendule amorti.
//
// Coordonnées locales : x le long du portique, y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { lerp, lowerBound, lastHitPulse, byPitch, pitchRow, smoothstep } from '../core/util.js';
import { buildBallRow } from './ballRow.js';

export const BELL_DEFAULTS = {
  spacing: 0.36,
  maxWidth: 5.2,
  lenLow: 2.5, // longueur du tube le plus grave
  lenHigh: 0.8,
  top: 3.7, // hauteur de la traverse
  cord: 0.16, // longueur de la suspension
  swing: 0.13, // amplitude (rad) du balancement pour une frappe forte
  swingDecay: 1.5,
  pulseDecay: 2.2,
  tubeRadius: 0.075, // rayon maximal d'un tube
};

export function buildBells(notes, options = {}) {
  const o = { ...BELL_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  const bells = slots.map((slot) => {
    const length = lerp(o.lenLow, o.lenHigh, slot.u);
    return {
      ...slot,
      length,
      // Pendule : la pulsation dépend de la distance du centre de masse au point d'attache.
      omega: Math.sqrt(9.8 / (o.cord + length / 2)),
      hits: [],
    };
  });
  const byMidi = new Map(bells.map((b) => [b.midi, b]));
  for (const note of sorted) byMidi.get(note.midi).hits.push({ time: note.time, velocity: note.velocity, track: note.track });
  const model = {
    options: o,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    width: n * spacing + 0.8,
    bells,
    radius: Math.min(o.tubeRadius, spacing * 0.3),
    onsets: sorted.map((n) => n.time),
  };
  model.row = buildBallRow(bells, { y: o.top - o.cord - 0.13, z: model.radius }, spacing, { spring: true, recipe: recipeFor('bells') });
  return model;
}

/** La cloche se pose avant une frappe (`settle` s), et son ancien élan attend, pour reprendre, que la bille soit repartie (`clear` s). */
const REST = { settle: 0.3, clear: 0.6 };

/**
 * Balancement et éclat d'une cloche à l'instant t. Le balancement est la somme des réponses aux frappes récentes,
 * mais la cloche est au repos à l'instant de chaque frappe : la bille touche le tube, et non le vide derrière lequel il
 * se serait écarté, et le tube ne revient pas sur la bille qui rebondit devant lui.
 */
export function bellState(model, bell, t) {
  const o = model.options;
  const hits = bell.hits;
  const horizon = t - 5 / o.swingDecay;
  const next = lowerBound(hits, t, (h) => h.time);
  const last = hits[next - 1];
  const carry = last ? smoothstep((t - last.time - REST.clear) / REST.settle) : 0;
  let angle = 0;
  for (let i = next - 1; i >= 0 && hits[i].time >= horizon; i--) {
    const s = t - hits[i].time;
    angle += (hits[i].time === last.time ? 1 : carry) * hits[i].velocity * o.swing * Math.exp(-s * o.swingDecay) * Math.sin(bell.omega * s);
  }
  if (next < hits.length) angle *= smoothstep((hits[next].time - t) / REST.settle);
  // lowerBound exclut une frappe à l'instant exact t : sa contribution au balancement est nulle.
  return { angle, ...lastHitPulse(hits, t, o.pulseDecay) };
}
