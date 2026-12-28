// L'arc du morceau : module pur. Une tension de 0 à 1 que suivent les deux réalisateurs (director.js, towerShots.js). On
// présente d'abord, à distance ; puis on s'approche, les plans se resserrent et raccourcissent jusqu'au sommet ; après lui, on
// respire, sans revenir au point de départ.

import { apexOf } from './apex.js';
import { clamp, lerp, smoothstep } from './util.js';

export const ARC = {
  slow: 0.55, // tension atteinte par la seule marche du morceau…
  run: 26, // … et le reste dans les dernières secondes avant le sommet
  after: 0.45, // tension juste après le sommet…
  end: 0.7, // … et avant la finale : la seconde moitié reste plus proche que la première
  middle: 0.74, // sans sommet (morceau court), la tension culmine à cette part du morceau
};

/** @returns (t) → tension, 0 (on découvre) à 1 (juste avant le sommet) */
export function arcOf(ensemble) {
  const from = Math.max(0, Math.min(...ensemble.instruments.map((i) => i.onsets[0] ?? Infinity)));
  const to = ensemble.end;
  const at = apexOf(ensemble) ?? lerp(from, to, ARC.middle);
  return (t) => {
    if (t >= at) return lerp(ARC.after, ARC.end, clamp((t - at) / Math.max(1, to - at), 0, 1));
    const walk = ARC.slow * clamp((t - from) / Math.max(1, at - from), 0, 1);
    return walk + (1 - ARC.slow) * smoothstep(clamp(1 - (at - t) / ARC.run, 0, 1));
  };
}
