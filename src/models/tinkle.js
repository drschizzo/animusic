// Le bruit de la chute : une bande stéréo où tinte chaque choc relevé par la simulation (cascade.js).
//
// Tout est mixé d'avance, à l'échantillon près : des milliers de sons déclenchés un à un satureraient l'horloge audio, et la
// bande suit d'elle-même les pauses, les sauts et les vidéos. Les billes sont accordées : au hasard, elles feraient un bruit de
// vaisselle ; sur les notes du dernier accord, elles prolongent le morceau. Une grosse bille sonne grave, une petite aiguë.
//
// Module pur.

import { clamp } from '../core/util.js';

export const TINKLE = {
  rate: 44100,
  tail: 1.6, // (s) après le dernier choc
  chord: 3, // (s) avant la fin du morceau : les notes qui donnent l'accord
  peak: 0.5, // niveau de crête
  even: 0.45, // l'averse est rabattue, les chocs isolés du début et de la fin gardés (0 : rien, 1 : niveau constant)
  floor: 0.16, // (m) un choc plus bas est au plancher : sourd et court
  apart: 0.03, // (s) deux chocs plus rapprochés d'une même bille n'en font qu'un
  // Le verre : [rapport au fondamental, force, durée (s) à 1 kHz]
  glass: [[1, 1, 0.34], [2.76, 0.3, 0.14], [5.4, 0.12, 0.06]],
  wood: [[1, 0.8, 0.045], [2.3, 0.35, 0.02]],
};

/** Les hauteurs (0 à 11) du dernier accord : celles qui sonnent le plus à la fin du morceau. */
export function lastChord(seats, o = TINKLE) {
  const pitched = seats.filter((s) => s.midi !== null && s.midi !== undefined);
  if (!pitched.length) return [0, 2, 4, 7, 9];
  const end = pitched.reduce((m, s) => Math.max(m, s.end), 0);
  const weight = new Array(12).fill(0);
  for (const s of pitched) weight[Math.round(s.midi) % 12] += Math.max(0, s.end - Math.max(s.time, end - o.chord));
  const most = Math.max(...weight);
  return weight.map((w, k) => [w, k]).filter(([w]) => w > 0.15 * most).sort((a, b) => b[0] - a[0]).slice(0, 4).map(([, k]) => k).sort((a, b) => a - b);
}

/** La note (MIDI) de chaque bille qui tombe : sa taille donne le registre, l'accord la hauteur. */
export function pitchesOf(seats, { pick, grown }, o = TINKLE) {
  const chord = lastChord(seats, o);
  return Float32Array.from(pick, (seat, j) => {
    const own = seats[seat].midi ?? 6;
    const wish = clamp(96 - 12 * Math.log2(grown[j] / 0.03), 72, 106) + ((own % 12) - 5.5) * 0.6;
    let best = 0;
    for (let m = 66; m < 113; m++) if (chord.includes(m % 12) && Math.abs(m - wish) < Math.abs(best - wish)) best = m;
    return best;
  });
}

/**
 * @param hits [instant, x, y, z, vitesse, bille]… ; from : instant du début de la bande ; length : sa durée (s)
 * @param half demi-largeur de la scène (m), pour la stéréo
 * @returns { rate, left, right }
 */
export function tinkle({ hits, from, length, pitches, radius, half }, options = {}) {
  const o = { ...TINKLE, ...options };
  const size = Math.ceil((length + o.tail) * o.rate);
  const [left, right] = [new Float32Array(size), new Float32Array(size)];
  // Un son par hauteur et par matière, calculé une fois.
  const bank = new Map();
  const voice = (midi, wood) => {
    const key = midi * 2 + wood;
    if (bank.has(key)) return bank.get(key);
    const f = 440 * 2 ** ((midi - 69 - (wood ? 24 : 0)) / 12);
    const modes = (wood ? o.wood : o.glass).filter(([k]) => k * f < 0.4 * o.rate);
    const stretch = wood ? 1 : Math.sqrt(1000 / f);
    const wave = new Float32Array(Math.ceil((wood ? 0.3 : 1.5) * o.rate));
    for (const [k, force, decay] of modes) {
      const w = (2 * Math.PI * k * f) / o.rate;
      const fade = Math.exp(-1 / (decay * stretch * o.rate));
      let e = force;
      for (let i = 0; i < wave.length && e > 1e-4; i++, e *= fade) wave[i] += e * Math.sin(w * i);
    }
    const attack = Math.round(0.0006 * o.rate);
    for (let i = 0; i < attack; i++) wave[i] *= i / attack;
    const made = { wave, slow: modes[0][2] * stretch * o.rate };
    bank.set(key, made);
    return made;
  };
  const last = new Float32Array(radius.length).fill(-1);
  for (let h = 0; h < hits.length; h += 6) {
    const [time, x, y, , speed, ball] = hits.subarray(h, h + 6);
    if (time - last[ball] < o.apart) continue;
    last[ball] = time;
    const wood = y < o.floor;
    const force = Math.min(1.5, speed / 6) ** 1.3 * clamp(radius[ball] / 0.04, 0.4, 2) ** 0.8;
    if (force < 0.004) continue;
    const { wave, slow } = voice(pitches[ball], wood);
    const start = Math.round((time - from) * o.rate);
    if (start < 0) continue;
    const pan = (clamp(x / half, -1, 1) * 0.8 + 1) * (Math.PI / 4);
    const [l, r] = [force * Math.cos(pan), force * Math.sin(pan)];
    // On s'arrête dès qu'on ne l'entend plus.
    const n = Math.min(wave.length, size - start, Math.ceil(slow * Math.log(force / 0.0015)));
    for (let i = 0; i < n; i++) {
      const v = wave[i];
      left[start + i] += l * v;
      right[start + i] += r * v;
    }
  }
  level(left, right, o);
  return { rate: o.rate, left, right };
}

/** Rabat l'averse, garde les chocs isolés, règle la crête et éteint la fin. */
function level(left, right, o) {
  const block = Math.round(0.05 * o.rate);
  const loud = [];
  for (let b = 0; b < left.length; b += block) {
    let sum = 0;
    const to = Math.min(left.length, b + block);
    for (let i = b; i < to; i++) sum += left[i] ** 2 + right[i] ** 2;
    loud.push(Math.sqrt(sum / (2 * (to - b))));
  }
  const soft = loud.map((_, k) => {
    const near = loud.slice(Math.max(0, k - 4), k + 5);
    return near.reduce((a, b) => a + b, 0) / near.length;
  });
  const most = Math.max(...soft);
  if (!(most > 0)) return;
  const gain = soft.map((v) => (v / most + 0.03) ** -o.even);
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const [k, w] = [Math.floor(i / block), (i % block) / block];
    const g = gain[k] + ((gain[k + 1] ?? gain[k]) - gain[k]) * w;
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const fade = Math.round(0.8 * o.rate);
  for (let i = 0; i < left.length; i++) {
    const g = (o.peak / peak) * Math.min(1, (left.length - 1 - i) / fade);
    left[i] *= g;
    right[i] *= g;
  }
}
