// Le meneur : dans un plan d'ensemble, l'instrument qu'on entend le plus garde la pleine lumière, les autres l'accompagnent un
// ton plus bas. La lumière passe de l'un à l'autre avec la musique, jamais plus vite qu'une phrase.

import { clamp, smoothstep } from './util.js';

export const LEADER = { step: 0.25, ahead: 2, hold: 3, better: 1.3, glide: 0.7, rest: 0.3 };

/**
 * @param ear (k, a, b) → ce qu'on entend de l'instrument k entre a et b
 * @param n nombre d'instruments ; [from, to] : étendue du morceau (s)
 * @returns [{ time, k }] : qui mène, à partir de quand
 */
export function leaders(ear, n, from, to, options = LEADER) {
  const { step, ahead, hold, better } = options;
  const turns = [];
  for (let t = from; t <= to; t += step) {
    let [best, top] = [-1, 0];
    const heard = Array.from({ length: n }, (_, k) => ear(k, t, t + ahead));
    heard.forEach((h, k) => h > top && ([best, top] = [k, h]));
    if (best < 0) continue;
    const now = turns.at(-1);
    // (Celui qui mène garde la place tant qu'un autre ne le couvre pas nettement ; s'il se tait, il la rend aussitôt.)
    if (now && (now.k === best || (heard[now.k] > 0 && (t - now.time < hold || top < heard[now.k] * better)))) continue;
    turns.push({ time: t, k: best });
  }
  return turns;
}

/** Part de lumière de l'instrument k à l'instant t, de `rest` (il accompagne) à 1 (il mène). */
export function leading(turns, k, t, options = LEADER) {
  let i = turns.length - 1;
  while (i > 0 && turns[i].time > t) i--;
  const turn = turns[i];
  if (!turn) return 1;
  const u = smoothstep(clamp((t - turn.time) / options.glide, 0, 1));
  const before = turns[i - 1]?.k ?? turn.k;
  const share = (turn.k === k ? u : 0) + (before === k ? 1 - u : 0);
  return options.rest + (1 - options.rest) * share;
}
