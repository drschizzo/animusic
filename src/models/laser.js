// Harpe laser pour les lignes mélodiques tenues (solistes, cuivres, bois, leads) :
// module pur. Un émetteur par hauteur, disposés en éventail ; chacun tire un
// rayon vers un cristal suspendu pendant toute la durée de la note. L'iris de
// l'émetteur s'ouvre juste avant (anticipation), le cristal brille de la somme
// des rayons qu'il reçoit.
//
// Coordonnées locales : x le long de la console, y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { sustainState } from './pipes.js';
import { controlAt, byPitch, pitchRow } from '../core/util.js';
import { buildCupRow, joinRows } from './ballRow.js';

export const LASER_DEFAULTS = {
  spacing: 0.3,
  maxWidth: 4.6,
  curve: 0.07, // courbure de la console (les extrémités avancent vers le public)
  emitterY: 0.55, // hauteur de sortie des rayons
  focusHeight: 3.3, // hauteur du cristal
  attack: 0.035,
  release: 0.16,
  anticipation: 0.22,
  player: 'iris', // 'iris' = l'iris s'ouvre seul, 'balls' = une bille dans une coupelle tient la note
  cupY: 1.0,
  cupAhead: 0.75, // distance des coupelles devant l'émetteur le plus avancé
};

export function buildLaserHarp(notes, options = {}) {
  const o = { ...LASER_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  const emitters = slots.map(({ x, ...slot }) => ({ ...slot, position: [x, o.emitterY, o.curve * x * x], notes: [], maxDur: 0 }));
  const byMidi = new Map(emitters.map((e) => [e.midi, e]));
  for (const note of sorted) {
    const e = byMidi.get(note.midi);
    const duration = Math.max(0.05, note.duration);
    e.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    e.maxDur = Math.max(e.maxDur, duration);
  }
  const model = {
    options: o,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    width: n * spacing + 0.8,
    focus: [0, o.focusHeight, 0],
    // Contrôleurs expressifs par piste : { [track]: { bends, mod } }.
    controls: o.controls ?? {},
    emitters,
    onsets: sorted.map((n) => n.time),
  };
  if (o.player === 'balls') {
    o.anticipation = 0.03;
    const ahead = Math.max(...emitters.map((e) => e.position[2]));
    model.row = buildCupRow(emitters.map((e) => ({ x: e.position[0], notes: e.notes })), { y: o.cupY, z: ahead + o.cupAhead }, spacing, { recipe: recipeFor('laser') });
  }
  return model;
}

/**
 * Deux instruments sur une même ligne (voir doublings.js) : une harpe à deux rangs, dos à dos, et
 * un seul cristal. Le plus grave est devant ; une note doublée tire deux rayons, un de chaque
 * rang, de la même colonne vers le même point. Le rang du fond a ses coupelles derrière lui.
 * @param voices [{ notes, gap }] deux voix, de la plus grave à la plus aiguë
 */
export function buildDoubleLaser(voices, options = {}) {
  const o = { ...LASER_DEFAULTS, anticipation: 0.03, player: 'balls', ...options };
  const columns = [...new Set(voices.flatMap((v) => v.notes.map((n) => n.midi - v.gap)))].sort((a, b) => a - b);
  const { spacing, slots } = pitchRow(columns, o);
  const span = [slots[0].x - 0.35, slots.at(-1).x + 0.35];
  const bow = o.curve * slots[0].x ** 2;
  const ranks = (z0) =>
    voices.map((v, k) => {
      const side = k ? -1 : 1;
      const used = new Set(v.notes.map((n) => n.midi));
      const emitters = slots
        .map((s) => ({ ...s, midi: s.midi + v.gap }))
        .filter((s) => used.has(s.midi))
        .map(({ x, ...s }) => ({ ...s, rank: side, position: [x, o.emitterY, z0 + side * (RANK_AT + o.curve * x * x)], notes: [], maxDur: 0 }));
      const byMidi = new Map(emitters.map((e) => [e.midi, e]));
      for (const n of byPitch(v.notes).sorted) {
        const e = byMidi.get(n.midi);
        const duration = Math.max(0.05, n.duration);
        e.notes.push({ start: n.time, end: n.time + duration, velocity: n.velocity, track: n.track });
        e.maxDur = Math.max(e.maxDur, duration);
      }
      return emitters;
    });
  const build = (z0) => {
    const reach = RANK_AT + bow + o.cupAhead;
    const sets = ranks(z0);
    // Le parcours de retour court derrière le rang du fond.
    const common = { span, recipe: recipeFor('laser'), rear: true, ride: { z: z0 - reach - 1.0 } };
    const row = joinRows(sets.map((set, k) => buildCupRow(set.map((e) => ({ x: e.position[0], notes: e.notes })), { y: o.cupY, z: z0 + (k ? -reach : reach) }, spacing, { ...common, sign: k ? -1 : 1 })));
    return { emitters: sets.flat(), row, z0 };
  };
  const { minZ, frontZ } = build(0).row.extent;
  const { emitters, row, z0 } = build(-(minZ + frontZ) / 2);
  return {
    options: o,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    width: slots.length * spacing + 0.8,
    focus: [0, o.focusHeight, z0],
    controls: o.controls ?? {},
    ranks: voices.length,
    emitters,
    onsets: voices.flatMap((v) => v.notes.map((n) => n.time)).sort((a, b) => a - b),
    row,
    height: o.focusHeight + 0.7,
  };
}
const RANK_AT = 0.3; // (m) du plan du cristal au rang d'émetteurs, au milieu de la console

/** État d'un émetteur : level (intensité du rayon), valve (ouverture de l'iris), track. */
export function laserState(model, emitter, t) {
  return sustainState(emitter.notes, emitter.maxDur, model.options, t);
}

/** Énergie reçue par le cristal (somme des rayons, 0..1) et piste dominante. */
export function crystalState(model, t) {
  let energy = 0;
  let best = 0;
  let track = -1;
  for (const e of model.emitters) {
    const s = laserState(model, e, t);
    energy += s.level;
    if (s.level > best) {
      best = s.level;
      track = s.track;
    }
  }
  return { energy: Math.min(1, energy), track };
}

/**
 * Expression d'une piste à l'instant t : bend (−1..1, le rayon se courbe) et
 * modulation (0..1, le rayon ondule).
 */
export function laserExpression(model, track, t) {
  const c = model.controls[track];
  return { bend: controlAt(c?.bends, t), mod: controlAt(c?.mod, t) };
}
