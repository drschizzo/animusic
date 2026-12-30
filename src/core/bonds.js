// Ce qui se passe entre les habitants posés : module pur. L'un suit des yeux les billes qui frappent près de lui ; un autre
// appelle, son voisin se tourne et lui répond ; un papillon s'ouvre, et l'éclair bleu passe de proche en proche. C'est rare, et
// cela n'a lieu que là où le réalisateur regarde, entre deux êtres qui restent posés tout ce temps.

import { clamp, lerp, smoothstep } from './util.js';

export const BONDS = {
  gap: 9, // (s) entre deux de ces moments
  short: 2.2, // (s) un échange, une vague
  least: 2.7, // (s) durée du plan qu'il faut
  most: 5.5, // (s) il ne regarde pas plus longtemps
  sight: 3.4, // (m) d'où l'on suit une bille
  glance: 0.3, // (s) au moins entre deux coups d'œil : la tête saute d'un choc au suivant
  pair: [0.36, 1.9], // (m) entre deux qui se parlent
  step: 0.26, // (s) d'un papillon au suivant
  open: 1.5, // (s) temps que chacun reste ouvert
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Le perchoir où il reste, sans bouger, de `a` à `b` ; -1 s'il vole ou n'est pas là. */
export function sits(one, a, b) {
  let on = one.home;
  for (const l of one.legs) {
    if (l.t0 > b) break;
    if (l.t1 > a) return -1;
    on = l.to;
  }
  return on;
}

/**
 * @param o { all (planRoost), perches, scenes [{ start, end, seen }], strikes [{ time, p }] dans l'ordre, last (s), kind : 'birds' ou 'wave' }
 * @returns [{ kind, t0, t1, who: [rangs], at: [places], marks }], dans l'ordre du temps
 */
export function planBonds({ all, perches, scenes, strikes, last, kind = 'birds', ...options }) {
  const o = { ...BONDS, ...options };
  const out = [];
  for (const { start, end, seen } of scenes) {
    if (end - start < o.least || start > last - 9 || (out.length && start < out.at(-1).t1 + o.gap)) continue;
    const [t0, t1] = [start + 0.35, Math.min(end - 0.1, start + o.most)];
    /** Ceux qui sont là, à l'image, et n'en bougent pas de `a` à `b`. */
    const staying = (a, b) => all.map((one, i) => ({ i, on: sits(one, a, b) })).filter(({ on }) => on >= 0 && seen.has(on)).map((q) => ({ ...q, at: perches[q.on].at, w: seen.get(q.on) }));
    const add = (b) => out.push({ t0, t1, ...b });
    /** Un court moment à plusieurs : le premier instant du plan où il a lieu (certains viennent tout juste de se poser). */
    const brief = (find) => {
      for (let a = t0; a + o.short <= t1 + 1e-6; a += 0.4) {
        const b = find(staying(a, a + o.short));
        if (b) return { t0: a, t1: a + o.short, ...b };
      }
      return null;
    };
    if (kind === 'wave') {
      const b = brief((there) => {
        // De proche en proche, sans grand saut : la plus longue file de voisins.
        let row = [];
        for (const first of there) {
          const file = [first];
          for (let left = there.filter((q) => q !== first); left.length; ) {
            const near = left.reduce((p, q) => (dist(q.at, file.at(-1).at) < dist(p.at, file.at(-1).at) ? q : p));
            if (dist(near.at, file.at(-1).at) > o.pair[1]) break;
            file.push(near);
            left = left.filter((q) => q !== near);
          }
          if (file.length > row.length) row = file;
        }
        if (row.length < 3) return null;
        return { kind: 'wave', who: row.map((q) => q.i), at: row.map((q) => q.at) };
      });
      if (b) add(b);
      continue;
    }
    const here = staying(t0, t1);
    const watch = () => {
      let best = null;
      for (const q of here) {
        const marks = [];
        for (const s of strikes) {
          if (s.time < t0 || s.time > t1 - 0.3) continue;
          if (marks.length && s.time - marks.at(-1).time < o.glance) continue;
          const d = dist(s.p, q.at);
          if (d < o.sight && d > 0.3) marks.push(s);
        }
        if (marks.length < 4) continue;
        const xs = marks.map((s) => s.p[0]);
        const wide = Math.max(...xs) - Math.min(...xs);
        const worth = q.w + clamp(wide / 2, 0, 1);
        if (wide > 0.4 && (!best || worth > best.worth)) best = { worth, kind: 'watch', who: [q.i], at: [q.at], marks };
      }
      return best;
    };
    const talk = () =>
      brief((there) => {
        let best = null;
        for (const a of there)
          for (const b of there) {
            const d = dist(a.at, b.at);
            if (a === b || d < o.pair[0] || d > o.pair[1] || Math.abs(a.at[1] - b.at[1]) > 0.6 || (best && a.w + b.w <= best.worth)) continue;
            best = { worth: a.w + b.w, kind: 'talk', who: [a.i, b.i], at: [a.at, b.at] };
          }
        return best;
      });
    const found = out.at(-1)?.kind === 'watch' ? (talk() ?? watch()) : (watch() ?? talk());
    if (found) add(found);
  }
  return out;
}

const bump = (s, d) => (s <= 0 || s >= d ? 0 : Math.sin((s / d) * Math.PI) ** 2);
const calls = (s, times, d = 0.17) => times.reduce((m, q) => Math.max(m, bump(s - q, d)), 0);

/** Ce qu'en fait l'individu `i` à l'instant t : out { look (0..1), eye [x, y, z], call (0..1) } */
export function bondAt(bonds, i, t, out = {}) {
  out.look = out.call = 0;
  out.eye ??= [0, 0, 0];
  const b = bonds.find((q) => t >= q.t0 && t <= q.t1);
  const k = b ? b.who.indexOf(i) : -1;
  if (k < 0) return out;
  const s = t - b.t0;
  const quick = (x) => smoothstep(clamp(x / 0.09, 0, 1));
  if (b.kind === 'wave') {
    const x = s - k * BONDS.step;
    out.call = smoothstep(clamp(x / 0.3, 0, 1)) * (1 - smoothstep(clamp((x - BONDS.open + 0.5) / 0.5, 0, 1)));
    return out;
  }
  if (b.kind === 'talk') {
    // L'un appelle trois fois ; l'autre se tourne, hésite, et répond.
    const turned = k === 0 ? 0 : 0.42;
    out.look = quick(s - turned) * quick(b.t1 - t);
    out.eye.splice(0, 3, ...b.at[1 - k]);
    out.call = calls(s, k === 0 ? [0.15, 0.36, 0.57, 1.75] : [1, 1.24]);
    return out;
  }
  let n = -1;
  while (n + 1 < b.marks.length && b.marks[n + 1].time - 0.04 <= t) n++;
  const [from, to] = [b.marks[Math.max(0, n - 1)], b.marks[Math.max(0, n)]];
  const x = n > 0 ? quick(t - to.time + 0.04) : 1;
  for (let c = 0; c < 3; c++) out.eye[c] = lerp(from.p[c], to.p[c], x);
  out.look = quick(s) * quick(b.t1 - t);
  return out;
}
