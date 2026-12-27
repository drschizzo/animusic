// Où une pièce ajoutée à la machine unique peut passer (voir tower.js) : ni dans une voie de billes, ni dans un
// instrument, ni dans le bâti, ni dans une roue. Module pur : ce qui ne trouve pas de passage ne se construit pas.

const STEP = 0.04;

/** Points tous les `step` mètres le long d'une ligne brisée. */
export function sampled(points, step = STEP) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step));
    for (let k = 1; k <= n; k++) out.push(a.map((v, c) => v + ((b[c] - v) * k) / n));
  }
  return out;
}

/**
 * @returns clear(points, r, { bay, lane }) : vrai si un tube de rayon r passe partout le long de `points` ;
 *   `bay`, `lane` : l'instrument et la voie (ou plusieurs) qu'on a le droit d'approcher. `clear.add(points, r)` y ajoute une pièce.
 */
export function clearanceOf(tower) {
  const cell = 0.25;
  const grid = new Map();
  const keyOf = (i, j, k) => (i * 1024 + j) * 1024 + k;
  const key = (p) => keyOf(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell));
  const put = (points, r, lane = null) => {
    for (const p of sampled(points)) {
      const k = key(p);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({ p, r, lane });
    }
  };
  for (const l of tower.lanes) for (const path of [l.feed, l.back]) put(path.points, l.tube + 0.012, l);
  for (const b of tower.frame.bars) put([b.a, b.b], b.r);
  const solids = tower.frame.boards.map(({ c, size }) => c.map((v, k) => [v - size[k] / 2, v + size[k] / 2]));
  const wheels = tower.gears.map((g) => ({ ...g, R: g.r + 0.08, z0: g.z - 0.22, z1: g.z + 0.06 }));
  const near = (p, r, lane) => {
    const [ci, cj, ck] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell)];
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++)
        for (let k = ck - 1; k <= ck + 1; k++) {
          const list = grid.get(keyOf(i, j, k));
          if (!list) continue;
          for (const q of list) if ((p[0] - q.p[0]) ** 2 + (p[1] - q.p[1]) ** 2 + (p[2] - q.p[2]) ** 2 < (r + q.r + 0.008) ** 2 && !(q.lane && lane.includes(q.lane))) return true;
        }
    return false;
  };
  const clear = (points, radius, { bay = null, lane = null } = {}) => {
    const mine = [bay].flat();
    const roads = [lane].flat();
    return sampled(points).every((p) => {
      if (near(p, radius, roads)) return false;
      const pad = radius + 0.004;
      for (const [x, y, z] of solids) if (p[0] > x[0] - pad && p[0] < x[1] + pad && p[1] > y[0] - pad && p[1] < y[1] + pad && p[2] > z[0] - pad && p[2] < z[1] + pad) return false;
      for (const g of wheels) {
        const d = Math.hypot(p[0] - g.x, p[1] - g.y);
        if (p[2] > g.z0 - radius && p[2] < g.z1 + radius && d < g.R + radius) return false;
        if (p[2] > g.z0 - radius && p[2] < g.z + 0.13 + radius && d < 0.08 + radius) return false; // (son arbre)
      }
      for (const { a, b, r, r2 = r, z } of tower.belts) {
        if (Math.abs(p[2] - z) > 0.035 + radius) continue;
        const u = [b.x - a.x, b.y - a.y];
        const f = Math.max(0, Math.min(1, ((p[0] - a.x) * u[0] + (p[1] - a.y) * u[1]) / (u[0] ** 2 + u[1] ** 2)));
        if (Math.hypot(p[0] - a.x - f * u[0], p[1] - a.y - f * u[1]) < Math.max(r, r2) + 0.03 + radius) return false;
      }
      for (const q of tower.bays) {
        if (mine.includes(q) || !q.boxes || p[0] < q.x0 - radius || p[0] > q.x1 + radius) continue;
        if (q.boxes.some(([z0, z1, top]) => p[1] > q.y - 0.14 - radius && p[1] < top + radius && p[2] > z0 - radius && p[2] < z1 + radius)) return false;
      }
      return true;
    });
  };
  clear.add = (points, r) => put(points, r);
  return clear;
}
