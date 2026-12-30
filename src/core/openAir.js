// L'air libre : module pur. Où un être vivant peut-il passer sans rien toucher ? Les pièces solides de la scène montée
// (stage/solids.js) sont versées dans une grille de petites cases ; un trajet se vérifie case par case.

export class OpenAir {
  /** @param triangles 9 nombres par triangle (m) ; @param low, high coins de l'espace surveillé ; @param cell côté d'une case (m) */
  constructor(triangles, low, high, cell = 0.1) {
    Object.assign(this, { low, high, cell });
    this.n = low.map((v, k) => Math.max(1, Math.ceil((high[k] - v) / cell)));
    this.full = new Uint8Array(this.n[0] * this.n[1] * this.n[2]);
    this.pour(triangles);
  }

  /** Les triangles, semés de points plus serrés que les cases. (Des millions : pas un tableau créé en route.) */
  pour(t) {
    const { full, cell } = this;
    const [lx, ly, lz] = this.low;
    const [hx, hy, hz] = this.high;
    const [nx, ny, nz] = this.n;
    const inv = 1 / cell;
    const tiny = (cell / 1.3) ** 2;
    const put = (x, y, z) => {
      const i = Math.floor((x - lx) * inv);
      const j = Math.floor((y - ly) * inv);
      const k = Math.floor((z - lz) * inv);
      if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) full[(k * ny + j) * nx + i] = 1;
    };
    for (let i = 0; i + 8 < t.length; i += 9) {
      const az = t[i + 2], bz = t[i + 5], cz = t[i + 8];
      // (Presque tout est derrière : écarté sans calcul.)
      if ((az < lz && bz < lz && cz < lz) || (az > hz && bz > hz && cz > hz)) continue;
      const ax = t[i], bx = t[i + 3], cx = t[i + 6];
      if ((ax < lx && bx < lx && cx < lx) || (ax > hx && bx > hx && cx > hx)) continue;
      const ay = t[i + 1], by = t[i + 4], cy = t[i + 7];
      if ((ay < ly && by < ly && cy < ly) || (ay > hy && by > hy && cy > hy)) continue;
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const long = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz);
      if (long < tiny) {
        put(ax, ay, az), put(bx, by, bz), put(cx, cy, cz);
        continue;
      }
      if (!(long < 40000)) continue;
      const n = Math.ceil(Math.sqrt(long) * inv * 1.3);
      for (let a = 0; a <= n; a++) for (let b = 0; a + b <= n; b++) put(ax + (ux * a + vx * b) / n, ay + (uy * a + vy * b) / n, az + (uz * a + vz * b) / n);
    }
  }

  /** Un point où passe quelque chose (une bille). */
  mark(x, y, z) {
    const k = this.at(x, y, z);
    if (k >= 0) this.full[k] |= 2;
  }

  at(x, y, z) {
    const { low, cell, n } = this;
    const [i, j, k] = [Math.floor((x - low[0]) / cell), Math.floor((y - low[1]) / cell), Math.floor((z - low[2]) / cell)];
    return i < 0 || j < 0 || k < 0 || i >= n[0] || j >= n[1] || k >= n[2] ? -1 : (k * n[1] + j) * n[0] + i;
  }

  /** Rien à moins de `r` (m) du point ? (Hors de l'espace surveillé : libre.) `what` : 1 les pièces, 2 les billes, 3 tout. */
  clear(x, y, z, r, what = 3) {
    const { cell } = this;
    const s = Math.ceil(r / cell);
    for (let i = -s; i <= s; i++)
      for (let j = -s; j <= s; j++)
        for (let k = -s; k <= s; k++) {
          if (i * i + j * j + k * k > (s + 0.5) ** 2) continue;
          const q = this.at(x + i * cell, y + j * cell, z + k * cell);
          if (q >= 0 && this.full[q] & what) return false;
        }
    return true;
  }
}
