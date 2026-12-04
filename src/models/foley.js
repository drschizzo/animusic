// Cabinet de bruitage de théâtre pour les bruitages (programmes General MIDI 120 à 127) :
// module pur.
//
// Un meuble à casiers, un casier par hauteur jouée (grave à gauche). Chaque casier abrite la
// machine de bruiteur qui fait le bruit du programme de la piste :
//   120 frottement de corde → une corde que parcourt un bottleneck ;
//   121 souffle            → un soufflet ;
//   122 vagues             → un tambour océan qui bascule, ses perles roulant dedans ;
//   123 oiseau             → un appeau en forme d'oiseau qui pépie ;
//   124 téléphone          → une sonnerie à deux timbres et un marteau ;
//   125 hélicoptère        → une machine à vent (tambour de lattes sous une toile) ;
//   126 applaudissements   → des claquoirs ;
//   127 coup de feu        → une planche à claquer.
// La machine fonctionne tant que dure la note. Avec les billes, la bille posée dans sa
// coupelle (derrière le meuble) ouvre, par une vergette, la soupape au dos de son casier.
//
// Les mouvements dépendent du temps de jeu cumulé (somme des durées jouées jusqu'à t) : la même
// image au même instant, quel que soit le chemin pour y arriver.
//
// Coordonnées locales : x le long du meuble (grave à gauche), y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { byPitch, pitchRow, upperBound } from '../core/util.js';
import { sustainState } from './pipes.js';
import { buildCupRow } from './ballRow.js';

export const FOLEY_DEFAULTS = {
  spacing: 0.46,
  maxWidth: 5.4,
  floorY: 0.55, // plancher des casiers
  height: 0.62, // hauteur intérieure d'un casier
  depth: 0.46, // profondeur intérieure
  wall: 0.025,
  attack: 0.04,
  release: 0.25,
  anticipation: 0.12,
  player: 'valves',
  cupY: 1.0,
  cupZ: -0.95,
};

export const EFFECTS = ['scrape', 'bellows', 'ocean', 'bird', 'bell', 'wind', 'clappers', 'slapstick'];

/** Machine d'un programme General MIDI (120 à 127). */
export function effectOf(program) {
  return EFFECTS[Math.min(7, Math.max(0, (program ?? 126) - 120))];
}

export function buildFoley(notes, options = {}) {
  const o = { ...FOLEY_DEFAULTS, ...options };
  const effect = o.effect ?? 'clappers';
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const boxes = slots.map((slot) => ({ ...slot, notes: [], maxDur: 0 }));
  const byMidi = new Map(boxes.map((b) => [b.midi, b]));
  for (const note of sorted) {
    const b = byMidi.get(note.midi);
    const duration = Math.max(0.08, note.duration);
    b.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    b.maxDur = Math.max(b.maxDur, duration);
  }
  const model = {
    options: o,
    variant: o.variant ?? 0,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    effect,
    spacing,
    inner: spacing - o.wall, // largeur intérieure d'un casier
    width: boxes.length * spacing + 0.5,
    boxes,
    onsets: sorted.map((x) => x.time),
  };
  if (o.player === 'balls') {
    o.anticipation = 0.03;
    model.row = buildCupRow(boxes, { y: o.cupY, z: o.cupZ }, spacing, { sign: -1, recipe: recipeFor('foley', model.variant) });
  }
  return model;
}

/** Casier à l'instant t : activité (level 0..1), soupape (valve 0..1), piste. */
export function boxState(model, box, t) {
  return sustainState(box.notes, box.maxDur, model.options, t);
}

/** Temps de jeu cumulé d'un casier jusqu'à t (s) : la somme des durées déjà jouées. */
export function playedTime(box, t) {
  let total = 0;
  for (const n of box.notes) {
    if (n.start >= t) break;
    total += Math.min(t, n.end) - n.start;
  }
  return total;
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * Pose de la machine d'un casier à l'instant t : des nombres, selon la machine.
 *   scrape    slide (0..1 le long de la corde), buzz (vibration de la corde)
 *   bellows   open (rad, ouverture des planches)
 *   ocean     tilt (rad), roll (−1..1 : les perles, du côté bas)
 *   bird      beak (rad), bob (rad, le corps qui sautille)
 *   bell      hammer (rad, entre les deux timbres)
 *   wind      spin (rad, le tambour), sway (la toile)
 *   clappers  open: [rad ×4] (chaque paire)
 *   slapstick open (rad, planche du dessus ; 0 = fermée)
 */
export function devicePose(model, box, t) {
  const { level } = boxState(model, box, t);
  const T = playedTime(box, t);
  switch (model.effect) {
    case 'scrape':
      return { slide: 0.5 - 0.38 * Math.cos(T * 4.5), buzz: level };
    case 'bellows':
      return { open: 0.06 + 0.3 * level * (0.5 + 0.5 * Math.sin(T * 5)) };
    case 'ocean': {
      const tilt = 0.22 * Math.sin(T * 1.8);
      return { tilt, roll: Math.max(-1, Math.min(1, tilt / 0.12)) };
    }
    case 'bird':
      return { beak: level * 0.35 * clamp01(0.5 + 0.5 * Math.sin(T * 38)), bob: level * 0.12 * Math.sin(T * 11) };
    case 'bell':
      return { hammer: level * 0.22 * Math.sin(T * 55) };
    case 'wind':
      return { spin: T * 14, sway: level * 0.02 * Math.sin(T * 9) };
    case 'clappers':
      return { open: [0, 1, 2, 3].map((k) => 0.05 + level * 0.45 * clamp01(0.5 + 0.5 * Math.sin(T * 24 + k * 1.9))) };
    case 'slapstick': {
      // La planche tombe au début de la note, reste fermée, se relève ensuite.
      const k = upperBound(box.notes, t, (n) => n.start) - 1;
      if (k < 0) return { open: 0.75 };
      const since = t - box.notes[k].start;
      if (since < 0.03) return { open: 0.75 * (1 - since / 0.03) };
      if (since < 0.2) return { open: 0 };
      return { open: 0.75 * clamp01((since - 0.2) / 0.5) };
    }
    default:
      return {};
  }
}
