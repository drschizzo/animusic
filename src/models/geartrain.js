// Les trains d'engrenages (machine unique, voir tower.js) : un par instrument, derrière lui, sans contact avec les
// autres. Chaque note lui donne un élan, comme à un volant : il part en douceur, prend de la vitesse quand le jeu se
// resserre, puis ralentit et s'arrête dans les silences. Jamais d'à-coup. Module pur.

import { clamp } from '../core/util.js';

export const TRAIN = {
  top: 0.62, // (m/s) vitesse à la denture, au plus
  soft: 0.09, // (s) la poussée s'installe…
  rise: 0.18, // … l'élan se communique…
  fall: 1.1, // … et se perd
  most: 7, // roues par train
  sizes: [1.25, 0.95, 0.7, 0.5],
  gap: 0.13, // jour entre deux roues qui n'engrènent pas
  angles: 20, // directions essayées pour poser une roue
  step: 1 / 60,
};

/** Élan d'un train : `turn(t)`, chemin parcouru à la denture (m) ; `level(t)`, part de sa vitesse la plus grande (0..1). */
export function spin(onsets, options = {}) {
  const o = { ...TRAIN, ...options };
  if (!onsets.length) return { turn: () => 0, level: () => 0 };
  const from = onsets[0];
  const n = Math.ceil((onsets[onsets.length - 1] - from + 8 * o.fall) / o.step) + 1;
  const path = new Float64Array(n);
  const pace = new Float32Array(n);
  let [push, force, run, way, i, last] = [0, 0, 0, 0, 0, -1];
  for (let k = 0; k < n; k++) {
    const t = from + k * o.step;
    // (Un accord ne pousse qu'une fois.)
    for (; i < onsets.length && onsets[i] <= t; i++) if (onsets[i] - last > 0.04) (push += 1), (last = onsets[i]);
    run += o.step * (force / o.rise - run / o.fall);
    force += (o.step * (push - force)) / o.soft;
    push *= Math.exp(-o.step / o.rise);
    pace[k] = 1 - Math.exp(-0.7 * run);
    way += o.top * pace[k] * o.step;
    path[k] = way;
  }
  const read = (list, t) => {
    const x = clamp((t - from) / o.step, 0, n - 1);
    const k = Math.min(n - 2, Math.floor(x));
    return list[k] + (list[k + 1] - list[k]) * (x - k);
  };
  return { turn: (t) => read(path, t), level: (t) => (t < from ? 0 : read(pace, t)) };
}

/**
 * Pose les roues d'un train dans [x0, x1] × [y0, y1] (x comptés depuis le cœur), chacune menée par une autre du même train.
 * @param tools { gear(x, y, r, extra), mesh(a, b), gears } voir drivetrain
 */
export function layTrain({ side, x0, x1, y0, y1, train }, { gear, mesh, gears }, options = {}) {
  const o = { ...TRAIN, ...options };
  const fits = (g, but) => {
    const x = side * g.x;
    return x - g.r > x0 && x + g.r < x1 && g.y - g.r > y0 && g.y + g.r < y1 && gears.every((q) => q === but || q.kind === 'flywheel' || Math.hypot(q.x - g.x, q.y - g.y) > q.r + g.r + o.gap);
  };
  // La première, la plus grande qui tienne, au plus près du milieu.
  let first = null;
  const mid = [(x0 + x1) / 2, (y0 + y1) / 2];
  for (const r of o.sizes) {
    let best = Infinity;
    for (let x = x0 + r; x <= x1 - r; x += 0.12)
      for (let y = y0 + r; y <= y1 - r; y += 0.12) {
        const far = Math.hypot(x - mid[0] - (train % 2 ? 0.5 : -0.5), y - mid[1]);
        if (far >= best) continue;
        const g = gear(side * x, y, r, { train });
        if (fits(g)) (best = far), (first = g);
      }
    if (first) break;
  }
  if (!first) return 0;
  first.omega = side / first.r;
  gears.push(first);
  const mine = [first];
  for (let i = 0; i < mine.length && mine.length < o.most; i++)
    for (let child = 0; child < 2 && mine.length < o.most; child++) {
      const from = mine[i];
      search: for (let q = 0; q < o.sizes.length; q++) {
        const r = o.sizes[(q + mine.length + train) % o.sizes.length];
        for (let k = 0; k < o.angles; k++) {
          const a = (((k % 2 ? 1 : -1) * Math.ceil(k / 2) + 3 * train + 7 * child) / o.angles) * 2 * Math.PI;
          const g = gear(0, 0, r, { train });
          const d = from.r + g.r;
          Object.assign(g, { x: from.x + d * Math.cos(a), y: from.y + d * Math.sin(a) });
          if (!fits(g, from)) continue;
          mine.push(mesh(from, g));
          break search;
        }
      }
    }
  return mine.length;
}
