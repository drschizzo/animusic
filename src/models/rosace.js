// La rosace : le morceau gravé en billes. Derrière la machine, une grande roue percée d'une alvéole par note fait un
// seul tour, au pas des mesures, du premier son au dernier. Chaque voix y a sa bande, les percussions au bord puis
// du grave à l'aigu ; dans la bande, la hauteur de la note. Une voix qui entre écarte les autres. Un bras fixe la surplombe, comme celui d'un tourne-disque :
// chaque note y fait descendre une bille de verre, qui se pose dans son alvéole à l'instant exact où on l'entend.
//
// Le vitrail se remplit donc comme un cadran, et n'est entier qu'à la dernière note. Une bille est d'autant plus grosse
// que sa voix joue peu : un solo fait de grandes perles, un tutti une dentelle. Toutes les alvéoles existent dès la
// première seconde, puisque tout est connu d'avance.
//
// Module pur. Repère du disque : son centre, x vers cour, y vers le haut, z vers la salle, avant inclinaison.

import { clamp, lowerBound } from '../core/util.js';
import { nearestOnSegment } from './air.js';

export const ROSACE = {
  size: 0.43, // rayon, en part de la hauteur de la machine…
  least: 4.4, // … entre ces bornes (m)
  most: 6.1,
  rise: 1.02, // hauteur de l'axe, en part de celle de la machine
  aside: 0.5, // … et son écart au milieu, en part de sa demi-largeur (au plus `far`)
  far: 6.4,
  z: -4.45, // plan de l'axe : derrière les rouages (−2,85), devant les poteaux du fond (−5,85)
  tilt: 0.07, // (rad) penchée en arrière : une bille posée reste dans son alvéole
  rim: 0.3, // (m) de la denture au premier anneau
  hub: 0.2, // rayon du moyeu, en part de celui de la roue
  face: 0.075, // (m) du plan de l'axe à celui des alvéoles
  gap: 0.07, // (m) entre deux bandes
  soften: 3, // (mesures) lissage de leurs frontières
  share: 0.6, // part de la surface couverte par les billes
  ball: [0.016, 0.088], // (m) rayon d'une bille
  lanes: 5, // rigoles du bras : les notes d'un accord descendent de front
  arm: 0.3, // (rad) pente du bras
  over: 0.95, // (m) il dépasse le bord de la roue d'autant : ses tubes montent à côté d'elle
  fall: 2.07, // (m/s²) accélération d'une bille sur le bras : 5/7 g sin(pente), elle roule
  lift: 1.6, // (m/s) vitesse dans les tubes qui montent au bras, et à l'entrée du bras
  foot: 0.35, // hauteur où les tubes sortent du sol
  crowd: 24000, // billes, au plus
  // Dans l'orchestre : derrière le plateau, au pied de la conque.
  hall: {
    part: 0.33, // rayon, au plus, en part de celui du plateau
    most: 6.8,
    ahead: 0.75, // (m) du bord du plateau au plan de l'axe
    above: [2.4, 6], // (m) bas de la roue, entre ces hauteurs…
    over: 0.68, // … en part de celle du plus haut instrument : elle se lève derrière eux (le pont des projecteurs monte avec elle)
    asides: [0.06, 0.12, 0.18, 0.24, 0.3, 0.36, 0.42], // (rad) écarts à l'axe de la salle, d'un côté ou de l'autre : le moins masqué
  },
};

const hallRadius = (stageR, { hall, least }) => Math.max(least, Math.min(hall.most, stageR * hall.part));

/** Orchestre : place (m) à laisser entre le bord du plateau et la conque, pour la roue, son bras, son chevalet et les cuves d'air derrière. */
export function rosaceNiche(stageR, options = {}) {
  const o = { ...ROSACE, ...options };
  const R = hallRadius(stageR, o);
  const front = stageR + o.hall.ahead;
  return Math.max(Math.hypot(front, R + 3), Math.hypot(front + 0.35, R), Math.hypot(front + 1.25, 2.9)) + 1.2 - stageR;
}

