// Les heures du lieu : module pur. Le temps passe pendant le morceau, calé sur lui : il commence au petit matin, il est midi à
// son sommet (apex.js), le soir tombe avec les dernières notes. Le jour de midi est l'éclairage du monde tel qu'il est réglé
// (core/theme.js) ; les autres heures s'en écartent par des facteurs, jamais par des ajouts : midi vaut toujours 1.
//
//  - key : la lumière principale, par couleur ; sky : le ciel, et tout ce qui en vient ; env : ce que les reflets en gardent ;
//  - lamp : les projecteurs qui suivent ce qui joue. Ils montent quand le jour baisse : une frappe se lit à toute heure ;
//  - loss, glow : la brume, ce qu'elle retire et ce qu'elle rend ; sun : les rayons dans l'air ;
//  - rise, turn (degrés) : le soleil, plus haut, plus à cour ;
//  - night (0..1) : ce qui s'allume avec le soir ; lit : part des enseignes et des fenêtres allumées ; rain : la pluie.

import { ARC } from './arc.js';
import { apexOf } from './apex.js';
import { clamp, lerp } from './util.js';

const NOON = { key: [1, 1, 1], sky: [1, 1, 1], env: 1, lamp: 1, loss: 1, glow: [1, 1, 1], sun: 1, rise: 0, turn: 0, night: 0, lit: 1, rain: 1 };
const day = (hours) => hours.map(([at, o]) => ({ at, ...NOON, ...o }));

