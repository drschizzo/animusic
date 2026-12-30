// Modeler un corps d'un seul tenant : des volumes simples qui fondent les uns dans les autres (distances signées), dont on tire
// une surface (« surface nets »). Pas de couture entre une patte et un ventre, et des normales lues sur le volume lui-même.

import * as THREE from 'three';

const { abs, max, min, sqrt } = Math;
/** (Math.hypot est dix fois plus lent, et l'on mesure des centaines de milliers de points.) */
export const hypot = (x, y, z = 0) => sqrt(x * x + y * y + z * z);

/** Union fondue sur `k` (m) ; creux : `carve`. */
export const melt = (a, b, k) => {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
};
export const carve = (a, b, k) => -melt(-a, b, k);

export const ball = (x, y, z, c, r) => {
  const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
  const k0 = hypot(px, py, pz);
  const k1 = hypot(px / r[0], py / r[1], pz / r[2]);
  return k1 < 1e-9 ? -min(...r) : (k0 * (k0 - 1)) / k1;
};
/** Bâton de `a` à `b`, épais de `ra` puis `rb`. */
export const limb = (x, y, z, a, b, ra, rb) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const t = max(0, min(1, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)));
  return hypot(x - a[0] - dx * t, y - a[1] - dy * t, z - a[2] - dz * t) - ra - (rb - ra) * t;
};
export const block = (x, y, z, c, h, r) => {
  const qx = abs(x - c[0]) - h[0] + r, qy = abs(y - c[1]) - h[1] + r, qz = abs(z - c[2]) - h[2] + r;
  return hypot(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
};

/** Surface de `field(x, y, z)` < 0 dans la boîte [low, high], maille `cell`. `flat` : des facettes, un pli à chaque arête. */
export function sculpt(field, low, high, cell, { flat = false } = {}) {
  const n = [0, 1, 2].map((k) => Math.ceil((high[k] - low[k]) / cell) + 1);
  const id = (i, j, k) => (k * n[1] + j) * n[0] + i;
  const D = new Float32Array(n[0] * n[1] * n[2]);
  // Par blocs : loin de la surface, une seule mesure suffit.
  const B = 5;
  const reach = 5.2 * cell; // (du milieu d'un bloc à son coin : 3,5 mailles)
  for (let k = 0; k < n[2]; k += B)
    for (let j = 0; j < n[1]; j += B)
      for (let i = 0; i < n[0]; i += B) {
        const mid = field(low[0] + (i + 2) * cell, low[1] + (j + 2) * cell, low[2] + (k + 2) * cell);
        const far = abs(mid) > reach;
        for (let c = k; c < min(k + B, n[2]); c++) for (let b = j; b < min(j + B, n[1]); b++) for (let a = i; a < min(i + B, n[0]); a++) D[id(a, b, c)] = far ? mid : field(low[0] + a * cell, low[1] + b * cell, low[2] + c * cell);
      }
  const at = new Int32Array(D.length).fill(-1);
  const pos = [];
  const index = [];
  const v = new Float32Array(8);
  for (let k = 0; k < n[2] - 1; k++)
    for (let j = 0; j < n[1] - 1; j++)
      for (let i = 0; i < n[0] - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = D[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))];
          if (v[c] < 0) inside++;
        }
        if (!inside || inside === 8) continue;
        const s = [0, 0, 0];
        let m = 0;
        for (let c = 0; c < 8; c++)
          for (let e = 1; e < 8; e <<= 1) {
            if (c & e) continue;
            const q = c | e;
            if (v[c] < 0 === v[q] < 0) continue;
            const t = v[c] / (v[c] - v[q]);
            for (let a = 0; a < 3; a++) s[a] += ((c >> a) & 1) + (e === 1 << a ? t : 0);
            m++;
          }
        at[id(i, j, k)] = pos.length / 3;
        pos.push(low[0] + (i + s[0] / m) * cell, low[1] + (j + s[1] / m) * cell, low[2] + (k + s[2] / m) * cell);
      }
  const step = [1, n[0], n[0] * n[1]];
  for (let k = 1; k < n[2] - 1; k++)
    for (let j = 1; j < n[1] - 1; j++)
      for (let i = 1; i < n[0] - 1; i++) {
        const o = id(i, j, k);
        for (let a = 0; a < 3; a++) {
          if (D[o] < 0 === D[o + step[a]] < 0) continue;
          const [u, w] = [step[(a + 1) % 3], step[(a + 2) % 3]];
          const q = [at[o - u - w], at[o - w], at[o], at[o - u]];
          if (q.some((x) => x < 0)) continue;
          if (D[o] < 0) index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
          else index.push(q[0], q[2], q[1], q[0], q[3], q[2]);
        }
      }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  if (flat) {
    g = g.toNonIndexed();
    g.computeVertexNormals();
    return g;
  }
  const normal = new Float32Array(pos.length);
  const e = cell * 0.6;
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    const d = [field(x + e, y, z) - field(x - e, y, z), field(x, y + e, z) - field(x, y - e, z), field(x, y, z + e) - field(x, y, z - e)];
    const l = sqrt(d[0] ** 2 + d[1] ** 2 + d[2] ** 2) || 1;
    for (let a = 0; a < 3; a++) normal[i + a] = d[a] / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  return g;
}