/** Orchestre : où la poser. { site : { x, z, yaw } autour du centre du plateau, side, R, y : hauteur de l'axe }. */
function hallPlace(ensemble, o) {
  const { instruments, stageRadius: stageR, edits } = ensemble;
  const site = (aside) => ({ x: (stageR + o.hall.ahead) * Math.sin(aside), z: -(stageR + o.hall.ahead) * Math.cos(aside), yaw: -aside });
  const kept = edits?.stage?.rose; // (une scène retouchée la garde où elle était)
  if (kept) return { site: site(kept[0]), aside: kept[0], side: Math.sign(kept[0]) || 1, R: kept[1], y: kept[2] };
  const R = hallRadius(stageR, o);
  const topOf = (f) => Math.max(f.top, f.ride?.top ?? 0);
  const y = R + clamp(o.hall.over * Math.max(0, ...instruments.map((i) => (i.footprint ? topOf(i.footprint) : 0))), ...o.hall.above);
  // Vue du balcon : la part de la roue que cachent les instruments qui passent devant elle.
  const eye = [0, 9, stageR + 12];
  const hidden = (aside) => {
    const { x, z } = site(aside);
    let sum = 0;
    for (const { footprint: f } of instruments) {
      if (!f) continue;
      const k = (eye[2] - z) / (eye[2] - f.center[1]);
      const reach = Math.hypot(f.halfW, f.halfD) * k;
      const across = Math.max(0, Math.min(x + R, f.center[0] * k + reach) - Math.max(x - R, f.center[0] * k - reach));
      sum += across * Math.max(0, eye[1] + (topOf(f) - eye[1]) * k - (y - R));
    }
    return sum / (4 * R * R);
  };
  const aside = o.hall.asides.flatMap((a) => [a, -a]).map((a) => ({ a, cost: hidden(a) + 0.3 * Math.abs(a) })).reduce((p, q) => (q.cost < p.cost - 1e-9 ? q : p)).a;
  return { site: site(aside), aside, side: Math.sign(aside), R, y };
}

/** Le temps compté en mesures ; `bars` : temps de chaque première mesure. */
function barClock(bars, fallback) {
  const list = bars.filter((v, i) => !i || v - bars[i - 1] > 0.05);
  if (list.length < 2) return { at: (t) => t / fallback, length: fallback };
  const n = list.length;
  const mean = (list[n - 1] - list[0]) / (n - 1);
  return {
    length: mean,
    at(t) {
      const i = lowerBound(list, t + 1e-9) - 1;
      if (i < 0) return (t - list[0]) / (list[1] - list[0]);
      if (i >= n - 1) return n - 1 + (t - list[n - 1]) / mean;
      return i + (t - list[i]) / (list[i + 1] - list[i]);
    },
  };
}

/**
 * @param ensemble { instruments: [{ loud: [{ time, end, energy, midi, track }], mainTrack }], tower, meter }
 * @returns null sans notes, sinon { options, site : { x, z, yaw } du repère où tout est posé, center, hub : l'axe dans la scène, R, inner, outer, reach, side, arm, lanes: [{ off, start }], bars, angle(t),
 *   voices: [{ track, band(mesures) → [extérieur, intérieur] }], seats: [{ time, end, r, a, ball, lane, off, release, track, force, along }] } ;
 *   `a` angle dans le repère du disque, `off` écart de la rigole à l'axe du bras.
 */