/** at : 0, la première note ; 1, le sommet ; 2, la nuit tombée (voir clockOf). */
export const HOURS = {
  // Petit matin gris-bleu derrière la verrière ; le soleil entre ; il se couche dans la halle, et il ne reste que les lampes.
  atelier: day([
    [0, { key: [0.3, 0.42, 0.66], sky: [0.4, 0.52, 0.74], env: 0.95, lamp: 1.2, loss: 1.7, glow: [0.95, 1.25, 1.7], sun: 0.2, rise: 8 }],
    [0.4, { key: [0.72, 0.76, 0.84], sky: [0.78, 0.85, 0.97], loss: 1.35, glow: [1.05, 1.1, 1.2], sun: 0.9, rise: 4 }],
    [0.75, {}],
    [1.2, {}],
    [1.65, { key: [1.08, 0.7, 0.38], sky: [1.05, 0.62, 0.34], loss: 1.25, glow: [1.5, 0.95, 0.6], sun: 1.9, rise: -9 }],
    [2, { key: [0.42, 0.26, 0.2], sky: [0.2, 0.2, 0.36], env: 0.85, lamp: 1.5, loss: 1.3, glow: [0.6, 0.55, 0.85], sun: 0.7, rise: -12, night: 1 }],
  ]),
  // La brume dort sur la forêt ; elle se lève, le soleil perce les feuilles ; soir vert et or, et les lucioles.
  temple: day([
    [0, { key: [0.46, 0.55, 0.66], sky: [0.72, 0.88, 1], env: 1.15, lamp: 1.25, loss: 2.5, glow: [6.8, 7, 11.5], sun: 0.4, rise: -6 }],
    [0.4, { key: [0.8, 0.78, 0.7], sky: [0.82, 0.88, 0.88], loss: 1.6, glow: [3.4, 3, 3.6], sun: 2, rise: -4 }],
    [0.8, {}],
    [1.2, {}],
    [1.65, { key: [0.98, 0.68, 0.34], sky: [0.92, 0.74, 0.36], loss: 1.2, glow: [1.7, 1.05, 0.5], sun: 1.8, rise: -12, night: 0.35 }],
    [2, { key: [0.26, 0.24, 0.17], sky: [0.1, 0.17, 0.17], env: 0.95, lamp: 1.5, loss: 1.4, glow: [0.5, 0.8, 1.1], sun: 0.5, rise: -14, night: 1 }],
  ]),
  // Eau trouble ; la surface s'éclaire et les rayons descendent ; la nuit gagne le fond, le plancton s'allume.
  abysses: day([
    [0, { key: [0.42, 0.46, 0.4], sky: [0.46, 0.52, 0.42], lamp: 1.25, loss: 2.3, glow: [14, 2.3, 0.95], sun: 0.3, night: 0.25 }],
    [0.45, { key: [0.8, 0.8, 0.8], sky: [0.8, 0.84, 0.78], loss: 1.5, glow: [5, 1.6, 1], sun: 1.3 }],
    [0.8, { sun: 1.7 }],
    [1.2, { sun: 1.7 }],
    [1.65, { key: [0.55, 0.58, 0.72], sky: [0.5, 0.56, 0.75], lamp: 1.2, sun: 0.8, night: 0.55 }],
    [2, { key: [0.24, 0.28, 0.42], sky: [0.16, 0.22, 0.4], env: 0.85, lamp: 1.5, loss: 1.15, glow: [0.5, 0.45, 0.7], sun: 0.3, night: 1 }],
  ]),
  // Un matin de théâtre, soleil de papier bas ; plein jour ; le crépuscule, et une lampe à chaque fenêtre.
  papier: day([
    [0, { key: [0.86, 0.66, 0.6], sky: [0.94, 0.74, 0.72], glow: [1.1, 0.85, 0.85], rise: -9, turn: -4, lit: 0.45, night: 0.3 }],
    [0.4, { key: [1, 0.92, 0.86], sky: [1, 0.94, 0.9], rise: -4, lit: 0 }],
    [0.75, { lit: 0 }],
    [1.2, { lit: 0 }],
    [1.6, { key: [0.86, 0.5, 0.32], sky: [0.86, 0.5, 0.44], env: 0.9, glow: [0.8, 0.46, 0.4], lamp: 2, rise: -8, lit: 0.4, night: 0.5 }],
    [1.9, { key: [0.27, 0.19, 0.25], sky: [0.15, 0.14, 0.32], env: 0.8, lamp: 5, glow: [0.12, 0.11, 0.24], rise: -11, lit: 1, night: 1 }],
    [2, { key: [0.24, 0.18, 0.26], sky: [0.13, 0.13, 0.32], env: 0.8, lamp: 5, glow: [0.1, 0.1, 0.24], rise: -11, lit: 1, night: 1 }],
  ]),
  // Brouillard, la moitié des enseignes dorment ; la ville s'allume ; la pluie cesse, et l'aube pâlit derrière les tours.
  neon: day([
    [0, { key: [0.75, 0.78, 0.85], sky: [0.9, 0.9, 1], loss: 1.9, glow: [1.5, 1.7, 1.5], lit: 0.38 }],
    [0.55, { loss: 1.35, glow: [1.2, 1.3, 1.2], lit: 0.75 }],
    [0.9, {}],
    [1.45, {}],
    [1.7, { rain: 0.35, night: 0.35 }],
    [2, { key: [0.95, 0.9, 1.05], sky: [0.9, 0.9, 1], glow: [2, 2.2, 2], loss: 0.9, lit: 0.72, rain: 0, night: 1 }],
  ]),
};

const DUSK = 0.82; // la nuit est tombée à cette part de ce qui suit le sommet : on joue encore un peu à la lueur des lampes

/** L'heure qu'il est, selon l'instant du morceau : 0 à la première note, 1 au sommet, 2 un peu avant la dernière. */
export function clockOf(ensemble) {
  const from = Math.max(0, Math.min(...ensemble.instruments.map((i) => i.onsets[0] ?? Infinity)));
  const to = Math.max(from + 1, ensemble.end);
  const at = clamp(apexOf(ensemble) ?? lerp(from, to, ARC.middle), from + 0.1, to - 0.1);
  return (t) => (t < at ? clamp((t - from) / (at - from), 0, 1) : 1 + clamp((t - at) / ((to - at) * DUSK), 0, 1));
}

/** La lumière du monde à cette heure. */
export function hourAt(world, hour, out = {}) {
  const list = HOURS[world] ?? HOURS.atelier;
  let i = 1;
  while (i < list.length - 1 && list[i].at < hour) i++;
  const [a, b] = [list[i - 1], list[i]];
  const x = clamp((hour - a.at) / (b.at - a.at), 0, 1);
  for (const k of Object.keys(NOON)) out[k] = Array.isArray(NOON[k]) ? a[k].map((v, c) => lerp(v, b[k][c], x)) : lerp(a[k], b[k], x);
  out.hour = hour;
  return out;
}
