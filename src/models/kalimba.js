// Kalimba géant pour le programme General MIDI 108 : module pur.
//
// Un lamellophone dressé face au public : une caisse de résonance en bois, une barre de
// pression, et des lames d'acier qui montent au-dessus d'elle, libres à leur extrémité. Comme
// sur un vrai kalimba, la lame la plus grave (la plus longue) est au centre, les suivantes
// alternent à droite et à gauche, de plus en plus courtes : leurs extrémités dessinent un V
// renversé. La bille monte frapper sa lame par en dessous (toutes à la même hauteur, sous le
// bout de la plus courte), la repousse, et la lame vibre en
// s'amortissant. Sans billes, une mailloche par lame.
//
// Coordonnées locales : x le long de la caisse, y vers le haut, z vers le public. La face avant
// des lames est dans le plan z = 0 (la face frappée).

import { recipeFor } from './circuits.js';
import { lerp, byPitch, strikeLift, lastHitPulse, springSum } from '../core/util.js';
import { buildBallRow } from './ballRow.js';

export const KALIMBA_DEFAULTS = {
  spacing: 0.13, // d'une lame à sa voisine (en x)
  maxWidth: 4.2,
  barY: 1.85, // barre de pression : les lames montent au-dessus (assez haut pour que la rampe des buses laisse passer le tapis)
  lenLow: 0.58, // longueur libre de la lame la plus grave
  lenHigh: 0.26,
  tail: 0.1, // queue de la lame sous la barre
  thick: 0.006,
  pulseDecay: 4,
  vibration: { omega: 42, zeta: 0.07, amp: 0.035 }, // rad : quelques centimètres au bout de la lame
  strikeTime: 0.22,
  restLift: 0.3,
  hammerLift: 0.9,
  player: 'mallets', // 'mallets' = une mailloche par lame, 'balls' = billes (voir ballRow.js)
};

/** Places en V : la première au centre, puis alternativement à droite et à gauche. */
export function vOrder(n) {
  const c = Math.floor((n - 1) / 2);
  return Array.from({ length: n }, (_, i) => (i % 2 ? c + (i + 1) / 2 : c - i / 2));
}

export function buildKalimba(notes, options = {}) {
  const o = { ...KALIMBA_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const n = pitches.length;
  const s = Math.min(o.spacing, o.maxWidth / Math.max(1, n));
  const place = vOrder(n);
  const tines = pitches.map((midi, i) => {
    const u = n > 1 ? i / (n - 1) : 0.5;
    const length = lerp(o.lenLow, o.lenHigh, u);
    return {
      index: i,
      midi,
      u,
      slot: place[i],
      x: (place[i] - (n - 1) / 2) * s,
      length,
      width: Math.min(0.055, s * 0.45),
      tip: o.barY + length,
      hits: [],
    };
  });
  const byMidi = new Map(tines.map((t) => [t.midi, t]));
  for (const note of sorted) byMidi.get(note.midi).hits.push({ time: note.time, velocity: note.velocity, track: note.track });
  const model = {
    options: o,
    variant: o.variant ?? 0,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing: s,
    width: n * s + 0.6,
    tines,
    top: Math.max(...tines.map((t) => t.tip)),
    onsets: sorted.map((x) => x.time),
  };
  if (o.player === 'balls') {
    // Toutes les lames sont frappées à la même hauteur, juste sous le bout de la plus courte :
    // une lame se pince n'importe où au-dessus de la barre, et des stations toutes pareilles
    // ont des rebonds et des cornets parallèles (à des hauteurs différentes, ceux des lames
    // voisines se croisaient).
    const ordered = [...tines].sort((a, b) => a.x - b.x);
    const common = Math.min(...tines.map((t) => t.tip)) - 0.04;
    model.row = buildBallRow(ordered.map((t) => ({ x: t.x, hits: t.hits })), { y: common, z: 0 }, s, { vIn: [0, 2.0, -2.4], flightIn: 0.32, drop: 0.9, recipe: recipeFor('kalimba', model.variant) });
    for (const t of tines) t.hitY = common;
  }
  return model;
}

/** Déflexion de la lame (rad, autour de la barre ; positive : bout repoussé vers l'arrière). */
export function tineAngle(model, tine, t) {
  const v = model.options.vibration;
  return springSum(tine.hits, t, { omega: v.omega, zeta: v.zeta, amp: (h) => v.amp * (0.4 + 0.6 * (h.velocity ?? 1)) });
}

/** Éclat de la lame (pulse 0..1, piste). */
export function tineState(model, tine, t) {
  return lastHitPulse(tine.hits, t, model.options.pulseDecay);
}

/** Angle de la mailloche d'une lame (rad) : 0 au contact, positif écartée vers le public. */
export function malletAngle(model, tine, t) {
  const o = model.options;
  return o.hammerLift * strikeLift(tine.hits, t, { rest: o.restLift, window: o.strikeTime });
}
