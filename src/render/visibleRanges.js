// Ne dessiner d'un grand maillage fusionné que ce que chaque caméra peut voir.
//
// Les fusions du plateau (stage/freeze.js) réunissent des centaines de pièces réparties sur toute la
// scène : prises d'un bloc, elles passaient en entier dans chaque passe (image, ombres, sonde), y
// compris derrière la caméra. Leurs triangles sont rangés par lots voisins ; à chaque dessin, seuls
// partent les lots dont la sphère touche le champ de la caméra du moment, dans sa version la plus légère qui ne se
// distingue pas à cette distance (lod.js).

import * as THREE from 'three';

const CELL = 2.5; // côté d'un lot (m) dans une pièce plus grande que lui
const SLACK = 0.04; // marge (m) : cordes épaissies de loin, arrondis
const BRIDGE = 600; // indices : un trou plus court entre deux lots visibles se dessine, c'est moins cher qu'un appel
export const TOLERANCE = 0.35; // écart admis d'une version simplifiée à sa pièce, en pixels

/** `muted` : le moteur sait laisser hors des ombres une partie d'un maillage (posé par drawVisibleRanges, threeInternals.js). */
export const backend = { muted: false };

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

/** Les six plans du champ, à plat : on y confronte des milliers de sphères par image. */
const F = new Float64Array(24);
function flatten({ planes }) {
  for (let i = 0; i < 6; i++) {
    const { normal: n, constant } = planes[i];
    F[i * 4] = n.x;
    F[i * 4 + 1] = n.y;
    F[i * 4 + 2] = n.z;
    F[i * 4 + 3] = constant;
  }
}

