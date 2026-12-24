// Tranchées vitrées : module pur (sans Three.js), en coordonnées de la scène.
//
// Une bille ne disparaît pas dans le plancher : elle y passe dans un caniveau éclairé, couvert d'une
// vitre affleurante (vue : trenchView.js). Trois usages : du mortier à la colonne de A, de la vasque à la
// colonne de B (exchange.js), et du bout d'un tapis à une estrade qu'il ne peut pas atteindre au sol
// (trunks.js). Les tranchées courent d'équerre, évitent les estrades, passent sous les tapis ; deux
// tranchées qui se croisent ne sont pas à la même profondeur.

import { polyline, fillet } from './ballistics.js';
import { lowerBound } from '../core/util.js';

export const TRENCH = {
  depth: 0.085, // du plancher à l'axe des billes
  step: 0.13, // profondeur de plus pour passer sous une autre tranchée
  levels: 4,
  speed: 3.2, // (m/s)
  gap: 0.3, // d'axe à axe entre deux tranchées de même profondeur
  half: 0.036, // jeu de chaque côté de la bille
  under: 7, // coût d'une case sous une estrade (on ne l'y voit pas)
  turn: 10, // coût d'un coude, en cases
  queue: 2.3, // écart de deux billes à l'arrêt, en rayons
};

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Durée prévue d'un passage de a à b ([x, z]), avant de le creuser. */
export const trenchTime = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])) / TRENCH.speed + 0.25;

/**
 * Terrassier : `dig(a, b, passe)` rend le tracé d'équerre de a à b ([[x, z]…]) et sa profondeur, et le
 * retient. `rects` : estrades ; `keep(x, z, r)` : pied à contourner (vasque, mortier, colonne).
 */
