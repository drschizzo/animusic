// Vents (cuivres, anches, flûtes) : module pur.
//
// Un tuyau par hauteur jouée. Le son naît du souffle : une soupape s'ouvre juste
// avant la note (anticipation), l'air passe pendant toute sa durée et sort par le
// pavillon (cuivres, anches) ou par le haut du tuyau (flûtes de Pan), puis la soupape
// se referme. Le style dépend du timbre de la piste :
//   brass : cors dorés à pavillon évasé, piston enfoncé pendant la note ;
//   reed  : corps noir et pavillon argenté (clarinette, saxophone) ;
//   flute : flûte de Pan, tuyaux verticaux argentés soufflés par une buse.
//
// Coordonnées locales : x le long de la rangée, y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { lerp, controlAt, byPitch, pitchRow } from '../core/util.js';
import { sustainState } from './pipes.js';
import { buildCupRow } from './ballRow.js';

export const WIND_DEFAULTS = {
  spacing: 0.34,
  maxWidth: 5.2,
  lenLow: 1.5, // longueur du tuyau le plus grave
  lenHigh: 0.55,
  attack: 0.05,
  release: 0.16,
  anticipation: 0.15,
  player: 'valves', // 'valves' = la soupape s'ouvre seule, 'balls' = une bille dans une coupelle tient la note
  cupY: 1.0,
  cupFront: 0.65, // flûtes : coupelles devant les tuyaux
  cupBack: -0.95, // cors et anches : derrière, du côté des pistons (le pavillon occupe l'avant)
};

/**
 * Variantes d'une instance à l'autre (voir l'arrangeur) : facture et disposition des tuyaux
 * (windsView.js : `finish`, `fan` = ouverture en éventail, `tilt` = élévation des pavillons)
 * et circuit des billes (hauteur des coupelles, côté des colonnes).
 */
export const WIND_VARIANTS = [
  { finish: 0, fan: 0, tilt: 0.25 },
  { finish: 1, fan: 0.1, tilt: 0.42, cupY: 1.12, mirror: true },
  { finish: 2, fan: 0.08, tilt: 0.1, cupY: 0.9, mirror: true },
];

/** Style visuel d'après le programme General MIDI de la piste principale. */
export function windStyle(program) {
  if (program >= 56 && program <= 63) return 'brass';
  if ((program >= 64 && program <= 71) || program === 109 || program === 111) return 'reed';
  return 'flute';
}

export function buildWinds(notes, options = {}) {
  const variant = options.variant ?? 0;
  const o = { ...WIND_DEFAULTS, ...WIND_VARIANTS[variant % WIND_VARIANTS.length], ...options };
  // Vents mêlés (instrument hybride) : cuivres dans le grave, anches dans l'aigu, sur la même
  // rangée (ils prennent tous deux la bille par l'arrière, voir cupBack).
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  const pipes = slots.map((slot) => ({ ...slot, length: lerp(o.lenLow, o.lenHigh, slot.u), notes: [], maxDur: 0 }));
  const byMidi = new Map(pipes.map((p) => [p.midi, p]));
  for (const note of sorted) {
    const p = byMidi.get(note.midi);
    const duration = Math.max(0.06, note.duration);
    p.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    p.maxDur = Math.max(p.maxDur, duration);
  }
  const style = o.style ?? 'brass';
  if (o.hybrid && style !== 'flute' && pipes.length >= 4) {
    const split = Math.ceil(pipes.length * 0.5);
    // Les cuivres pointent vers le public, les anches se dressent (presque à la verticale) :
    // deux familles, deux silhouettes sur la même rangée.
    pipes.forEach((p, i) => {
      p.style = i < split ? 'brass' : 'reed';
      if (p.style === 'reed') p.tilt = 1.3;
    });
  }
  const model = {
    options: o,
    variant,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    style,
    spacing,
    width: n * spacing + 0.7,
    pipes,
    controls: o.controls ?? {},
    onsets: sorted.map((x) => x.time),
  };
  if (o.player === 'balls') {
    o.anticipation = 0.03;
    const flute = model.style === 'flute';
    model.row = buildCupRow(pipes, { y: o.cupY, z: flute ? o.cupFront : o.cupBack }, spacing, { sign: flute ? 1 : -1, mirror: o.mirror, recipe: recipeFor('winds', variant) });
  }
  return model;
}

/** État d'un tuyau : souffle (level 0..1), soupape (valve 0..1), piste, vibrato (modulation). */
export function windState(model, pipe, t) {
  const s = sustainState(pipe.notes, pipe.maxDur, model.options, t);
  const vibrato = s.track >= 0 ? controlAt(model.controls[s.track]?.mod, t) : 0;
  return { ...s, vibrato };
}
