// Ce que le lieu laisse sur la machine : module pur. L'averse la mouille, et elle met du temps à sécher.
// Tout se déduit de l'instant du morceau.

import { clamp, smoothstep } from './util.js';

export const SOAK = { lead: 4.5, dry: 48 }; // (s) l'averse commence avant son plan ; le temps de sécher
const ramp = (t, a, b) => smoothstep(clamp((t - a) / (b - a), 0, 1));

/** Eau sur la machine (0..1), avant, pendant et après l'averse (core/event.js). */
export function soakAt(event, t) {
  if (!event) return 0;
  const { start, back } = event;
  if (t < start - SOAK.lead) return 0;
  const falling = clamp((t - start + SOAK.lead) / (back - start + SOAK.lead), 0, 1);
  return falling ** 0.7 * (1 - ramp(t, back + 4, back + SOAK.dry));
}