/** Lots d'un maillage fusionné, dans l'ordre de son index : sphères du monde tenues à jour par `place`. */
export class VisibleRanges {
  /**
   * @param parts [{ lots, offset, mute }] : lots de chaque pièce et place de son premier indice dans la fusion ; `mute` : ne
   *   porte pas d'ombre (ces pièces viennent en dernier : un trou enjambé n'en couvre jamais)
   */
  constructor(parts) {
    this.lots = [];
    this.pieces = parts.map(({ lots, offset, mute }) => {
      const first = this.lots.length;
      for (const l of lots) this.lots.push({ ...l, start: l.start + offset });
      return { first, end: this.lots.length };
    });
    const n = this.lots.length;
    const quiet = parts.findIndex((p) => p.mute);
    this.casting = quiet < 0 ? n : this.pieces[quiet].first; // nombre de lots qui portent ombre
    this.total = this.lots.reduce((sum, l) => sum + l.count, 0);
    this.spheres = new Float64Array(n * 4);
    this.scales = new Float64Array(n);
    this.level = new Int8Array(n); // version choisie pour le dessin en cours (−1 : hors champ)
    this.starts = new Uint32Array(n);
    this.counts = new Uint32Array(n);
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
      this.scales[k] = scale;
    }
  }

  /** Un lot au moins touche-t-il le champ ? (Sinon three ne prépare même pas le dessin.) */
  inView(frustum) {
    const s = this.spheres;
    flatten(frustum);
    lots: for (let k = 0; k < this.lots.length; k++) {
      const r = s[k * 4 + 3];
      if (r < 0) continue;
      const x = s[k * 4];
      const y = s[k * 4 + 1];
      const z = s[k * 4 + 2];
      for (let i = 0; i < 24; i += 4) if (F[i] * x + F[i + 1] * y + F[i + 2] * z + F[i + 3] < -r) continue lots;
      return true;
    }
    return false;
  }

  /**
   * Suites d'indices à dessiner pour ce champ, dans `starts` et `counts` : d'abord celles de l'index du maillage, puis, à partir
   * de `this.split`, celles de l'index des versions simplifiées.
   * @param grain taille d'un pixel de la passe, voir grainOf
   * @param lean { lots } versions simplifiées de chaque lot (lod.js) ; sans elles, toujours les pièces entières
   * @param shadow passe d'ombre : sans les pièces qui n'en portent pas
   * @returns le nombre de suites
   */
  select(frustum, grain = null, lean = null, shadow = false) {
    const s = this.spheres;
    const { level: levels } = this;
    const most = shadow ? this.casting : this.lots.length;
    flatten(frustum);
    levels.fill(-1);
    let last = 0;
    lots: for (let k = 0; k < most; k++) {
      const r = s[k * 4 + 3];
      if (r < 0) continue;
      const x = s[k * 4];
      const y = s[k * 4 + 1];
      const z = s[k * 4 + 2];
      for (let i = 0; i < 24; i += 4) if (F[i] * x + F[i + 1] * y + F[i + 2] * z + F[i + 3] < -r) continue lots;
      const versions = lean?.lots[k];
      let level = 0;
      if (versions?.length) {
        // Au plus près de l'œil : l'écart reste sous le pixel sur tout le lot.
        const near = grain.perspective ? Math.max(0, Math.sqrt((x - grain.x) ** 2 + (y - grain.y) ** 2 + (z - grain.z) ** 2) - r) : 1;
        const fine = (grain.size * near * TOLERANCE) / this.scales[k];
        while (level < versions.length && versions[level].error <= fine) level++;
      }
      levels[k] = level;
      if (level > last) last = level;
    }
    if (this.sorted) return this.farthestFirst(grain, lean);
    let n = 0;
    let end = -Infinity;
    const add = ({ start, count }, bridge) => {
      if (start >= end && start - end <= bridge) this.counts[n - 1] = start + count - this.starts[n - 1];
      else {
        this.starts[n] = start;
        this.counts[n++] = count;
      }
      end = start + count;
    };
    for (let k = 0; k < most; k++) if (levels[k] === 0) add(this.lots[k], BRIDGE);
    this.split = n;
    if (!last) return n;
    // Versions simplifiées, une finesse après l'autre (voir simplifyLots). Un trou ne se dessine que si rien de ce qu'il couvre n'est à
    // l'image : un lot déjà dessiné dans une autre finesse le serait deux fois, l'une dans l'autre.
    const byRank = (this.byRank ??= []);
    for (const list of byRank) if (list) list.length = 0;
    const drawn = (this.drawn ??= new Uint32Array(this.lots.length));
    let sum = 0;
    for (let k = 0; k < this.lots.length; k++) {
      drawn[k] = sum;
      if (this.level[k] < 0) continue;
      sum++;
      if (this.level[k] > 0) (byRank[lean.lots[k][this.level[k] - 1].rank] ??= []).push(k);
    }
    for (const list of byRank) {
      end = -Infinity;
      let before = 0;
      for (const k of list ?? []) {
        add(lean.lots[k][this.level[k] - 1], drawn[k] === before ? BRIDGE : 0);
        before = drawn[k] + 1;
      }
    }
    return n;
  }

  /** Verres : un lot après l'autre, du plus loin au plus près de l'œil, tous dans le même index. */
  farthestFirst(grain, lean) {
    const s = this.spheres;
    this.order ??= [];
    this.depth ??= new Float64Array(this.lots.length);
    this.order.length = 0;
    let whole = !lean;
    for (let k = 0; k < this.lots.length; k++) {
      if (this.level[k] < 0) continue;
      if (this.level[k] === 0) whole = true;
      this.depth[k] = grain ? Math.hypot(s[k * 4] - grain.x, s[k * 4 + 1] - grain.y, s[k * 4 + 2] - grain.z) : 0;
      this.order.push(k);
    }
    this.order.sort((a, b) => this.depth[b] - this.depth[a]);
    this.order.forEach((k, i) => {
      const { start, count } = whole ? this.lots[k] : lean.lots[k][this.level[k] - 1];
      this.starts[i] = start;
      this.counts[i] = count;
    });
    this.split = whole ? this.order.length : 0;
    return this.order.length;
  }
}

/** Côté d'un pixel de la passe : à un mètre de l'œil (perspective) ou partout (lumière parallèle). */
export function grainOf(camera, height, out = {}) {
  const e = camera.projectionMatrix.elements;
  const w = camera.matrixWorld.elements;
  out.perspective = e[15] === 0;
  out.size = 2 / (Math.abs(e[5]) * Math.max(1, height));
  [out.x, out.y, out.z] = [w[12], w[13], w[14]];
  return out;
}
