// Le cœur de la machine unique (voir tower.js) : un balancier à spiral, son ancre et sa roue d'échappement, sur le
// linteau. Le balancier passe par son point mort à chaque temps de la mesure ; l'ancre bascule, la roue avance d'une
// demi-dent. Il est seul à battre le temps : les autres roues suivent leur instrument (voir geartrain.js). Module pur.

import { lowerBound } from '../core/util.js';

export const ESCAPE = {
  teeth: 15,
  r: 0.62, // roue d'échappement, à la pointe des dents
  balance: 0.8, // rayon du balancier
  swing: 2.1, // (rad) son amplitude
  tilt: 0.09, // (rad) de l'ancre
  span: 2.5, // dents entre ses deux palettes
  step: 0.13, // (s) le temps d'un cran
  least: 0.42, // (s) battement le plus court : en deçà, un temps sur deux
};

/**
 * @param meter [{ time, bar }] grille des temps, `bar` : durée moyenne d'une mesure
 * @returns { beat, count(t), swing(t), side(t) } durée moyenne d'un battement ; crans passés ; angle du balancier ; côté de l'ancre (-1..1)
 */
export function escapementOf(meter, bar, options = {}) {
  const o = { ...ESCAPE, ...options };
  let beats = meter.map((m) => m.time).filter((v, i, all) => !i || v - all[i - 1] > 0.05);
  if (beats.length < 3) beats = [0, bar / 4, bar / 2];
  let beat = (beats[beats.length - 1] - beats[0]) / (beats.length - 1);
  const every = Math.ceil(o.least / beat - 1e-6);
  if (every > 1) {
    beats = beats.filter((_, i) => i % every === 0);
    if (beats.length < 2) beats.push(beats[0] + beat * every);
    beat = (beats[beats.length - 1] - beats[0]) / (beats.length - 1);
  }
  const at = (i) => (i < 0 ? beats[0] + i * beat : i >= beats.length ? beats[beats.length - 1] + (i - beats.length + 1) * beat : beats[i]);
  /** Dernier battement passé, et part écoulée jusqu'au suivant. */
  const phase = (t) => {
    let i = lowerBound(beats, t + 1e-9) - 1;
    if (i < 0) i = Math.floor((t - beats[0]) / beat);
    else if (i >= beats.length - 1) i = beats.length - 1 + Math.floor((t - beats[beats.length - 1]) / beat + 1e-9);
    const [a, b] = [at(i), at(i + 1)];
    return { i, f: Math.max(0, Math.min(1, (t - a) / (b - a))), since: t - a, gap: b - a };
  };
  // Un cran : vif, avec un léger recul avant de se poser.
  const eased = (u) => (u >= 1 ? 1 : 1 - (1 - u) ** 2 * (1 - 2.2 * u));
  return {
    beat,
    count(t) {
      const { i, since, gap } = phase(t);
      return i - 1 + eased(since / Math.min(o.step, gap * 0.4));
    },
    swing(t) {
      const { i, f } = phase(t);
      return (i % 2 ? -1 : 1) * o.swing * Math.sin(Math.PI * f);
    },
    side(t) {
      const { i, since, gap } = phase(t);
      const u = Math.min(1, since / Math.min(0.06, gap * 0.2));
      return (i % 2 ? -1 : 1) * (2 * u * u * (3 - 2 * u) - 1);
    },
  };
}

/** Le mécanisme, posé sur le linteau : x, y de la roue, de l'ancre et du balancier. `floor` : dessus du linteau, `z` : plan. */
export function crownOf(floor, z, options = {}) {
  const o = { ...ESCAPE, ...options };
  const y = floor + o.balance + 0.28;
  const pitch = (2 * Math.PI) / o.teeth;
  const half = (o.span * pitch) / 2; // de la ligne des centres à une palette, vu de la roue
  const wheel = [-0.98, y, z];
  const anchor = [wheel[0] + o.r / Math.cos(half), y, z];
  const balance = [anchor[0] + 0.98, y, z];
  // Palettes : [x, y] depuis l'axe de l'ancre, quand elle est droite.
  const pallets = [1, -1].map((s) => [wheel[0] + o.r * Math.cos(half) - anchor[0], s * o.r * Math.sin(half)]);
  return { options: o, wheel, anchor, balance, pallets, floor, top: y + o.balance + 0.1, half: 1.95, pitch };
}
