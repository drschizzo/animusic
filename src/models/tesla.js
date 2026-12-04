// Bobines Tesla chantantes pour les effets de synthé (programmes General MIDI 96 à 103,
// sauf le cristal, au carillon) : module pur.
//
// Une bobine par hauteur jouée, debout sur un banc de condensateurs, la plus grande (le
// grave) à gauche : un enroulement primaire de tube de cuivre à la base, le secondaire, long
// cylindre bobiné de fil fin, et le tore de décharge au sommet. Au-dessus de la rangée court
// une barre de terre. Tant que la note dure, l'interrupteur de la bobine est fermé et un arc
// jaillit de la pointe du tore jusqu'à la barre ; il se coupe net à la fin de la note. Avec
// les billes, c'est la bille posée dans sa coupelle qui tire, par une vergette, le levier de
// l'interrupteur au dos du banc.
//
// Coordonnées locales : x le long de la rangée (grave à gauche), y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { lerp, byPitch, pitchRow } from '../core/util.js';
import { sustainState } from './pipes.js';
import { buildCupRow } from './ballRow.js';

export const TESLA_DEFAULTS = {
  spacing: 0.34,
  maxWidth: 5.4,
  benchTop: 0.6, // dessus du banc de condensateurs
  benchBack: -0.3, // face arrière du banc (interrupteurs)
  benchFront: 0.22,
  hLow: 1.05, // hauteur du secondaire le plus grave
  hHigh: 0.55,
  coilLow: 0.05, // rayon du secondaire
  coilHigh: 0.034,
  torusLow: [0.095, 0.038], // tore : rayon de l'anneau, rayon du jonc
  torusHigh: [0.065, 0.026],
  spike: 0.05, // pointe de décharge au-dessus du tore
  arcMin: 0.32, // arc le plus court (la plus grande bobine)
  barR: 0.022, // rayon de la barre de terre
  attack: 0.015, // l'arc s'allume et se coupe net
  release: 0.05,
  anticipation: 0.12, // l'interrupteur se ferme juste avant la note
  player: 'switches', // 'switches' = les interrupteurs se ferment seuls, 'balls' = une bille par note
  cupY: 1.0,
  cupZ: -0.95, // coupelles derrière le banc : les arcs occupent l'avant et le haut
};

export function buildTesla(notes, options = {}) {
  const o = { ...TESLA_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const coils = slots.map((slot) => {
    const h = lerp(o.hLow, o.hHigh, slot.u);
    // Le tore tient dans son écart : deux voisins ne se touchent jamais.
    const room = spacing / 2 - 0.025;
    let [R, r] = [lerp(o.torusLow[0], o.torusHigh[0], slot.u), lerp(o.torusLow[1], o.torusHigh[1], slot.u)];
    const k = Math.min(1, room / (R + r));
    [R, r] = [R * k, r * k];
    const coil = Math.min(lerp(o.coilLow, o.coilHigh, slot.u), R * 0.7);
    const torusY = o.benchTop + 0.08 + h + r; // centre du tore, au-dessus du secondaire
    return { ...slot, h, coil, torus: [R, r], torusY, tip: [torusY + r + o.spike, 0], notes: [], maxDur: 0 };
  });
  const byMidi = new Map(coils.map((c) => [c.midi, c]));
  for (const note of sorted) {
    const c = byMidi.get(note.midi);
    const duration = Math.max(0.06, note.duration);
    c.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    c.maxDur = Math.max(c.maxDur, duration);
  }
  // Barre de terre : assez haut au-dessus de la plus haute pointe.
  const groundY = Math.max(...coils.map((c) => c.tip[0])) + o.arcMin;
  const model = {
    options: o,
    variant: o.variant ?? 0,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    width: coils.length * spacing + 0.8,
    coils,
    groundY,
    onsets: sorted.map((x) => x.time),
  };
  if (o.player === 'balls') {
    o.anticipation = 0.03;
    model.row = buildCupRow(coils, { y: o.cupY, z: o.cupZ }, spacing, { sign: -1, recipe: recipeFor('tesla', model.variant) });
  }
  return model;
}

/** Bobine à l'instant t : arc (level 0..1), interrupteur (valve 0..1), piste. */
export function coilState(model, coil, t) {
  return sustainState(coil.notes, coil.maxDur, model.options, t);
}

/** Pseudo-aléatoire déterministe dans [0, 1). */
const rand = (a, b) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Tracé de l'arc d'une bobine à l'instant t : `n + 1` points [x, y, z] de la pointe au
 * dessous de la barre de terre. Il change de forme 30 fois par seconde (déterministe : même image au même
 * instant), zigzague d'autant plus qu'il est long, mais part toujours de la pointe et finit
 * toujours sur la barre, sans s'écarter de la colonne de sa bobine (`spacing` / 2).
 */
export function arcPath(model, coil, t, n = 14, out = []) {
  const frame = Math.floor(t * 30);
  const y0 = coil.tip[0];
  const y1 = model.groundY - model.options.barR; // le dessous de la barre
  const wander = Math.min(model.spacing * 0.32, 0.07 + 0.12 * (y1 - y0));
  let dx = 0;
  let dz = 0;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    // Une courbure d'ensemble (marche aléatoire lente) et, à chaque segment, une cassure nette :
    // un éclair, pas un ruban. Tirées vers zéro aux deux bouts (enveloppe en sinus).
    dx += (rand(frame + coil.index * 7.3, i) - 0.5) * wander * 0.6;
    dz += (rand(frame * 1.7 + coil.index, i + 31) - 0.5) * wander * 0.6;
    const jx = (rand(frame * 2.3 + coil.index, i + 57) - 0.5) * 1.1;
    const jz = (rand(frame * 3.1 + coil.index, i + 83) - 0.5) * 1.1;
    const env = Math.sin(Math.PI * f);
    const clampU = (u) => Math.max(-1, Math.min(1, u));
    const p = (out[i] ??= [0, 0, 0]);
    p[0] = coil.x + clampU(dx / wander + jx) * wander * env;
    p[1] = y0 + (y1 - y0) * f;
    p[2] = clampU(dz / wander + jz) * wander * env;
  }
  out.length = n + 1;
  return out;
}
