// Cœur de la soudure des sommets (voir weld.js) : des tableaux de nombres, sans three, pour tourner
// aussi bien sur place que dans un fil de calcul (weldWorker.js).

/** Sommets comparés entre eux : des voisins, assez peu nombreux pour que leur table tienne en mémoire cache. */
const WINDOW = 1 << 15;
const SLOTS = WINDOW * 2;

/**
 * @param attributes [{ name, size, array }] attributs d'une géométrie de `n` sommets
 * @param index tableau d'index, ou null
 * @returns { count, arrays, index } (arrays : un tableau par attribut), ou null si le gain est maigre
 */
export function weldArrays(attributes, index, n) {
  // Comparaison des bits, pas des nombres : rien n'est arrondi.
  const words = attributes.map(({ size, array }) => ({ size, w: array instanceof Float32Array ? new Uint32Array(array.buffer, array.byteOffset, array.length) : array }));
  const p = words[attributes.findIndex(({ name }) => name === 'position')].w;
  const others = words.filter(({ w }) => w !== p);
  const same = (i, j) => {
    for (let o = 0; o < others.length; o++) {
      const { size, w } = others[o];
      for (let a = i * size, b = j * size, end = a + size; a < end; a++, b++) if (w[a] !== w[b]) return false;
    }
    return true;
  };
  const q = others.find(({ size }) => size === 3)?.w ?? p; // la normale, le plus souvent
  const table = new Int32Array(SLOTS);
  const to = new Uint32Array(n); // sommet d'origine → sommet gardé
  const kept = new Uint32Array(n); // l'inverse
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (i % WINDOW === 0) table.fill(-1);
    const k = i * 3;
    let h = Math.imul(p[k] ^ Math.imul(q[k], 0x9e3779b1), 0x85ebca6b);
    h = Math.imul((h ^ (h >>> 15)) + (p[k + 1] ^ Math.imul(q[k + 1], 0x9e3779b1)), 0xc2b2ae35);
    h = Math.imul((h ^ (h >>> 13)) + (p[k + 2] ^ Math.imul(q[k + 2], 0x9e3779b1)), 0x27d4eb2f);
    let at = (h ^ (h >>> 15)) & (SLOTS - 1);
    for (; table[at] >= 0; at = (at + 1) & (SLOTS - 1)) {
      const j = kept[table[at]];
      if (p[k] === p[j * 3] && p[k + 1] === p[j * 3 + 1] && p[k + 2] === p[j * 3 + 2] && same(i, j)) break;
    }
    if (table[at] < 0) {
      table[at] = count;
      kept[count++] = i;
    }
    to[i] = table[at];
  }
  if (count > n * 0.9) return null;
  const arrays = attributes.map(({ size, array: from }) => {
    const array = new from.constructor(count * size);
    for (let i = 0, at = 0; i < count; i++) for (let k = kept[i] * size, end = k + size; k < end; k++) array[at++] = from[k];
    return array;
  });
  const linked = index ? Uint32Array.from(index, (i) => to[i]) : to;
  return { count, arrays, index: count <= 0xffff ? Uint16Array.from(linked) : linked };
}
