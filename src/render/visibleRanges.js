// Ne dessiner d'un grand maillage fusionné que ce que chaque caméra peut voir.
//
// Les fusions du plateau (stage/freeze.js) réunissent des centaines de pièces réparties sur toute la
// scène : prises d'un bloc, elles passaient en entier dans chaque passe (image, ombres, sonde), y
// compris derrière la caméra. Leurs triangles sont rangés par lots voisins ; à chaque dessin, seuls
// partent les lots dont la sphère touche le champ de la caméra du moment. Aucun pixel ne change.

import * as THREE from 'three';

const CELL = 2.5; // côté d'un lot (m) dans une pièce plus grande que lui
const SLACK = 0.04; // marge (m) : cordes épaissies de loin, arrondis
const BRIDGE = 600; // indices : un trou plus court entre deux lots visibles se dessine, c'est moins cher qu'un appel

/**
 * Range les triangles d'une géométrie indexée par lots voisins (l'index est réécrit).
 * @returns [{ start, count, center, radius }], indices relatifs à la géométrie, sphères dans son repère
 */
export function clusters(geometry, cell = CELL) {
  const index = geometry.index;
  const at = geometry.attributes.position;
  geometry.computeBoundingSphere();
  const whole = geometry.boundingSphere;
  if (whole.radius <= cell || index.count < 3000) return [{ start: 0, count: index.count, center: whole.center.clone(), radius: whole.radius }];
  const cells = new Map();
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const k = (get) => Math.floor((get.call(at, a) + get.call(at, b) + get.call(at, c)) / 3 / cell);
    const key = (k(at.getX) + 512) * 1048576 + (k(at.getY) + 512) * 1024 + k(at.getZ) + 512;
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(a, b, c);
  }
  const out = [];
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  let start = 0;
  for (const list of cells.values()) {
    box.makeEmpty();
    for (const v of list) box.expandByPoint(p.fromBufferAttribute(at, v));
    const center = box.getCenter(new THREE.Vector3());
    let far = 0;
    for (const v of list) far = Math.max(far, p.fromBufferAttribute(at, v).distanceToSquared(center));
    list.forEach((v, i) => index.setX(start + i, v));
    out.push({ start, count: list.length, center, radius: Math.sqrt(far) });
    start += list.length;
  }
  return out;
}

/** Lots d'un maillage fusionné, dans l'ordre de son index : sphères du monde tenues à jour par `place`. */
export class VisibleRanges {
  /** @param parts [{ lots, offset }] : lots de chaque pièce et place de son premier indice dans la fusion */
  constructor(parts) {
    this.lots = [];
    this.pieces = parts.map(({ lots, offset }) => {
      const first = this.lots.length;
      for (const l of lots) this.lots.push({ ...l, start: l.start + offset });
      return { first, end: this.lots.length };
    });
    this.total = this.lots.reduce((n, l) => n + l.count, 0);
    this.spheres = new Float64Array(this.lots.length * 4);
    this.starts = new Uint32Array(this.lots.length);
    this.counts = new Uint32Array(this.lots.length);
  }

  /** Pièce `i` posée par la matrice du monde `m` (null : masquée, rien à dessiner). */
  place(i, m) {
    const { first, end } = this.pieces[i];
    const s = this.spheres;
    if (!m) {
      for (let k = first; k < end; k++) s[k * 4 + 3] = -Infinity;
      return;
    }
    const e = m.elements;
    const scale = m.getMaxScaleOnAxis();
    for (let k = first; k < end; k++) {
      const { center: c, radius } = this.lots[k];
      s[k * 4] = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
      s[k * 4 + 1] = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
      s[k * 4 + 2] = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
      s[k * 4 + 3] = radius * scale + SLACK;
    }
  }

  /** Suites d'indices à dessiner pour ce champ, dans `starts` et `counts`. @returns leur nombre */
  select(frustum) {
    const s = this.spheres;
    const planes = frustum.planes;
    let n = 0;
    let end = -Infinity;
    lots: for (let k = 0; k < this.lots.length; k++) {
      const r = s[k * 4 + 3];
      if (r < 0) continue;
      for (const { normal: q, constant } of planes) if (q.x * s[k * 4] + q.y * s[k * 4 + 1] + q.z * s[k * 4 + 2] + constant < -r) continue lots;
      const { start, count } = this.lots[k];
      if (start - end <= BRIDGE) this.counts[n - 1] = start + count - this.starts[n - 1];
      else {
        this.starts[n] = start;
        this.counts[n++] = count;
      }
      end = start + count;
    }
    return n;
  }
}