export function rosaceOf(ensemble, options = {}) {
  const o = { ...ROSACE, ...options };
  const { tower, air, instruments, meter = [] } = ensemble;
  let notes = instruments.flatMap((ins) => (ins.loud ?? []).map((n) => ({ time: n.time, end: n.end, energy: n.energy, midi: n.midi ?? 60, drum: ins.kind === 'drums', track: n.track ?? ins.mainTrack })));
  if (!notes.length || !(tower || air)) return null;
  // (Au-delà, les notes les plus faibles restent sans bille : elles seraient plus fines qu'un pixel.)
  if (notes.length > o.crowd) notes = notes.sort((a, b) => b.energy - a.energy).slice(0, o.crowd);
  notes.sort((a, b) => a.time - b.time || a.midi - b.midi);

  // Du côté où les colonnes sont les plus basses : on la voit mieux.
  const inTower = () => {
    const topOf = (s) => Math.max(0, ...tower.bays.filter((b) => b.ring >= 0 && b.side === s).map((b) => b.y + b.height));
    const side = topOf(1) < topOf(-1) - 0.3 ? 1 : -1;
    const R = clamp(tower.crest * o.size, o.least, o.most);
    return { site: { x: 0, z: 0, yaw: 0 }, side, R, center: [side * Math.min(o.far, tower.half * o.aside), Math.max(tower.crest * o.rise, R + 1.6), o.z] };
  };
  const place = tower ? inTower() : hallPlace(ensemble, o);
  const { site, side, R } = place;
  const center = place.center ?? [0, place.y, 0];
  const hub = [site.x + Math.cos(site.yaw) * center[0] + Math.sin(site.yaw) * center[2], center[1], site.z - Math.sin(site.yaw) * center[0] + Math.cos(site.yaw) * center[2]];
  const [outer, inner] = [R - o.rim, Math.max(0.8, R * o.hub + 0.18)];
  // Le bras descend du milieu de la machine vers le moyeu.
  const arm = side < 0 ? o.arm : Math.PI - o.arm;
  const reach = R + o.over;

  // Un tour pour tout le morceau, et une mesure de reste entre la fin et le début.
  const [first, last] = [notes[0].time, notes.at(-1).time];
  const clock = barClock(meter.filter((m) => m.bar).map((m) => m.time), 2);
  const from = Math.floor(clock.at(first) + 1e-6);
  const bars = Math.max(4, Math.ceil(clock.at(last) - from + 0.01) + 1);
  const angle = (t) => -((clock.at(t) - from) / bars) * 2 * Math.PI; // sens des aiguilles d'une montre

  // Bandes : à chaque mesure, les voix qui jouent se partagent toute la largeur ; une entrée écarte les autres. Leur part
  // suit ce qu'elles jouent, lissée sur quelques mesures : les frontières ondulent, elles ne sautent pas.
  const voices = [...Map.groupBy(notes, (n) => (n.drum ? 'drums' : n.track)).values()]
    .map((list) => {
      const p = list.map((n) => n.midi).sort((x, y) => x - y);
      return { list, track: list[0].track, mean: list[0].drum ? -1 : p[p.length >> 1], low: p[Math.floor(p.length * 0.03)], high: p[Math.floor(p.length * 0.97)], times: list.map((n) => n.time) };
    })
    .sort((x, y) => x.mean - y.mean);
  const soft = o.soften;
  for (const v of voices) {
    const count = new Float64Array(bars + 1);
    for (const n of v.list) count[Math.min(bars, Math.floor(clock.at(n.time) - from))]++;
    v.part = Array.from({ length: bars + 1 }, (_, k) => {
      let [sum, all] = [0, 0];
      for (let j = Math.max(0, k - soft); j <= Math.min(bars, k + soft); j++) {
        const w = 1 - Math.abs(j - k) / (soft + 1);
        sum += w * count[j] ** 0.6;
        all += w;
      }
      return sum / all;
    });
    for (const n of v.list) n.voice = v;
  }
  /** Bande de la voix `v` à `m` mesures du début : [bord extérieur, bord intérieur]. */
  const band = (v, m) => {
    const k = clamp(m - 0.5, 0, bars - 1);
    const [i, f] = [Math.floor(k), k % 1];
    const part = (x) => x.part[i] + (x.part[i + 1] - x.part[i]) * f;
    let [before, all] = [0, 0];
    for (const x of voices) {
      if (x === v) before = all;
      all += part(x);
    }
    const at = (q) => Math.sqrt(outer ** 2 - (outer ** 2 - inner ** 2) * q);
    const [far, near] = [at(before / all), at((before + part(v)) / all)];
    const gap = Math.min(o.gap / 2, (far - near) * 0.12);
    return [far - gap, near + gap];
  };

  const power = notes.map((n) => n.energy).sort((a, b) => a - b);
  const loud = power[Math.floor(power.length * 0.95)] || 1;
  // Taille : la place qu'a la voix pendant les deux mesures d'alentour, partagée entre les notes qu'elle y joue.
  const near = clock.length;
  for (const n of notes) {
    const v = n.voice;
    const count = lowerBound(v.times, n.time + near) - lowerBound(v.times, n.time - near);
    n.band = band(v, clock.at(n.time) - from);
    const spot = ((n.band[0] ** 2 - n.band[1] ** 2) * Math.PI * 2) / bars / Math.max(3, count);
    n.force = clamp((n.energy / loud) ** 0.25, 0.35, 1);
    n.ball = clamp(Math.min(Math.sqrt((spot * o.share) / Math.PI), (n.band[0] - n.band[1]) * 0.5) * (0.72 + 0.3 * n.force), ...o.ball);
  }
  const ball = notes.reduce((m, n) => Math.max(m, n.ball), 0);

  // Places : au plus près de l'idéal, sans toucher une bille déjà posée ni en suivre une de trop près sur le bras.
  const step = 2 * ball * 1.24; // (la place du rail qui passe entre deux files)
  const cell = 2.05 * ball;
  const grid = new Map();
  const key = (x, y) => Math.floor(x / cell) * 4096 + Math.floor(y / cell);
  const free = (x, y, b) => {
    let g = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get(key(x + i * cell, y + j * cell)) ?? []) g = Math.min(g, Math.hypot(q[0] - x, q[1] - y) - q[2] - b);
    return g;
  };
  const half = (o.lanes - 1) / 2;
  // Rigoles : `off` compte vers le haut. La plus haute part de plus loin : chaque tube monte à la sienne sans couper les autres.
  const up = Math.sign(Math.cos(arm));
  // (D'aplomb, deux tubes voisins et leurs collerettes doivent tenir côte à côte : views/rosaceView.js, buildArm.)
  const apart = (2.6 * ball + 0.07 + Math.abs(Math.sin(arm)) * step) / Math.abs(Math.cos(arm));
  const lanes = Array.from({ length: o.lanes }, (_, i) => ({ off: (i - half) * step * up, start: reach + i * apart }));
  /** Temps de descente jusqu'à `along` (m du centre), depuis le haut de la rigole. */
  const descent = (start, along) => (Math.sqrt(o.lift ** 2 + 2 * o.fall * (start - along)) - o.lift) / o.fall;
  const order = Array.from({ length: o.lanes }, (_, i) => i).sort((a, b) => Math.abs(a - half) - Math.abs(b - half));
  const released = lanes.map(() => []);
  const seats = notes.map((n) => {
    const { voice: v, force, ball: b } = n;
    const [lo, hi] = [n.band[1] + b, n.band[0] - b];
    const pitch = v.high > v.low ? clamp((n.midi - v.low) / (v.high - v.low), 0, 1) : 0.5;
    const wish = hi > lo ? hi + (lo - hi) * pitch : (lo + hi) / 2;
    const turn = angle(n.time);
    const a = arm - turn; // la rigole coupe le disque à `off` de son rayon
    let best = null;
    const most = Math.ceil((n.band[0] - n.band[1]) / (0.55 * b));
    search: for (let d = 0; d <= most; d++) {
      for (const sign of d ? [1, -1] : [1]) {
        const r = wish + sign * d * 0.55 * b;
        if (d && (r < lo || r > hi)) continue;
        for (const l of order) {
          const { start } = lanes[l];
          const off = lanes[l].off - up * (ball - b); // toutes roulent sur le même rail
          const along = Math.sqrt(Math.max(0, r * r - off * off));
          const release = n.time - descent(start, along);
          const [x, y] = [along * Math.cos(a) - off * Math.sin(a), along * Math.sin(a) + off * Math.cos(a)];
          const clear = released[l].slice(-40).every((q) => Math.abs(q[0] - release) > (1.06 * (b + q[1])) / o.lift);
          const room = Math.min(free(x, y, b), 0.003) - (clear ? 0 : b * 0.5) - d * b * 0.004;
          if (!best || room > best.room) best = { room, x, y, l, off, release, along, r };
          if (clear && free(x, y, b) >= 0.002) break search;
        }
      }
    }
    const { x, y, l, off, release, along, r } = best;
    // (Trop de monde au même endroit : une bille plus petite.)
    const size = Math.max(b * 0.4, Math.min(b, b + free(x, y, b) - 0.001));
    const k = key(x, y);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y, size]);
    released[l].push([release, size]);
    return { time: n.time, end: n.end, r, a: Math.atan2(y, x), ball: size, lane: l, off, release, track: n.track, force, along };
  });
  // Ce qui touche le sol évite les rainures des conduites d'air.
  const grooves = (air?.consumers ?? []).map((c) => c.path.map(([x, , z]) => [x, z]));
  const clearAt = (x, z) => {
    const [px, pz] = [site.x + Math.cos(site.yaw) * x + Math.sin(site.yaw) * z, site.z - Math.sin(site.yaw) * x + Math.cos(site.yaw) * z];
    return Math.min(Infinity, ...grooves.flatMap((line) => line.slice(1).map((b, i) => { const q = nearestOnSegment(line[i], b, [px, pz]); return Math.hypot(q[0] - px, q[1] - pz); })));
  };
  // Pieds du chevalet : aussi écartés que possible.
  const foot = Math.min(2.6, R * 0.45);
  const clear = (spread) => Math.min(...[-1, 1].map((s) => clearAt(center[0] + s * spread, center[2] - 0.97)));
  const spreads = [0, 0.2, 0.4, 0.6, 0.8, 1].map((d) => foot - d);
  const spread = spreads.find((v) => clear(v) > 0.45) ?? spreads.reduce((a, b) => (clear(b) > clear(a) ? b : a));
  return { options: o, spread, site, aside: place.aside, center, hub, R, inner, outer, reach, side, arm, up, lanes, ball, step, bars, angle, voices: voices.map((v) => ({ track: v.track, band: (m) => band(v, m) })), seats, first, last, end: Math.max(...notes.map((n) => n.end)) };
}
