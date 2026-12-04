// Chœur de pavillons pour les voix (programmes General MIDI 52 à 54) : module pur.
//
// Une voix par hauteur jouée, sur deux rangs comme un chœur sur ses gradins : les voix
// paires au premier rang, plus bas, les impaires au second, plus haut et en retrait. Chaque
// voix est une gorge : un tube qui monte d'un sommier (coffre à vent), se coude vers le
// public et s'évase en pavillon. Le pavillon est fermé par deux lèvres de laiton, articulées
// en haut et en bas de son bord. Pour chanter, la soupape de la voix s'ouvre sur le sommier :
// l'air monte, écarte les lèvres, la bouche s'ouvre et s'éclaire tant que dure la note. La
// voyelle se voit à l'ouverture : grande pour « aah », à peine entrouverte pour « ooh ».
//
// Coordonnées locales : x le long de la rangée (grave à gauche), y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { lerp, controlAt, byPitch, pitchRow } from '../core/util.js';
import { sustainState } from './pipes.js';
import { buildCupRow } from './ballRow.js';

export const CHOIR_DEFAULTS = {
  spacing: 0.3,
  maxWidth: 5.4,
  rbLow: 0.19, // rayon de la bouche de la voix la plus grave
  rbHigh: 0.11,
  throat: 0.032, // rayon de la gorge
  bend: 0.12, // rayon du coude
  pavLen: 0.34, // longueur du pavillon, du coude à la bouche
  hLow: 1.2, // hauteur du coude de la voix la plus grave, au premier rang
  hHigh: 1.0,
  rankRise: 0.5, // le second rang est plus haut…
  rankBack: 0.34, // … et en retrait
  frontZ: 0.0, // gorge du premier rang
  chestTop: 0.62, // dessus du sommier
  chestBack: -0.47, // face arrière du sommier (soupapes)
  lipGap: 0.016, // jeu entre le bord du pavillon et les lèvres fermées
  attack: 0.12,
  release: 0.35,
  anticipation: 0.15,
  player: 'valves', // 'valves' = la soupape s'ouvre seule, 'balls' = une bille dans une coupelle tient la note
  cupY: 1.0,
  cupZ: -1.0, // coupelles derrière le sommier : les bouches occupent l'avant
};

/** Voyelle d'après le programme General MIDI : ouverture des lèvres (rad) et facture. */
export const VOWELS = {
  aah: { open: 1.45, finish: 0 }, // 52 Choir Aahs : bouche grande ouverte, laiton
  ooh: { open: 0.85, finish: 1 }, // 53 Voice Oohs : lèvres arrondies, entrouvertes, cuivre
  synth: { open: 1.25, finish: 2 }, // 54 Synth Voice : chrome
};

export function vowelOf(program) {
  return program === 53 ? 'ooh' : program === 54 ? 'synth' : 'aah';
}

export function buildChoir(notes, options = {}) {
  const o = { ...CHOIR_DEFAULTS, ...options };
  const vowel = o.vowel ?? 'aah';
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const voices = slots.map((slot) => {
    const rank = slot.index % 2;
    // Deux voisines d'un même rang sont à deux écarts l'une de l'autre : la bouche y tient.
    const rb = Math.min(lerp(o.rbLow, o.rbHigh, slot.u), spacing - 0.03);
    const z = o.frontZ - rank * o.rankBack;
    const h = lerp(o.hLow, o.hHigh, slot.u) + rank * o.rankRise;
    // Bouche : au bout du pavillon, couché vers le public au-dessus du coude.
    const mouth = [h + o.bend, z + o.bend + o.pavLen];
    return { ...slot, rank, rb, z, h, mouth, notes: [], maxDur: 0 };
  });
  const byMidi = new Map(voices.map((v) => [v.midi, v]));
  for (const note of sorted) {
    const v = byMidi.get(note.midi);
    const duration = Math.max(0.08, note.duration);
    v.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    v.maxDur = Math.max(v.maxDur, duration);
  }
  const model = {
    options: o,
    variant: o.variant ?? 0,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    vowel,
    open: VOWELS[vowel].open,
    finish: VOWELS[vowel].finish,
    spacing,
    width: voices.length * spacing + 0.7,
    voices,
    controls: o.controls ?? {},
    onsets: sorted.map((x) => x.time),
  };
  if (o.player === 'balls') {
    // La soupape ne s'ouvre plus d'avance : c'est le poids de la bille qui l'ouvre.
    o.anticipation = 0.03;
    model.row = buildCupRow(voices, { y: o.cupY, z: o.cupZ }, spacing, { sign: -1, recipe: recipeFor('choir', model.variant) });
  }
  return model;
}

/** Voix à l'instant t : souffle (level), soupape (valve), piste, vibrato (modulation). */
export function voiceState(model, voice, t) {
  const s = sustainState(voice.notes, voice.maxDur, model.options, t);
  const vibrato = s.track >= 0 ? controlAt(model.controls[s.track]?.mod, t) : 0;
  return { ...s, vibrato };
}

/**
 * Ouverture des lèvres (rad, chacune autour de sa charnière) : l'air les écarte dès que la
 * soupape s'ouvre, jusqu'à l'ouverture de la voyelle ; le vibrato les fait frémir.
 */
export function lipAngle(model, voice, t) {
  const { valve, level, vibrato } = voiceState(model, voice, t);
  // level vaut au moins 0,6 pendant la note (pondéré par la vélocité) : la voyelle ne dépend pas de la force.
  const open = model.open * Math.min(1, 0.35 * valve + 0.65 * Math.min(1, level / 0.6));
  return open * (1 + 0.08 * vibrato * Math.sin(t * 34 + voice.index));
}

/**
 * Plus petit jeu (m) entre deux pavillons voisins (bouche et lèvres ouvertes en grand
 * comprises) : chaque pavillon est un cône d'axe z, du coude (rayon de la gorge) à la bouche
 * (rayon rb) ; les lèvres ouvertes ajoutent jusqu'à rb devant la bouche, dans la hauteur de
 * la bouche.
 */
export function voiceClearance(model) {
  const o = model.options;
  let best = Infinity;
  const vs = model.voices;
  const reach = (v) => v.mouth[1] + o.lipGap + v.rb * Math.sin(Math.min(Math.PI / 2, model.open * 1.1));
  const radiusAt = (v, z) => {
    const z0 = v.z + o.bend;
    if (z < z0 - o.throat || z > reach(v)) return -1;
    if (z >= v.mouth[1]) return v.rb + 0.012; // bourrelet et lèvres
    return o.throat + (v.rb - o.throat) * Math.max(0, (z - z0) / o.pavLen) ** 2;
  };
  for (let i = 0; i < vs.length; i++)
    for (let j = i + 1; j < Math.min(vs.length, i + 4); j++) {
      const a = vs[i];
      const b = vs[j];
      const d = Math.hypot(a.x - b.x, a.mouth[0] - b.mouth[0]);
      for (let z = -1; z <= 1; z += 0.005) {
        const ra = radiusAt(a, z);
        const rb = radiusAt(b, z);
        if (ra < 0 || rb < 0) continue;
        best = Math.min(best, d - ra - rb);
      }
    }
  return best;
}