export function digger(rects, reach, options = {}) {
  const o = { ...TRENCH, cell: 0.16, ...options };
  const half = Math.ceil(reach / o.cell);
  const size = 2 * half + 1;
  const index = (i, j) => (j + half) * size + i + half;
  const toCell = (p) => p.map((v) => Math.max(-half, Math.min(half, Math.round(v / o.cell))));
  const cost = new Float32Array(size * size).fill(1);
  for (const g of rects) {
    const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
    const R = Math.hypot(g.halfW, g.halfD) + 0.1;
    const [i0, j0] = toCell([g.center[0] - R, g.center[1] - R]);
    const [i1, j1] = toCell([g.center[0] + R, g.center[1] + R]);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const [dx, dz] = [i * o.cell - g.center[0], j * o.cell - g.center[1]];
        if (Math.abs(c * dx - s * dz) < g.halfW + 0.1 && Math.abs(s * dx + c * dz) < g.halfD + 0.1) cost[index(i, j)] = o.under;
      }
  }
  const taken = Array.from({ length: o.levels }, () => new Uint8Array(size * size));
  const mark = (map, x, z, r) => {
    const [i0, j0] = toCell([x - r, z - r]);
    const [i1, j1] = toCell([x + r, z + r]);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (Math.hypot(i * o.cell - x, j * o.cell - z) < r) map[index(i, j)] = 1;
  };
  const n = size * size * 4;
  const best = new Float32Array(n);
  const prev = new Int32Array(n);
  const search = (map, from, to, open) => {
    best.fill(Infinity);
    // File par paquets de coût entier : les coûts sont petits.
    const bins = [];
    const push = (f, s) => (bins[Math.floor(f)] ??= []).push(s);
    const far = (i, j) => Math.abs(i - to[0]) + Math.abs(j - to[1]);
    for (let d = 0; d < 4; d++) {
      const s = index(...from) * 4 + d;
      best[s] = 0;
      prev[s] = -1;
      push(far(...from), s);
    }
    for (let k = 0; k < bins.length; k++) {
      const bin = bins[k];
      if (!bin) continue;
      for (let q = 0; q < bin.length; q++) {
        const s = bin[q];
        const at = s >> 2;
        const [i, j] = [(at % size) - half, Math.floor(at / size) - half];
        const g = best[s];
        if (Math.floor(g + far(i, j)) < k) continue;
        if (i === to[0] && j === to[1]) {
          const cells = [];
          for (let e = s; e >= 0; e = prev[e]) cells.push([((e >> 2) % size) - half, Math.floor((e >> 2) / size) - half]);
          return cells.reverse();
        }
        for (let d = 0; d < 4; d++) {
          const [a, b] = [i + DIRS[d][0], j + DIRS[d][1]];
          if (Math.abs(a) > half || Math.abs(b) > half) continue;
          const to2 = index(a, b);
          if (map[to2] && !open(a * o.cell, b * o.cell)) continue;
          const g2 = g + cost[to2] + (d === (s & 3) ? 0 : o.turn);
          const s2 = to2 * 4 + d;
          if (g2 >= best[s2]) continue;
          best[s2] = g2;
          prev[s2] = s;
          push(Math.max(k, g2 + far(a, b)), s2);
        }
      }
    }
    return null;
  };
  /** Coudes d'un chemin de cases, bouts ramenés exactement en a et b. */
  const corners = (cells, a, b) => {
    const pts = cells.filter((c, i) => !i || i === cells.length - 1 || (cells[i + 1][0] - c[0]) * (c[1] - cells[i - 1][1]) !== (cells[i + 1][1] - c[1]) * (c[0] - cells[i - 1][0])).map(([i, j]) => [i * o.cell, j * o.cell]);
    const m = pts.length - 1;
    if (m < 2) {
      if (Math.abs(a[0] - b[0]) < 0.004 || Math.abs(a[1] - b[1]) < 0.004) return [a, b];
      const alongX = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      return alongX ? [a, [mid[0], a[1]], [mid[0], b[1]], b] : [a, [a[0], mid[1]], [b[0], mid[1]], b];
    }
    const alongX = (i) => Math.abs(cells.length && pts[i + 1][0] - pts[i][0]) > Math.abs(pts[i + 1][1] - pts[i][1]);
    const [first, last] = [alongX(0), alongX(m - 1)];
    pts[0] = a;
    pts[m] = b;
    pts[1] = [...pts[1]];
    pts[1][first ? 1 : 0] = a[first ? 1 : 0];
    pts[m - 1] = [...pts[m - 1]];
    pts[m - 1][last ? 1 : 0] = b[last ? 1 : 0];
    return pts;
  };
  const feet = [];
  return {
    keep: (x, z, r, soft = false) => feet.push([x, z, r, soft]),
    dig(a, b) {
      return this.cut(a, b, false) ?? this.cut(a, b, true); // (faute de mieux, au ras des poteaux)
    },
    cut(a, b, tight) {
      const [from, to] = [toCell(a), toCell(b)];
      for (let level = 0; level < o.levels; level++) {
        const map = taken[level].slice();
        for (const [x, z, r, soft] of feet) if (!(tight && soft) && Math.hypot(x - a[0], z - a[1]) > 0.05 && Math.hypot(x - b[0], z - b[1]) > 0.05) mark(map, x, z, r);
        // Aux deux bouts, la place est à elle (pied d'une colonne que d'autres rejoignent aussi).
        const near = (p, x, z) => Math.hypot(p[0] - x, p[1] - z) < 0.12;
        const cells = search(map, from, to, (x, z) => near(a, x, z) || near(b, x, z));
        if (!cells) continue;
        const path = corners(cells, a, b);
        for (let i = 1; i < path.length; i++) {
          const [p, q] = [path[i - 1], path[i]];
          const m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.08));
          for (let k = 0; k <= m; k++) mark(taken[level], p[0] + ((q[0] - p[0]) * k) / m, p[1] + ((q[1] - p[1]) * k) / m, o.gap - 0.04);
        }
        return { path, y: -(o.depth + level * o.step) };
      }
      return null;
    },
  };
}

/**
 * Passage sous plancher, prêt à rouler : de `top` (hauteur au-dessus de a) à `end` (au-dessus de b) par
 * la tranchée, en `time` secondes si rien ne retient la bille. `exit` : point où finir, passé le haut (ascenseur) ; `lead` : son trajet dans le plateau, avant la tranchée.
 */
