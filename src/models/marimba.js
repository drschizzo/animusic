// Marimba de concert (programmes General MIDI 12, 13, 15…) : module pur.
//
// Un instrument à l'échelle des autres : les lames de bois à plat, en deux rangs comme un
// clavier (les altérations surélevées, derrière), de la plus longue et la plus large dans le
// grave à la plus courte dans l'aigu, chacune au-dessus de son résonateur. Une bille tombe sur la
// lame, rebondit vers le public et finit dans son cornet (voir buildKeyRow). Sans billes, une
// mailloche par lame.
//
// Coordonnées locales : x le long du châssis (grave à gauche), y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { buildKeyRow } from './ballRow.js';
import { isBlack } from './keys.js';
import { byPitch, lerp, lastHitPulse, springSum, strikeLift } from '../core/util.js';

export const MARIMBA_DEFAULTS = {
  spacing: 0.15, // d'une lame naturelle à la suivante
  maxWidth: 4.4,
  barTop: 0.92, // dessus des lames naturelles
  sharpRise: 0.06, // les altérations passent au-dessus du bout des naturelles
  thick: 0.026,
  lenLow: 0.6, // longueur de la lame la plus grave
  lenHigh: 0.32,
  front: 0.33, // bord avant des naturelles (z)
  sharpFront: 0.15, // … et des altérations
  hit: 0.25, // point de frappe (z) des naturelles : près du bout, la bille retombe devant la lame
  sharpHit: 0.09,
  tubeLow: 0.66, // longueur du résonateur de la lame la plus grave
  tubeHigh: 0.16,
  rampZ: -0.28,
  rampAbove: 1.42,
  sharpRampAbove: 1.15,
  pulseDecay: 5,
  vibration: { omega: 60, zeta: 0.12, amp: 0.009 }, // (m) la lame s'enfonce sur ses cordons
  strikeTime: 0.22,
  restLift: 0.3,
  hammerLift: 0.8,
  player: 'mallets', // 'mallets' = une mailloche par lame, 'balls' = billes (voir ballRow.js)
};

export function buildMarimba(notes, options = {}) {
  const o = { ...MARIMBA_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  let lo = pitches[0];
  let hi = pitches[pitches.length - 1];
  // Au moins une octave et demie : en deçà, ce serait un jouet. Le châssis finit sur des naturelles.
  while (hi - lo < 19) (hi - lo) % 2 ? lo-- : hi++;
  if (isBlack(lo)) lo--;
  if (isBlack(hi)) hi++;
  let naturals = 0;
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) naturals++;
  const s = Math.min(o.spacing, o.maxWidth / naturals);
  const bars = [];
  let w = 0;
  for (let midi = lo; midi <= hi; midi++) {
    const sharp = isBlack(midi);
    const u = (midi - lo) / (hi - lo);
    const length = lerp(o.lenLow, o.lenHigh, u);
    const front = sharp ? o.sharpFront : o.front;
    bars.push({
      index: bars.length,
      midi,
      sharp,
      u,
      x: (sharp ? w - 0.5 : w) * s - ((naturals - 1) * s) / 2,
      width: s * lerp(0.86, 0.72, u) * (sharp ? 0.78 : 1),
      length,
      top: o.barTop + (sharp ? o.sharpRise : 0),
      z: front - length / 2, // milieu de la lame
      tube: lerp(o.tubeLow, o.tubeHigh, u),
      hits: [],
    });
    if (!sharp) w++;
  }
  for (const n of sorted) bars[n.midi - lo].hits.push({ time: n.time, velocity: n.velocity, track: n.track });
  const model = {
    options: o,
    variant: o.variant ?? 0,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing: s,
    width: naturals * s + 0.4,
    bars,
    onsets: sorted.map((n) => n.time),
  };
  if (o.player === 'balls') {
    const half = model.width / 2;
    const played = bars.filter((b) => b.hits.length);
    model.row = buildKeyRow(
      [
        { targets: played.filter((b) => !b.sharp), y: o.barTop, z: o.hit, axis: { y: o.barTop + o.rampAbove, z: o.rampZ } },
        { targets: played.filter((b) => b.sharp), y: o.barTop + o.sharpRise, z: o.sharpHit, axis: { y: o.barTop + o.sharpRampAbove, z: o.rampZ } },
      ],
      s,
      { span: [-half - 0.12, half + 0.12], maxBall: 0.042, recipe: recipeFor('marimba', model.variant), mirror: model.variant % 2 === 1, ride: { z: -1.45, lane: 0.95, top: 2.7, loopR: 0.38, helixR: 0.25, bowlR: 0.28 } },
    );
  }
  return model;
}

/** Enfoncement de la lame (m) après une frappe. */
export function barDip(model, bar, t) {
  const v = model.options.vibration;
  return springSum(bar.hits, t, { omega: v.omega, zeta: v.zeta, amp: (h) => v.amp * (0.4 + 0.6 * (h.velocity ?? 1)) });
}

/** Éclat de la lame (pulse 0..1, piste). */
export function barState(model, bar, t) {
  return lastHitPulse(bar.hits, t, model.options.pulseDecay);
}

/** Angle de la mailloche d'une lame (rad) : 0 au contact, positif relevée. */
export function malletAngle(model, bar, t) {
  const o = model.options;
  return o.hammerLift * strikeLift(bar.hits, t, { rest: o.restLift, window: o.strikeTime });
}
