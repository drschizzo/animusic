// Versions simplifiées d'une pièce, pour quand elle est loin : calcul (voir lod.js). Sans three, pour tourner dans un fil
// à part comme dans les tests.
//
// À trente mètres, un pixel couvre plus d'un centimètre : une tige de quarante facettes y dépense autant que de près, et une
// vue d'ensemble demandait dix millions de triangles pour deux millions de pixels. meshoptimizer retire des arêtes tant que
// la forme (et ses normales) ne s'écarte pas de l'original de plus d'une tolérance donnée. Aucun sommet n'est créé : une
// version simplifiée n'est qu'un index de plus, sur les mêmes données.

import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { weldArrays } from './../views/weldCore.js';

/** Écarts admis (m), de la version la plus fine à la plus grossière. */
export const ERRORS = [0.0006, 0.0015, 0.004, 0.012];
/** De même pour un objet répété, en part de son rayon. (La dernière : les milliers de perles d'une rosace vue de loin, deux ou trois pixels chacune.) */
export const SHARES = [0.004, 0.012, 0.02, 0.035, 0.1, 0.22];

const NORMALS = 3; // un écart de normale de 1 coûte autant que trois tolérances
const EXTRAS = 50; // couleur, voix, texture : elles ne bougent guère
const LIGHTER = 0.8; // une version qui n'allège pas d'un cinquième n'est pas gardée

/**
 * @param attributes [{ name, size, array }] : position, normale, et ce qui varie d'un sommet à l'autre
 * @param index index de la géométrie, ou null
 * @param lots [{ start, count }] tranches de l'index, simplifiées chacune à part ; leurs bords communs ne bougent pas
 * @returns { array, lots } : index de toutes les versions, et pour chaque lot [{ error, rank, start, count }] (rank : place de `error` dans `errors`)
 */
export async function simplifyLots({ attributes, index, count, lots, errors }) {
  await MeshoptSimplifier.ready;
  const position = attributes.find((a) => a.name === 'position').array;
  const normal = attributes.find((a) => a.name === 'normal').array;
  const extras = attributes.filter((a) => a.name !== 'position' && a.name !== 'normal');
  const source = index ?? linked(attributes, count);
  const width = 3 + extras.reduce((n, a) => n + a.size, 0);
  const local = new Int32Array(count).fill(-1);
  const pieces = [];
  let total = 0;
  const out = lots.map(({ start, count: n }) => {
    // Sommets du lot, renumérotés : le calcul ne voit que les siens.
    const kept = [];
    const own = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const v = source[start + i];
      if (local[v] < 0) {
        local[v] = kept.length;
        kept.push(v);
      }
      own[i] = local[v];
    }
    for (const v of kept) local[v] = -1;
    const at = new Float32Array(kept.length * 3);
    const values = new Float32Array(kept.length * width);
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    kept.forEach((v, i) => {
      for (let k = 0; k < 3; k++) {
        const x = (at[i * 3 + k] = position[v * 3 + k]);
        if (x < low[k]) low[k] = x;
        if (x > high[k]) high[k] = x;
        values[i * width + k] = normal[v * 3 + k];
      }
      let k = i * width + 3;
      for (const { size, array } of extras) for (let c = 0; c < size; c++) values[k++] = array[v * size + c];
    });
    const extent = Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]) || 1;
    const ranges = [];
    for (let k = 3; k < width; k++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = k; i < values.length; i += width) {
        if (values[i] < lo) lo = values[i];
        if (values[i] > hi) hi = values[i];
      }
      ranges.push(hi - lo);
    }
    const versions = [];
    let last = own;
    let reached = 0;
    for (const error of errors) {
      const step = error - reached; // (écarts cumulés : chaque version part de la précédente)
      const unit = step / extent;
      const weights = [unit * NORMALS, unit * NORMALS, unit * NORMALS, ...ranges.map((r) => (r > 1e-6 ? (unit * EXTRAS) / r : 0))];
      const [lean] = MeshoptSimplifier.simplifyWithAttributes(last, at, 3, values, width, weights, null, 0, step, ['LockBorder', 'ErrorAbsolute', 'Prune']);
      if (lean.length > last.length * LIGHTER) continue;
      reached = error;
      last = lean;
      const version = { error, rank: errors.indexOf(error), start: 0, count: lean.length };
      versions.push(version);
      pieces.push({ version, index: lean.map((v) => kept[v]) });
      total += lean.length;
      if (lean.length < 36) break;
    }
    return versions;
  });
  // Rangées par finesse, puis par lot : des lots voisins vus à la même distance se suivent, et partent d'un seul ordre de dessin.
  pieces.sort((a, b) => a.version.rank - b.version.rank); // (tri stable : l'ordre des lots reste)
  const array = new Uint32Array(total);
  let at = 0;
  for (const { version, index: own } of pieces) {
    version.start = at;
    array.set(own, at);
    at += own.length;
  }
  return { array, lots: out };
}

/** Index d'une géométrie qui n'en a pas : chaque sommet renvoie au premier qui lui est identique. */
function linked(attributes, count) {
  const welded = weldArrays(attributes, null, count);
  if (!welded) return Uint32Array.from({ length: count }, (_, i) => i);
  const first = new Int32Array(welded.count).fill(-1);
  return Uint32Array.from(welded.index, (v, i) => (first[v] < 0 ? (first[v] = i) : first[v]));
}