export function passage(ditch, top, end, time, ball, exit = null, lead = null) {
  const flat = ditch.path.map(([x, z]) => [x, ditch.y, z]);
  const raw = [...(lead ?? []), [flat[0][0], top, flat[0][2]], ...flat, [flat[flat.length - 1][0], end, flat[flat.length - 1][2]], ...(exit ? [exit] : [])];
  const path = polyline(fillet(raw, 0.06, 0.012));
  const v = path.length / time;
  // Elle attend, s'il le faut, au bout de la tranchée, avant de remonter.
  const wait = Math.max(0, path.length - Math.abs(end - ditch.y) - 0.12 - (exit ? 0.2 : 0));
  return { path, flat, y: ditch.y, ball, time, v, wait, queue: [] };
}

/**
 * Billes d'un passage à l'instant t : `queue` = [{ ball, in, out }] dans l'ordre. Chacune roule jusqu'au bout,
 * y attend derrière celle de devant, et repart pour sortir à l'heure `out`.
 */
export function passageBalls(run, t, emit) {
  const { queue, path, v, wait } = run;
  const p = [0, 0, 0];
  const vel = [0, 0, 0];
  let ahead = Infinity;
  for (let i = lowerBound(queue, t, (q) => q.out); i < queue.length; i++) {
    const q = queue[i];
    if (t < q.in) break;
    const leave = q.out - (path.length - wait) / v;
    const free = Math.max(0, v * (t - q.in));
    const x = t >= leave ? Math.max(0, wait + v * (t - leave)) : Math.max(0, Math.min(free, wait, ahead - TRENCH.queue * run.ball));
    ahead = x;
    path.pointAt(x, p);
    const u = path.tangentAt(x);
    const moving = t >= leave || x === free;
    for (let c = 0; c < 3; c++) vel[c] = moving ? u[c] * v : 0;
    emit(q, p, vel);
  }
}

/**
 * Découpe d'une plaque par des tranchées : `rects` = [{ x0, x1, z0, z1, y }] d'équerre dans son repère.
 * Rend les cases du quadrillage que forment leurs bords : { xs, zs, at(i, k) → profondeurs (croissantes) }.
 */
export function carve(rects, bounds) {
  const clip = rects.map((r) => ({ ...r, x0: Math.max(r.x0, bounds.x0), x1: Math.min(r.x1, bounds.x1), z0: Math.max(r.z0, bounds.z0), z1: Math.min(r.z1, bounds.z1) })).filter((r) => r.x1 - r.x0 > 1e-4 && r.z1 - r.z0 > 1e-4);
  const cuts = (a, b, keys) => {
    const all = [a, b, ...clip.flatMap((r) => keys.map((k) => r[k]))].sort((p, q) => p - q);
    return all.filter((v, i) => !i || v - all[i - 1] > 1e-5);
  };
  const [xs, zs] = [cuts(bounds.x0, bounds.x1, ['x0', 'x1']), cuts(bounds.z0, bounds.z1, ['z0', 'z1'])];
  const cells = new Map();
  for (const r of clip) {
    for (let i = 0; i < xs.length - 1; i++) {
      const x = (xs[i] + xs[i + 1]) / 2;
      if (x < r.x0 || x > r.x1) continue;
      for (let k = 0; k < zs.length - 1; k++) {
        const z = (zs[k] + zs[k + 1]) / 2;
        if (z < r.z0 || z > r.z1) continue;
        const key = k * xs.length + i;
        const list = cells.get(key) ?? cells.set(key, []).get(key);
        if (!list.includes(r.y)) list.push(r.y), list.sort((p, q) => q - p);
      }
    }
  }
  return { xs, zs, rects: clip, at: (i, k) => (i < 0 || k < 0 || i >= xs.length - 1 || k >= zs.length - 1 ? undefined : cells.get(k * xs.length + i)) };
}

/** Rectangles d'une tranchée : un par tronçon, élargis de `w` ; fond à `floor` sous l'axe. */
export function ditchRects(flat, w, floor) {
  const out = [];
  for (let i = 1; i < flat.length; i++) {
    const [a, b] = [flat[i - 1], flat[i]];
    out.push({ x0: Math.min(a[0], b[0]) - w, x1: Math.max(a[0], b[0]) + w, z0: Math.min(a[2], b[2]) - w, z1: Math.max(a[2], b[2]) + w, y: a[1] - floor });
  }
  return out;
}
