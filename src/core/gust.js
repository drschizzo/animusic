// Les coups de vent : module pur. Quelques-uns par morceau, jamais plus : un souffle entre d'un côté, traverse toute la scène à
// vitesse constante et sort de l'autre. Ce qu'il rencontre plie l'un après l'autre, à l'heure où il y passe : c'est cette file
// qui fait voir l'air. Il arrive au milieu sur un temps appuyé, loin des sursauts (core/stir.js), qui ont déjà leur mouvement.

import { clamp, smoothstep } from './util.js';

export const GUST = {
  speed: 9, // (m/s) marche du front
  span: 30, // (m) d'où il part, de part et d'autre du milieu
  rise: 0.7, // (s) ce qu'il touche plie en tant de secondes…
  fade: 0.55, // (1/s) … et se redresse
  gap: 21, // (s) au moins entre deux
  clear: 5, // (s) ni si près d'un sursaut
  margin: [9, 8], // (s) ni au tout début, ni juste avant la fin
  most: 6,
  carry: 5, // (m) ce dont il déplace la brume
};

/** @param o { beats, frights (planStir), start, last } @returns [{ time : au milieu de la scène, way : ±1, force }] */
export function planGusts({ beats, frights, start, last }, options) {
  const o = { ...GUST, ...options };
  const free = beats.filter((b) => b.time > start + o.margin[0] && b.time < last - o.margin[1] && frights.every((f) => Math.abs(f.time - b.time) > o.clear));
  const out = [];
  for (const b of [...free].sort((p, q) => q.force - p.force || p.time - q.time)) {
    if (out.length >= o.most) break;
    if (out.every((g) => Math.abs(g.time - b.time) >= o.gap)) out.push({ time: b.time, force: 0.6 + 0.4 * b.force });
  }
  out.sort((p, q) => p.time - q.time);
  // (Le vent a un côté : il ne change qu'une fois sur trois.)
  return out.map((g, i) => ({ ...g, way: i % 3 === 2 ? -1 : 1 }));
}

/** @returns { x : où en est le front (m), way, force (0 : pas de vent), drift : chemin de la brume depuis le début (m) } */
export function gustAt(plan, t, out = {}, o = GUST) {
  Object.assign(out, { x: 0, way: 1, force: 0, drift: 0 });
  const half = o.span / o.speed;
  for (const g of plan) {
    const s = t - g.time;
    if (s < -half) break;
    out.drift += g.way * g.force * o.carry * smoothstep(clamp((s + 1) / 5, 0, 1));
    if (s < half + 5 / o.fade) Object.assign(out, { x: g.way * s * o.speed, way: g.way, force: g.force });
  }
  return out;
}

/** Ce que ressent ce qui est en `x` : -1..1, du côté où va le vent. (Le même calcul que dans le shader, places/kit.js.) */
export function windAt(gust, x, o = GUST) {
  if (!gust?.force) return 0;
  const s = ((gust.x - x) * gust.way) / o.speed;
  return gust.way * gust.force * smoothstep(clamp(s / o.rise, 0, 1)) * Math.exp(-Math.max(0, s - o.rise) * o.fade);
}
